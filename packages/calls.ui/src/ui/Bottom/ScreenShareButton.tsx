import { Track } from 'livekit-client';
import { supportsScreenSharing } from '@livekit/components-core';
import { useTrackToggle } from '@livekit/components-react';
import { Tooltip, TooltipContent, TooltipTrigger } from '@xipkg/tooltip';
import { useCallCommands, useCallShortcutLabel } from '@xipkg/calls-hooks';
import { useTranslation } from 'react-i18next';
import { useToggleScreenShare } from './useScreenShareNotice';
import { TrackToggle } from '../shared';

export const ScreenShareButton = ({ className }: { className?: string }) => {
  const { t } = useTranslation('calls');
  const browserSupportsScreenSharing = supportsScreenSharing();

  const { enabled } = useTrackToggle({
    source: Track.Source.ScreenShare,
  });

  const toggleShare = useToggleScreenShare();
  const sharedCommands = useCallCommands();
  const shortcut = useCallShortcutLabel('screenShare.toggle');

  return (
    <>
      {browserSupportsScreenSharing && (
        <Tooltip delayDuration={1000}>
          <TooltipTrigger className="bg-transparent" asChild>
            <div>
              <TrackToggle
                className={className}
                source={Track.Source.ScreenShare}
                screenShareEnabled={enabled}
                onChange={() => {
                  void (sharedCommands ? sharedCommands.toggleScreenShare() : toggleShare());
                }}
              />
            </div>
          </TooltipTrigger>
          <TooltipContent side="top" align="center">
            {enabled ? t('bottomBar.stopScreenShare') : t('bottomBar.shareScreen')}
            {shortcut ? ` · ${shortcut}` : ''}
          </TooltipContent>
        </Tooltip>
      )}
    </>
  );
};
