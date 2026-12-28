import { test, expect } from '@playwright/test';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// A simulation saved by an earlier version of the simulation model must never
// be presented as a current result. This drives the real arrival path for such
// a record — restoring an older backup — and checks that its figures stay off
// the Simulation step and out of the report until the simulation is re-run.
//
// fixtures/legacy-simulation-backup.json is an unencrypted backup holding the
// ransomware sample's estimates, a saved simulation with no params.model_version
// (mean $802,436, as model version 1 reported), and an AI narrative that quotes
// that figure and whose inputs hash matched the old simulation.
//
// The vault key is a module-level variable, so a full reload re-locks it: this
// flow only ever navigates by clicking (never goto).

const FIXTURE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'legacy-simulation-backup.json');
const OLD_MEAN = '802,436';
const CURRENT_MEAN = '$607,907'; // ransomware estimates, 20,000 iterations, seed 42

test('a simulation saved by an earlier model is out of date until it is re-run', async ({ page }) => {
  const pageErrors = [];
  page.on('pageerror', (err) => pageErrors.push(err.message));

  await page.goto('/');
  await page.getByPlaceholder('e.g. ABC Company Analysis').fill('Legacy Store');
  await page.getByPlaceholder('Passphrase', { exact: true }).fill('correct horse battery');
  await page.getByPlaceholder('Repeat passphrase').fill('correct horse battery');
  await page.getByRole('button', { name: 'Create store' }).click();
  await page.getByRole('button', { name: 'Get started' }).click();

  // Restore the older backup (unencrypted, so no passphrase is needed).
  await page.getByRole('link', { name: 'Settings', exact: true }).click();
  await page.locator('#restore-file').setInputFiles(FIXTURE);
  await expect(page.getByText('Backup restored').first()).toBeVisible({ timeout: 15_000 });

  await page.getByRole('link', { name: 'Scenarios', exact: true }).click();
  await page.getByText('Legacy Ransomware Scenario').click();

  // Simulation step: a notice instead of results; none of the old figures.
  await page.getByRole('link', { name: /^5\s*Simulation$/ }).click();
  const main = page.getByRole('main');
  await expect(page.getByText(/saved simulation was produced by an earlier version of the simulation model/)).toBeVisible();
  await expect(main).not.toContainText(OLD_MEAN);
  await expect(page.getByText(/Computed with/)).toHaveCount(0);

  // Report step: the simulation section and the narrative quoting it are left out.
  await page.getByRole('link', { name: /^7\s*Report$/ }).click();
  const report = page.locator('.print-report');
  await expect(page.getByText(/came from an earlier version of the simulation model/)).toBeVisible();
  await expect(report).toContainText('$611,274'); // the deterministic ALE is unaffected
  await expect(report).not.toContainText(OLD_MEAN);
  await expect(report).not.toContainText('Simulated mean');
  await expect(report).not.toContainText('Legacy narrative');
  // The narrative panel still shows the draft, flagged, so it can be redrafted.
  await expect(page.getByText(/so it is left out of the report/)).toBeVisible();

  // Re-running replaces the old record: same settings, current model.
  await page.getByRole('link', { name: /^5\s*Simulation$/ }).click();
  await page.getByRole('button', { name: 'Run simulation' }).click();
  await expect(page.getByText(/seed 42/)).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText(CURRENT_MEAN).first()).toBeVisible();
  await expect(page.getByText(/saved simulation was produced by an earlier version/)).toHaveCount(0);

  // The report now carries the current simulation — and still not the stale narrative.
  await page.getByRole('link', { name: /^7\s*Report$/ }).click();
  await expect(report).toContainText(CURRENT_MEAN);
  await expect(report).not.toContainText(OLD_MEAN);
  await expect(page.getByText(/came from an earlier version of the simulation model/)).toHaveCount(0);

  expect(pageErrors).toEqual([]);
});
