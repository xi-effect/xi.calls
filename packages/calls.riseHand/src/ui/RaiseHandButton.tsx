import { Button } from '@xipkg/button';
import { Hand } from '@xipkg/icons';
import { cn } from '@xipkg/utils';
import { useCallCommands, useCallShortcutLabel } from '@xipkg/calls-hooks';
import { useRaisedHands } from '../hooks';

export const RaiseHandButton = ({ className }: { className?: string }) => {
  const { toggleHand, isHandRaised, isPending } = useRaisedHands();
  const sharedCommands = useCallCommands();
  const shortcut = useCallShortcutLabel('hand.toggle');

  return (
    <Button
      size="icon"
      variant="none"
      onClick={() => (sharedCommands ? void sharedCommands.toggleHand() : toggleHand())}
      className={cn(
        'bg-background-surface hover:bg-background-page text-text-primary relative m-0 rounded-xl p-0',
        !className && 'h-10 w-10',
        isHandRaised && 'text-text-link',
        className,
      )}
      title={shortcut || undefined}
      data-umami-event="call-raise-hand"
      data-umami-event-state={isHandRaised ? 'lower' : 'raise'}
      disabled={isPending}
    >
      <Hand className={cn('h-6 w-6', isHandRaised ? 'fill-icon-brand' : 'fill-icon-primary')} />
    </Button>
  );
};
