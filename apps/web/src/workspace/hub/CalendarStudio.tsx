import { type FormEvent, type JSX, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { setGlanceHubSurface } from '../glance/glanceSurfaceContext';
import { Icon } from '../ui/Icon';
import { ServiceLogo } from '../ui/ServiceLogo';
import { showToast } from '../ui/Toast';
import {
  createGoogleCalendarEvent,
  createMicrosoftCalendarEvent,
  deleteGoogleCalendarEvent,
  deleteMicrosoftCalendarEvent,
  findUpNextEvent,
  formatEventTime,
  type GoogleHubStatus,
  type HubCalendarEvent,
  type IcsSubscription,
  type MicrosoftHubStatus,
  updateGoogleCalendarEvent,
  updateMicrosoftCalendarEvent,
} from './hubApi';
import {
  addLocalDays,
  computeOverlappingColumns,
  formatCountdown,
  getMonthGridDays,
  getWeekDays,
  isSameLocalDay,
  parseEventBounds,
  startOfLocalDay,
  toLocalDateTimeInputValue,
} from './hubStudioUtils';

export type CalendarViewMode = 'month' | 'week' | 'day' | 'agenda';

export interface CalendarStudioProps {
  readonly events: readonly HubCalendarEvent[];
  readonly googleStatus: GoogleHubStatus;
  readonly microsoftStatus: MicrosoftHubStatus;
  readonly icsSubscriptions: readonly IcsSubscription[];
  readonly masked: boolean;
  readonly accessToken: string | null;
  readonly initialSelectedEventId?: string | null;
  readonly onRefresh: () => void;
  readonly onOpenConnections: (section: 'google' | 'microsoft' | 'ics') => void;
  readonly onEmailAttendees: (payload: {
    readonly to: string;
    readonly subject: string;
    readonly heading: string;
    readonly body: string;
  }) => void;
  readonly onOpenGlancePrompt: (prompt: string) => void;
  /** Open the Notebook page about this item, starting one if there is none. */
  readonly onTakeNotes: (event: HubCalendarEvent) => void;
}

const HOUR_HEIGHT = 56;
const HOURS = Array.from({ length: 24 }, (_, i) => i);
const WEEKDAY_LABELS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;

function formatHourLabel(hour: number): string {
  if (hour === 0) return '12 AM';
  if (hour < 12) return `${hour} AM`;
  if (hour === 12) return '12 PM';
  return `${hour - 12} PM`;
}

function sourceToneClass(source: HubCalendarEvent['source']): string {
  if (source === 'microsoft') return 'df-cal-tone--outlook';
  if (source === 'google') return 'df-cal-tone--google';
  return 'df-cal-tone--ics';
}

function sourceLabel(ev: HubCalendarEvent): string {
  if (ev.feedLabel) return ev.feedLabel;
  if (ev.source === 'microsoft') return 'Outlook';
  if (ev.source === 'google') return 'Google';
  return 'ICS';
}

function formatTimeRange(ev: HubCalendarEvent): string {
  if (ev.allDay) return 'All day';
  const b = parseEventBounds(ev);
  if (!b) return formatEventTime(ev.start, ev.allDay);
  const s = b.startDate.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  const e = b.endDate.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  return `${s} – ${e}`;
}

export function CalendarStudio({
  events,
  googleStatus,
  microsoftStatus,
  icsSubscriptions,
  masked,
  accessToken,
  initialSelectedEventId = null,
  onRefresh,
  onOpenConnections,
  onEmailAttendees,
  onOpenGlancePrompt,
  onTakeNotes,
}: CalendarStudioProps): JSX.Element {
  const [viewMode, setViewMode] = useState<CalendarViewMode>('week');
  const [anchorDate, setAnchorDate] = useState<Date>(() => startOfLocalDay(new Date()));
  const [miniMonthAnchor, setMiniMonthAnchor] = useState<Date>(() => startOfLocalDay(new Date()));
  const [searchQuery, setSearchQuery] = useState('');
  const [showGoogle, setShowGoogle] = useState(true);
  const [showMicrosoft, setShowMicrosoft] = useState(true);
  const [showIcs, setShowIcs] = useState(true);
  const [selectedEventId, setSelectedEventId] = useState<string | null>(initialSelectedEventId);
  const [nowTick, setNowTick] = useState<number>(() => Date.now());

  // Create modal state
  const [createOpen, setCreateOpen] = useState(false);
  const [createTitle, setCreateTitle] = useState('');
  const [createStart, setCreateStart] = useState('');
  const [createEnd, setCreateEnd] = useState('');
  const [createLocation, setCreateLocation] = useState('');
  const [createDescription, setCreateDescription] = useState('');
  const [createAttendees, setCreateAttendees] = useState('');
  const [createAllDay, setCreateAllDay] = useState(false);
  const [createOnlineMeeting, setCreateOnlineMeeting] = useState(true);
  const [createProvider, setCreateProvider] = useState<'google' | 'microsoft'>(
    googleStatus.connected && googleStatus.calendar ? 'google' : 'microsoft',
  );
  const [saving, setSaving] = useState(false);

  // Inline edit state for selected event
  const [editing, setEditing] = useState(false);
  const [editTitle, setEditTitle] = useState('');
  const [editStart, setEditStart] = useState('');
  const [editEnd, setEditEnd] = useState('');
  const [editLocation, setEditLocation] = useState('');
  const [editDescription, setEditDescription] = useState('');

  // Drag-and-drop state
  const [dragEvent, setDragEvent] = useState<HubCalendarEvent | null>(null);
  const [dropSlotKey, setDropSlotKey] = useState<string | null>(null);

  const timeGridRef = useRef<HTMLDivElement | null>(null);

  const canCreateGoogle = googleStatus.connected && googleStatus.calendar;
  const canCreateMicrosoft = microsoftStatus.connected && microsoftStatus.calendar;
  const canCreateAny = canCreateGoogle || canCreateMicrosoft;

  useEffect(() => {
    if (initialSelectedEventId) {
      setSelectedEventId(initialSelectedEventId);
      const found = events.find((e) => e.id === initialSelectedEventId);
      const b = found ? parseEventBounds(found) : null;
      if (b) {
        setAnchorDate(startOfLocalDay(b.startDate));
        setMiniMonthAnchor(startOfLocalDay(b.startDate));
      }
    }
  }, [initialSelectedEventId, events]);

  // Keep live current-time needle fresh
  useEffect(() => {
    const id = window.setInterval(() => setNowTick(Date.now()), 60_000);
    return () => window.clearInterval(id);
  }, []);

  // Scroll time grid to 7:30 AM on entering Week or Day view
  useEffect(() => {
    if ((viewMode === 'week' || viewMode === 'day') && timeGridRef.current) {
      timeGridRef.current.scrollTop = Math.max(0, 7.5 * HOUR_HEIGHT);
    }
  }, [viewMode]);

  const openCreateAt = useCallback(
    (startDate: Date): void => {
      const endDate = new Date(startDate.getTime() + 45 * 60_000);
      setCreateTitle('');
      setCreateStart(toLocalDateTimeInputValue(startDate));
      setCreateEnd(toLocalDateTimeInputValue(endDate));
      setCreateLocation('');
      setCreateDescription('');
      setCreateAttendees('');
      setCreateAllDay(false);
      setCreateOnlineMeeting(true);
      setCreateProvider(canCreateGoogle ? 'google' : 'microsoft');
      setCreateOpen(true);
    },
    [canCreateGoogle],
  );

  // Keyboard shortcuts scoped to Calendar Studio (when not typing in inputs)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent): void => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const k = e.key.toLowerCase();
      if (k === 'm') {
        e.preventDefault();
        setViewMode('month');
      } else if (k === 'w') {
        e.preventDefault();
        setViewMode('week');
      } else if (k === 'd') {
        e.preventDefault();
        setViewMode('day');
      } else if (k === 'a') {
        e.preventDefault();
        setViewMode('agenda');
      } else if (k === 't') {
        e.preventDefault();
        const today = startOfLocalDay(new Date());
        setAnchorDate(today);
        setMiniMonthAnchor(today);
      } else if (k === 'n' && canCreateAny) {
        e.preventDefault();
        openCreateAt(
          new Date(anchorDate.getFullYear(), anchorDate.getMonth(), anchorDate.getDate(), 10, 0),
        );
      } else if (k === 'escape') {
        setCreateOpen(false);
        setEditing(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [anchorDate, canCreateAny, openCreateAt]);

  const filteredEvents = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return events.filter((ev) => {
      if (ev.source === 'google' && !showGoogle) return false;
      if (ev.source === 'microsoft' && !showMicrosoft) return false;
      if (ev.source === 'ics' && !showIcs) return false;
      if (!q) return true;
      return (
        ev.title.toLowerCase().includes(q) ||
        ev.location.toLowerCase().includes(q) ||
        (ev.description ?? '').toLowerCase().includes(q) ||
        (ev.organizer ?? '').toLowerCase().includes(q)
      );
    });
  }, [events, searchQuery, showGoogle, showMicrosoft, showIcs]);

  const upNext = useMemo(() => findUpNextEvent(filteredEvents, nowTick), [filteredEvents, nowTick]);

  const selectedEvent = useMemo(
    () => filteredEvents.find((e) => e.id === selectedEventId) ?? null,
    [filteredEvents, selectedEventId],
  );

  useEffect(() => {
    setGlanceHubSurface({
      selectedEvent:
        !masked && selectedEvent
          ? {
              id: selectedEvent.id,
              title: selectedEvent.title,
              start: selectedEvent.start,
              ...(selectedEvent.location ? { location: selectedEvent.location } : {}),
              ...(selectedEvent.organizer ? { organizer: selectedEvent.organizer } : {}),
              ...(selectedEvent.attendees && selectedEvent.attendees.length > 0
                ? {
                    attendees: selectedEvent.attendees
                      .filter((a) => !a.self)
                      .map((a) => a.name || a.email)
                      .slice(0, 8),
                  }
                : {}),
              source: selectedEvent.source,
            }
          : null,
    });
  }, [masked, selectedEvent]);

  useEffect(
    () => () => {
      setGlanceHubSurface({ selectedEvent: null });
    },
    [],
  );

  const daysWithEventsSet = useMemo(() => {
    const keys = new Set<string>();
    for (const ev of filteredEvents) {
      const b = parseEventBounds(ev);
      if (!b) continue;
      keys.add(`${b.startDate.getFullYear()}-${b.startDate.getMonth()}-${b.startDate.getDate()}`);
    }
    return keys;
  }, [filteredEvents]);

  const today = useMemo(() => startOfLocalDay(new Date(nowTick)), [nowTick]);
  const weekDays = useMemo(() => getWeekDays(anchorDate), [anchorDate]);
  const monthDays = useMemo(() => getMonthGridDays(anchorDate), [anchorDate]);
  const miniMonthDays = useMemo(() => getMonthGridDays(miniMonthAnchor), [miniMonthAnchor]);
  const visibleTimeDays = useMemo(
    () => (viewMode === 'day' ? [anchorDate] : weekDays),
    [viewMode, anchorDate, weekDays],
  );

  const stepRange = (dir: -1 | 1): void => {
    if (viewMode === 'month') {
      const next = new Date(anchorDate.getFullYear(), anchorDate.getMonth() + dir, 1);
      setAnchorDate(next);
      setMiniMonthAnchor(next);
    } else if (viewMode === 'week') {
      const next = addLocalDays(anchorDate, dir * 7);
      setAnchorDate(next);
      setMiniMonthAnchor(next);
    } else if (viewMode === 'day') {
      const next = addLocalDays(anchorDate, dir);
      setAnchorDate(next);
      setMiniMonthAnchor(next);
    } else {
      const next = addLocalDays(anchorDate, dir * 14);
      setAnchorDate(next);
      setMiniMonthAnchor(next);
    }
  };

  const rangeHeading = useMemo(() => {
    if (viewMode === 'month') {
      return anchorDate.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
    }
    if (viewMode === 'day') {
      return anchorDate.toLocaleDateString('en-US', {
        weekday: 'long',
        month: 'long',
        day: 'numeric',
        year: 'numeric',
      });
    }
    const first = weekDays[0] ?? anchorDate;
    const last = weekDays[6] ?? anchorDate;
    const sameMonth = first.getMonth() === last.getMonth();
    const startFmt = first.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
    const endFmt = last.toLocaleDateString('en-US', {
      ...(sameMonth ? {} : { month: 'short' }),
      day: 'numeric',
      year: 'numeric',
    });
    return `${startFmt} – ${endFmt}`;
  }, [anchorDate, viewMode, weekDays]);

  const handleCreateSubmit = async (e: FormEvent): Promise<void> => {
    e.preventDefault();
    const summary = createTitle.trim();
    const startD = new Date(createStart);
    const endD = new Date(createEnd);
    if (!summary || !Number.isFinite(startD.getTime()) || !Number.isFinite(endD.getTime())) {
      showToast('Enter an event title and valid start/end times');
      return;
    }
    const safeEnd =
      endD.getTime() > startD.getTime() ? endD : new Date(startD.getTime() + 45 * 60_000);
    const attendees = createAttendees
      .split(/[,;\s]+/)
      .map((s) => s.trim())
      .filter((s) => s.includes('@'));

    setSaving(true);
    const provider =
      canCreateGoogle && canCreateMicrosoft
        ? createProvider
        : canCreateMicrosoft
          ? 'microsoft'
          : 'google';
    const res =
      provider === 'microsoft'
        ? await createMicrosoftCalendarEvent(accessToken, {
            summary,
            start: safeEnd ? startD.toISOString() : startD.toISOString(),
            end: safeEnd.toISOString(),
            ...(createLocation.trim() ? { location: createLocation.trim() } : {}),
            ...(createDescription.trim() ? { description: createDescription.trim() } : {}),
            allDay: createAllDay,
            ...(attendees.length > 0 ? { attendees } : {}),
            isOnlineMeeting: createOnlineMeeting,
          })
        : await createGoogleCalendarEvent(accessToken, {
            summary,
            start: createAllDay ? startD.toISOString().slice(0, 10) : startD.toISOString(),
            end: createAllDay
              ? addLocalDays(startD, 1).toISOString().slice(0, 10)
              : safeEnd.toISOString(),
            ...(createLocation.trim() ? { location: createLocation.trim() } : {}),
            ...(createDescription.trim() ? { description: createDescription.trim() } : {}),
            allDay: createAllDay,
            ...(attendees.length > 0 ? { attendees } : {}),
            addMeet: createOnlineMeeting,
          });
    setSaving(false);
    if (!res.ok) {
      showToast(res.error);
      return;
    }
    setCreateOpen(false);
    setSelectedEventId(res.event.id);
    showToast(
      `Scheduled "${res.event.title}" on ${provider === 'microsoft' ? 'Outlook Calendar' : 'Google Calendar'}`,
    );
    onRefresh();
  };

  const beginEditSelected = (): void => {
    if (!selectedEvent) return;
    const b = parseEventBounds(selectedEvent);
    setEditTitle(selectedEvent.title);
    setEditLocation(selectedEvent.location);
    setEditDescription(selectedEvent.description ?? '');
    setEditStart(b ? toLocalDateTimeInputValue(b.startDate) : '');
    setEditEnd(b ? toLocalDateTimeInputValue(b.endDate) : '');
    setEditing(true);
  };

  const handleSaveEdit = async (e: FormEvent): Promise<void> => {
    e.preventDefault();
    if (!selectedEvent || selectedEvent.source === 'ics') return;
    const startD = new Date(editStart);
    const endD = new Date(editEnd);
    if (
      !editTitle.trim() ||
      !Number.isFinite(startD.getTime()) ||
      !Number.isFinite(endD.getTime())
    ) {
      showToast('Enter a valid title and start/end time');
      return;
    }
    const safeEnd =
      endD.getTime() > startD.getTime() ? endD : new Date(startD.getTime() + 30 * 60_000);
    setSaving(true);
    const payload = {
      summary: editTitle.trim(),
      start: startD.toISOString(),
      end: safeEnd.toISOString(),
      location: editLocation.trim(),
      description: editDescription.trim(),
    };
    const res =
      selectedEvent.source === 'microsoft'
        ? await updateMicrosoftCalendarEvent(accessToken, selectedEvent.id, payload)
        : await updateGoogleCalendarEvent(accessToken, selectedEvent.id, payload);
    setSaving(false);
    if (!res.ok) {
      showToast(res.error);
      return;
    }
    setEditing(false);
    showToast(`Updated "${res.event.title}"`);
    onRefresh();
  };

  const handleQuickShiftDuration = async (
    ev: HubCalendarEvent,
    deltaMin: number,
  ): Promise<void> => {
    if (ev.source === 'ics' || ev.allDay) return;
    const b = parseEventBounds(ev);
    if (!b) return;
    const nextEnd = new Date(
      Math.max(b.startDate.getTime() + 15 * 60_000, b.endDate.getTime() + deltaMin * 60_000),
    );
    setSaving(true);
    const res =
      ev.source === 'microsoft'
        ? await updateMicrosoftCalendarEvent(accessToken, ev.id, {
            start: b.startDate.toISOString(),
            end: nextEnd.toISOString(),
          })
        : await updateGoogleCalendarEvent(accessToken, ev.id, {
            start: b.startDate.toISOString(),
            end: nextEnd.toISOString(),
          });
    setSaving(false);
    if (!res.ok) {
      showToast(res.error);
      return;
    }
    showToast(`Adjusted "${ev.title}" duration`);
    onRefresh();
  };

  const handleDropToSlot = async (day: Date, hour: number): Promise<void> => {
    setDropSlotKey(null);
    if (!dragEvent || dragEvent.source === 'ics') {
      setDragEvent(null);
      return;
    }
    const b = parseEventBounds(dragEvent);
    const durationMs = b ? Math.max(15, b.durationMinutes) * 60_000 : 45 * 60_000;
    const nextStart = new Date(day.getFullYear(), day.getMonth(), day.getDate(), hour, 0, 0, 0);
    const nextEnd = new Date(nextStart.getTime() + durationMs);
    const targetEvent = dragEvent;
    setDragEvent(null);

    const res =
      targetEvent.source === 'microsoft'
        ? await updateMicrosoftCalendarEvent(accessToken, targetEvent.id, {
            start: nextStart.toISOString(),
            end: nextEnd.toISOString(),
          })
        : await updateGoogleCalendarEvent(accessToken, targetEvent.id, {
            start: nextStart.toISOString(),
            end: nextEnd.toISOString(),
          });
    if (!res.ok) {
      showToast(res.error);
      return;
    }
    showToast(
      `Moved "${targetEvent.title}" to ${nextStart.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })} at ${formatHourLabel(hour)}`,
    );
    onRefresh();
  };

  const handleDeleteSelected = async (): Promise<void> => {
    if (!selectedEvent || selectedEvent.source === 'ics') return;
    setSaving(true);
    const res =
      selectedEvent.source === 'microsoft'
        ? await deleteMicrosoftCalendarEvent(accessToken, selectedEvent.id)
        : await deleteGoogleCalendarEvent(accessToken, selectedEvent.id);
    setSaving(false);
    if (!res.ok) {
      showToast(res.error);
      return;
    }
    showToast(`Removed "${selectedEvent.title}"`);
    setSelectedEventId(null);
    setEditing(false);
    onRefresh();
  };

  // Group events by local day for Agenda View
  const agendaGroups = useMemo(() => {
    const startMs = startOfLocalDay(anchorDate).getTime();
    const groups = new Map<string, { day: Date; items: HubCalendarEvent[] }>();
    for (const ev of filteredEvents) {
      const b = parseEventBounds(ev);
      if (!b) continue;
      if (b.endDate.getTime() < startMs) continue;
      const day = startOfLocalDay(b.startDate);
      const key = `${day.getFullYear()}-${day.getMonth()}-${day.getDate()}`;
      const existing = groups.get(key);
      if (existing) {
        existing.items.push(ev);
      } else {
        groups.set(key, { day, items: [ev] });
      }
    }
    return [...groups.values()].sort((a, b) => a.day.getTime() - b.day.getTime());
  }, [filteredEvents, anchorDate]);

  const nowMinutes = useMemo(() => {
    const d = new Date(nowTick);
    return d.getHours() * 60 + d.getMinutes();
  }, [nowTick]);

  const googleCount = events.filter((e) => e.source === 'google').length;
  const microsoftCount = events.filter((e) => e.source === 'microsoft').length;
  const icsCount = events.filter((e) => e.source === 'ics').length;

  return (
    <section className="df-cal-studio" aria-label="DayFlow Calendar Studio">
      {/* Left Rail: Mini-Month, Sources, Up Next */}
      <aside className="df-cal-sidebar">
        {canCreateAny ? (
          <button
            type="button"
            className="df-bento-cta df-cal-create-btn"
            onClick={() =>
              openCreateAt(
                new Date(
                  anchorDate.getFullYear(),
                  anchorDate.getMonth(),
                  anchorDate.getDate(),
                  10,
                  0,
                ),
              )
            }
          >
            <Icon name="plus" size={15} />
            <span>New Event</span>
          </button>
        ) : (
          <button
            type="button"
            className="df-bento-cta df-cal-create-btn"
            onClick={() => onOpenConnections('google')}
          >
            <Icon name="calendar-days" size={15} />
            <span>Connect Calendar</span>
            <span className="df-service-logo-pair" aria-hidden="true">
              <ServiceLogo id="gcal" size={14} />
              <ServiceLogo id="ocal" size={14} />
            </span>
          </button>
        )}

        {/* Mini Month Navigator */}
        <div className="df-cal-mini">
          <div className="df-cal-mini__head">
            <strong className="df-cal-mini__title">
              {miniMonthAnchor.toLocaleDateString('en-US', { month: 'long', year: 'numeric' })}
            </strong>
            <div className="df-cal-mini__nav">
              <button
                type="button"
                className="df-ws-icon-btn"
                aria-label="Previous month"
                onClick={() =>
                  setMiniMonthAnchor(
                    new Date(miniMonthAnchor.getFullYear(), miniMonthAnchor.getMonth() - 1, 1),
                  )
                }
              >
                <Icon name="chevron-left" size={14} />
              </button>
              <button
                type="button"
                className="df-ws-icon-btn"
                aria-label="Next month"
                onClick={() =>
                  setMiniMonthAnchor(
                    new Date(miniMonthAnchor.getFullYear(), miniMonthAnchor.getMonth() + 1, 1),
                  )
                }
              >
                <Icon name="chevron-right" size={14} />
              </button>
            </div>
          </div>
          <div className="df-cal-mini__weekdays" aria-hidden="true">
            {WEEKDAY_LABELS.map((w) => (
              <span key={w}>{w[0]}</span>
            ))}
          </div>
          <div className="df-cal-mini__grid">
            {miniMonthDays.map((day) => {
              const inMonth = day.getMonth() === miniMonthAnchor.getMonth();
              const isToday = isSameLocalDay(day, today);
              const isSelected = isSameLocalDay(day, anchorDate);
              const hasEvents = daysWithEventsSet.has(
                `${day.getFullYear()}-${day.getMonth()}-${day.getDate()}`,
              );
              return (
                <button
                  key={day.toISOString()}
                  type="button"
                  className={[
                    'df-cal-mini__day',
                    !inMonth ? 'df-cal-mini__day--muted' : '',
                    isToday ? 'df-cal-mini__day--today' : '',
                    isSelected ? 'df-cal-mini__day--selected' : '',
                  ]
                    .filter(Boolean)
                    .join(' ')}
                  onClick={() => {
                    setAnchorDate(day);
                    if (!inMonth) setMiniMonthAnchor(day);
                  }}
                >
                  <span>{day.getDate()}</span>
                  {hasEvents ? <i className="df-cal-mini__dot" aria-hidden="true" /> : null}
                </button>
              );
            })}
          </div>
        </div>

        {/* Connected Calendars */}
        <div className="df-cal-sources">
          <div className="df-cal-sources__head">
            <span>Calendars</span>
            <button
              type="button"
              className="df-cal-link-quiet"
              onClick={() => onOpenConnections('ics')}
            >
              + Add
            </button>
          </div>
          <label className="df-cal-source-row">
            <input
              type="checkbox"
              checked={showGoogle}
              onChange={(e) => setShowGoogle(e.target.checked)}
            />
            <span className="df-cal-swatch df-cal-tone--google" aria-hidden="true" />
            <span className="df-cal-source-row__label">
              <strong>Google Calendar</strong>
              <small>
                {googleStatus.connected && googleStatus.calendar
                  ? (googleStatus.email ?? 'Connected')
                  : 'Not connected'}
              </small>
            </span>
            <span className="df-ws-badge df-ws-tabular">{googleCount}</span>
            <ServiceLogo id="gcal" size={16} />
          </label>
          <label className="df-cal-source-row">
            <input
              type="checkbox"
              checked={showMicrosoft}
              onChange={(e) => setShowMicrosoft(e.target.checked)}
            />
            <span className="df-cal-swatch df-cal-tone--outlook" aria-hidden="true" />
            <span className="df-cal-source-row__label">
              <strong>Outlook Calendar</strong>
              <small>
                {microsoftStatus.connected && microsoftStatus.calendar
                  ? (microsoftStatus.email ?? 'Connected')
                  : 'Not connected'}
              </small>
            </span>
            <span className="df-ws-badge df-ws-tabular">{microsoftCount}</span>
            <ServiceLogo id="ocal" size={16} />
          </label>
          <label className="df-cal-source-row">
            <input
              type="checkbox"
              checked={showIcs}
              onChange={(e) => setShowIcs(e.target.checked)}
            />
            <span className="df-cal-swatch df-cal-tone--ics" aria-hidden="true" />
            <span className="df-cal-source-row__label">
              <strong>ICS &amp; Campus Feeds</strong>
              <small>
                {icsSubscriptions.length > 0
                  ? `${icsSubscriptions.length} subscribed`
                  : 'Canvas / Blackboard / iCloud'}
              </small>
            </span>
            <span className="df-ws-badge df-ws-tabular">{icsCount}</span>
            <ServiceLogo id="ics" size={15} />
          </label>
        </div>

        {/* Live Up-Next Spotlight */}
        {upNext ? (
          <div className="df-cal-upnext">
            <div className="df-cal-upnext__top">
              <span className="df-ws-badge">Up next</span>
              <span className="df-cal-upnext__countdown">
                {formatCountdown(upNext.start, upNext.end, nowTick)}
              </span>
            </div>
            <strong className="df-cal-upnext__title">{masked ? '••••' : upNext.title}</strong>
            <span className="df-hub-item__meta">{formatTimeRange(upNext)}</span>
            <div className="df-hub-item__actions">
              {upNext.meetingUrl ? (
                <a
                  className="df-bento-cta"
                  href={upNext.meetingUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  <Icon name="video" size={13} />
                  <span>Join now</span>
                </a>
              ) : null}
              <button
                type="button"
                className="df-bento-pill-btn"
                onClick={() => setSelectedEventId(upNext.id)}
              >
                Inspect
              </button>
            </div>
          </div>
        ) : null}
      </aside>

      {/* Center Canvas */}
      <div className="df-cal-main">
        <header className="df-cal-toolbar">
          <div className="df-cal-toolbar__left">
            <button
              type="button"
              className="df-bento-pill-btn"
              onClick={() => {
                setAnchorDate(today);
                setMiniMonthAnchor(today);
              }}
            >
              Today
            </button>
            <div className="df-cal-toolbar__arrows">
              <button
                type="button"
                className="df-ws-icon-btn"
                aria-label="Previous period"
                onClick={() => stepRange(-1)}
              >
                <Icon name="chevron-left" size={15} />
              </button>
              <button
                type="button"
                className="df-ws-icon-btn"
                aria-label="Next period"
                onClick={() => stepRange(1)}
              >
                <Icon name="chevron-right" size={15} />
              </button>
            </div>
            <h2 className="df-cal-toolbar__heading">{rangeHeading}</h2>
          </div>

          <div className="df-cal-toolbar__right">
            <label className="df-cal-search">
              <Icon name="search" size={14} />
              <input
                type="search"
                placeholder="Search events…"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                aria-label="Search calendar events"
              />
            </label>
            <fieldset className="df-mini-seg" aria-label="Calendar view mode">
              {(['month', 'week', 'day', 'agenda'] as const).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  className={viewMode === mode ? 'df-mini-seg__btn active' : 'df-mini-seg__btn'}
                  aria-pressed={viewMode === mode}
                  onClick={() => setViewMode(mode)}
                >
                  {mode[0]?.toUpperCase() + mode.slice(1)}
                </button>
              ))}
            </fieldset>
          </div>
        </header>

        {/* Create Event Sheet */}
        {createOpen ? (
          <form className="df-cal-create-sheet" onSubmit={(e) => void handleCreateSubmit(e)}>
            <div className="df-cal-create-sheet__head">
              <strong>Schedule new event</strong>
              <button
                type="button"
                className="df-ws-icon-btn"
                aria-label="Close new event form"
                onClick={() => setCreateOpen(false)}
              >
                <Icon name="x" size={14} />
              </button>
            </div>
            <div className="df-cal-create-grid">
              <label className="df-cal-field df-cal-field--wide">
                <span>Title</span>
                <input
                  type="text"
                  className="df-ws-search-input"
                  placeholder="Design review, 1:1, Lecture…"
                  value={createTitle}
                  onChange={(e) => setCreateTitle(e.target.value)}
                  required
                />
              </label>
              <label className="df-cal-field">
                <span>Start</span>
                <input
                  type="datetime-local"
                  className="df-ws-search-input"
                  value={createStart}
                  onChange={(e) => setCreateStart(e.target.value)}
                  required
                />
              </label>
              <label className="df-cal-field">
                <span>End</span>
                <input
                  type="datetime-local"
                  className="df-ws-search-input"
                  value={createEnd}
                  onChange={(e) => setCreateEnd(e.target.value)}
                  required
                />
              </label>
              <label className="df-cal-field">
                <span>Location</span>
                <input
                  type="text"
                  className="df-ws-search-input"
                  placeholder="Room, address, or link"
                  value={createLocation}
                  onChange={(e) => setCreateLocation(e.target.value)}
                />
              </label>
              <label className="df-cal-field">
                <span>Attendees (comma-separated emails)</span>
                <input
                  type="text"
                  className="df-ws-search-input"
                  placeholder="alex@company.com, team@school.edu"
                  value={createAttendees}
                  onChange={(e) => setCreateAttendees(e.target.value)}
                />
              </label>
              <label className="df-cal-field df-cal-field--wide">
                <span>Notes / Agenda</span>
                <textarea
                  rows={2}
                  className="df-cal-textarea"
                  placeholder="Optional agenda or meeting context"
                  value={createDescription}
                  onChange={(e) => setCreateDescription(e.target.value)}
                />
              </label>
            </div>
            <div className="df-cal-create-sheet__foot">
              <div className="df-cal-create-toggles">
                {canCreateGoogle && canCreateMicrosoft ? (
                  <fieldset className="df-hub-tabs" aria-label="Target calendar provider">
                    <button
                      type="button"
                      className="df-cat-chip"
                      aria-pressed={createProvider === 'google'}
                      onClick={() => setCreateProvider('google')}
                    >
                      Google Calendar
                    </button>
                    <button
                      type="button"
                      className="df-cat-chip"
                      aria-pressed={createProvider === 'microsoft'}
                      onClick={() => setCreateProvider('microsoft')}
                    >
                      Outlook Calendar
                    </button>
                  </fieldset>
                ) : null}
                <button
                  type="button"
                  className="df-cat-chip"
                  aria-pressed={createOnlineMeeting}
                  onClick={() => setCreateOnlineMeeting((v) => !v)}
                >
                  <Icon name="video" size={13} />
                  <span>
                    {(canCreateGoogle && canCreateMicrosoft
                      ? createProvider
                      : canCreateMicrosoft
                        ? 'microsoft'
                        : 'google') === 'microsoft'
                      ? 'Add Teams meeting'
                      : 'Add Google Meet'}
                  </span>
                </button>
                <button
                  type="button"
                  className="df-cat-chip"
                  aria-pressed={createAllDay}
                  onClick={() => setCreateAllDay((v) => !v)}
                >
                  All day
                </button>
              </div>
              <div className="df-hub-item__actions">
                <button
                  type="button"
                  className="df-bento-pill-btn"
                  onClick={() => setCreateOpen(false)}
                >
                  Cancel
                </button>
                <button type="submit" className="df-bento-cta" disabled={saving}>
                  {saving ? 'Scheduling…' : 'Create event'}
                </button>
              </div>
            </div>
          </form>
        ) : null}

        {/* MONTH VIEW */}
        {viewMode === 'month' ? (
          <section className="df-cal-month" aria-label="Month calendar">
            <div className="df-cal-month__header" aria-hidden="true">
              {WEEKDAY_LABELS.map((w) => (
                <div key={w} className="df-cal-month__weekday">
                  {w}
                </div>
              ))}
            </div>
            <div className="df-cal-month__cells">
              {monthDays.map((day) => {
                const inMonth = day.getMonth() === anchorDate.getMonth();
                const isToday = isSameLocalDay(day, today);
                const dayEvents = filteredEvents.filter((ev) => {
                  const b = parseEventBounds(ev);
                  return b ? isSameLocalDay(b.startDate, day) : false;
                });
                return (
                  <div
                    key={day.toISOString()}
                    className={[
                      'df-cal-month__cell',
                      !inMonth ? 'df-cal-month__cell--muted' : '',
                      isToday ? 'df-cal-month__cell--today' : '',
                    ]
                      .filter(Boolean)
                      .join(' ')}
                  >
                    <div className="df-cal-month__cell-top">
                      <button
                        type="button"
                        className={
                          isToday
                            ? 'df-cal-month__date df-cal-month__date--today'
                            : 'df-cal-month__date'
                        }
                        onClick={() => {
                          setAnchorDate(day);
                          setViewMode('day');
                        }}
                      >
                        {day.getDate()}
                      </button>
                      {canCreateAny ? (
                        <button
                          type="button"
                          className="df-cal-month__add"
                          aria-label={`Add event on ${day.toDateString()}`}
                          onClick={() =>
                            openCreateAt(
                              new Date(day.getFullYear(), day.getMonth(), day.getDate(), 10, 0),
                            )
                          }
                        >
                          +
                        </button>
                      ) : null}
                    </div>
                    <div className="df-cal-month__events">
                      {dayEvents.slice(0, 3).map((ev) => (
                        <button
                          key={`${ev.source}-${ev.id}-${ev.start}`}
                          type="button"
                          className={[
                            'df-cal-chip',
                            sourceToneClass(ev.source),
                            selectedEventId === ev.id ? 'df-cal-chip--selected' : '',
                          ]
                            .filter(Boolean)
                            .join(' ')}
                          onClick={() => {
                            setSelectedEventId(ev.id);
                            setEditing(false);
                          }}
                        >
                          <span className="df-cal-chip__title">{masked ? '••••' : ev.title}</span>
                        </button>
                      ))}
                      {dayEvents.length > 3 ? (
                        <button
                          type="button"
                          className="df-cal-month__more"
                          onClick={() => {
                            setAnchorDate(day);
                            setViewMode('day');
                          }}
                        >
                          +{dayEvents.length - 3} more
                        </button>
                      ) : null}
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        ) : null}

        {/* WEEK & DAY TIME-GRID VIEW */}
        {viewMode === 'week' || viewMode === 'day' ? (
          <div className="df-cal-timegrid-wrap">
            {/* Day Column Headers + All-Day Strip */}
            <div
              className="df-cal-timegrid-head"
              style={{
                gridTemplateColumns: `60px repeat(${visibleTimeDays.length}, minmax(0, 1fr))`,
              }}
            >
              <div className="df-cal-timegrid-gutter">All day</div>
              {visibleTimeDays.map((day) => {
                const isToday = isSameLocalDay(day, today);
                const allDayEvents = filteredEvents.filter((ev) => {
                  if (!ev.allDay) return false;
                  const b = parseEventBounds(ev);
                  return b ? isSameLocalDay(b.startDate, day) : false;
                });
                return (
                  <div
                    key={day.toISOString()}
                    className={isToday ? 'df-cal-dayhead df-cal-dayhead--today' : 'df-cal-dayhead'}
                  >
                    <div className="df-cal-dayhead__top">
                      <span>{WEEKDAY_LABELS[day.getDay()]}</span>
                      <strong>{day.getDate()}</strong>
                    </div>
                    {allDayEvents.length > 0 ? (
                      <div className="df-cal-allday-list">
                        {allDayEvents.map((ev) => (
                          <button
                            key={`${ev.source}-${ev.id}`}
                            type="button"
                            className={`df-cal-chip ${sourceToneClass(ev.source)}`}
                            onClick={() => {
                              setSelectedEventId(ev.id);
                              setEditing(false);
                            }}
                          >
                            {masked ? '••••' : ev.title}
                          </button>
                        ))}
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </div>

            {/* Scrollable 24-hour Grid */}
            <div ref={timeGridRef} className="df-cal-timegrid-scroll">
              <div
                className="df-cal-timegrid-body"
                style={{
                  gridTemplateColumns: `60px repeat(${visibleTimeDays.length}, minmax(0, 1fr))`,
                  height: `${24 * HOUR_HEIGHT}px`,
                }}
              >
                {/* Hour Labels Rail */}
                <div className="df-cal-hours-col" aria-hidden="true">
                  {HOURS.map((hr) => (
                    <div
                      key={hr}
                      className="df-cal-hour-label"
                      style={{ height: `${HOUR_HEIGHT}px` }}
                    >
                      {hr > 0 ? formatHourLabel(hr) : ''}
                    </div>
                  ))}
                </div>

                {/* Day Columns */}
                {visibleTimeDays.map((day) => {
                  const isToday = isSameLocalDay(day, today);
                  const dayEvents = filteredEvents.filter((ev) => {
                    if (ev.allDay) return false;
                    const b = parseEventBounds(ev);
                    return b ? isSameLocalDay(b.startDate, day) : false;
                  });
                  const positioned = computeOverlappingColumns(dayEvents, day);
                  return (
                    <div key={day.toISOString()} className="df-cal-day-col">
                      {HOURS.map((hr) => {
                        const slotKey = `${day.toISOString()}-${hr}`;
                        return (
                          <button
                            key={hr}
                            type="button"
                            className={
                              dropSlotKey === slotKey
                                ? 'df-cal-hour-slot df-cal-hour-slot--drop'
                                : 'df-cal-hour-slot'
                            }
                            style={{ height: `${HOUR_HEIGHT}px` }}
                            aria-label={`Schedule on ${day.toDateString()} at ${formatHourLabel(hr)}`}
                            onClick={() => {
                              if (canCreateAny) {
                                openCreateAt(
                                  new Date(day.getFullYear(), day.getMonth(), day.getDate(), hr, 0),
                                );
                              }
                            }}
                            onDragOver={(e) => {
                              if (dragEvent && dragEvent.source !== 'ics') {
                                e.preventDefault();
                                setDropSlotKey(slotKey);
                              }
                            }}
                            onDragLeave={() => {
                              if (dropSlotKey === slotKey) setDropSlotKey(null);
                            }}
                            onDrop={(e) => {
                              e.preventDefault();
                              void handleDropToSlot(day, hr);
                            }}
                          />
                        );
                      })}

                      {/* Live Current-Time Needle */}
                      {isToday ? (
                        <div
                          className="df-cal-now-line"
                          style={{ top: `${(nowMinutes / 60) * HOUR_HEIGHT}px` }}
                          aria-hidden="true"
                        >
                          <span className="df-cal-now-line__dot" />
                        </div>
                      ) : null}

                      {/* Positioned Event Blocks */}
                      {positioned.map((pos) => {
                        const topPx = (pos.startMinutes / 60) * HOUR_HEIGHT;
                        const heightPx = Math.max(
                          24,
                          ((pos.endMinutes - pos.startMinutes) / 60) * HOUR_HEIGHT - 2,
                        );
                        const widthPct = 100 / pos.colCount;
                        const leftPct = pos.colIndex * widthPct;
                        const ev = pos.event;
                        const draggable = ev.source !== 'ics';
                        return (
                          <button
                            key={`${ev.source}-${ev.id}-${ev.start}`}
                            type="button"
                            draggable={draggable}
                            onDragStart={() => setDragEvent(ev)}
                            onDragEnd={() => {
                              setDragEvent(null);
                              setDropSlotKey(null);
                            }}
                            className={[
                              'df-cal-block',
                              sourceToneClass(ev.source),
                              selectedEventId === ev.id ? 'df-cal-block--selected' : '',
                            ]
                              .filter(Boolean)
                              .join(' ')}
                            style={{
                              top: `${topPx}px`,
                              height: `${heightPx}px`,
                              left: `calc(${leftPct}% + 2px)`,
                              width: `calc(${widthPct}% - 4px)`,
                            }}
                            onClick={(e) => {
                              e.stopPropagation();
                              setSelectedEventId(ev.id);
                              setEditing(false);
                            }}
                          >
                            <span className="df-cal-block__head">
                              <strong>{masked ? '••••' : ev.title}</strong>
                              {ev.meetingUrl ? <Icon name="video" size={11} /> : null}
                            </span>
                            {heightPx >= 40 ? (
                              <span className="df-cal-block__time">{formatTimeRange(ev)}</span>
                            ) : null}
                            {heightPx >= 58 && ev.location ? (
                              <span className="df-cal-block__loc">
                                {masked ? '••••' : ev.location}
                              </span>
                            ) : null}
                          </button>
                        );
                      })}
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        ) : null}

        {/* AGENDA VIEW */}
        {viewMode === 'agenda' ? (
          <div className="df-cal-agenda">
            {agendaGroups.length > 0 ? (
              agendaGroups.map(({ day, items }) => {
                const isToday = isSameLocalDay(day, today);
                return (
                  <section key={day.toISOString()} className="df-cal-agenda__day">
                    <div className="df-cal-agenda__date">
                      <span className="df-cal-agenda__dow">{WEEKDAY_LABELS[day.getDay()]}</span>
                      <strong className={isToday ? 'df-cal-agenda__num--today' : ''}>
                        {day.getDate()}
                      </strong>
                      <small>{day.toLocaleDateString('en-US', { month: 'short' })}</small>
                    </div>
                    <div className="df-cal-agenda__items">
                      {items.map((ev) => (
                        <div
                          key={`${ev.source}-${ev.id}-${ev.start}`}
                          className={`df-cal-agenda-card ${sourceToneClass(ev.source)}`}
                        >
                          <div className="df-cal-agenda-card__main">
                            <div className="df-hub-item__top">
                              <button
                                type="button"
                                className="df-cal-agenda-card__title"
                                onClick={() => {
                                  setSelectedEventId(ev.id);
                                  setEditing(false);
                                }}
                              >
                                {masked ? '••••' : ev.title}
                              </button>
                              <span className="df-ws-badge">{sourceLabel(ev)}</span>
                            </div>
                            <span className="df-hub-item__meta">
                              {formatTimeRange(ev)}
                              {ev.location ? ` · ${masked ? '••••' : ev.location}` : ''}
                              {ev.attendees && ev.attendees.length > 0
                                ? ` · ${ev.attendees.length} ${ev.attendees.length === 1 ? 'attendee' : 'attendees'}`
                                : ''}
                            </span>
                          </div>
                          <div className="df-hub-item__actions">
                            {ev.meetingUrl ? (
                              <a
                                className="df-bento-cta"
                                href={ev.meetingUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                              >
                                <Icon name="video" size={13} />
                                <span>Join</span>
                              </a>
                            ) : null}
                            <button
                              type="button"
                              className="df-bento-pill-btn"
                              onClick={() => {
                                setSelectedEventId(ev.id);
                                setEditing(false);
                              }}
                            >
                              Details
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  </section>
                );
              })
            ) : (
              <div className="df-hub-item">
                <p className="df-hub-item__snippet">
                  No upcoming events match your current calendar filters.
                </p>
              </div>
            )}
          </div>
        ) : null}
      </div>

      {/* Right Event Inspector Drawer */}
      {selectedEvent ? (
        <aside className="df-cal-inspector" aria-label="Event details">
          <div className="df-cal-inspector__head">
            <span className={`df-cal-pill-tag ${sourceToneClass(selectedEvent.source)}`}>
              {sourceLabel(selectedEvent)}
            </span>
            <button
              type="button"
              className="df-ws-icon-btn"
              aria-label="Close event inspector"
              onClick={() => {
                setSelectedEventId(null);
                setEditing(false);
              }}
            >
              <Icon name="x" size={14} />
            </button>
          </div>

          {editing ? (
            <form className="df-cal-edit-form" onSubmit={(e) => void handleSaveEdit(e)}>
              <label className="df-cal-field">
                <span>Title</span>
                <input
                  type="text"
                  className="df-ws-search-input"
                  value={editTitle}
                  onChange={(e) => setEditTitle(e.target.value)}
                  required
                />
              </label>
              <label className="df-cal-field">
                <span>Start</span>
                <input
                  type="datetime-local"
                  className="df-ws-search-input"
                  value={editStart}
                  onChange={(e) => setEditStart(e.target.value)}
                  required
                />
              </label>
              <label className="df-cal-field">
                <span>End</span>
                <input
                  type="datetime-local"
                  className="df-ws-search-input"
                  value={editEnd}
                  onChange={(e) => setEditEnd(e.target.value)}
                  required
                />
              </label>
              <label className="df-cal-field">
                <span>Location</span>
                <input
                  type="text"
                  className="df-ws-search-input"
                  value={editLocation}
                  onChange={(e) => setEditLocation(e.target.value)}
                />
              </label>
              <label className="df-cal-field">
                <span>Description</span>
                <textarea
                  rows={3}
                  className="df-cal-textarea"
                  value={editDescription}
                  onChange={(e) => setEditDescription(e.target.value)}
                />
              </label>
              <div className="df-hub-item__actions">
                <button type="submit" className="df-bento-cta" disabled={saving}>
                  {saving ? 'Saving…' : 'Save changes'}
                </button>
                <button
                  type="button"
                  className="df-bento-pill-btn"
                  onClick={() => setEditing(false)}
                >
                  Cancel
                </button>
              </div>
            </form>
          ) : (
            <>
              <h3 className="df-cal-inspector__title">{masked ? '••••' : selectedEvent.title}</h3>
              <div className="df-cal-inspector__meta-list">
                <div className="df-cal-inspector__row">
                  <Icon name="clock-3" size={14} />
                  <span>
                    {formatEventTime(selectedEvent.start, selectedEvent.allDay)} ·{' '}
                    {formatTimeRange(selectedEvent)}
                  </span>
                </div>
                {selectedEvent.location ? (
                  <div className="df-cal-inspector__row">
                    <Icon name="map-pin" size={14} />
                    <span>{masked ? '••••' : selectedEvent.location}</span>
                  </div>
                ) : null}
                {selectedEvent.organizer ? (
                  <div className="df-cal-inspector__row">
                    <Icon name="user" size={14} />
                    <span>Organizer: {masked ? '••••' : selectedEvent.organizer}</span>
                  </div>
                ) : null}
              </div>

              {selectedEvent.meetingUrl ? (
                <a
                  className="df-bento-cta df-cal-join-cta"
                  href={selectedEvent.meetingUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  <Icon name="video" size={15} />
                  <span>Join video meeting</span>
                  <Icon name="arrow-up-right" size={13} />
                </a>
              ) : null}

              {selectedEvent.source !== 'ics' && !selectedEvent.allDay ? (
                <div className="df-cal-quick-dur">
                  <span className="df-hub-item__meta">Quick adjust:</span>
                  <button
                    type="button"
                    className="df-cat-chip"
                    disabled={saving}
                    onClick={() => void handleQuickShiftDuration(selectedEvent, -15)}
                  >
                    −15m
                  </button>
                  <button
                    type="button"
                    className="df-cat-chip"
                    disabled={saving}
                    onClick={() => void handleQuickShiftDuration(selectedEvent, 15)}
                  >
                    +15m
                  </button>
                  <button
                    type="button"
                    className="df-cat-chip"
                    disabled={saving}
                    onClick={() => void handleQuickShiftDuration(selectedEvent, 30)}
                  >
                    +30m
                  </button>
                </div>
              ) : null}

              {selectedEvent.description ? (
                <div className="df-cal-inspector__section">
                  <span className="df-hub-dock-label">Notes</span>
                  <p className="df-hub-item__snippet">
                    {masked ? 'Masked by Privacy Curtain' : selectedEvent.description}
                  </p>
                </div>
              ) : null}

              {selectedEvent.attendees && selectedEvent.attendees.length > 0 ? (
                <div className="df-cal-inspector__section">
                  <span className="df-hub-dock-label">
                    Attendees ({selectedEvent.attendees.length})
                  </span>
                  <div className="df-cal-attendees">
                    {selectedEvent.attendees.map((att) => (
                      <div key={att.email || att.name} className="df-cal-attendee">
                        <span>{masked ? '••••' : att.name || att.email}</span>
                        <span className="df-ws-badge">{att.status}</span>
                      </div>
                    ))}
                  </div>
                </div>
              ) : null}

              <div className="df-cal-inspector__actions">
                <button
                  type="button"
                  className="df-bento-pill-btn"
                  onClick={() => {
                    const emails = (selectedEvent.attendees ?? [])
                      .filter((a) => !a.self && a.email)
                      .map((a) => a.email)
                      .join(', ');
                    onEmailAttendees({
                      to: emails,
                      subject: `Follow-up: ${selectedEvent.title}`,
                      heading: `Notes & next steps — ${selectedEvent.title}`,
                      body: `Thanks for joining "${selectedEvent.title}" (${formatEventTime(selectedEvent.start, selectedEvent.allDay)}).\n\nKey takeaways:\n• \n\nNext steps:\n• `,
                    });
                  }}
                >
                  <Icon name="mail" size={13} />
                  <span>Email attendees</span>
                </button>
                <button
                  type="button"
                  className="df-bento-pill-btn"
                  onClick={() =>
                    onOpenGlancePrompt(
                      `Help me prepare a 3-bullet agenda and key questions for "${selectedEvent.title}" (${formatEventTime(selectedEvent.start, selectedEvent.allDay)}).`,
                    )
                  }
                >
                  <Icon name="sparkles" size={13} />
                  <span>Prep with Glance</span>
                </button>
                <button
                  type="button"
                  className="df-bento-pill-btn"
                  onClick={() => onTakeNotes(selectedEvent)}
                >
                  <Icon name="file-text" size={13} />
                  <span>Take notes</span>
                </button>
                {selectedEvent.url ? (
                  <a
                    className="df-bento-pill-btn"
                    href={selectedEvent.url}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    <span>Open source</span>
                    <Icon name="arrow-up-right" size={13} />
                  </a>
                ) : null}
                {selectedEvent.source !== 'ics' ? (
                  <>
                    <button type="button" className="df-bento-pill-btn" onClick={beginEditSelected}>
                      Edit
                    </button>
                    <button
                      type="button"
                      className="df-bento-pill-btn df-cal-btn-danger"
                      disabled={saving}
                      onClick={() => void handleDeleteSelected()}
                    >
                      <Icon name="trash-2" size={13} />
                      <span>Delete</span>
                    </button>
                  </>
                ) : null}
              </div>
            </>
          )}
        </aside>
      ) : null}
    </section>
  );
}
