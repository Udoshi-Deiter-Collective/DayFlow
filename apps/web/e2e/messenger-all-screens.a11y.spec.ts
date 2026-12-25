import { expect, type Page, test } from '@playwright/test';
import { expectCleanAxe } from './fixtures/axe.js';
import { STATES_URL } from './fixtures/messenger.js';

/**
 * Every screen of 03-UI-SPEC sections 5 and 6 at once: each has a state on the states page, and
 * each state is clean in both themes at 320 px, fits, and uses the agreed words (section 7). The
 * files beside this one test what each screen does; this one makes sure that none is left out.
 */

/** The IDs of 03-UI-SPEC section 5, and U1 and the general states (G) of section 6. */
const SCREENS = [
  ...['T1', 'T2', 'T3', 'K1', 'K2', 'X1', 'K3', 'K4', 'K5', 'K6', 'I1'],
  ...['R1', 'R2', 'R3', 'L1', 'L2', 'P1', 'P2', 'W0', 'W1', 'WN'],
  ...['D1', 'N1', 'D2', 'D3', 'E1', 'E2', 'E3', 'E4', 'E5', 'C1', 'C2', 'A1', 'A2', 'O1'],
  ...['U1', 'G1', 'G2', 'G3', 'G4', 'G5', 'G6'],
] as const;
/** States that show a screen under another name. */
const ALSO: Readonly<Record<string, string>> = {};
/** Words that section 7 replaces by others. "Signed in" and "signed out" are about DayFlow. */
const NOT_SAID = [
  // DayFlow has a sync recovery code and authenticator recovery codes; both are other things.
  /(?<!\bsync )(?<!\bauthenticator )(?<!\bits )\brecovery codes?\b/i,
  /\bpassphrase\b/i,
  /\bsecurity key\b/i,
  /\bverif(y|ied|ication)\b/i,
  /\btrusted\b/i,
  /\bsigned\b(?! in\b| out\b|-in\b)/i,
  /\breset\b/i,
  /\bcooling-off\b/i,
  /\bdelay\b/i,
  /\bfactor\b/i,
  /\bcredential\b/i,
  /\bSAS\b/,
  /\bidentity (reset|changed)\b/i,
  /\bnew keys\b/i,
  /\bsession\b/i,
  /\bclient\b/i,
];

const screenOf = (state: string): string | null => {
  const name = ALSO[state] ?? state;
  return SCREENS.find((id) => name === id || name.startsWith(`${id}-`)) ?? null;
};

async function statesOf(page: Page): Promise<readonly string[]> {
  await page.goto(`${STATES_URL}/?state=T1`);
  const names = await page.evaluate(
    () => (globalThis as { messengerStates?: readonly string[] }).messengerStates ?? [],
  );
  expect(names.length).toBeGreaterThan(100);
  return names;
}

test('every screen of the specification has a state', async ({ page }) => {
  const shown = new Set((await statesOf(page)).map(screenOf));
  expect(SCREENS.filter((id) => !shown.has(id))).toEqual([]);
});

const PARTS = 8;
for (const theme of ['light', 'dark'] as const) {
  for (let part = 0; part < PARTS; part += 1) {
    test(`every state is clean and uses the agreed words: ${theme}, part ${part + 1} of ${PARTS}`, async ({
      page,
    }) => {
      test.setTimeout(180_000);
      await page.setViewportSize({ width: 320, height: 800 });
      const mine = (await statesOf(page))
        .filter((state) => screenOf(state) !== null)
        .filter((_state, at) => at % PARTS === part);
      const wrong: string[] = [];
      for (const state of mine) {
        const label = `${state}, ${theme}`;
        await page.goto(`${STATES_URL}/?state=${state}&theme=${theme}`);
        // A dialog, or what stands above the board or in a chat.
        const shown = page
          .getByRole('dialog')
          .or(page.getByRole('alertdialog'))
          .or(page.getByRole('region'))
          .or(page.locator('section'))
          .first();
        await expect(shown, label).toBeVisible();
        await expectCleanAxe(page, label);
        const isWide = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth);
        expect(isWide, `${label} scrolls sideways`).toBe(false);
        const text = await page.locator('body').innerText();
        expect(text.replace('Messenger states', '').trim().length, label).toBeGreaterThan(20);
        for (const word of NOT_SAID) {
          const found = word.exec(text);
          if (found !== null) {
            const from = Math.max(0, found.index - 40);
            wrong.push(`${state}: …${text.slice(from, found.index + 50).replaceAll('\n', ' ')}…`);
          }
        }
      }
      expect(wrong).toEqual([]);
    });
  }
}
