import { Button } from '@xipkg/button';
import { Chat } from '@xipkg/icons';
import { cn } from '@xipkg/utils';
import { useCallCommands, useCallShortcutLabel } from '@xipkg/calls-hooks';
import { useChat } from '../hooks/useChat';
import { useChatStore } from '../store/chatStore';

type ChatButtonProps = {
  /** Дополнительные классы (например, для компактной панели: h-8 w-8 rounded-xl) */
  className?: string;
};

export const ChatButton = ({ className }: ChatButtonProps) => {
  const { toggleChat } = useChat();
  const { isChatOpen, unreadMessagesCount } = useChatStore();
  const sharedCommands = useCallCommands();
  const shortcut = useCallShortcutLabel('chat.toggle');

  return (
    <Button
      size="icon"
      variant="none"
      onClick={() => (sharedCommands ? sharedCommands.toggleChat() : toggleChat())}
      className={cn(
        'bg-background-surface hover:bg-background-page text-text-primary relative m-0 rounded-xl p-0',
        !className && 'h-10 w-10 min-w-10',
        isChatOpen && 'text-text-link',
        className,
      )}
      title={shortcut || undefined}
      data-umami-event="call-toggle-chat"
      data-umami-event-state={isChatOpen ? 'close' : 'open'}
    >
      <Chat className={cn('h-6 w-6', isChatOpen ? 'fill-icon-brand' : 'fill-icon-primary')} />
      {unreadMessagesCount > 0 && (
        <div className="bg-action-primary-background-default text-action-primary-text absolute -top-1 -right-1 flex h-5 min-w-5 items-center justify-center rounded-full px-1 text-xs font-medium">
          {unreadMessagesCount > 99 ? '99+' : unreadMessagesCount}
        </div>
      )}
    </Button>
  );
};
