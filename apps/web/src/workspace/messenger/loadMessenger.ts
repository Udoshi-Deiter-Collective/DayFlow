type MessengerModule = Pick<
  typeof import('@dayflow/messenger/client'),
  'createMessengerClient' | 'MessengerError'
>;

/**
 * The only way to the encrypted client. It downloads about 2.2 MB, so call it only once the
 * messenger is open and available (D-25).
 */
export const loadMessenger = (): Promise<MessengerModule> => import('@dayflow/messenger/client');
