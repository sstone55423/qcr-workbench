import { test, expect } from '@playwright/test';

// The privacy statement has to be readable BEFORE anyone hands over any data:
// from a link on the first screen, and at a public address of its own. Neither
// may need a data store to exist.

test('the first screen links to the privacy statement, in more than one language', async ({ page }) => {
  const pageErrors = [];
  page.on('pageerror', (err) => pageErrors.push(err.message));

  await page.goto('/');
  // No store has been created: this is the very first screen a visitor sees.
  await expect(page.getByRole('button', { name: 'Create store' })).toBeVisible();

  await page.getByRole('button', { name: 'Privacy', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('heading', { name: 'Data Privacy', level: 1 })).toBeVisible();
  // The parts a visitor is owed: who answers for the site, and their rights.
  await expect(dialog.getByRole('heading', { name: 'Who is responsible' })).toBeVisible();
  await expect(dialog.getByRole('heading', { name: 'Your rights' })).toBeVisible();
  await expect(dialog.getByRole('heading', { name: 'California' })).toBeVisible();
  await expect(dialog.getByText(/Effective date: \d{4}-\d{2}-\d{2}/)).toBeVisible();

  await dialog.getByLabel('Language').selectOption('de');
  await expect(dialog.getByRole('heading', { name: 'Datenschutz', level: 1 })).toBeVisible();

  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(page.getByRole('button', { name: 'Create store' })).toBeVisible();
  expect(pageErrors).toEqual([]);
});

test('/privacy opens the statement directly, with no store', async ({ page }) => {
  await page.goto('/privacy');
  await expect(page.getByRole('dialog').getByRole('heading', { name: 'Data Privacy', level: 1 })).toBeVisible();
});
