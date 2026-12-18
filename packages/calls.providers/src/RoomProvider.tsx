import { useCallStore } from '@xipkg/calls-store';
import { useMaybeCallsRuntimeConfig } from './CallsRuntimeConfigProvider';
import { createRoomMedia } from './mediaCommand';
import { createReconnectMedia } from './reconnect';
import { createSubscriptionRetry, RETRY_DELAY_MS } from './videoSubscription';
import { createContext, useContext, ReactNode, useMemo, useRef } from 'react';
import { Room, RoomOptions, ConnectionQuality, Track, VideoPresets } from 'livekit-client';
import { getBaselineAudioCaptureOptions } from '@xipkg/calls-config';

type RoomContextTypeT = {
  room: Room;
  media: ReturnType<typeof createRoomMedia>;
  reconnectMedia: ReturnType<typeof createReconnectMedia>;
  subscribeVideo: ReturnType<typeof createSubscriptionRetry>;
};

const RoomContext = createContext<RoomContextTypeT | null>(null);

export const useRoom = () => {
  const context = useContext(RoomContext);
  if (!context) {
    throw new Error('useRoom must be used within a RoomProvider');
  }
  return context;
};

type RoomProviderProps = {
  children: ReactNode;
};

// Определяем, является ли устройство мобильным
const isMobileDevice = () => {
  return /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent);
};

export const RoomProvider = ({ children }: RoomProviderProps) => {
  const report = useMaybeCallsRuntimeConfig()?.onCallError;
  const reportRef = useRef(report);
  reportRef.current = report;

  // Создаем комнату только один раз при монтировании компонента
  // с настройками для устойчивого соединения
  const context = useMemo(() => {
    const roomOptions: RoomOptions = {
      // При окончательном разрыве освобождаем устройства до нового connect.
      // При republishAllTracks сам SDK явно передаёт stopOnUnpublish=false.
      stopLocalTrackOnUnpublish: true,
      // AdaptiveStream нельзя включать «чтобы видео жило в фоне»: он глушит
      // удалённый поток, когда <video> не виден или нулевого размера (compact,
      // свёрнутая вкладка). Фон/расфокус и локальную камеру на iPad держит
      // KeepVideosPlaying — без adaptiveStream.
      adaptiveStream: false,
      // Dynacast вызывает частые renegotiation при смене подписок — на локальном сервере
      // это часто приводит к NegotiationError: negotiation timed out
      dynacast: false,
      disconnectOnPageLeave: false,
      audioCaptureDefaults: getBaselineAudioCaptureOptions(),
      // Раз adaptiveStream выключен, подписчик всегда берёт верхний simulcast-слой,
      // независимо от размера плитки. На 720p это ~1.7 Мбит/с на каждого участника:
      // группа из 4 человек упирается в домашний канал и рвёт соединение. 540p
      // держит вдвое меньший поток при том же субъективном качестве в сетке.
      videoCaptureDefaults: {
        resolution: VideoPresets.h540.resolution,
      },
      publishDefaults: {
        simulcast: true,
        videoEncoding: VideoPresets.h540.encoding,
        videoSimulcastLayers: [VideoPresets.h180, VideoPresets.h360],
      },
    };

    const newRoom = new Room(roomOptions);

    // Обработка событий переподключения
    newRoom.on('reconnecting', () => {
      console.log('LiveKit: Attempting to reconnect...');
    });

    let retry = createSubscriptionRetry(RETRY_DELAY_MS);
    newRoom.on('reconnected', () => {
      retry = createSubscriptionRetry(RETRY_DELAY_MS);
      console.log('LiveKit: Successfully reconnected');
    });

    // Улучшенный мониторинг качества соединения
    let lastQuality: ConnectionQuality | null = null;
    newRoom.on('connectionQualityChanged', (quality: ConnectionQuality) => {
      if (quality !== lastQuality) {
        lastQuality = quality;

        if (quality === 'poor' || quality === 'unknown') {
          console.warn('LiveKit: Connection quality degraded:', quality);
          // Можно добавить уведомление пользователю через toast
        } else if (quality === 'excellent' && lastQuality === 'poor') {
          console.log('LiveKit: Connection quality improved');
        }
      }
    });

    // Обработка ошибок соединения
    newRoom.on('connectionStateChanged', (state) => {
      console.log('LiveKit: Connection state changed:', state);
    });

    // Обработка публикации треков
    newRoom.on('trackPublished', (publication, participant) => {
      if (publication.kind === Track.Kind.Video) {
        console.log('LiveKit: Video track published by', participant.identity);
      }
    });

    // Оптимизация для мобильных устройств
    if (isMobileDevice()) {
      // На мобильных устройствах можно дополнительно оптимизировать
      console.log('LiveKit: Mobile device detected - applying optimizations');
    }

    // Панель, PiP и восстановление комнаты используют одну паузу для одной публикации.
    const subscribeVideo: RoomContextTypeT['subscribeVideo'] = (...args) =>
      newRoom.state === 'connected' ? retry(...args) : 'skip';
    const reconnectMedia = createReconnectMedia();
    const media = createRoomMedia(
      newRoom,
      reconnectMedia,
      () => Boolean(useCallStore.getState().connect),
      (error, operation) => {
        if (reportRef.current) reportRef.current(error, operation, newRoom.state);
        else console.error('LiveKit', operation, error);
      },
    );
    newRoom.on('reconnecting', media.interrupt);
    newRoom.on('signalReconnecting', media.interrupt);
    newRoom.on('reconnected', media.resume);
    newRoom.on('disconnected', media.disconnect);
    return { room: newRoom, subscribeVideo, reconnectMedia, media };
  }, []);

  return <RoomContext.Provider value={context}>{children}</RoomContext.Provider>;
};
