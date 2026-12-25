import { describe, expect, it } from 'vitest';
import { resolveWorkspaceShortcut, type ShortcutContext } from './shortcuts';
import { computeTickerDurationSeconds } from './Ticker';

function ctx(overrides: Partial<ShortcutContext> = {}): ShortcutContext {
  return {
    key: '',
    altKey: false,
    ctrlKey: false,
    metaKey: false,
    isEditableTarget: false,
    menuOpen: false,
    dialogOpen: false,
    kioskMode: false,
    route: 'overview',
    singleKeyEnabled: true,
    ...overrides,
  };
}

describe('resolveWorkspaceShortcut', () => {
  it('enforces exact layered Escape priority: menu -> dialog -> kiosk -> orbit', () => {
    expect(
      resolveWorkspaceShortcut(
        ctx({ key: 'Escape', menuOpen: true, dialogOpen: true, kioskMode: true, route: 'orbit' }),
      ),
    ).toBe('close-menu');

    expect(
      resolveWorkspaceShortcut(
        ctx({ key: 'Escape', dialogOpen: true, kioskMode: true, route: 'orbit' }),
      ),
    ).toBe('close-dialog');

    expect(resolveWorkspaceShortcut(ctx({ key: 'Escape', kioskMode: true, route: 'orbit' }))).toBe(
      'exit-kiosk',
    );

    expect(resolveWorkspaceShortcut(ctx({ key: 'Escape', route: 'orbit' }))).toBe('exit-orbit');
    expect(resolveWorkspaceShortcut(ctx({ key: 'Escape', route: 'overview' }))).toBeNull();
  });

  it('maps T, P, G, and / hotkeys when safe and suppresses them in inputs or with modifiers', () => {
    expect(resolveWorkspaceShortcut(ctx({ key: 't' }))).toBe('open-tune');
    expect(resolveWorkspaceShortcut(ctx({ key: 'P' }))).toBe('toggle-privacy');
    expect(resolveWorkspaceShortcut(ctx({ key: 'g' }))).toBe('toggle-glance');
    expect(resolveWorkspaceShortcut(ctx({ key: '/' }))).toBe('open-search');

    expect(resolveWorkspaceShortcut(ctx({ key: 't', isEditableTarget: true }))).toBeNull();
    expect(resolveWorkspaceShortcut(ctx({ key: 'p', ctrlKey: true }))).toBeNull();
    expect(resolveWorkspaceShortcut(ctx({ key: 'p', metaKey: true }))).toBeNull();
    expect(resolveWorkspaceShortcut(ctx({ key: 'g', dialogOpen: true }))).toBeNull();
  });
});

describe('resolveWorkspaceShortcut: ⌘K and rapid triage (D-18, D-19)', () => {
  it('opens the palette on Cmd+K or Ctrl+K, even from a text field, but not over a dialog', () => {
    expect(resolveWorkspaceShortcut(ctx({ key: 'k', metaKey: true }))).toBe('open-palette');
    expect(resolveWorkspaceShortcut(ctx({ key: 'k', ctrlKey: true }))).toBe('open-palette');
    expect(resolveWorkspaceShortcut(ctx({ key: 'K', ctrlKey: true }))).toBe('open-palette');
    expect(resolveWorkspaceShortcut(ctx({ key: 'k', ctrlKey: true, isEditableTarget: true }))).toBe(
      'open-palette',
    );
    expect(resolveWorkspaceShortcut(ctx({ key: 'k', metaKey: true, dialogOpen: true }))).toBeNull();
    expect(resolveWorkspaceShortcut(ctx({ key: 'k', ctrlKey: true, altKey: true }))).toBeNull();
  });

  it('maps J/K/S/X/M/Z to focus, snooze, shelve, mute and undo', () => {
    expect(resolveWorkspaceShortcut(ctx({ key: 'j' }))).toBe('focus-next');
    expect(resolveWorkspaceShortcut(ctx({ key: 'k' }))).toBe('focus-prev');
    expect(resolveWorkspaceShortcut(ctx({ key: 's' }))).toBe('snooze');
    expect(resolveWorkspaceShortcut(ctx({ key: 'X' }))).toBe('shelve');
    expect(resolveWorkspaceShortcut(ctx({ key: 'm' }))).toBe('mute');
    expect(resolveWorkspaceShortcut(ctx({ key: 'z' }))).toBe('undo');
    expect(resolveWorkspaceShortcut(ctx({ key: 'k', route: 'orbit' }))).toBe('focus-prev');
  });

  it('ignores triage keys while editing, over a dialog or with a modifier', () => {
    for (const key of ['j', 'k', 's', 'x', 'm', 'z']) {
      expect(resolveWorkspaceShortcut(ctx({ key, isEditableTarget: true }))).toBeNull();
      expect(resolveWorkspaceShortcut(ctx({ key, dialogOpen: true }))).toBeNull();
      expect(resolveWorkspaceShortcut(ctx({ key, altKey: true }))).toBeNull();
      // ⌘K is the palette chord; every other ⌘ chord is the browser's.
      if (key !== 'k') expect(resolveWorkspaceShortcut(ctx({ key, metaKey: true }))).toBeNull();
    }
    // Ctrl+S / Ctrl+Z stay the browser's.
    expect(resolveWorkspaceShortcut(ctx({ key: 's', ctrlKey: true }))).toBeNull();
    expect(resolveWorkspaceShortcut(ctx({ key: 'z', ctrlKey: true }))).toBeNull();
  });

  it('suppresses off-screen board triage & Why keys while on Hub while keeping global shell hotkeys', () => {
    for (const key of ['j', 'k', 's', 'x', 'm', 'z', '?', 'w']) {
      expect(resolveWorkspaceShortcut(ctx({ key, route: 'hub' }))).toBeNull();
    }
    expect(resolveWorkspaceShortcut(ctx({ key: 't', route: 'hub' }))).toBe('open-tune');
    expect(resolveWorkspaceShortcut(ctx({ key: 'p', route: 'hub' }))).toBe('toggle-privacy');
    expect(resolveWorkspaceShortcut(ctx({ key: 'g', route: 'hub' }))).toBe('toggle-glance');
    expect(resolveWorkspaceShortcut(ctx({ key: 'k', ctrlKey: true, route: 'hub' }))).toBe(
      'open-palette',
    );
  });

  it('keeps single letters out of the chats, but not Ctrl K', () => {
    for (const key of ['t', 'p', 'g', '/', '?']) {
      expect(resolveWorkspaceShortcut(ctx({ key, route: 'messages' }))).toBeNull();
    }
    expect(resolveWorkspaceShortcut(ctx({ key: 'k', ctrlKey: true, route: 'messages' }))).toBe(
      'open-palette',
    );
  });

  it('turns every single-character shortcut off when singleKeyEnabled is false (WCAG 2.1.4)', () => {
    for (const key of ['t', 'p', 'g', '/', 'j', 'k', 's', 'x', 'm', 'z', 'T', 'S']) {
      expect(resolveWorkspaceShortcut(ctx({ key, singleKeyEnabled: false }))).toBeNull();
    }
    expect(
      resolveWorkspaceShortcut(ctx({ key: 'k', ctrlKey: true, singleKeyEnabled: false })),
    ).toBe('open-palette');
    expect(
      resolveWorkspaceShortcut(ctx({ key: 'Escape', dialogOpen: true, singleKeyEnabled: false })),
    ).toBe('close-dialog');
  });
});

describe('resolveWorkspaceShortcut: Shift+T quick tune (05-26)', () => {
  it('Shift+T opens the quick tune popover; T and Caps Lock T open the board', () => {
    expect(resolveWorkspaceShortcut(ctx({ key: 'T', shiftKey: true }))).toBe('quick-tune');
    expect(resolveWorkspaceShortcut(ctx({ key: 't' }))).toBe('open-tune');
    expect(resolveWorkspaceShortcut(ctx({ key: 'T', shiftKey: false }))).toBe('open-tune');
    expect(resolveWorkspaceShortcut(ctx({ key: 'T' }))).toBe('open-tune');
  });

  it('Shift+T follows the single-key, editing, dialog and modifier guards', () => {
    const shiftT = { key: 'T', shiftKey: true } as const;
    expect(resolveWorkspaceShortcut(ctx({ ...shiftT, singleKeyEnabled: false }))).toBeNull();
    expect(resolveWorkspaceShortcut(ctx({ ...shiftT, isEditableTarget: true }))).toBeNull();
    expect(resolveWorkspaceShortcut(ctx({ ...shiftT, dialogOpen: true }))).toBeNull();
    expect(resolveWorkspaceShortcut(ctx({ ...shiftT, metaKey: true }))).toBeNull();
  });
});

describe('resolveWorkspaceShortcut: the Why overlay (BOARD-04, DF-042)', () => {
  it('? holds the overlay on keydown and releases it on keyup; W latches it', () => {
    expect(resolveWorkspaceShortcut(ctx({ key: '?' }))).toBe('why-hold');
    expect(resolveWorkspaceShortcut(ctx({ key: '?', phase: 'up' }))).toBe('why-release');
    expect(resolveWorkspaceShortcut(ctx({ key: 'w' }))).toBe('why-latch');
    expect(resolveWorkspaceShortcut(ctx({ key: 'W' }))).toBe('why-latch');
    expect(resolveWorkspaceShortcut(ctx({ key: 'w', route: 'orbit' }))).toBe('why-latch');
  });

  it("keeps '/' as search on keydown (no regression) and lets its keyup release a held ?", () => {
    expect(resolveWorkspaceShortcut(ctx({ key: '/' }))).toBe('open-search');
    // Shift let go before '/': the keyup reports '/', and a held overlay must still close.
    expect(resolveWorkspaceShortcut(ctx({ key: '/', phase: 'up' }))).toBe('why-release');
  });

  it('produces nothing else on keyup', () => {
    for (const key of ['w', 't', 'j', 'Escape', 'k']) {
      expect(resolveWorkspaceShortcut(ctx({ key, phase: 'up' }))).toBeNull();
    }
    expect(resolveWorkspaceShortcut(ctx({ key: 'k', ctrlKey: true, phase: 'up' }))).toBeNull();
  });

  it('a keyup release always resolves, so a held overlay can never stick open', () => {
    for (const extra of [
      { singleKeyEnabled: false },
      { dialogOpen: true },
      { isEditableTarget: true },
    ]) {
      expect(resolveWorkspaceShortcut(ctx({ key: '?', phase: 'up', ...extra }))).toBe(
        'why-release',
      );
    }
  });

  it('? and W follow the single-key gate (WCAG 2.1.4), the editing guard and the dialog guard', () => {
    for (const key of ['?', 'w', 'W']) {
      expect(resolveWorkspaceShortcut(ctx({ key, singleKeyEnabled: false }))).toBeNull();
      expect(resolveWorkspaceShortcut(ctx({ key, isEditableTarget: true }))).toBeNull();
      expect(resolveWorkspaceShortcut(ctx({ key, dialogOpen: true }))).toBeNull();
      expect(resolveWorkspaceShortcut(ctx({ key, metaKey: true }))).toBeNull();
    }
  });

  it('Escape layering: menu → dialog → Why overlay → kiosk → orbit', () => {
    const all = { key: 'Escape', whyOpen: true, kioskMode: true, route: 'orbit' as const };
    expect(resolveWorkspaceShortcut(ctx({ ...all, menuOpen: true, dialogOpen: true }))).toBe(
      'close-menu',
    );
    expect(resolveWorkspaceShortcut(ctx({ ...all, dialogOpen: true }))).toBe('close-dialog');
    expect(resolveWorkspaceShortcut(ctx(all))).toBe('why-close');
    expect(resolveWorkspaceShortcut(ctx({ ...all, whyOpen: false }))).toBe('exit-kiosk');
    expect(resolveWorkspaceShortcut(ctx({ key: 'Escape', whyOpen: true }))).toBe('why-close');
    expect(
      resolveWorkspaceShortcut(ctx({ key: 'Escape', whyOpen: true, singleKeyEnabled: false })),
    ).toBe('why-close');
  });
});

describe('computeTickerDurationSeconds', () => {
  it('scales ticker speed cleanly within [28, 180] bounds', () => {
    const items = [
      { tag: 'Around town', body: 'Transit service update on three weekend rail lines' },
      { tag: 'World news', body: 'International trade summit wraps with tariff pause' },
      { tag: 'Markets', body: 'ETH / USD up 2.1% on elevated spot volume' },
    ];
    const gentle = computeTickerDurationSeconds(items, 'gentle');
    const slow = computeTickerDurationSeconds(items, 'slow');
    const steady = computeTickerDurationSeconds(items, 'steady');

    expect(gentle).toBeGreaterThanOrEqual(slow);
    expect(slow).toBeGreaterThanOrEqual(steady);
    expect(steady).toBeGreaterThanOrEqual(28);
    expect(gentle).toBeLessThanOrEqual(180);
  });
});
