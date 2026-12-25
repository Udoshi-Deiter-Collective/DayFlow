import { useSyncExternalStore } from 'react';

export type HubSurfaceScreen = 'command' | 'mail' | 'calendar' | 'tasks' | 'notebook' | 'workspace';

export interface HubSurfaceEmailSummary {
  readonly id: string;
  readonly subject: string;
  readonly from: string;
  readonly snippet?: string;
  readonly date?: string;
  readonly source: string;
}

export interface HubSurfaceEventSummary {
  readonly id: string;
  readonly title: string;
  readonly start: string;
  readonly location?: string;
  readonly organizer?: string;
  readonly attendees?: readonly string[];
  readonly source: string;
}

export interface HubSurfacePageSummary {
  readonly id: string;
  readonly title: string;
  readonly tags?: readonly string[];
}

export interface HubSurfaceCounts {
  readonly unreadMail: number;
  readonly todayEvents: number;
  readonly openTasks: number;
  readonly dueTasks: number;
  readonly notebookPages: number;
  readonly driveFiles: number;
}

export interface GlanceHubSurfaceContext {
  readonly active: boolean;
  readonly screen: HubSurfaceScreen;
  readonly screenLabel: string;
  readonly mailFolder?: string;
  readonly selectedEmail?: HubSurfaceEmailSummary | null;
  readonly selectedEvent?: HubSurfaceEventSummary | null;
  readonly activeNotebookPage?: HubSurfacePageSummary | null;
  readonly notebookPageTitles?: readonly string[];
  readonly counts?: HubSurfaceCounts;
}

export const HUB_SCREEN_LABELS: Readonly<Record<HubSurfaceScreen, string>> = {
  command: 'Hub · Command',
  mail: 'Hub · Mail Studio',
  calendar: 'Hub · Calendar Studio',
  tasks: 'Hub · Tasks',
  notebook: 'Hub · Notebook',
  workspace: 'Hub · Workspace',
};

export type DictationKind = 'task' | 'note';

/** What Glance offers on the tabs where it can take something down, and the command that starts it. */
export const DICTATION_OFFERS: Readonly<
  Partial<Record<HubSurfaceScreen, { readonly text: string; readonly prompt: string }>>
> = {
  tasks: { text: 'Can I help with a task?', prompt: '/dictate task' },
  notebook: { text: 'Can I help with a note?', prompt: '/dictate note' },
};

const INACTIVE_SURFACE: GlanceHubSurfaceContext = {
  active: false,
  screen: 'command',
  screenLabel: HUB_SCREEN_LABELS.command,
};

type Listener = () => void;
type TabSwitchListener = (screen: HubSurfaceScreen) => void;

const listeners = new Set<Listener>();
const tabSwitchListeners = new Set<TabSwitchListener>();

let surface: GlanceHubSurfaceContext = INACTIVE_SURFACE;

function emit(): void {
  for (const fn of listeners) fn();
}

export function getGlanceHubSurface(): GlanceHubSurfaceContext {
  return surface;
}

export function setGlanceHubSurface(patch: Partial<GlanceHubSurfaceContext>): void {
  const nextScreen = patch.screen ?? surface.screen;
  const next: GlanceHubSurfaceContext = {
    ...surface,
    ...patch,
    screen: nextScreen,
    screenLabel: patch.screenLabel ?? HUB_SCREEN_LABELS[nextScreen],
  };
  surface = next;
  emit();
}

export function clearGlanceHubSurface(): void {
  if (!surface.active) return;
  surface = INACTIVE_SURFACE;
  emit();
}

export function subscribeGlanceHubSurface(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useGlanceHubSurface(): GlanceHubSurfaceContext {
  return useSyncExternalStore(subscribeGlanceHubSurface, getGlanceHubSurface, getGlanceHubSurface);
}

/**
 * Allows Glance to switch active Hub sub-tabs (Command, Mail, Calendar, Tasks, Notebook, Workspace)
 * when the user asks from anywhere inside Hub.
 */
export function requestHubSurfaceTab(screen: HubSurfaceScreen): boolean {
  if (tabSwitchListeners.size === 0) return false;
  for (const fn of tabSwitchListeners) fn(screen);
  return true;
}

export function subscribeHubSurfaceTabRequests(listener: TabSwitchListener): () => void {
  tabSwitchListeners.add(listener);
  return () => {
    tabSwitchListeners.delete(listener);
  };
}
