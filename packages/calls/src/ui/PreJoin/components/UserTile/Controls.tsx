import { LocalAudioTrack, LocalVideoTrack, Track } from 'livekit-client';
import { useMemo } from 'react';

import { DevicesBar } from '@xipkg/calls-ui';
import { usePersistentUserChoices } from '@xipkg/calls-hooks';

type ControlsProps = {
  audioTrack?: LocalAudioTrack;
  videoTrack?: LocalVideoTrack;
};

export const Controls = ({ audioTrack, videoTrack }: ControlsProps) => {
  const {
    userChoices: { audioEnabled, videoEnabled },
    saveAudioInputEnabled,
    saveVideoInputEnabled,
  } = usePersistentUserChoices();

  // Владельцем треков остаётся PreJoin. Выключение освобождает устройство.
  const microTrackToggle = useMemo(
    () => ({
      showIcon: true,
      source: Track.Source.Microphone,
      onChange: saveAudioInputEnabled,
    }),
    [saveAudioInputEnabled],
  );

  const videoTrackToggle = useMemo(
    () => ({
      showIcon: true,
      source: Track.Source.Camera,
      onChange: saveVideoInputEnabled,
    }),
    [saveVideoInputEnabled],
  );

  return (
    <div className="bg-background-surface border-border-default flex h-[48px] w-[92px] items-center justify-center gap-1 rounded-[16px] border">
      <DevicesBar
        microTrack={audioTrack}
        microEnabled={audioEnabled}
        microTrackToggle={microTrackToggle}
        videoTrack={videoTrack}
        videoEnabled={videoEnabled}
        videoTrackToggle={videoTrackToggle}
      />
    </div>
  );
};
