import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { screenShareFailure, useRoom } from '@xipkg/calls-providers';

export function useScreenShareNotice() {
  const { t } = useTranslation('calls');
  return useCallback(
    (error: unknown, stopping: boolean) => {
      const reason = stopping ? 'stop' : screenShareFailure(error);
      const options = { id: 'calls-screen-share' };
      if (reason === 'cancelled') return;
      if (reason === 'interrupted') {
        toast.info(t('bottomBar.shareInterrupted'), options);
        return;
      }
      if (reason === 'declined') {
        toast.info(t('bottomBar.shareDeclined'), options);
        return;
      }
      const key =
        reason === 'blocked'
          ? 'shareBlocked'
          : reason === 'stop'
            ? 'shareStopFailed'
            : 'shareFailed';
      toast.error(t(`bottomBar.${key}`), options);
    },
    [t],
  );
}

export function useToggleScreenShare() {
  const { media } = useRoom();
  const showShareNotice = useScreenShareNotice();
  return useCallback(async () => {
    const stopping = media.screen.isEnabled();
    const result = await media.screen.toggle();
    if (result && typeof result === 'object') showShareNotice(result.error, stopping);
    return result;
  }, [media, showShareNotice]);
}
