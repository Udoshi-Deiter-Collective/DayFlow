import { MASK } from '@dayflow/ui';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  curtainedNamesFor,
  FINANCIAL_WATCH_IDS,
  getCurtainedNames,
  HIDDEN_WATCH,
  isCurtained,
  maskCurtainedNames,
  setCurtainedNames,
  subscribeCurtainedNames,
} from './curtain';

afterEach(() => {
  setCurtainedNames([]);
});

describe('isCurtained (TUNE-04)', () => {
  it('curtains the default financial Watches', () => {
    expect([...FINANCIAL_WATCH_IDS].sort()).toEqual(['1', '2', 'fintech', 'solana']);
    for (const id of FINANCIAL_WATCH_IDS) expect(isCurtained({ id }, true)).toBe(true);
  });

  it('leaves ordinary Watches alone and curtains the ones marked private', () => {
    expect(isCurtained({ id: 'fintech' }, true)).toBe(true);
    expect(isCurtained({ id: 'world' }, true)).toBe(false);
    expect(isCurtained({ id: 'world', private: true }, true)).toBe(true);
    expect(isCurtained({ id: 'world', private: false }, true)).toBe(false);
  });

  it('curtains custom Fintech and Markets Watches by kind', () => {
    expect(isCurtained({ id: 'w-9', kind: 'Fintech' }, true)).toBe(true);
    expect(isCurtained({ id: 'w-9', kind: 'Markets' }, true)).toBe(true);
    expect(isCurtained({ id: 'w-9', kind: 'Music' }, true)).toBe(false);
  });

  it('never curtains anything while the curtain is off', () => {
    expect(isCurtained({ id: 'fintech' }, false)).toBe(false);
    expect(isCurtained({ id: 'world', private: true }, false)).toBe(false);
    expect(isCurtained({ id: 'w-9', kind: 'Markets' }, false)).toBe(false);
  });
});

describe('curtained names (toast masking)', () => {
  const watches = [
    { id: 'world', name: 'World news', private: true },
    { id: 'fintech', name: 'Fintech & money', kind: 'Fintech' },
    { id: 'culture', name: 'Culture', kind: 'Culture' },
  ];

  it('lists the curtained names, or none with the curtain off', () => {
    expect(curtainedNamesFor(watches, true)).toEqual(['Fintech & money', 'World news']);
    expect(curtainedNamesFor(watches, false)).toEqual([]);
  });

  it('replaces every curtained name in a text, longest first', () => {
    const names = ['World', 'World news'];
    expect(maskCurtainedNames('Muted World news for 24 hours', names)).toBe(
      `Muted ${MASK} for 24 hours`,
    );
    expect(maskCurtainedNames('Pinned Culture', names)).toBe('Pinned Culture');
    expect(maskCurtainedNames('World news, then World news', names)).toBe(`${MASK}, then ${MASK}`);
    expect(maskCurtainedNames('Anything', [])).toBe('Anything');
    expect(maskCurtainedNames('Muted World news', names, HIDDEN_WATCH)).toBe('Muted Hidden watch');
  });

  it('ignores empty names', () => {
    expect(maskCurtainedNames('Muted it', [''])).toBe('Muted it');
  });

  it('notifies subscribers only when the set changes', () => {
    const listener = vi.fn();
    const off = subscribeCurtainedNames(listener);
    setCurtainedNames(['World news']);
    expect(getCurtainedNames()).toEqual(['World news']);
    setCurtainedNames(['World news']);
    expect(listener).toHaveBeenCalledTimes(1);
    setCurtainedNames([]);
    expect(listener).toHaveBeenCalledTimes(2);
    off();
    setCurtainedNames(['Culture']);
    expect(listener).toHaveBeenCalledTimes(2);
  });

  it('uses the stored names by default', () => {
    setCurtainedNames(['World news']);
    expect(maskCurtainedNames('Muted World news')).toBe(`Muted ${MASK}`);
  });
});
