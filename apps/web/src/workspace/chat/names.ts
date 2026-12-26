import type { Directory, Message, Room } from './api';

export const personName = (id: string, directory: Directory | null): string =>
  directory?.people.find((p) => p.id === id)?.name ?? 'Someone';

export const roomName = (room: Room, directory: Directory | null): string => {
  if (room.title) return room.title;
  const others = room.members.filter((m) => m !== directory?.me);
  return others.map((m) => personName(m, directory)).join(', ') || 'Just you';
};

export const callText = (message: Message): string => {
  const call = JSON.parse(message.text) as {
    video: boolean;
    answered: boolean;
    declined: boolean;
    seconds: number;
  };
  const what = call.video ? 'Video call' : 'Voice call';
  if (call.declined) return `${what} declined`;
  if (!call.answered) return `Missed ${what.toLowerCase()}`;
  const minutes = Math.floor(call.seconds / 60);
  return `${what}, ${minutes}:${String(call.seconds % 60).padStart(2, '0')}`;
};

export const preview = (message: Message | null): string => {
  if (!message) return '';
  if (message.kind === 'text') return message.text;
  if (message.kind === 'call') return callText(message);
  return message.file?.name ?? 'File';
};

export const fileSize = (bytes: number): string =>
  bytes >= 1024 * 1024
    ? `${(bytes / 1024 / 1024).toFixed(1)} MB`
    : `${Math.max(1, Math.round(bytes / 1024))} KB`;
