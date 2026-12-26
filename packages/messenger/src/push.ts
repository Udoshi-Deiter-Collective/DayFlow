import type { MatrixClient } from 'matrix-js-sdk';
import type { MessengerPush } from './contract.js';

/** The same values the policy module in Synapse insists on. It refuses any other. */
const APP = {
  app_id: 'my.dayflow.web',
  app_display_name: 'DayFlow',
  device_display_name: 'DayFlow',
};

export function createPush(
  matrix: Pick<MatrixClient, 'removePusher' | 'setPusher'>,
): MessengerPush {
  return {
    register: async (pushkey, gatewayUrl) => {
      await matrix.setPusher({
        ...APP,
        kind: 'http',
        pushkey,
        lang: 'en',
        data: { url: gatewayUrl, format: 'event_id_only' },
        // Another device of this person must keep its own.
        append: true,
      });
    },
    remove: async (pushkey) => {
      await matrix.removePusher(pushkey, APP.app_id);
    },
  };
}
