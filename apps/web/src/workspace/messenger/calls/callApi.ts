import { RelayApiError, relayClient } from '../../api/relayClient';

export interface CallTicket {
  readonly url: string;
  readonly token: string;
  readonly identity: string;
}

const field = (body: unknown, name: string): unknown =>
  typeof body === 'object' && body !== null ? (body as Record<string, unknown>)[name] : undefined;

function ticketFrom(body: unknown): CallTicket {
  const [url, token, identity] = ['url', 'token', 'identity'].map((name) => field(body, name));
  if (typeof url !== 'string' || typeof token !== 'string' || typeof identity !== 'string') {
    throw new Error('Not a ticket');
  }
  return { url, token, identity };
}

export type TicketAnswer =
  | { readonly kind: 'ticket'; readonly ticket: CallTicket }
  | { readonly kind: 'full' | 'refused' | 'unavailable' };

let offered: Promise<boolean> | null = null;
/** Asked once. Without a clear yes there are no calls. */
export const areCallsOffered = (): Promise<boolean> => {
  offered ??= relayClient.request<unknown>('/v1/messenger/calls').then(
    (body) => field(body, 'available') === true,
    () => {
      offered = null;
      return false;
    },
  );
  return offered;
};

export async function askTicket(roomId: string, matrixDeviceId: string): Promise<TicketAnswer> {
  try {
    const body = await relayClient.request<unknown>('/v1/messenger/calls/token', {
      method: 'POST',
      body: { roomId, matrixDeviceId },
    });
    return { kind: 'ticket', ticket: ticketFrom(body) };
  } catch (error) {
    const status = error instanceof RelayApiError ? error.status : 0;
    if (status === 409) return { kind: 'full' };
    return { kind: status === 404 ? 'refused' : 'unavailable' };
  }
}

/** How many are in the call of this chat. Null: not known. */
export async function askCount(roomId: string): Promise<number | null> {
  try {
    const body = await relayClient.request<unknown>('/v1/messenger/calls/state', {
      method: 'POST',
      body: { roomId },
    });
    const participants = field(body, 'participants');
    return typeof participants === 'number' ? participants : null;
  } catch {
    return null;
  }
}
