import { useCallStore } from '@xipkg/calls-store';
import { publishRoomData } from './publishRoomData';
import { useEffect, useCallback } from 'react';
import { RoomEvent, RemoteParticipant } from 'livekit-client';
import { useRoom } from '@xipkg/calls-providers';

type DataMessage = {
  type: string;
  payload: unknown;
  timestamp: number;
};

type UseLiveKitDataChannelReturn = {
  sendMessage: (type: string, payload: unknown) => void;
  sendMessageToParticipant: (participantId: string, type: string, payload: unknown) => void;
};

export const useLiveKitDataChannel = (): UseLiveKitDataChannelReturn => {
  const { room } = useRoom();

  const sendMessage = useCallback(
    (type: string, payload: unknown) => {
      if (useCallStore.getState().connect) void publishRoomData(room, type, payload);
    },
    [room],
  );

  const sendMessageToParticipant = useCallback(
    (participantId: string, type: string, payload: unknown) => {
      if (!participantId || typeof participantId !== 'string' || !useCallStore.getState().connect)
        return;
      void publishRoomData(room, type, payload, participantId);
    },
    [room],
  );

  return {
    sendMessage,
    sendMessageToParticipant,
  };
};

export const useLiveKitDataChannelListener = (
  onMessage: (message: DataMessage, participant?: RemoteParticipant) => void,
) => {
  const { room } = useRoom();

  useEffect(() => {
    if (!room) return;

    const handleDataReceived = (payload: Uint8Array, participant?: RemoteParticipant) => {
      try {
        // Проверяем размер payload
        if (payload.length === 0) {
          console.warn('⚠️ Received empty data message');
          return;
        }

        if (payload.length > 16384) {
          console.error('❌ Received data message too large:', payload.length, 'bytes');
          return;
        }

        // Декодируем данные
        const messageString = new TextDecoder().decode(payload);

        // Валидируем JSON
        let message: DataMessage;
        try {
          message = JSON.parse(messageString);
        } catch (parseError) {
          console.error('❌ Failed to parse JSON from data message:', parseError);
          return;
        }

        // Валидируем структуру сообщения
        if (!message || typeof message !== 'object') {
          console.error('❌ Invalid message structure:', message);
          return;
        }

        if (!message.type || typeof message.type !== 'string') {
          console.error('❌ Invalid message type:', message.type);
          return;
        }

        if (typeof message.timestamp !== 'number') {
          console.error('❌ Invalid message timestamp:', message.timestamp);
          return;
        }

        console.log('📥 Data message received:', message, 'from:', participant?.identity);
        onMessage(message, participant);
      } catch (error) {
        console.error('❌ Failed to process data message:', error);
        // Не выбрасываем ошибку, чтобы не нарушить соединение
      }
    };

    room.on(RoomEvent.DataReceived, handleDataReceived);

    return () => {
      room.off(RoomEvent.DataReceived, handleDataReceived);
    };
  }, [room, onMessage]);
};
