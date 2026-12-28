import { test, expect } from '@playwright/test';

// Interval entry on the Assumptions step: "I'm 90% sure the value is between
// these bounds", optionally with the analyst's own most likely value, fills the
// three points so the estimate really has that range. This drives the panel
// through each thing it can say back:
//
//   - a range it had to make lopsided to fit (no most likely value given),
//   - a range fitted exactly around a stated most likely value (nothing to say),
//   - a stated most likely value the range cannot honour (it reports the range
//     the estimate actually has),
//   - a most likely value outside the range (refused),
//   - and a probability range too wide to fit under 1.
//
// The numbers are pinned: they are the fit for these inputs, checked against
// the exact percentile function and the simulator in calibration.test.js.
//
// The vault key is a module-level variable, so a full reload re-locks it: this
// flow only ever navigates by clicking (never goto).

test('interval entry fills three points that match the stated range, and says so when it cannot', async ({ page }) => {
  const pageErrors = [];
  page.on('pageerror', (err) => pageErrors.push(err.message));

  await page.goto('/');
  await page.getByPlaceholder('e.g. ABC Company Analysis').fill('Interval Store');
  await page.getByPlaceholder('Passphrase', { exact: true }).fill('correct horse battery');
  await page.getByPlaceholder('Repeat passphrase').fill('correct horse battery');
  await page.getByRole('button', { name: 'Create store' }).click();
  await page.getByRole('button', { name: 'Get started' }).click();
  await page.getByRole('button', { name: 'New project' }).click();
  await page.getByPlaceholder('e.g. FY26 Enterprise Risk Assessment').fill('Interval Project');
  await page.getByRole('dialog').getByRole('button', { name: 'Create' }).click();
  await page.getByRole('button', { name: 'Load sample scenarios' }).first().click();
  await page.getByRole('button', { name: /Stella Polaris/ }).click();
  await page.getByText('Ransomware Disrupts Manufacturing').click();
  await page.getByRole('link', { name: /^3\s*Assumptions$/ }).click();

  // One card per FAIR factor, in model order.
  const cards = page.locator('div.rounded-xl.p-4').filter({ has: page.locator('input[type=number]') });
  const primary = cards.nth(2);
  await expect(primary.locator('h4')).toContainText('Primary Loss');
  // Inputs in a card: the three points, then (panel open) lower / most likely / upper.
  const fields = primary.locator('input[type=number]');
  const points = async () => [await fields.nth(0).inputValue(), await fields.nth(1).inputValue(), await fields.nth(2).inputValue()];
  const openPanel = () => primary.getByRole('button', { name: 'Enter as a 90% confidence interval' }).click();
  const fill = () => primary.getByRole('button', { name: 'Fill the three points' }).click();
  const note = primary.getByRole('status');

  // 1. A wide loss range with no most likely value: a symmetric estimate would
  //    need a negative minimum, so the most likely value is placed lower.
  await openPanel();
  await expect(primary.getByText('Most likely (optional)')).toBeVisible();
  await fields.nth(3).fill('40000');
  await fields.nth(5).fill('350000');
  await fill();
  expect(await points()).toEqual(['0', '131304', '535018']);
  await expect(note).toContainText('You did not enter a most likely value');

  // 2. The same range around the analyst's own most likely value: an exact fit,
  //    so there is nothing to explain.
  await openPanel();
  await fields.nth(4).fill('100000');
  await fill();
  expect(await points()).toEqual(['15537', '100000', '592026']);
  await expect(note).toHaveCount(0);

  // 3. A most likely value the range cannot honour without a negative minimum:
  //    the high end is matched and the real range is reported.
  await openPanel();
  await fields.nth(4).fill('195000');
  await fill();
  expect(await points()).toEqual(['0', '195000', '453300']);
  await expect(note).toContainText('between 69,672 and 350,000');

  // Editing a point dismisses the note — it described the fill, not the edit.
  await fields.nth(2).fill('460000');
  await expect(note).toHaveCount(0);

  // 4. A most likely value outside the range is refused, and nothing is filled.
  await openPanel();
  await fields.nth(4).fill('400000');
  await fill();
  await expect(primary.getByText('The most likely value must lie between the lower and upper bounds.')).toBeVisible();
  expect(await points()).toEqual(['0', '195000', '460000']);
  await primary.getByRole('button', { name: 'Cancel' }).click();

  // 5. A probability: the estimate stays inside 0–1, and a range too wide to fit
  //    there is reported as it really is.
  const vulnerability = cards.nth(1);
  await expect(vulnerability.locator('h4')).toContainText('Vulnerability');
  const vFields = vulnerability.locator('input[type=number]');
  await vulnerability.getByRole('button', { name: 'Enter as a 90% confidence interval' }).click();
  await vFields.nth(3).fill('0.1');
  await vFields.nth(5).fill('0.9');
  await vulnerability.getByRole('button', { name: 'Fill the three points' }).click();
  expect([await vFields.nth(0).inputValue(), await vFields.nth(1).inputValue(), await vFields.nth(2).inputValue()])
    .toEqual(['0', '0.5', '1']);
  await expect(vulnerability.getByRole('status')).toContainText('between 0.189255 and 0.810745');

  //    A typical one fits exactly around its most likely value.
  await vulnerability.getByRole('button', { name: 'Enter as a 90% confidence interval' }).click();
  await vFields.nth(3).fill('0.02');
  await vFields.nth(4).fill('0.06');
  await vFields.nth(5).fill('0.15');
  await vulnerability.getByRole('button', { name: 'Fill the three points' }).click();
  expect([await vFields.nth(0).inputValue(), await vFields.nth(1).inputValue(), await vFields.nth(2).inputValue()])
    .toEqual(['0.002177', '0.06', '0.224708']);
  await expect(vulnerability.getByRole('status')).toHaveCount(0);

  // What was filled is a model the app accepts.
  await page.getByRole('button', { name: 'Apply assumptions' }).click();
  await expect(page.getByText('Failed to apply assumptions')).toHaveCount(0);

  expect(pageErrors).toEqual([]);
});
