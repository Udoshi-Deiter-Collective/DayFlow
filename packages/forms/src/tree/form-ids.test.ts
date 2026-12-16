import { describe, expect, it } from 'vitest';
import { FORM_IDS, type FormId } from './form-ids.js';
import type { FormTree } from './node.js';

describe('FORM_IDS — the closed form grammar (FORM-03 / ADR-0009)', () => {
  it('contains exactly ten members: the nine forms plus hero', () => {
    expect(FORM_IDS).toHaveLength(10);
  });

  it('contains each of the nine forms and the hero', () => {
    const expected = [
      'stat-tile',
      'bullet',
      'arc-meter',
      'sparkline',
      'baseline-band',
      'horizon-strip',
      'flow',
      'heat-grid',
      'status-list',
      'hero',
    ];
    for (const id of expected) {
      expect(FORM_IDS).toContain(id);
    }
  });

  it('does NOT contain pie, donut, or dual-axis — the banned forms are structurally absent', () => {
    const members = FORM_IDS as readonly string[];
    expect(members).not.toContain('pie');
    expect(members).not.toContain('donut');
    expect(members).not.toContain('dual-axis');
  });

  it('cannot name a banned form at the type level', () => {
    // @ts-expect-error 'pie' is not a FormId — absence from FORM_IDS is the FORM-03 enforcement.
    const pie: FormId = 'pie';
    // @ts-expect-error 'donut' is not a FormId.
    const donut: FormId = 'donut';
    // @ts-expect-error 'dual-axis' is not a FormId.
    const dualAxis: FormId = 'dual-axis';
    // Reference them so noUnusedVariables stays quiet; the proof is the three @ts-expect-error lines.
    expect([pie, donut, dualAxis]).toHaveLength(3);
  });
});

describe('FormTree serializability (D-04 / D-05)', () => {
  it('round-trips through JSON unchanged (no functions, classes, or Date objects)', () => {
    const tree: FormTree = {
      formId: 'stat-tile',
      width: 148,
      height: 72,
      root: {
        kind: 'group',
        children: [
          {
            kind: 'text',
            content: '1,284',
            x: 8,
            y: 24,
            variant: 'value',
            fill: '--wh-ink-primary',
          },
          { kind: 'rect', x: 0, y: 40, width: 100, height: 4, fill: '--wh-cat-1', radius: 2 },
        ],
      },
      ariaLabel: 'Steps today: 1,284',
    };
    const roundTripped = JSON.parse(JSON.stringify(tree));
    expect(roundTripped).toStrictEqual(tree);
  });

  it('carries only token-name colors (never raw hex) on its nodes', () => {
    const tree: FormTree = {
      formId: 'bullet',
      width: 200,
      height: 48,
      root: { kind: 'rect', x: 0, y: 0, width: 160, height: 24, fill: '--wh-cat-1' },
      ariaLabel: 'On pace',
    };
    const serialized = JSON.stringify(tree);
    expect(serialized).not.toMatch(/#[0-9a-fA-F]{3,8}/);
    expect(serialized).toContain('--wh-cat-1');
  });
});
