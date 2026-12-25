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
  | 'no_valid_token';

export class MessengerError extends Error {
  readonly code: MessengerErrorCode;
  constructor(code: MessengerErrorCode) {
    super(code);
    this.name = 'MessengerError';
    this.code = code;
  }
}
