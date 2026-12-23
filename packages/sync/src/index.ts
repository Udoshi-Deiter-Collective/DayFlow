export { type Bytes, fromBase64, toBase64 } from './bytes.js';
export {
  type DocChange,
  type LocalFiles,
  MAX_CHANGE_BYTES,
  type Outgoing,
  type RemoteChange,
  RewoundError,
  SNAPSHOT_AT,
  type SyncLocal,
  type SyncRemote,
  syncChanges,
  syncFiles,
  TooLargeError,
  takeReadable,
} from './engine.js';
export { DamagedError, type FileDetails, openKeys, type VaultKeys } from './envelope.js';
export {
  createVault,
  newRecoveryCode,
  type OpenVault,
  PASSPHRASE_MIN,
  readRecoveryCode,
  unlockVault,
  type VaultRecord,
  WrongSecretError,
} from './vault.js';
