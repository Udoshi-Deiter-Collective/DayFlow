/** The people of a chat, as the homeserver names them. */

import type { MatrixClient } from '../messenger/matrix-client.js';
import type { OpenDirectory } from '../messenger/open-directory.js';

/** A join that fails leaves the chat readable by the server, which the browser then shows. */
export const joinMatrixRoom =
  (directory: OpenDirectory, matrix: MatrixClient, serverName: string) =>
  async (matrixRoomId: string, accountIds: readonly string[]): Promise<void> => {
    const wanted = new Set(accountIds);
    const userIds = (await directory.members())
      .filter((m) => wanted.has(m.accountId))
      .map((m) => `@${m.localpart}:${serverName}`);
    await matrix.joinChat(matrixRoomId, userIds);
  };
