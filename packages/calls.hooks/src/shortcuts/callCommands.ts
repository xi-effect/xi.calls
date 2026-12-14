import {
  createContext,
  createElement,
  useContext,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import {
  useMaybeCallsRuntimeConfig,
  type CallCommandHandlers,
  type CallCommandId,
  type CallShortcutHost,
} from '@xipkg/calls-providers';

export type { CallCommandHandlers, CallCommandId, CallShortcutHost };

const CallCommandsContext = createContext<CallCommandHandlers | null>(null);

export function CallCommandsContextProvider({
  value,
  children,
}: {
  value: CallCommandHandlers;
  children: ReactNode;
}) {
  return createElement(CallCommandsContext.Provider, { value }, children);
}

export function useCallCommands(): CallCommandHandlers | null {
  return useContext(CallCommandsContext);
}

export function useCallShortcutLabel(commandId: CallCommandId): string {
  const host = useMaybeCallsRuntimeConfig()?.shortcuts ?? null;
  return useSyncExternalStore(
    (listener) => host?.subscribe(listener) ?? (() => undefined),
    () => host?.label(commandId) ?? '',
    () => '',
  );
}
