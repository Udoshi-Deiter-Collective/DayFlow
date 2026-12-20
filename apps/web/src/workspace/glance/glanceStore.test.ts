import { describe, expect, it } from 'vitest';
import { createGlanceThread, exportThreadMarkdown, normalizeGlanceStore } from './glanceStore';

describe('glanceStore (Wave 7 — df_alpha_glance_v1 parity)', () => {
  it('hydrates Alpha v3 glance payload preserving threads, tasks, facts, and prefs', () => {
    const hydrated = normalizeGlanceStore({
      v: 3,
      prefs: { persona: 'crisp', modelMode: 'deep', autoSpeak: true, docked: true },
      activeThreadId: 'th-1',
      threads: [
        {
          id: 'th-1',
          title: 'Morning check',
          pinned: true,
          updatedAt: 1700000000000,
          messages: [{ id: 'm1', role: 'user', text: '/brief', timestamp: 1700000000000 }],
        },
      ],
      tasks: [{ id: 't1', text: 'Renew passport', priority: 'high', done: false, createdAt: 1 }],
      facts: [{ id: 'f1', text: 'Prefers metric temperatures', createdAt: 1 }],
    });

    expect(hydrated.prefs.persona).toBe('crisp');
    expect(hydrated.prefs.modelMode).toBe('deep');
    expect(hydrated.prefs.docked).toBe(true);
    expect(hydrated.threads[0]?.title).toBe('Morning check');
    expect(hydrated.tasks[0]?.priority).toBe('high');
    expect(hydrated.facts[0]?.text).toBe('Prefers metric temperatures');
  });

  it('exports conversation thread as clean Markdown', () => {
    const thread = createGlanceThread('Sprint prep', [
      { id: '1', role: 'user', text: 'Summarize weather', timestamp: 1 },
      { id: '2', role: 'assistant', text: '44°F and clear in NYC.', timestamp: 2 },
    ]);
    const md = exportThreadMarkdown(thread);
    expect(md).toContain('# Glance — Sprint prep');
    expect(md).toContain('**You:** Summarize weather');
    expect(md).toContain('**Glance:** 44°F and clear in NYC.');
  });
});
