import { useDisconnectButton } from '@livekit/components-react';
import { Endcall } from '@xipkg/icons';
import { useCallStore } from '@xipkg/calls-store';
import { Button } from '@xipkg/button';
import { cn } from '@xipkg/utils';
import { takeLessonRecordingOnLeave } from './lessonRecordingSession';

export const DisconnectButton = ({ className, id }: { className?: string; id?: string }) => {
  const { buttonProps } = useDisconnectButton({});

  const updateStore = useCallStore((state) => state.updateStore);

  const handleDisconnect = () => {
    const leave = () => {
      buttonProps.onClick?.();
      updateStore('isStarted', false);
      updateStore('connect', false);
    };
    // Диалог сохранения открывается в этом клике. Без записи уходим синхронно, как раньше.
    const saving = takeLessonRecordingOnLeave();
    if (!saving) {
      leave();
      return;
    }
    void saving.finally(leave);
  };

  return (
    <Button
      id={id}
      variant="none"
      type="button"
      disabled={buttonProps.disabled}
      onClick={handleDisconnect}
      className={cn(
        'bg-background-surface hover:bg-status-error-background flex h-10 w-10 flex-row items-center justify-center rounded-[16px] p-0',
        className,
      )}
      data-umami-event="call-disconnect"
    >
      <Endcall className="fill-icon-danger" />
    </Button>
  );
};
