export type CallsLiveKitConfigT = {
  serverUrl: string;
  serverUrlDev: string;
  isDevMode: boolean;
  devToken?: string;
};

export type CallsNoiseCancellationConfigT = {
  featureEnabled: boolean;
  allowKrisp: boolean;
};

export type CallCommandId =
  | 'microphone.toggle'
  | 'camera.toggle'
  | 'screenShare.toggle'
  | 'hand.toggle'
  | 'chat.toggle'
  | 'layout.toggle'
  | 'leave'
  | 'microphone.pushToTalk';

export type CallCommandHandlers = {
  microphoneStarting?: boolean;
  cameraStarting?: boolean;
  toggleMicrophone: (enabled?: boolean) => void | Promise<unknown>;
  toggleCamera: (enabled?: boolean) => void | Promise<unknown>;
  toggleScreenShare: () => void | Promise<unknown>;
  toggleHand: () => void | Promise<unknown>;
  toggleChat: () => void;
  toggleLayout: () => void;
  leave: () => void;
  isAvailable: (commandId: CallCommandId) => boolean;
};

/** Внешний контроллер. Библиотека его не создаёт и не импортирует приложение. */
export type CallShortcutHost = {
  instanceId: string;
  contractVersion: 1;
  claim(): void;
  register(handlers: CallCommandHandlers): () => void;
  label(commandId: CallCommandId): string;
  subscribe(listener: () => void): () => void;
};

export type CallsRuntimeConfigT = {
  liveKit: CallsLiveKitConfigT;
  noiseCancellation: CallsNoiseCancellationConfigT;
  shortcuts?: CallShortcutHost;
  onCallError?: (error: Error, operation: string, state: string) => void;
};

export const defaultCallsRuntimeConfig: CallsRuntimeConfigT = {
  liveKit: {
    serverUrl: '',
    serverUrlDev: 'ws://127.0.0.1:7880',
    isDevMode: false,
  },
  noiseCancellation: {
    featureEnabled: false,
    allowKrisp: true,
  },
};
