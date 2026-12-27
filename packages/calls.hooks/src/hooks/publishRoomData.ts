import type { Room } from 'livekit-client';

export async function publishRoomData(
  room: Room,
  type: string,
  payload: unknown,
  destination?: string,
): Promise<boolean> {
  if (room?.state !== 'connected' || !room.localParticipant) return false;
  if (destination !== undefined && !room.remoteParticipants.has(destination)) return false;
  try {
    const bytes = new TextEncoder().encode(
      JSON.stringify({ type, payload, timestamp: Date.now() }),
    );
    if (bytes.length > 16384) {
      console.error('LiveKit: data message too large', bytes.length);
      return false;
    }
    // Транспорт может закрыться, пока SDK устанавливает соединение для отправки.
    await room.localParticipant.publishData(bytes, {
      reliable: true,
      ...(destination !== undefined && { destinationIdentities: [destination] }),
    });
    return true;
  } catch (error) {
    if (room.state === 'connected') console.error('LiveKit: data message failed', type, error);
    return false;
  }
}
