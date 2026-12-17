import { Track } from 'livekit-client';
import { supportsScreenSharing } from '@livekit/components-core';
import { useTrackToggle } from '@livekit/components-react';
import { Tooltip, TooltipContent, TooltipTrigger } from '@xipkg/tooltip';
import { useCallCommands, useCallShortcutLabel } from '@xipkg/calls-hooks';
import { useTranslation } from 'react-i18next';
import { TrackToggle } from '../shared';

export const ScreenShareButton = ({ className }: { className?: string }) => {
  const { t } = useTranslation('calls');
  const browserSupportsScreenSharing = supportsScreenSharing();

  const { toggle, enabled } = useTrackToggle({
    source: Track.Source.ScreenShare,
    captureOptions: { audio: true, selfBrowserSurface: 'include' },
  });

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
                  if (sharedCommands) void sharedCommands.toggleScreenShare();
                  else
                    void toggle(!enabled).catch((error) =>
                      console.warn('LiveKit: screen share failed', error),
                    );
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
