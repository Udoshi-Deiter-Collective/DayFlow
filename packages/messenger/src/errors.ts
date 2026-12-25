/** Everything that can leave the package as an error. No error holds an ID, a token or a text. */
export type MessengerErrorCode =
  /** A local record does not look as we wrote it. It counts as unknown, never as absent. */
  | 'local_record_unreadable'
  /** A local database could not be deleted, for example because another tab has it open. */
  | 'local_data_left'
  /** The browser refused an operation on our records. */
  | 'local_storage_failed'
  /** A request to a path that our proxy refuses. */
  | 'path_not_allowed'
  /** The sign-in could not be renewed yet, or the client is closed. */
  | 'no_valid_token'
  /** The SDK has no encryption. */
  | 'no_encryption'
  /** `blockedBy` says why. */
  | 'sending_blocked'
  /** Someone else's message, or none that can be changed. */
  | 'not_yours'
  /** Too many people or none, or something that only the person who made the group may do. */
  | 'not_possible'
  /** The message is not one that failed. */
  | 'not_waiting'
  /** The devices of someone who joined are not known yet. */
  | 'member_keys_missing'
  /** The server has not answered, or not completely. */
  | 'no_answer'
  /** Keys exist on the server, so no new identity may be made. */
  | 'no_new_identity'
  /** Over 100 MB. Nothing of it was read. */
  | 'file_too_large'
  /** The upload broke off, so no message was written. */
  | 'not_sent'
  /** Stopped on request. Nothing is sent afterwards. */
  | 'stopped'
  /** Older than 90 days, or the server has it no more. */
  | 'expired'
  /** The file is not the one that was sent. No byte of it is handed out. */
  | 'damaged';

export class MessengerError extends Error {
  readonly code: MessengerErrorCode;
  constructor(code: MessengerErrorCode) {
    super(code);
    this.name = 'MessengerError';
    this.code = code;
  }
}
