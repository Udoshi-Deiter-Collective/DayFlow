import { describe, expect, it } from 'vitest';
import {
  currentGeminiModel,
  followsSpokenStyle,
  GEMINI_MODELS,
  lowEffort,
} from './gemini-models.js';

describe('Gemini models', () => {
  it('replaces retired models that were saved earlier', () => {
    expect(currentGeminiModel('gemini-2.5-flash')).toBe(GEMINI_MODELS.fast);
    expect(currentGeminiModel('gemini-2.5-pro')).toBe(GEMINI_MODELS.pro);
    expect(currentGeminiModel('gemini-2.5-flash-preview-tts')).toBe(GEMINI_MODELS.tts);
  });

  it('keeps every other name the admin chose', () => {
    expect(currentGeminiModel('gemini-4-carbon')).toBe('gemini-4-carbon');
  });

  it('sends no style note to a speech model that would read it aloud', () => {
    expect(followsSpokenStyle(GEMINI_MODELS.tts)).toBe(false);
    expect(followsSpokenStyle('gemini-2.5-pro-preview-tts')).toBe(true);
  });

  it('asks newer models for low effort, and older ones for nothing', () => {
    const low = { thinkingConfig: { thinkingLevel: 'low' } };
    for (const model of [GEMINI_MODELS.fast, GEMINI_MODELS.pro, 'gemini-3.8-flash']) {
      expect(lowEffort(model)).toEqual(low);
    }
    expect(lowEffort('gemini-2.5-flash-lite')).toEqual({});
  });
});
