import { readFileSync } from 'node:fs';
import { Writable } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { newMatrixIdentifiers } from './identifiers.js';
import type { PolicyFacts } from './policy.js';
import type { SafetyStore } from './safety-store.js';
import { newToken } from './safety-store-actors.js';
import { createMessengerHarness, type MessengerHarness } from './test-harness.js';

type Body = Readonly<Record<string, unknown>> & { readonly action: string };

/** Also used by the tests of the Python module, so both sides agree on the shapes. */
const readContract = (name: string): unknown =>
  JSON.parse(
    readFileSync(new URL(`../../../../deploy/synapse/contract/${name}`, import.meta.url), 'utf8'),
  );
/** The two requests about identity keys have their own file: policy-identity-route.test.ts. */
const IDENTITY_ACTIONS = ['replace_identity', 'identity_outcome'];
const REQUESTS = (readContract('policy-requests.json') as readonly Body[]).filter(
  ({ action }) => !IDENTITY_ACTIONS.includes(action),
);
const ANSWERS = readContract('policy-answers.json') as Readonly<Record<string, object>>;

const titleOf = ({ action, eventType, membership }: Body): string =>
  [action, eventType, membership].filter(Boolean).join(' ');
const CASES = REQUESTS.map((body) => [titleOf(body), body] as const);
const contract = (title: string): Body => {
  const found = CASES.find(([name]) => name === title);
  if (!found) throw new Error(`not in the contract: ${title}`);
  return found[1];
};
const DECISIONS = CASES.filter(([, { action }]) => action !== 'send_to_device');

const SERVER = 'matrix.example.test';
const newUserId = (): string => `@${newMatrixIdentifiers().localpart}:${SERVER}`;
const localpartOf = (userId: string): string => userId.slice(1).split(':')[0] ?? '';

/** The contract speaks of @a, @b and @c. */
function forPeople(body: object, people: Readonly<Record<string, string>>): Body {
  const text = Object.entries(people).reduce(
    (json, [letter, userId]) => json.replaceAll(`@${letter}:localhost`, userId),
    JSON.stringify(body),
  );
  return JSON.parse(text) as Body;
}

const replaced = (list: readonly object[], at: number, value: object): readonly object[] =>
  list.map((entry, i) => (i === at ? value : entry));

/** Every user ID in a request, wherever it is. */
const userIdsIn = (value: unknown): readonly string[] => {
  if (typeof value === 'string') return value.startsWith('@') ? [value] : [];
  if (typeof value !== 'object' || value === null) return [];
  return Object.values(value).flatMap(userIdsIn);
};

describe('policy route', () => {
  let h: MessengerHarness;
  let secret: string;
  let asked: (readonly string[])[];
  /** Replaces the answer of the store. */
  let answerWith: ((names: readonly string[], real: PolicyFacts) => PolicyFacts) | null;
  let log: string[];

  const record = (store: SafetyStore): SafetyStore => ({
    ...store,
    policyFacts: async (names) => {
      asked.push(names);
      const real = await store.policyFacts(names);
      return answerWith ? answerWith(names, real) : real;
    },
  });
  beforeEach(async () => {
    [asked, answerWith, log] = [[], null, []];
    h = await createMessengerHarness({
      env: { DAYFLOW_MATRIX_SERVER_NAME: SERVER, LOG_LEVEL: 'debug' },
      wrapSafety: record,
      options: {
        logDestination: new Writable({
          write(chunk, _encoding, done) {
            log.push(String(chunk));
            done();
          },
        }),
      },
    });
    secret = h.config.messenger?.policySecret ?? '';
  });
  afterEach(() => h.app.close());

  const ask = (payload: object | string | undefined, authorization?: string) =>
    h.app.inject({
      method: 'POST',
      url: '/v1/internal/messenger/policy',
      headers: {
        ...(payload === undefined ? {} : { 'content-type': 'application/json' }),
        ...(authorization === undefined ? {} : { authorization }),
      },
      ...(payload === undefined ? {} : { payload }),
    });
  const answer = async (body: object): Promise<unknown> => {
    const res = await ask(body, `Bearer ${secret}`);
    expect(res.statusCode).toBe(200);
    return res.json();
  };

  let mails = 0;
  const person = async (ageBand: '18+' | null = '18+') => {
    mails += 1;
    const signedIn = await h.signIn(`person-${mails}@example.test`, { ageBand });
    if (ageBand === null) return { ...signedIn, userId: newUserId() };
    return { ...signedIn, userId: (await h.openSession(signedIn)).userId };
  };
  type Someone = Awaited<ReturnType<typeof person>>;
  const connect = async (from: Someone, to: Someone): Promise<string> => {
    const token = newToken();
    expect(await h.safety.createInvite(from.accountId, 'link', token)).not.toBeNull();
    const id = await h.safety.redeemInvite(to.accountId, token);
    if (id === null) throw new Error('no request');
    expect(await h.safety.answerRequest(from.accountId, id, true)).toBe(true);
    return id;
  };
  /** Ann and Ben are contacts. */
  const pair = async () => {
    const [ann, ben] = [await person(), await person()];
    return { ann, ben, contactId: await connect(ann, ben) };
  };

  it('refuses callers without the exact secret, before reading the body', async () => {
    const wrong = `${secret.slice(0, -1)}${secret.endsWith('A') ? 'B' : 'A'}`;
    for (const authorization of [
      undefined,
      '',
      'Bearer ',
      secret,
      `Basic ${secret}`,
      `Bearer ${wrong}`,
      `Bearer ${secret}x`,
      `Bearer ${secret.slice(1)}`,
    ]) {
      for (const body of [REQUESTS[0], '{']) {
        const res = await ask(body, authorization);
        expect(res.statusCode).toBe(401);
        expect(res.json().error.code).toBe('UNAUTHORIZED');
      }
    }
    expect(asked).toEqual([]);
  });

  describe('the contract', () => {
    it('has eight requests, each with its own title', () => {
      expect(new Set(CASES.map(([title]) => title)).size).toBe(8);
    });

    it.each(CASES)(
      'accepts %s, and says no to names it cannot have given out',
      async (_t, body) => {
        const isDevice = body.action === 'send_to_device';
        expect(await answer(body)).toEqual(isDevice ? { deliverTo: [] } : { allow: false });
        expect(asked).toEqual([]);
      },
    );

    it('gives the answers that the module expects', async () => {
      const { ann, ben } = await pair();
      const cem = await person();
      const people = { a: ann.userId, b: ben.userId, c: cem.userId };
      expect(await answer(forPeople(contract('invite'), people))).toEqual(ANSWERS['decision']);
      // Two adults who share a room need not be contacts, so only a block keeps Cem out.
      await h.safety.block(cem.accountId, { localpart: localpartOf(ann.userId) });
      expect(await answer(forPeople(contract('send_to_device'), people))).toEqual(
        forPeople(ANSWERS['send_to_device'] ?? {}, people),
      );
    });

    it.each(CASES)(
      'refuses %s with a field missing, added or of another type',
      async (_t, body) => {
        const broken = Object.keys(body).flatMap((key) => {
          const { [key]: _gone, ...rest } = body;
          return [rest, { ...body, [key]: 7 }, { ...body, [key]: null }, { ...body, [key]: {} }];
        });
        const members = (body['members'] ?? []) as readonly object[];
        const inMembers = members.flatMap((member, i) =>
          [{ ...member, extra: 1 }, { membership: 'join' }, { ...member, membership: 'leave' }].map(
            (changed) => ({ ...body, members: replaced(members, i, changed) }),
          ),
        );
        for (const bad of [{ ...body, extra: true }, ...broken, ...inMembers]) {
          const res = await ask(bad, `Bearer ${secret}`);
          expect(res.statusCode, JSON.stringify(bad)).toBe(400);
          expect(res.json().error.code).toBe('INVALID_REQUEST');
          expect(res.body).not.toContain('@a');
        }
        expect(asked).toEqual([]);
      },
    );
  });

  it('refuses unknown actions and bad bodies', async () => {
    const invite = contract('invite');
    const send = contract('send_event m.room.encrypted');
    const join = contract('send_event m.room.member join');
    const toDevice = contract('send_to_device');
    const many = (count: number) => Array.from({ length: count }, newUserId);
    for (const body of [
      { ...invite, action: 'delete_room' },
      { action: 'create_room_alias', userId: '@a:localhost' },
      { action: 'publish_room', userId: '@a:localhost', roomId: '!r:localhost' },
      { action: 'send_3pid_invite', userId: '@a:localhost', roomId: '!r:localhost' },
      { ...invite, targetUserId: undefined },
      { ...invite, roomId: 7 },
      { ...invite, extra: true },
      { ...send, eventType: 'm.room.message' },
      { ...send, roomKind: 'space' },
      { ...send, membership: 'join' },
      { ...join, membership: 'leave' },
      { ...join, targetUserId: '@a:localhost' },
      { ...send, members: many(101).map((userId) => ({ userId, membership: 'join' })) },
      { ...contract('create_room'), invitees: many(101) },
      { ...toDevice, targetUserIds: [] },
      { ...toDevice, targetUserIds: many(101) },
      { ...toDevice, targetUserIds: ['@b:localhost', '@a:localhost'] },
      { ...toDevice, targetUserIds: ['@b:localhost', '@b:localhost'] },
      {},
      [],
      '{"action":"invite","userId":"@a:localhost"x',
      undefined,
    ]) {
      const res = await ask(body, `Bearer ${secret}`);
      expect(res.statusCode, JSON.stringify(body)).toBe(400);
      expect(res.json().error.code).toBe('INVALID_REQUEST');
      expect(res.body).not.toContain('@a');
    }
  });

  describe('for people', () => {
    const everyDecision = async (people: Readonly<Record<string, string>>) =>
      Promise.all(DECISIONS.map(([, body]) => answer(forPeople(body, people))));
    const allOf = (allow: boolean) => DECISIONS.map(() => ({ allow }));

    it('says yes to two contacts, in both directions', async () => {
      const { ann, ben } = await pair();
      expect(await everyDecision({ a: ann.userId, b: ben.userId })).toEqual(allOf(true));
      expect(await everyDecision({ a: ben.userId, b: ann.userId })).toEqual(allOf(true));
    });

    it('says no to a join without an invitation', async () => {
      const { ann, ben } = await pair();
      const body = forPeople(contract('join_room'), { a: ann.userId, b: ben.userId });
      expect(await answer({ ...body, invited: false })).toEqual({ allow: false });
    });

    // Joining asks only whether the person may message at all, and a redaction names no one else.
    // The room event that follows a join asks about the inviter.
    const ABOUT_ONE = ['join_room', 'send_event m.room.redaction'];
    const onlyAboutOne = DECISIONS.map(([title]) => ({ allow: ABOUT_ONE.includes(title) }));

    it('says no as soon as one has blocked or removed the other', async () => {
      for (const end of ['block', 'removal'] as const) {
        const { ann, ben, contactId } = await pair();
        const [ab, ba] = [
          { a: ann.userId, b: ben.userId },
          { a: ben.userId, b: ann.userId },
        ];
        expect(await everyDecision(ab)).toEqual(allOf(true));
        if (end === 'block') await h.safety.block(ann.accountId, { contactId });
        else await h.safety.removeContact(ann.accountId, contactId);
        expect(await everyDecision(ab), end).toEqual(onlyAboutOne);
        expect(await everyDecision(ba), end).toEqual(onlyAboutOne);
      }
    });

    it('says no to strangers, and to a request that is not confirmed yet', async () => {
      const [ann, cem] = [await person(), await person()];
      const token = newToken();
      await h.safety.createInvite(ann.accountId, 'link', token);
      expect(await h.safety.redeemInvite(cem.accountId, token)).not.toBeNull();
      expect(await everyDecision({ a: ann.userId, b: cem.userId })).toEqual(onlyAboutOne);
    });

    it('says no to everything when a change of band ends the messaging', async () => {
      const { ann, ben } = await pair();
      const younger = { ageBand: '16-17', displayName: 'Ann' } as const;
      expect(await h.safety.setProfile(ann.accountId, younger)).toBe('review');
      expect(await everyDecision({ a: ann.userId, b: ben.userId })).toEqual(allOf(false));
    });

    it('gives the body of a refusal nothing but the refusal', async () => {
      const [ann, cem] = [await person(), await person()];
      const body = forPeople(contract('invite'), { a: ann.userId, b: cem.userId });
      expect((await ask(body, `Bearer ${secret}`)).body).toBe('{"allow":false}');
    });

    it('says no to names of another server or another form, without a look at the store', async () => {
      const { ann, ben } = await pair();
      const name = localpartOf(ben.userId);
      asked = [];
      for (const b of [
        `@${name}:elsewhere.example.test`,
        `@${name}:${SERVER}:8448`,
        `@${name}:${SERVER} `,
        `@${name}`,
        `@${name}:`,
        `${name}:${SERVER}`,
        `@${name.toUpperCase()}:${SERVER}`,
        `@${name}0:${SERVER}`,
        `@${name.slice(0, -1)}:${SERVER}`,
        `@ben:${SERVER}`,
        `@${name}:${SERVER}\n`,
      ]) {
        const naming = DECISIONS.filter(([, body]) => JSON.stringify(body).includes('@b:'));
        expect(naming).toHaveLength(5);
        for (const [title, body] of naming) {
          const request = forPeople(body, { a: ann.userId, b: '@B@' });
          const sent = JSON.parse(JSON.stringify(request).replaceAll('"@B@"', JSON.stringify(b)));
          expect(await answer(sent), `${title} ${b}`).toEqual({ allow: false });
        }
        const [good, bad] = [ben.userId, b];
        expect(
          await answer({ action: 'send_to_device', userId: ann.userId, targetUserIds: [bad] }),
        ).toEqual({ deliverTo: [] });
        expect(
          await answer({ action: 'send_to_device', userId: bad, targetUserIds: [good] }),
        ).toEqual({ deliverTo: [] });
      }
      expect(asked).toEqual([]);
    });

    it('leaves out a target of another server, and still reaches the others', async () => {
      const { ann, ben } = await pair();
      const targets = ['@x:elsewhere.example.test', ben.userId];
      expect(
        await answer({ action: 'send_to_device', userId: ann.userId, targetUserIds: targets }),
      ).toEqual({ deliverTo: [ben.userId] });
    });

    it('names those who may get a device message, in the order asked', async () => {
      const [ann, ben, cem, dora] = [
        await person(),
        await person(),
        await person(),
        await person(),
      ];
      await h.safety.block(cem.accountId, { localpart: localpartOf(ann.userId) });
      const ask3 = (targets: readonly Someone[]) =>
        answer({
          action: 'send_to_device',
          userId: ann.userId,
          targetUserIds: targets.map((p) => p.userId),
        });
      expect(await ask3([dora, cem, ben])).toEqual({ deliverTo: [dora.userId, ben.userId] });
      expect(await ask3([ben, cem, dora])).toEqual({ deliverTo: [ben.userId, dora.userId] });
      expect(await ask3([cem])).toEqual({ deliverTo: [] });
      const back = { action: 'send_to_device', userId: cem.userId, targetUserIds: [ann.userId] };
      expect(await answer(back)).toEqual({ deliverTo: [] }); // nor to the one who was blocked
    });

    it('applies the setting for minors', async () => {
      const { ann, ben } = await pair();
      const facts = (names: readonly string[], real: PolicyFacts): PolicyFacts => ({
        ...real,
        people: names.map((localpart) => ({ localpart, band: '16-17', isActive: true })),
      });
      answerWith = facts;
      const body = forPeople(contract('invite'), { a: ann.userId, b: ben.userId });
      expect(await answer(body)).toEqual({ allow: false });
      h = await h.restart({ DAYFLOW_MESSENGER_MINORS_ENABLED: '1' });
      expect(await answer(body)).toEqual({ allow: true });
    });
  });

  describe('and the facts', () => {
    const adults = (names: readonly string[]): PolicyFacts => ({
      people: names.map((localpart) => ({ localpart, band: '18+', isActive: true })),
      contacts: names.slice(1).map((name) => ({ a: names[0] ?? '', b: name, method: 'link' })),
      blocks: [],
      leaving: [],
      deleted: [],
    });
    const group = (size: number): Body => {
      const ids = Array.from({ length: size }, newUserId);
      return {
        ...contract('send_event m.room.encrypted'),
        userId: ids[0],
        roomKind: 'group',
        members: ids.map((userId) => ({ userId, membership: 'join' })),
      };
    };

    it('asks the store once for everyone in the request, for every kind of request', async () => {
      const large = Array.from({ length: 40 }, newUserId);
      const requests = [
        ...REQUESTS.map((body) =>
          forPeople(body, { a: newUserId(), b: newUserId(), c: newUserId() }),
        ),
        group(50),
        // Someone whose inviter has left the room.
        {
          ...forPeople(contract('send_event m.room.member join'), {
            a: newUserId(),
            b: newUserId(),
          }),
          inviterUserId: newUserId(),
        },
        { ...forPeople(contract('create_room'), { a: newUserId() }), invitees: large },
        { action: 'send_to_device', userId: newUserId(), targetUserIds: large },
      ];
      for (const body of requests) {
        asked = [];
        await answer(body);
        expect(asked).toHaveLength(1);
        const names = [...new Set(userIdsIn(body).map(localpartOf))];
        expect([...(asked[0] ?? [])].sort()).toEqual(names.sort());
      }
    });

    it('says no to a list of members if one of them is of another form', async () => {
      answerWith = adults;
      const body = group(3);
      expect(await answer(body)).toEqual({ allow: true });
      const members = body['members'] as readonly object[];
      const odd = { userId: '@x:elsewhere.example.test', membership: 'join' };
      expect(await answer({ ...body, members: replaced(members, 2, odd) })).toEqual({
        allow: false,
      });
    });

    it.each(CASES)('refuses an answer that leaves someone out: %s', async (_t, contractBody) => {
      const body = forPeople(contractBody, { a: newUserId(), b: newUserId(), c: newUserId() });
      const names = [...new Set(userIdsIn(body).map(localpartOf))];
      answerWith = adults;
      const complete = JSON.stringify(await answer(body));
      expect(complete).not.toContain('false');
      expect(complete).not.toContain('[]');
      for (const missing of names) {
        answerWith = (all) => adults(all.filter((name) => name !== missing));
        const res = await ask(body, `Bearer ${secret}`);
        expect(res.statusCode).toBe(500);
        expect(res.body).not.toMatch(/allow|deliverTo/);
      }
      const all = log.join('');
      expect(all).toContain('FACTS_INCOMPLETE');
      expect(names.filter((name) => all.includes(name))).toEqual([]);
    });

    it('allows a message in a group of 50, but not of 51', async () => {
      answerWith = adults;
      expect(await answer(group(50))).toEqual({ allow: true });
      expect(await answer(group(51))).toEqual({ allow: false });
    });

    it('caches nothing', async () => {
      const { ann, ben } = await pair();
      const body = forPeople(contract('invite'), { a: ann.userId, b: ben.userId });
      asked = [];
      for (let i = 0; i < 3; i += 1) await answer(body);
      expect(asked).toHaveLength(3);
    });

    it('gives neither a yes nor a name when the store fails', async () => {
      answerWith = () => {
        throw new Error(`canary ${ann}`);
      };
      const ann = newUserId();
      for (const [title, body] of CASES) {
        const people = { a: ann, b: newUserId(), c: newUserId() };
        const res = await ask(forPeople(body, people), `Bearer ${secret}`);
        expect(res.statusCode, title).toBe(500);
        expect(res.body).not.toMatch(/allow|deliverTo|canary/);
      }
      expect(log.join('')).not.toContain(localpartOf(ann));
    });
  });

  it('logs that it was asked about names without an account, but not which', async () => {
    const { ann, ben } = await pair();
    const nobody = newUserId();
    log = [];
    await answer(forPeople(contract('invite'), { a: ann.userId, b: ben.userId }));
    expect(log.join('')).not.toContain('without an account');
    expect(await answer(forPeople(contract('invite'), { a: ann.userId, b: nobody }))).toEqual({
      allow: false,
    });
    const line = log.find((entry) => entry.includes('without an account'));
    expect(JSON.parse(line ?? '{}')).toMatchObject({ names: 1 });
    const ids = [ann.userId, ben.userId, nobody].map(localpartOf);
    expect(ids.filter((name) => log.join('').includes(name))).toEqual([]);
  });

  it('does not limit Synapse, whose requests all come from one address', async () => {
    for (let i = 0; i < 150; i += 1) {
      expect((await ask(REQUESTS[0], `Bearer ${secret}`)).statusCode).toBe(200);
    }
  });

  // One row for each message would tell an administrator when people write.
  it('leaves no trace of a question in the request log of the administrators', async () => {
    await answer(contract('invite'));
    await h.app.inject({ method: 'GET', url: '/v1/health' });
    const cookie = await h.signInAdmin();
    const res = await h.app.inject({
      method: 'GET',
      url: '/v1/admin/logs/http',
      headers: { cookie },
    });
    expect(res.statusCode).toBe(200);
    expect(res.body).not.toContain('/v1/internal/messenger/policy');
  });
});
