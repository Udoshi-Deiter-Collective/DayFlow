import { expect, type Page } from '@playwright/test';

/** Add a Watch from the Watches view, then return to Overview within the same session. */
export async function addCustomWatch(page: Page, name: string): Promise<void> {
  const views = page.getByRole('navigation', { name: 'Workspace views' });
  await views.getByText('Watches', { exact: true }).click();
  await page.getByRole('textbox', { name: 'New watch name' }).fill(name);
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(page.locator('.df-watch-row').filter({ hasText: name })).toBeVisible();
  await views.getByText('Overview', { exact: true }).click();
  await expect(page.getByRole('group', { name: 'Interests in orbit' })).toBeVisible();
}
