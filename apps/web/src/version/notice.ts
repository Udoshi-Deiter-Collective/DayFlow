/**
 * The bar that says a new version is ready, for the workspace, the administration and the Alpha page.
 * Plain DOM, because the Alpha page has no React and because it must outlive a view that failed.
 */

import { hasUnsaved, saveAll, watchTyping } from './unsaved';
import {
  BUILD_ID,
  createVersionWatch,
  describeNotice,
  type NoticeAction,
  type VersionWatch,
} from './versionWatch';

const TIMEOUT_MS = 10_000;
const LABELS: Readonly<Record<NoticeAction, string>> = {
  reload: 'Reload',
  later: 'Later',
  keep: 'Keep editing',
  force: 'Reload anyway',
};
/** Nothing about the user goes with it: no cookies, no referrer. */
const fetchFresh = async (url: string): Promise<string> => {
  const response = await fetch(url, {
    cache: 'no-store',
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
    redirect: 'error',
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.text();
};

export const versionWatch: VersionWatch = createVersionWatch({
  own:
    typeof document === 'undefined'
      ? ''
      : (document.querySelector<HTMLMetaElement>('meta[name="dayflow-build"]')?.content ?? ''),
  now: () => Date.now(),
  visible: () => document.visibilityState === 'visible',
  ask: async () => {
    // A server that answers every path with its start page makes this throw.
    const answer = JSON.parse(await fetchFresh('/version.json')) as unknown;
    const id = (answer as { readonly build?: unknown } | null)?.build;
    return typeof id === 'string' && BUILD_ID.test(id) ? id : null;
  },
  pageHas: async (id) =>
    (await fetchFresh(window.location.pathname)).includes(`name="dayflow-build" content="${id}"`),
  setTimer: (fn, ms) => window.setTimeout(fn, ms),
  clearTimer: (handle) => window.clearTimeout(handle as number),
});

let saving = false;
/** Reload once everything is stored that stores itself. Ask first when typed text would be lost. */
const reload = async (): Promise<void> => {
  if (saving) return;
  saving = true;
  const saved = await saveAll();
  saving = false;
  if (!saved || hasUnsaved()) versionWatch.askFirst(true);
  else window.location.reload();
};

const RUN: Readonly<Record<NoticeAction, () => void>> = {
  reload: () => void reload(),
  later: () => versionWatch.later(),
  keep: () => versionWatch.askFirst(false),
  force: () => window.location.reload(),
};

interface Filled {
  readonly draw: () => void;
  readonly stop: () => void;
}

/** Keep `box` up to date with what `read` has to say. */
const fill = (box: HTMLElement, read: () => ReturnType<typeof describeNotice>): Filled => {
  // In the page before there is anything to say, or a screen reader would not announce the text.
  const text = document.createElement('p');
  text.setAttribute('role', 'status');
  const buttons = document.createElement('div');
  box.replaceChildren(text, buttons);
  let cameFrom: Element | null = null;
  buttons.addEventListener('focusin', ({ relatedTarget }) => {
    if (relatedTarget instanceof Element && !box.contains(relatedTarget)) cameFrom = relatedTarget;
  });

  let shown = '';
  const draw = (): void => {
    const notice = read();
    const { text: words, actions } = notice ?? { text: '', actions: [] };
    // Writing the same text again would announce it again.
    if (text.textContent !== words) text.textContent = words;
    box.toggleAttribute('data-open', notice !== null);
    if (shown === actions.join()) return;
    shown = actions.join();
    const hadFocus = buttons.contains(document.activeElement);
    buttons.replaceChildren(
      ...actions.map((action) => {
        const button = document.createElement('button');
        button.type = 'button';
        button.textContent = LABELS[action];
        if (action === 'reload' || action === 'keep') button.className = 'df-version__main';
        button.addEventListener('click', RUN[action]);
        return button;
      }),
    );
    // Never takes the focus, but gives it a place when the button that had it is gone.
    const next = buttons.querySelector('button') ?? cameFrom;
    if (hadFocus && next instanceof HTMLElement) next.focus({ preventScroll: true });
  };
  draw();
  return { draw, stop: versionWatch.subscribe(draw) };
};

/** The same notice in place of a view that did not load. It stays, so it has no "Later". */
export const fillInPlace = (box: HTMLElement): (() => void) =>
  fill(box, () => {
    const notice = describeNotice({ ...versionWatch.state(), missing: true });
    return notice && { ...notice, actions: notice.actions.filter((a) => a !== 'later') };
  }).stop;

const MODAL = 'dialog:modal';

/**
 * The bar at the end of the page. Behind a modal dialog it could be neither read nor reached, so it
 * comes up once the dialog is closed. A dialog that opens later simply covers it.
 */
const mountBar = (): void => {
  const bar = document.createElement('div');
  bar.className = 'df-version';
  let up = false;
  const dialogs = new MutationObserver(() => draw());
  const { draw } = fill(bar, () => {
    const notice = describeNotice(versionWatch.state());
    const blocked = notice !== null && !up && document.querySelector(MODAL) !== null;
    if (blocked) {
      dialogs.observe(document.body, {
        subtree: true,
        childList: true,
        attributeFilter: ['open'],
      });
    } else dialogs.disconnect();
    up = notice !== null && !blocked;
    return up ? notice : null;
  });
  document.body.append(bar);
  // What is fixed to the bottom of the window moves up by this much.
  new ResizeObserver(() => {
    document.documentElement.style.setProperty('--version-notice-height', `${bar.offsetHeight}px`);
  }).observe(bar);
};

export const startVersionNotice = (): void => {
  watchTyping();
  mountBar();
  document.addEventListener('visibilitychange', () => versionWatch.wake());
  window.addEventListener('online', () => versionWatch.wake());
  window.addEventListener('dayflow:signed-in', () => versionWatch.signedIn());
  // Sent by Vite's loader and by the Alpha page when a file of this version is gone.
  window.addEventListener('vite:preloadError', () => versionWatch.partMissing(false));
  window.addEventListener('dayflow:part-missing', () => versionWatch.partMissing(false));
  versionWatch.start();
};
