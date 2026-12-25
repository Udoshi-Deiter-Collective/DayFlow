import { type ICreateRoomOpts, Preset, Visibility } from 'matrix-js-sdk';

export const ROOM_KIND = 'my.dayflow.room_kind';

/** The policy module refuses any other form (`structure.create_request`). */
export const directRoom = (userId: string): ICreateRoomOpts => ({
  preset: Preset.PrivateChat,
  visibility: Visibility.Private,
  is_direct: true,
  invite: [userId],
  creation_content: { [ROOM_KIND]: 'direct' },
  initial_state: [
    { type: 'm.room.guest_access', state_key: '', content: { guest_access: 'forbidden' } },
    { type: 'm.room.encryption', state_key: '', content: { algorithm: 'm.megolm.v1.aes-sha2' } },
    { type: 'm.room.history_visibility', state_key: '', content: { history_visibility: 'joined' } },
  ],
});
