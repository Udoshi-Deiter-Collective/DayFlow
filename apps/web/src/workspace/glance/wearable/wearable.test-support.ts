import type { TaskCommand, TaskRecord } from '../../../content-host/task-types';
import type { HubCalendarEvent } from '../../hub/hubApi';
import type { GlanceHubSnapshot } from '../glanceHubEngine';
import {
  createInitialWearableSession,
  DEFAULT_WEARABLE_SETTINGS,
  WEARABLE_CONTRACT_VERSION,
  type WearableSessionSnapshot,
  type WearableTurnInput,
} from './wearableContract';
import {
  executeWearableTurn,
  type WearableExecutionContext,
  type WearableTurnExecution,
} from './wearableExecutor';

export const NEW_YORK = 'America/New_York';

export const makeStorage = () => {
  const store = new Map<string, string>();
  return {
    getItem: (k: string): string | null => store.get(k) ?? null,
    setItem: (k: string, v: string): void => {
      store.set(k, v);
    },
    removeItem: (k: string): void => {
      store.delete(k);
    },
    size: (): number => store.size,
  };
};

export const makeTasks = (initial: readonly TaskRecord[] = []) => {
  let list = initial;
  return {
    all: (): readonly TaskRecord[] => list,
    gateway: {
      read: async () => list,
      run: async (cmd: TaskCommand): Promise<void> => {
        if (cmd.op === 'create') list = [...list, cmd.task];
        else if (cmd.op === 'patch') {
          list = list.map((t) => (t.id === cmd.id ? { ...t, ...cmd.patch } : t));
        }
      },
    },
  };
};

export const event = (
  id: string,
  title: string,
  start: string | number,
  minutes = 30,
): HubCalendarEvent => {
  const startMs = typeof start === 'number' ? start : Date.parse(start);
  return {
    id,
    title,
    start: new Date(startMs).toISOString(),
    end: new Date(startMs + minutes * 60_000).toISOString(),
    allDay: false,
    location: '',
    url: '',
    meetingUrl: '',
    source: 'google',
  };
};

export const snapshot = (
  events: readonly HubCalendarEvent[],
  fetchedAt: number,
  status: 'ok' | 'unavailable' = 'ok',
): GlanceHubSnapshot => ({
  accountKey: 'acct',
  fetchedAt,
  events,
  emails: [],
  unreadMailCount: 0,
  assignments: [],
  github: [],
  slack: [],
  teams: [],
  sources: [{ source: 'Google Calendar', status, fetchedAt }],
});

/** One person talking to one panel: the clock, the tasks, and what was said before. */
export const makeTalk = (
  now: string,
  {
    events = [],
    privateRoute = true,
    context = {},
  }: {
    readonly events?: readonly HubCalendarEvent[];
    readonly privateRoute?: boolean;
    readonly context?: Partial<WearableExecutionContext>;
  } = {},
) => {
  let nowMs = Date.parse(now);
  let count = 0;
  const tasks = makeTasks();
  const storage = makeStorage();
  let session: WearableSessionSnapshot = createInitialWearableSession({
    sessionId: 's',
    accountScope: 'acct',
  });
  return {
    tasks,
    storage,
    session: (): WearableSessionSnapshot => session,
    wait: (ms: number): void => {
      nowMs += ms;
    },
    say: async (
      text: string,
      input: Partial<WearableTurnInput> = {},
      patch: Partial<WearableExecutionContext> = {},
    ): Promise<WearableTurnExecution['result']> => {
      count += 1;
      const done = await executeWearableTurn(
        {
          version: WEARABLE_CONTRACT_VERSION,
          source: 'paired_headset',
          sessionId: 's',
          turnId: `t${count}`,
          operationId: `op${count}`,
          text,
          locale: 'en-US',
          timeZone: NEW_YORK,
          capturedAtMs: nowMs,
          isFinal: true,
          ...input,
        },
        session,
        {
          accountScope: 'acct',
          signedIn: true,
          accessToken: 'tok',
          privacyCurtain: false,
          route: 'paired_headset',
          routeConfirmed: privateRoute,
          settings: {
            ...DEFAULT_WEARABLE_SETTINGS,
            enabled: true,
            photoCaptureEnabled: true,
            publicListening: !privateRoute,
          },
          entries: [],
          hubSnapshot: snapshot(events, nowMs),
          facts: [],
          waitingOn: [],
          tasksGateway: tasks.gateway,
          storage,
          nowMs: () => nowMs,
          ...context,
          ...patch,
        } as WearableExecutionContext,
      );
      session = done.nextSession;
      return done.result;
    },
  };
};
