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
