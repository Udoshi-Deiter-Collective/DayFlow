import { describe, expect, it } from 'vitest';
import { eventually } from './relay-harness.js';
import { createRoom, invite, join, write } from './rooms.js';
import { compose, login, matrix, setPolicy, text } from './support.js';

/** As scripts/test-messenger-integration.mjs sets it. */
const GATEWAY = 'http://policy-stub:8080/_matrix/push/v1/notify';
const SET = '/_matrix/client/v3/pushers/set';

const pusher = (url: string, over: Record<string, unknown> = {}) => ({
  kind: 'http',
  app_id: 'my.dayflow.web',
  app_display_name: 'DayFlow',
  device_display_name: 'DayFlow',
  pushkey: 'k'.repeat(43),
  lang: 'en',
  data: { url, format: 'event_id_only' },
  ...over,
});

describe('pushers in the real Synapse', () => {
  it('refuses every gateway but ours, and reaches ours with a new message', async () => {
    // The stub refuses everything until told otherwise; no other file may have told it yet.
    await setPolicy('allow');
    const [anna, ben] = [await login(), await login()];
    for (const body of [
      pusher('https://evil.example/_matrix/push/v1/notify'),
      pusher(GATEWAY, { data: { url: GATEWAY } }),
      pusher(GATEWAY, { kind: 'email', pushkey: 'a@example.test' }),
    ]) {
      const { status } = await matrix('POST', SET, { token: ben.token, body });
      expect(status).toBeGreaterThanOrEqual(400);
    }
    const ours = await matrix('POST', SET, { token: ben.token, body: pusher(GATEWAY) });
    expect(ours.status).toBe(200);

    const made = await createRoom(anna);
    const roomId = text(made.json['room_id']);
    expect((await invite(anna, roomId, ben)).status).toBe(200);
    expect((await join(ben, roomId)).status).toBe(200);
    await write(anna, roomId);
    // The stub has no such path. Synapse logging its refusal shows that the request arrived there
    // and was not stopped by Synapse's own list of forbidden addresses.
    await eventually(async () => {
      const log = await compose('logs', '--no-color', 'synapse');
      return /Failed to push data to .*HttpResponseException/.test(log);
    });
  });
});
