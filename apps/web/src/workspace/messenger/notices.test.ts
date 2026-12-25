import { describe, expect, it } from 'vitest';
import { RelayApiError, type RelayClient } from '../api/relayClient';
import {
  afterStop,
  createNoticeApi,
  isMineSaid,
  type Mark,
  markNoticeText,
  readMark,
  readNote,
  sayMine,
  WAIT_NOTICE_RESULTS,
  waitNoticeText,
} from './notices';

const when = (at: number): string => `<${new Date(at).toISOString()}>`;
const AT = '2026-12-24T14:10:00.000Z';
const ENDS = Date.parse('2026-12-25T15:40:00.000Z');

describe('what the sign-in says', () => {
  it('reads a mark by its time', () => {
    expect(readNote({ id: 'm1', at: AT })).toEqual({ kind: 'mark', id: 'm1', at: Date.parse(AT) });
  });

  it('reads a wait that waits or is ready', () => {
    expect(readNote({ id: 'w1', endsAt: ENDS, state: 'waiting', used: false })).toEqual({
      kind: 'wait',
      id: 'w1',
      endsAt: ENDS,
      isReady: false,
    });
    expect(readNote({ id: 'w1', endsAt: new Date(ENDS).toISOString(), state: 'ready' })).toEqual({
      kind: 'wait',
      id: 'w1',
      endsAt: ENDS,
      isReady: true,
    });
  });

  it.each([
    undefined,
    null,
    'text',
    {},
    { id: 'm1' },
    { id: '', at: AT },
    { id: 'm1', at: 'no time' },
    { id: 7, at: AT },
    { id: 'w1', endsAt: ENDS, state: 'over' },
    { id: 'w1', endsAt: ENDS },
    { id: 'w1', endsAt: 'soon', state: 'waiting' },
  ])('shows nothing for %j', (value) => {
    expect(readNote(value)).toBeNull();
  });
});

describe('the notice about a wait', () => {
  it('names the time while the wait runs', () => {
    expect(waitNoticeText({ endsAt: ENDS, isReady: false }, when)).toBe(
      `Someone asked to start your messages again. This can happen after ${when(ENDS)}. If that wasn’t you, stop it.`,
    );
  });

  it('says "at any time now" once it is ready, whatever the clock here says', () => {
    expect(waitNoticeText({ endsAt: ENDS, isReady: true }, when)).toBe(
      'Someone asked to start your messages again. This can happen at any time now. If that wasn’t you, stop it.',
    );
  });

  it('says that nothing was changed only when that is certain', () => {
    expect(afterStop({ kind: 'stopped', used: false })).toBe('stopped');
    expect(afterStop({ kind: 'stopped', used: true })).toBe('stopped_used');
    expect(afterStop({ kind: 'stopped', used: 'unknown' })).toBe('stopped_used');
    expect(afterStop({ kind: 'nothing' })).toBe('nothing');
    expect(afterStop({ kind: 'unclear' })).toBe('unclear');
    expect(WAIT_NOTICE_RESULTS.stopped.text).toContain('Nothing was changed.');
    expect(WAIT_NOTICE_RESULTS.stopped_used.text).not.toContain('Nothing was changed');
    expect(WAIT_NOTICE_RESULTS.nothing.text).not.toContain('Nothing was changed');
  });

  it('offers the messenger first where messages may have been started again', () => {
    expect(WAIT_NOTICE_RESULTS.stopped.buttons).toEqual(['account', 'close']);
    expect(WAIT_NOTICE_RESULTS.stopped_used.buttons).toEqual(['messenger', 'account', 'close']);
    expect(WAIT_NOTICE_RESULTS.nothing.buttons).toEqual(['messenger', 'close']);
  });

  it('"It was me" hides this wait and no other', () => {
    const kept = new Map<string, string>();
    const storage = {
      getItem: (key: string) => kept.get(key) ?? null,
      setItem: (key: string, value: string) => void kept.set(key, value),
    };
    expect(isMineSaid(storage, 'w1')).toBe(false);
    sayMine(storage, 'w1');
    expect(isMineSaid(storage, 'w1')).toBe(true);
    expect(isMineSaid(storage, 'w2')).toBe(false);
    // Nothing that starts the messenger in a browser that never had messages.
    expect([...kept.keys()].some((key) => key.startsWith('dayflow-messenger-'))).toBe(false);
  });

  it('a browser that blocks site data shows the notice', () => {
    const blocked = {
      getItem: (): string | null => {
        throw new Error('blocked');
      },
      setItem: (): void => {
        throw new Error('blocked');
      },
    };
    expect(isMineSaid(blocked, 'w1')).toBe(false);
    expect(() => sayMine(blocked, 'w1')).not.toThrow();
  });
});

describe('the notice about a mark', () => {
  it('names the time of the relay', () => {
    expect(markNoticeText(Date.parse(AT), when)).toBe(
      `Your messages were started again on ${when(Date.parse(AT))}. Was that you?`,
    );
  });

  const MARK = { id: 'm1', at: AT, byThisDevice: false, answer: null, mustAnswer: true };

  it('reads the mark of the relay', () => {
    expect(readMark({ mark: MARK })).toEqual<Mark>({
      id: 'm1',
      at: Date.parse(AT),
      byThisDevice: false,
      answer: null,
      mustAnswer: true,
    });
    expect(readMark({ mark: { ...MARK, answer: 'not_me', mustAnswer: false } })).toMatchObject({
      answer: 'not_me',
      mustAnswer: false,
    });
    expect(readMark({ mark: null })).toBeNull();
  });

  it.each([
    undefined,
    {},
    { mark: {} },
    { mark: { ...MARK, id: 3 } },
    { mark: { ...MARK, at: 'when' } },
    { mark: { ...MARK, answer: 'maybe' } },
    { mark: { ...MARK, mustAnswer: 'yes' } },
    { mark: { ...MARK, byThisDevice: 1 } },
  ])('an answer that does not look as agreed is no answer: %j', (body) => {
    expect(readMark(body)).toBe('unknown');
  });
});

describe('the questions to the relay', () => {
  const relay = (answers: Readonly<Record<string, unknown>>) => {
    const asked: string[] = [];
    const client = {
      request: async (path: string, options: { method?: string; body?: unknown } = {}) => {
        const key = `${options.method ?? 'GET'} ${path}`;
        asked.push(options.body === undefined ? key : `${key} ${JSON.stringify(options.body)}`);
        const answer = answers[key];
        if (answer === undefined) throw new TypeError('no connection');
        if (answer instanceof Error) throw answer;
        return answer;
      },
    } as unknown as RelayClient;
    return { api: createNoticeApi(client), asked };
  };
  const MARK = { id: 'm1', at: AT, byThisDevice: false, answer: null, mustAnswer: true };

  it('stops a wait with one request', async () => {
    const { api, asked } = relay({
      'DELETE /v1/messenger/reset-waits/w%2F1': { result: 'stopped', used: false },
    });
    expect(await api.stopWait('w/1')).toEqual({ kind: 'stopped', used: false });
    expect(asked).toEqual(['DELETE /v1/messenger/reset-waits/w%2F1']);
  });

  it.each([
    [
      { result: 'stopped', used: true },
      { kind: 'stopped', used: true },
    ],
    [{ result: 'stopped' }, { kind: 'stopped', used: 'unknown' }],
    [{ result: 'nothing' }, { kind: 'nothing' }],
    [{ result: 'else' }, { kind: 'unclear' }],
    [new RelayApiError(429, 'RATE_LIMITED', 'Too many'), { kind: 'unclear' }],
    [new RelayApiError(404, 'NOT_FOUND', 'Not found'), { kind: 'unclear' }],
    [undefined, { kind: 'unclear' }],
  ])('reads the answer to "Stop" %j', async (answer, expected) => {
    const { api } = relay({ 'DELETE /v1/messenger/reset-waits/w1': answer });
    expect(await api.stopWait('w1')).toEqual(expected);
  });

  it('asks for the mark, and no answer is not "no mark"', async () => {
    expect(await relay({ 'GET /v1/messenger/restart-mark': { mark: MARK } }).api.mark()).toEqual({
      ...MARK,
      at: Date.parse(AT),
    });
    expect(await relay({ 'GET /v1/messenger/restart-mark': { mark: null } }).api.mark()).toBeNull();
    expect(await relay({}).api.mark()).toBe('unknown');
    expect(
      await relay({
        'GET /v1/messenger/restart-mark': new RelayApiError(404, 'NOT_FOUND', 'Not found'),
      }).api.mark(),
    ).toBe('unknown');
  });

  it('answers a mark, and tells a newer mark from no answer', async () => {
    const saved = relay({
      'PUT /v1/messenger/restart-mark/m1/answer': { mark: { ...MARK, answer: 'me' } },
    });
    expect(await saved.api.answerMark('m1', 'me')).toBe('saved');
    expect(saved.asked).toEqual(['PUT /v1/messenger/restart-mark/m1/answer {"answer":"me"}']);

    for (const code of ['MARK_CHANGED', 'NOT_ASKED', 'NOT_FOUND']) {
      const changed = relay({
        'PUT /v1/messenger/restart-mark/m1/answer': new RelayApiError(409, code, 'No'),
      });
      expect(await changed.api.answerMark('m1', 'not_me')).toBe('changed');
    }
    expect(await relay({}).api.answerMark('m1', 'me')).toBe('unclear');
    const odd = relay({ 'PUT /v1/messenger/restart-mark/m1/answer': { ok: true } });
    expect(await odd.api.answerMark('m1', 'me')).toBe('unclear');
  });
});
