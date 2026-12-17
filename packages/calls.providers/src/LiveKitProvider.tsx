import { LiveKitRoom, RoomAudioRenderer } from '@livekit/components-react';
import { useCallStore, useUserChoicesStore } from '@xipkg/calls-store';
import { getBaselineAudioCaptureOptions } from '@xipkg/calls-config';
import { useCallback, useEffect, useMemo, useRef, useSyncExternalStore } from 'react';
import {
  type DisconnectReason,
  type TrackPublication,
  type Participant,
  Track,
  VideoPresets,
  type RemoteTrackPublication,
  type RoomConnectOptions,
} from 'livekit-client';
import { createReconnect, isTerminalDisconnect, watchLocalMedia } from './reconnect';
import { RETRY_DELAY_MS } from './videoSubscription';
import { useRoom } from './RoomProvider';
import { KeepVideosPlaying } from './KeepVideosPlaying';
import { useCallsNavigation } from './navigation/CallsNavigationProvider';
import { useCallsSession } from './session/CallsSessionProvider';
import { useCallsRuntimeConfig } from './CallsRuntimeConfigProvider';

/** Даём SDK время на auto-reconnect после NegotiationError, прежде чем сбрасывать UI */
const DISCONNECT_GRACE_MS = 5_000;
/** В скрытой вкладке таймеры и сеть троттлятся, поэтому ждём переподключение дольше */
const HIDDEN_DISCONNECT_GRACE_MS = 20_000;
/**
 * Дефолт SDK — 15с. Под нагрузкой рукопожатие с LiveKit длится дольше, клиент
 * закрывает сокет сам, и браузер пишет «WebSocket is closed before the connection
 * is established». 30с дают сигналу дойти, не обрывая попытку, которая вот-вот
 * завершится.
 */
const SIGNAL_WEBSOCKET_TIMEOUT_MS = 30_000;
/** То же окно на ICE после сигнала. Раньше 30с стояло только в dev. */
const PEER_CONNECTION_TIMEOUT_MS = 30_000;
/**
 * Не открываем следующий сокет в том же тике, в котором SDK абортит предыдущий:
 * второй `room.connect` закрывает ещё не открытый WebSocket.
 */
const RECONNECT_BACKOFF_MS = 2_000;
/**
 * Сколько раз сами зовём `room.connect`, после того как попытка SDK уже упала.
 * Первый вход идёт через `LiveKitRoom` и в этот счётчик не входит.
 */
const MAX_MANUAL_RECONNECTS = 2;

type LiveKitProviderPropsT = {
  children: React.ReactNode;
};

export const LiveKitProvider = ({ children }: LiveKitProviderPropsT) => {
  const { liveKit, onCallError } = useCallsRuntimeConfig();
  const { serverUrl, serverUrlDev, isDevMode, devToken } = liveKit;
  const { room, subscribeVideo, reconnectMedia } = useRoom();
  const navigation = useCallsNavigation();
  const { clearConferenceUiState } = useCallsSession();
  const { audioEnabled, audioDeviceId, videoEnabled, videoDeviceId, connect, token, updateStore } =
    useCallStore();
  const callId = navigation.getCallId();
  const speakerVolume = useUserChoicesStore((s) => s.speakerVolume ?? 1);
  const audioOutputDeviceId = useUserChoicesStore((s) => s.audioOutputDeviceId);
  const audioCaptureOptions = useMemo(
    () => ({
      ...getBaselineAudioCaptureOptions(),
      deviceId: audioDeviceId || undefined,
    }),
    [audioDeviceId],
  );
  // Та же камера, что в превью. Без deviceId LiveKit берёт системную по
  // умолчанию: в лобби картинка есть, а публикация в звонке падает.
  // Разрешение обязано совпасть с videoCaptureDefaults: объект в пропе video
  // подменяет дефолты комнаты целиком, и без 540p группа снова упирается в канал.
  const videoCaptureOptions = useMemo(
    () => ({
      resolution: VideoPresets.h540.resolution,
      deviceId: videoDeviceId || undefined,
    }),
    [videoDeviceId],
  );

  const { isStarted } = useCallStore();
  const lkToken = (isDevMode ? devToken : token) ?? '';
  const url = isDevMode ? serverUrlDev : serverUrl;
  const canConnect = Boolean(lkToken) && Boolean(connect);

  // При ручном connect LiveKitRoom снова применяет пропсы из лобби.
  // Храним фактический mute только на время звонка, без записи в настройки PreJoin.
  const media = useSyncExternalStore(
    reconnectMedia.subscribe,
    reconnectMedia.getSnapshot,
    reconnectMedia.getSnapshot,
  );
  useEffect(() => {
    if (!canConnect) {
      reconnectMedia.reset();
      return;
    }
    return watchLocalMedia(room.localParticipant, reconnectMedia.observe);
  }, [room, canConnect, reconnectMedia]);

  const liveKitConnectOptions = useMemo<RoomConnectOptions>(
    () => ({
      websocketTimeout: SIGNAL_WEBSOCKET_TIMEOUT_MS,
      peerConnectionTimeout: PEER_CONNECTION_TIMEOUT_MS,
    }),
    [],
  );

  // Повторное включение камеры кнопкой идёт через room.options, а не через проп
  // LiveKitRoom: useTrackToggle вызывает setCameraEnabled без своих options.
  useEffect(() => {
    room.options.videoCaptureDefaults = {
      ...room.options.videoCaptureDefaults,
      resolution: room.options.videoCaptureDefaults?.resolution ?? VideoPresets.h540.resolution,
      deviceId: videoDeviceId || undefined,
    };
  }, [room, videoDeviceId]);

  // Устройство вывода — прямо здесь, чтобы не плодить цикл calls.providers ↔ calls.hooks
  useEffect(() => {
    if (!audioOutputDeviceId) return;

    let cancelled = false;
    const apply = async () => {
      try {
        await room.switchActiveDevice('audiooutput', audioOutputDeviceId);
      } catch (error) {
        if (!cancelled) {
          console.warn('Failed to switch audio output device:', error);
        }
      }
    };
    void apply();
    return () => {
      cancelled = true;
    };
  }, [room, audioOutputDeviceId]);

  const finalizeDisconnect = useCallback(() => {
    updateStore('connect', false);
    updateStore('isStarted', false);
    updateStore('mode', 'full');

    const { clearAllRaisedHands } = useCallStore.getState();
    clearAllRaisedHands();
    clearConferenceUiState();

    updateStore('activeBoardId', undefined);
    updateStore('activeMaterialKind', undefined);
    updateStore('activeClassroom', undefined);

    if (navigation.search.call) {
      navigation.clearCallSearchParam();
    }

    console.log('Disconnected from LiveKit room - all interface states cleared');
  }, [clearConferenceUiState, navigation, updateStore]);

  const finalizeRef = useRef(finalizeDisconnect);
  finalizeRef.current = finalizeDisconnect;
  // Токен может обновиться, пока повтор уже стоит в очереди. Новый объект снял бы
  // этот таймер в cleanup и сам бы его не поставил. Параметры читаем в момент connect.
  const sessionRef = useRef({ url, lkToken, liveKitConnectOptions });
  sessionRef.current = { url, lkToken, liveKitConnectOptions };
  const reconnect = useMemo(
    () =>
      createReconnect({
        canRetry: () => {
          const { url: activeUrl, lkToken: activeToken } = sessionRef.current;
          return Boolean(
            activeUrl &&
            activeToken &&
            useCallStore.getState().connect &&
            room.state === 'disconnected',
          );
        },
        connect: () => {
          const {
            url: activeUrl,
            lkToken: activeToken,
            liveKitConnectOptions: options,
          } = sessionRef.current;
          return room.connect(activeUrl, activeToken, options);
        },
        finish: () => finalizeRef.current(),
        graceMs: () => (document.hidden ? HIDDEN_DISCONNECT_GRACE_MS : DISCONNECT_GRACE_MS),
        backoffMs: RECONNECT_BACKOFF_MS,
        maxAttempts: MAX_MANUAL_RECONNECTS,
      }),
    [room],
  );

  useEffect(() => {
    if (!canConnect) reconnect.reset();
    return reconnect.reset;
  }, [reconnect, canConnect]);

  const handleConnect = useCallback(() => {
    reconnect.reset();
    updateStore('connect', true);

    const { activeClassroom } = useCallStore.getState();

    if (activeClassroom && callId && activeClassroom !== callId) {
      updateStore('activeBoardId', undefined);
      updateStore('activeMaterialKind', undefined);
      updateStore('activeClassroom', undefined);
      // Переход в другой звонок в рамках одного SPA-сеанса (без полного disconnect/reload) —
      // сбрасываем UI-состояние предыдущего звонка (в т.ч. чат), чтобы оно не «утекало» в новый.
      clearConferenceUiState();
    }
  }, [callId, clearConferenceUiState, reconnect, updateStore]);

  const handleDisconnect = useCallback(
    (reason?: DisconnectReason) => {
      if (room.state !== 'disconnected') return;
      if (!useCallStore.getState().connect || isTerminalDisconnect(reason)) {
        reconnect.reset();
        finalizeDisconnect();
        return;
      }
      reconnect.schedule();
    },
    [room, reconnect, finalizeDisconnect],
  );

  // useLiveKitRoom включает onError в зависимости эффекта room.connect.
  const reportRef = useRef(onCallError);
  reportRef.current = onCallError;
  const handleError = useCallback(
    (reason: unknown) => {
      const error = reason instanceof Error ? reason : new Error('LiveKit room error');
      try {
        reportRef.current?.(error, 'room', room.state);
      } catch (reportError) {
        console.warn('LiveKit: failed to report room error', reportError);
      }
      console.warn('LiveKit room error:', error);
    },
    [room],
  );

  useEffect(() => {
    if (!token && callId && navigation.pathnameIncludes('/call/')) {
      navigation.navigateToClassroom(callId);
    }
  }, [navigation.pathname, token, callId, navigation]);

  useEffect(() => {
    if (!isStarted || !connect) {
      return;
    }

    // Каждый setSubscribed запускает renegotiation на subscriber-соединении.
    // Публикация с выключенной камерой в подписке не нуждается, а попытка её
    // подписать никогда не приводит к isSubscribed=true — то есть любая повторная
    // логика вокруг неё превращается в бесконечный цикл renegotiation и
    // NegotiationError: negotiation timed out, из которого комнату выбрасывает.
    const isSubscribableVideo = (publication: RemoteTrackPublication) =>
      publication.kind === Track.Kind.Video &&
      (publication.source === Track.Source.Camera ||
        publication.source === Track.Source.ScreenShare) &&
      publication.isEnabled;

    const subscribeOnce = (publication: RemoteTrackPublication) =>
      isSubscribableVideo(publication) && subscribeVideo(publication) === 'sent';

    const restoreVideoSubscriptions = () => {
      if (room.state !== 'connected') {
        return;
      }

      let restoredCount = 0;

      room.remoteParticipants.forEach((participant) => {
        participant.videoTrackPublications.forEach((publication) => {
          if (subscribeOnce(publication)) {
            restoredCount++;
          }
        });
      });

      if (restoredCount > 0) {
        console.log(`Restored ${restoredCount} video subscriptions`);
      }
    };

    // На самохостящемся сервере renegotiation при подписке иногда падает по
    // таймауту (см. комментарий про dynacast/NegotiationError в RoomProvider).
    // Если это происходит в момент публикации трека, publication.isSubscribed
    // так и остаётся false навсегда — раньше ресабскрайб случался только по
    // reconnect/visibilitychange, поэтому демонстрация экрана, включённая
    // посреди уже активного звонка, могла у собеседника не появиться никогда.
    // Подстраховываемся повторными попытками подписки после каждой публикации.
    const pendingTimeouts = new Set<ReturnType<typeof setTimeout>>();
    const retried = new WeakSet<RemoteTrackPublication>();

    const scheduleTimeout = (fn: () => void, delay: number) => {
      const timeoutId = setTimeout(() => {
        pendingTimeouts.delete(timeoutId);
        fn();
      }, delay);
      pendingTimeouts.add(timeoutId);
      return timeoutId;
    };

    // Ровно одна повторная попытка на трек за сессию: если и она не помогла,
    // проблема не в потерянном setSubscribed, и дальнейшие вызовы только копят
    // renegotiation на живом соединении.
    const scheduleSubscriptionRetry = (publication: RemoteTrackPublication) => {
      if (retried.has(publication)) return;
      retried.add(publication);

      scheduleTimeout(() => {
        if (room.state !== 'connected') return;
        const current = Array.from(room.remoteParticipants.values()).some(
          (participant) =>
            participant.videoTrackPublications.get(publication.trackSid) === publication,
        );
        if (!current || !isSubscribableVideo(publication)) return;
        const outcome = subscribeVideo(publication);
        if (outcome === 'sent') {
          console.warn(
            `LiveKit: track ${publication.trackSid} (${publication.source}) is still not subscribed after publish, retrying subscribe once`,
          );
          return;
        }
        if (outcome !== 'wait') return;

        scheduleTimeout(() => {
          if (room.state !== 'connected') return;
          const stillCurrent = Array.from(room.remoteParticipants.values()).some(
            (participant) =>
              participant.videoTrackPublications.get(publication.trackSid) === publication,
          );
          if (!stillCurrent || subscribeVideo(publication, performance.now(), true) !== 'sent')
            return;
          console.warn(
            `LiveKit: track ${publication.trackSid} (${publication.source}) is still not subscribed after publish, retrying subscribe once`,
          );
        }, RETRY_DELAY_MS);
      }, RETRY_DELAY_MS);
    };

    const handleTrackPublished = (publication: RemoteTrackPublication) => {
      if (!isSubscribableVideo(publication)) {
        return;
      }

      scheduleSubscriptionRetry(publication);
    };

    const handleUnmuted = (publication: TrackPublication, participant: Participant) => {
      if (participant.isLocal || publication.kind !== Track.Kind.Video) return;
      const remote = room.remoteParticipants
        .get(participant.identity)
        ?.videoTrackPublications.get(publication.trackSid);
      if (remote === publication) subscribeOnce(remote);
    };

    const handleVisibilityChange = () => {
      if (document.hidden) return;

      if (room.state === 'connected') {
        restoreVideoSubscriptions();
        return;
      }

      if (room.state === 'disconnected' && useCallStore.getState().connect) {
        // Скрытая вкладка могла исчерпать бюджет. Возврат — новая серия попыток,
        // уже запланированное закрытие звонка при этом отменяется.
        reconnect.schedule({ fresh: true });
      }
    };

    const handleReconnecting = () => {
      console.log('LiveKit: Reconnecting...');
    };

    const handleReconnected = () => {
      reconnect.reset();
      console.log('LiveKit: Reconnected successfully');
      restoreVideoSubscriptions();
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    room.on('reconnecting', handleReconnecting);
    room.on('reconnected', handleReconnected);
    room.on('trackPublished', handleTrackPublished);
    room.on('trackUnmuted', handleUnmuted);

    // Не вызываем restore сразу: на локальном LiveKit 1.8.x лишний setSubscribed
    // в момент publish даёт NegotiationError: negotiation timed out и цикл reconnect.
    // CompactCall сам доподписывает видимые треки, когда комната уже connected.
    scheduleTimeout(restoreVideoSubscriptions, 3000);

    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      room.off('reconnecting', handleReconnecting);
      room.off('reconnected', handleReconnected);
      room.off('trackPublished', handleTrackPublished);
      room.off('trackUnmuted', handleUnmuted);
      pendingTimeouts.forEach(clearTimeout);
      pendingTimeouts.clear();
    };
  }, [isStarted, connect, room, reconnect, subscribeVideo]);

  if (!lkToken && isStarted) {
    console.warn('No token available for LiveKit connection');
  }

  return (
    <LiveKitRoom
      room={room}
      token={lkToken}
      serverUrl={url}
      connect={canConnect}
      connectOptions={liveKitConnectOptions}
      onConnected={handleConnect}
      onDisconnected={handleDisconnect}
      onError={handleError}
      audio={(media.audio ?? audioEnabled) ? audioCaptureOptions : false}
      video={(media.video ?? videoEnabled) ? videoCaptureOptions : false}
    >
      {/*
       * Единственный рендерер удалённого аудио на весь звонок.
       * Раньше он монтировался отдельно в full-режиме (VideoGrid) и в compact-режиме
       * (CompactView), поэтому при переключении между режимами и при входе/выходе из PiP
       * скрытые <audio> элементы пересоздавались, а LiveKit заново строил WebAudio-цепочку
       * (GainNode с ramp) — отсюда был слышен резкий скачок громкости/тембра.
       * LiveKitProvider не размонтируется при смене режимов, поэтому звук остаётся стабильным.
       */}
      <RoomAudioRenderer volume={speakerVolume} />
      <KeepVideosPlaying />
      {children}
    </LiveKitRoom>
  );
};
