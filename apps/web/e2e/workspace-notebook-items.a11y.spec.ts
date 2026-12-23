import { expect, type Page, test } from '@playwright/test';
import { expectCleanAxe } from './fixtures/axe.js';
import { openNotebook, row, saved, showTab, tab, text, title, tree } from './fixtures/notebook.js';

/** Notes started from calendar events and emails. */

const day = new Date().toISOString().slice(0, 10);
const relay = {
  '/integrations/google/status': {
    configured: true,
    connected: true,
    email: 'someone@example.com',
    calendar: true,
    gmail: true,
  },
  '/google/calendar/events': {
    events: [
      {
        id: 'ev1',
        title: 'Ward round',
        start: `${day}T10:00:00Z`,
        end: `${day}T11:00:00Z`,
        location: 'Room 4',
        description: 'Private agenda',
        url: 'https://calendar.google.com/event?eid=ev1',
        organizer: 'Ana Ruiz',
        attendees: [{ name: 'Bo Lin', email: 'bo@example.org', status: 'accepted' }],
      },
    ],
  },
  '/google/gmail/summary': {
    unreadEstimate: 0,
    messages: [
      {
        id: 'm1',
        threadId: 't1',
        from: 'Cy Park <cy@example.org>',
        to: 'someone@example.com',
        subject: 'Results are in',
        date: `${day}T08:00:00Z`,
        snippet: 'Private words',
      },
    ],
  },
};
const open = (page: Page): Promise<void> =>
  openNotebook(page, { email: 'someone@example.com', relay });
const takeNotes = async (page: Page, from: 'Calendar' | 'Mail'): Promise<void> => {
  await showTab(page, from);
  if (from === 'Calendar')
    await page
      .getByRole('button', { name: /Ward round/ })
      .first()
      .click();
  else await page.getByRole('option', { name: /Results are in/ }).click();
  await page.getByRole('button', { name: 'Take notes' }).click();
};

test('an event has one note, which opens again and comes back from the trash', async ({ page }) => {
  await open(page);
  await takeNotes(page, 'Calendar');
  await expect(title(page)).toHaveValue('Ward round');
  await expect(text(page)).toContainText('10:00 AM to 11:00 AM');
  await expect(text(page)).toContainText('Where: Room 4');
  await expect(text(page)).toContainText('People: Ana Ruiz, Bo Lin');
  await expect(text(page)).not.toContainText('Private');
  await expect(text(page).getByRole('link', { name: 'Open the event' })).toHaveAttribute(
    'href',
    'https://calendar.google.com/event?eid=ev1',
  );
  await text(page).click();
  await page.keyboard.press('Control+End');
  await page.keyboard.type('Discharge bed 3');
  await saved(page);
  await expectCleanAxe(page, 'note from an event');

  await takeNotes(page, 'Calendar');
  await expect(text(page)).toContainText('Discharge bed 3');
  await expect(tree(page).getByRole('row')).toHaveCount(1);

  await tab(page).getByRole('button', { name: 'Move to trash' }).click();
  await expect(tree(page)).toHaveCount(0);
  await takeNotes(page, 'Calendar');
  await expect(row(page, 'Ward round')).toBeVisible();
  await expect(text(page)).toContainText('Discharge bed 3');
});

test('an email note names the people and never copies the message', async ({ page }) => {
  await open(page);
  await takeNotes(page, 'Mail');
  await expect(title(page)).toHaveValue('Results are in');
  await expect(text(page)).toContainText('From: Cy Park <cy@example.org>');
  await expect(text(page)).not.toContainText('Private');
  await expect(text(page).getByRole('link', { name: 'Open the email' })).toBeVisible();
});
