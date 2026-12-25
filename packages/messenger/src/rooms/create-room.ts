import { type ICreateRoomOpts, Preset, Visibility } from 'matrix-js-sdk';
import type { Conversation } from '../contract.js';

export const ROOM_KIND = 'my.dayflow.room_kind';

/** The policy module refuses any other form (`structure.create_request`). */
const newRoom = (kind: Conversation['kind'], userIds: readonly string[]): ICreateRoomOpts => ({
  preset: Preset.PrivateChat,
  visibility: Visibility.Private,
  is_direct: kind === 'direct',
  invite: [...userIds],
  creation_content: { [ROOM_KIND]: kind },
  initial_state: [
    { type: 'm.room.guest_access', state_key: '', content: { guest_access: 'forbidden' } },
    { type: 'm.room.encryption', state_key: '', content: { algorithm: 'm.megolm.v1.aes-sha2' } },
    { type: 'm.room.history_visibility', state_key: '', content: { history_visibility: 'joined' } },
  ],
});
export const directRoom = (userId: string): ICreateRoomOpts => newRoom('direct', [userId]);
export const groupRoom = (userIds: readonly string[]): ICreateRoomOpts => newRoom('group', userIds);
