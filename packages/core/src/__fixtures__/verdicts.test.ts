import { describe, expect, it } from 'vitest';
import { buildVerdictCorpus, VERDICT_CORPUS_SEED } from './verdicts.js';

describe('buildVerdictCorpus — labeled local replay history (plan 04-05 Task 3 input)', () => {
  it('spans >= 14 days of boards', () => {
    const corpus = buildVerdictCorpus(VERDICT_CORPUS_SEED);
    expect(corpus.boardByDay.length).toBeGreaterThanOrEqual(14);
  });

  it('carries >= 10 hero verdicts', () => {
    const corpus = buildVerdictCorpus(VERDICT_CORPUS_SEED);
    expect(corpus.verdicts.length).toBeGreaterThanOrEqual(10);
  });

  it('labels every verdict with a thumb of up or down and a dayIndex within range', () => {
    const corpus = buildVerdictCorpus(VERDICT_CORPUS_SEED);
    for (const v of corpus.verdicts) {
      expect(v.thumb === 'up' || v.thumb === 'down').toBe(true);
      expect(v.dayIndex).toBeGreaterThanOrEqual(0);
      expect(v.dayIndex).toBeLessThan(corpus.boardByDay.length);
      expect(typeof v.heroWidgetId).toBe('string');
    }
  });

  it('emits interaction events feeding the Affinity EWMA', () => {
    const corpus = buildVerdictCorpus(VERDICT_CORPUS_SEED);
    expect(corpus.interactions.length).toBeGreaterThan(0);
  });

  it('is deterministic: the same seed yields a deep-equal corpus twice', () => {
    expect(buildVerdictCorpus(VERDICT_CORPUS_SEED)).toEqual(
      buildVerdictCorpus(VERDICT_CORPUS_SEED),
    );
  });

  it('produces a non-trivial precision signal — the corpus is not all-up or all-down', () => {
    const corpus = buildVerdictCorpus(VERDICT_CORPUS_SEED);
    const ups = corpus.verdicts.filter((v) => v.thumb === 'up').length;
    const downs = corpus.verdicts.filter((v) => v.thumb === 'down').length;
    expect(ups).toBeGreaterThan(0);
    expect(downs).toBeGreaterThan(0);
  });
});
