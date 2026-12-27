import { RoomEvent, type RemoteParticipant, type Room } from 'livekit-client';

export function syncBoardOnJoin(room: Room, send: (participant: RemoteParticipant) => void) {
  const timers = new Map<RemoteParticipant, ReturnType<typeof setTimeout>>();
  const cancel = () => {
    timers.forEach((timer) => clearTimeout(timer));
    timers.clear();
  };
  const schedule = (participant: RemoteParticipant, delay: number) => {
    clearTimeout(timers.get(participant));
    timers.set(
      participant,
      setTimeout(() => {
        timers.delete(participant);
        if (room.remoteParticipants.get(participant.identity) !== participant) return;
        send(participant);
      }, delay),
    );
  };
  const onJoin = (participant: RemoteParticipant) => schedule(participant, 1500);
  const onState = (state: string) => {
    cancel();
    if (state === 'connected')
      room.remoteParticipants.forEach((participant) => schedule(participant, 500));
  };
  onState(room.state);
  room.on(RoomEvent.ParticipantConnected, onJoin);
  room.on(RoomEvent.ConnectionStateChanged, onState);
  return () => {
    cancel();
    room.off(RoomEvent.ParticipantConnected, onJoin);
    room.off(RoomEvent.ConnectionStateChanged, onState);
  };
}

export function requestBoardOnConnect(room: Room, requestState: () => void) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const handleConnectionStateChanged = (state: string) => {
    clearTimeout(timer);
    if (state === 'connected') timer = setTimeout(requestState, 2000);
  };
  handleConnectionStateChanged(room.state);
  room.on(RoomEvent.ConnectionStateChanged, handleConnectionStateChanged);

  return () => {
    clearTimeout(timer);
    room.off(RoomEvent.ConnectionStateChanged, handleConnectionStateChanged);
  };
}
