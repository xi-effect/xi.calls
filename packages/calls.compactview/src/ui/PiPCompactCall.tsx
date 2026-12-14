import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  useLocalParticipant,
  usePersistentUserChoices,
  useTrackToggle,
} from '@livekit/components-react';
import { Track, LocalAudioTrack, LocalVideoTrack, RemoteAudioTrack } from 'livekit-client';
import { Account, SoundTwo, Users } from '@xipkg/icons';
import { Button } from '@xipkg/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@xipkg/tooltip';
import { cn } from '@xipkg/utils';
import { useCallStore, type CompactViewModeT } from '@xipkg/calls-store';
import { useClassroomPins, useCallCommands, useDeviceMenuGroups } from '@xipkg/calls-hooks';
import { useTranslation } from 'react-i18next';
import { useCompactNavigation } from '../hooks/useCompactNavigation';
import {
  ParticipantTile,
  DevicesBar,
  DisconnectButton,
  LessonRecordButton,
  ScreenShareButton,
} from '@xipkg/calls-ui';
import { RaiseHandButton } from '@xipkg/calls-risehand';
import { Chat, ChatButton, useChatStore } from '@xipkg/calls-chat';
import { CompactNavigationControls } from './CompactNavigationControls';
import { CompactMultiViewControls } from './CompactMultiViewControls';
import { CompactCallCollapsedBar } from './CompactCallCollapsedBar';
import {
  COMPACT_AUDIO_BAR_HEIGHT_PX,
  PIP_BAR_HEIGHT_PX,
  PIP_TILE_HEIGHT_16_9_PX,
  TILE_GAP_PX,
  getNextCompactViewMode,
  getPipRequiredHeightForTiles,
  getPipWindowHeight,
  getPipWindowHeightWithChat,
  PIP_DOCUMENT_WINDOW_FRAME_PX,
} from '../constants';

type PiPCompactCallPropsT = {
  pipWindow: Window;
  resizePiPTo?: (height: number) => void;
};

export function PiPCompactCall({ pipWindow, resizePiPTo }: PiPCompactCallPropsT) {
  const { t } = useTranslation('calls');
  const compactViewMode = useCallStore((s) => s.compactViewMode);
  const isChatOpen = useChatStore((s) => s.isChatOpen);
  const updateStore = useCallStore((s) => s.updateStore);
  const setViewMode = useCallback(
    (mode: CompactViewModeT) => updateStore('compactViewMode', mode),
    [updateStore],
  );
  const nextViewMode = getNextCompactViewMode(compactViewMode);
  const viewModeToggleMeta = {
    expanded: { Icon: Users, label: t('compactView.mode.expanded') },
    audio: { Icon: SoundTwo, label: t('compactView.mode.audio') },
    basic: { Icon: Account, label: t('compactView.mode.basic') },
  }[nextViewMode];
  const ViewModeIcon = viewModeToggleMeta.Icon;
  const [multiScrollIndex, setMultiScrollIndex] = useState(0);
  const [pipSize, setPipSize] = useState({
    width: pipWindow.innerWidth,
    height: pipWindow.innerHeight,
  });

  const { saveAudioInputEnabled, saveVideoInputEnabled } = usePersistentUserChoices();
  const { isMicrophoneEnabled, isCameraEnabled, microphoneTrack, cameraTrack } =
    useLocalParticipant();

  const microphoneToggle = useTrackToggle({
    source: Track.Source.Microphone,
    onChange: (enabled: boolean, isUserInitiated: boolean) => {
      if (isUserInitiated) saveAudioInputEnabled(enabled);
    },
  });
  const cameraToggle = useTrackToggle({
    source: Track.Source.Camera,
    onChange: (enabled: boolean, isUserInitiated: boolean) => {
      if (isUserInitiated) saveVideoInputEnabled(enabled);
    },
  });
  const sharedCommands = useCallCommands();

  const handleMicrophoneToggle = useCallback(
    (enabled: boolean) => {
      if (sharedCommands) return sharedCommands.toggleMicrophone(enabled);
      return microphoneToggle.toggle(enabled);
    },
    [microphoneToggle, sharedCommands],
  );
  const handleCameraToggle = useCallback(
    (enabled: boolean) => {
      if (sharedCommands) return sharedCommands.toggleCamera(enabled);
      return cameraToggle.toggle(enabled);
    },
    [cameraToggle, sharedCommands],
  );

  const { microphoneGroups, cameraGroups } = useDeviceMenuGroups();

  const {
    currentParticipant,
    participants,
    currentIndex,
    totalParticipants,
    canGoNext,
    canGoPrev,
    goToNext,
    goToPrev,
  } = useCompactNavigation();

  // Размер окна PiP:
  useEffect(() => {
    const updateSize = () => {
      const { innerWidth, innerHeight, document: pipDoc } = pipWindow;
      setPipSize({ width: innerWidth, height: innerHeight });
      pipDoc.documentElement.style.height = `${innerHeight}px`;
      pipDoc.body.style.height = `${innerHeight}px`;
    };
    updateSize();
    pipWindow.addEventListener('resize', updateSize);
    return () => pipWindow.removeEventListener('resize', updateSize);
  }, [pipWindow]);

  // Сколько полных плиток (16:9) помещается при текущей высоте окна.
  // Плитка добавляется, только когда есть полное место; убирается сразу, как перестаёт влезать.
  // При открытом чате окно выше — не раздуваем expanded под чатом.
  const tilesCountBeforeChatRef = useRef(1);
  const multiVisibleCount = useMemo(() => {
    if (isChatOpen) return tilesCountBeforeChatRef.current;

    let n = 1;
    while (n < totalParticipants && getPipRequiredHeightForTiles(n + 1) <= pipSize.height) {
      n++;
    }
    tilesCountBeforeChatRef.current = n;
    return n;
  }, [pipSize.height, totalParticipants, isChatOpen]);

  const pipWindowHeight = useMemo(() => {
    const tileCount = compactViewMode === 'expanded' ? multiVisibleCount : 1;
    return isChatOpen
      ? getPipWindowHeightWithChat(compactViewMode, tileCount)
      : getPipWindowHeight(compactViewMode, tileCount);
  }, [compactViewMode, multiVisibleCount, isChatOpen]);

  const pipContentHeight = pipWindowHeight - PIP_DOCUMENT_WINDOW_FRAME_PX;

  useLayoutEffect(() => {
    resizePiPTo?.(pipWindowHeight);
  }, [resizePiPTo, pipWindowHeight]);

  useEffect(() => {
    if (pipSize.height + 2 < pipContentHeight) {
      resizePiPTo?.(pipWindowHeight);
    }
  }, [resizePiPTo, pipWindowHeight, pipContentHeight, pipSize.height]);

  const multiVisibleParticipants = useMemo(
    () => participants.slice(multiScrollIndex, multiScrollIndex + multiVisibleCount),
    [participants, multiScrollIndex, multiVisibleCount],
  );
  const multiCanPrev = multiScrollIndex > 0;
  const multiCanNext = multiScrollIndex + multiVisibleCount < totalParticipants;

  const currentAudioTrack = currentParticipant?.participant?.getTrackPublication(
    Track.Source.Microphone,
  )?.track as LocalAudioTrack | RemoteAudioTrack | undefined;

  useEffect(() => {
    if (multiScrollIndex + multiVisibleCount > totalParticipants && totalParticipants > 0) {
      setMultiScrollIndex(Math.max(0, totalParticipants - multiVisibleCount));
    }
  }, [totalParticipants, multiVisibleCount, multiScrollIndex]);

  const { pins } = useClassroomPins();

  useEffect(() => {
    if (pins.length > 0) {
      setMultiScrollIndex(0);
    }
  }, [pins.map((pin) => `${pin.userId}:${pin.source}`).join(',')]);

  const emptyState = (
    <div className="bg-background-subtle text-text-primary flex h-full w-full items-center justify-center rounded-2xl">
      <span className="text-sm">{t('compactView.noParticipants')}</span>
    </div>
  );

  const barCn = cn(
    'bg-background-surface border-border-default flex items-center justify-center rounded-2xl border p-0.5',
  );

  const showAudioBar = compactViewMode === 'audio';
  const showSingleParticipant = compactViewMode === 'basic';
  /** В мульти чат заменяет плитки; в basic/audio плитка/полоса остаются. */
  const showMultiTiles = compactViewMode === 'expanded' && !isChatOpen;

  const gridTemplateRows = [
    showAudioBar ? `${COMPACT_AUDIO_BAR_HEIGHT_PX}px` : null,
    showSingleParticipant ? 'auto' : null,
    showMultiTiles ? 'minmax(0, 1fr)' : null,
    isChatOpen ? 'minmax(0, 1fr)' : null,
    `${PIP_BAR_HEIGHT_PX}px`,
  ]
    .filter(Boolean)
    .join(' ');

  const singleParticipantTile = currentParticipant ? (
    <>
      <ParticipantTile
        trackRef={currentParticipant}
        participant={currentParticipant.participant}
        className="h-full w-full"
      />
      {totalParticipants > 1 && (
        <CompactNavigationControls
          canPrev={canGoPrev}
          canNext={canGoNext}
          onPrev={goToPrev}
          onNext={goToNext}
          currentIndex={currentIndex}
          totalParticipants={totalParticipants}
        />
      )}
    </>
  ) : (
    emptyState
  );

  return (
    <div
      className="compact-call-container bg-background-page grid min-h-0 gap-1 overflow-hidden p-1"
      style={{ height: pipSize.height, gridTemplateRows }}
    >
      {showAudioBar && (
        <CompactCallCollapsedBar
          participant={currentParticipant?.participant ?? null}
          audioTrack={currentAudioTrack ?? null}
          onExpand={() => setViewMode('basic')}
          className="h-full min-h-0 w-full shadow-none"
        />
      )}

      {showSingleParticipant && (
        <div className="group relative aspect-video w-full overflow-hidden rounded-2xl">
          {singleParticipantTile}
        </div>
      )}

      {showMultiTiles && (
        <div className="group relative min-h-0 overflow-hidden rounded-2xl">
          <div
            className="relative flex h-full flex-col justify-start overflow-hidden rounded-2xl p-0.5"
            style={{ gap: TILE_GAP_PX }}
          >
            {multiVisibleParticipants.length === 0
              ? emptyState
              : multiVisibleParticipants.map((trackRef) => (
                  <div
                    key={`${trackRef.participant.identity}-${trackRef.source}`}
                    className="aspect-video w-full shrink-0 overflow-hidden rounded-xl"
                    style={{ minHeight: PIP_TILE_HEIGHT_16_9_PX }}
                  >
                    <ParticipantTile
                      trackRef={trackRef}
                      participant={trackRef.participant}
                      className="h-full w-full [&_video]:object-cover"
                    />
                  </div>
                ))}
            <CompactMultiViewControls
              canPrev={multiCanPrev}
              canNext={multiCanNext}
              onPrev={() => setMultiScrollIndex((i) => Math.max(0, i - 1))}
              onNext={() =>
                setMultiScrollIndex((i) => Math.min(totalParticipants - multiVisibleCount, i + 1))
              }
            />
          </div>
        </div>
      )}

      {isChatOpen && (
        <div className="flex min-h-0 flex-col overflow-hidden">
          <Chat embedded />
        </div>
      )}

      <div className="flex h-12 shrink-0 items-center gap-0.5">
        <div className={barCn}>
          <DevicesBar
            className="h-[28px] w-[28px]"
            microTrack={microphoneTrack?.track as LocalAudioTrack}
            microEnabled={isMicrophoneEnabled}
            microTrackToggle={{
              showIcon: true,
              source: Track.Source.Microphone,
              onChange: handleMicrophoneToggle,
              deviceGroups: microphoneGroups,
            }}
            videoTrack={cameraTrack?.track as unknown as LocalVideoTrack}
            videoEnabled={isCameraEnabled}
            videoTrackToggle={{
              showIcon: true,
              source: Track.Source.Camera,
              onChange: handleCameraToggle,
              deviceGroups: cameraGroups,
            }}
          />
        </div>

        <div className={barCn}>
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                size="icon"
                variant="none"
                onClick={() => setViewMode(getNextCompactViewMode(compactViewMode))}
                className="hover:bg-background-page text-text-primary h-[28px] w-[28px] rounded-xl p-0"
                aria-label={viewModeToggleMeta.label}
              >
                <ViewModeIcon className="h-6 w-6" />
              </Button>
            </TooltipTrigger>
            <TooltipContent>{viewModeToggleMeta.label}</TooltipContent>
          </Tooltip>
        </div>

        <div className={cn(barCn, 'ml-auto')}>
          <LessonRecordButton className="h-[28px] w-[28px]" />
          <ScreenShareButton className="h-[28px] w-[28px]" />
          <ChatButton className="h-[28px] w-[28px] min-w-[28px] rounded-xl" />
          <RaiseHandButton className="h-[28px] w-[28px]" />
        </div>

        <div className={barCn}>
          <DisconnectButton className="h-[28px] w-[28px] rounded-xl" />
        </div>
      </div>
    </div>
  );
}
