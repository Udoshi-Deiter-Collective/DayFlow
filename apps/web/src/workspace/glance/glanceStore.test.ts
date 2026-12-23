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

    expect(hydrated.v).toBe(4);
    expect(hydrated.prefs.persona).toBe('crisp');
    expect(hydrated.prefs.modelMode).toBe('deep');
    expect(hydrated.prefs.docked).toBe(true);
    expect(hydrated.threads[0]?.title).toBe('Morning check');
    expect(hydrated.tasks[0]?.priority).toBe('high');
    expect(hydrated.facts[0]?.text).toBe('Prefers metric temperatures');
    expect(hydrated.facts[0]?.category).toBe('General');
    expect(hydrated.waitingOn).toEqual([]);
    expect(hydrated.timers).toEqual([]);
  });

  it('preserves v4 Waiting-On items, timers, categorized facts, and rich message cards', () => {
    const hydrated = normalizeGlanceStore({
      v: 4,
      waitingOn: [{ id: 'w1', person: 'Alex', item: 'Slides', status: 'open', createdAt: 10 }],
      timers: [{ id: 'tm1', label: 'Tea', durationSec: 300, endsAt: 999999, createdAt: 10 }],
      facts: [
        { id: 'f1', category: 'Standing Rule', text: 'No meetings before 10am', createdAt: 10 },
      ],
      threads: [
        {
          id: 'th-1',
          title: 'Brief',
          pinned: false,
          updatedAt: 10,
          messages: [
            {
              id: 'a1',
              role: 'assistant',
              text: 'Done.',
              timestamp: 10,
              citations: [
                { title: 'NASA', url: 'https://nasa.gov', domain: 'nasa.gov' },
                { title: 'Bad', url: 'javascript:alert(1)', domain: 'bad' },
              ],
              followUps: ['Check agenda'],
            },
          ],
        },
      ],
    });
    expect(hydrated.waitingOn[0]?.person).toBe('Alex');
    expect(hydrated.timers[0]?.label).toBe('Tea');
    expect(hydrated.facts[0]?.category).toBe('Standing Rule');
    expect(hydrated.threads[0]?.messages[0]?.citations).toEqual([
      { title: 'NASA', url: 'https://nasa.gov', domain: 'nasa.gov' },
    ]);
    expect(hydrated.threads[0]?.messages[0]?.followUps).toEqual(['Check agenda']);
  });

  it('defaults to centered modal and upgrades legacy expanded:false unless layoutMode is drawer', () => {
    const fresh = normalizeGlanceStore(null);
    expect(fresh.prefs.layoutMode).toBe('modal');
    expect(fresh.prefs.expanded).toBe(true);

    const legacy = normalizeGlanceStore({ v: 4, prefs: { expanded: false } });
    expect(legacy.prefs.layoutMode).toBe('modal');
    expect(legacy.prefs.expanded).toBe(true);

    const explicitDrawer = normalizeGlanceStore({
      v: 4,
      prefs: { layoutMode: 'drawer', expanded: false },
    });
    expect(explicitDrawer.prefs.layoutMode).toBe('drawer');
    expect(explicitDrawer.prefs.expanded).toBe(false);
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
