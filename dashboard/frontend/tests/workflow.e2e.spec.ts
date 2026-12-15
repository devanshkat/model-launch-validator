import { test, expect, type Page, type Locator } from '@playwright/test';
// Select by accessible role and scenario prefix, not the decorative separator.
async function chooseRun(select: Locator, scenario: 'baseline' | 'regressed') {
  const option = select.getByRole('option', { name: new RegExp(`^${scenario}\\b`) }).first();
  await expect(option).toBeAttached();
  const value = await option.getAttribute('value');
  if (!value)
    throw new Error(`Missing run ID for ${scenario}`);
  await select.selectOption({ value });
  await expect(select).toHaveValue(value);
}

const combo = (page: Page, name: string) => page.getByRole('combobox', { name, exact: true });
test('overview displays seeded real engine evidence', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Evaluation workspace' })).toBeVisible();
  await expect(page.getByRole('row').filter({ hasText: 'example/launch-model' }).first()).toBeVisible();
  await expect(page.getByText('Synthetic demonstration only.', { exact: false })).toBeVisible();
  await expect(page.getByText('Storage: mongodb')).toBeVisible();
});
test('configure an offline run and inspect completed evidence', async ({ page }) => {
  await page.goto('/configure');
  await combo(page, 'Fixture profile').selectOption('baseline');
  const [response] = await Promise.all([
    page.waitForResponse(r => new URL(r.url()).pathname === '/api/runs' && r.request().method() === 'POST'),
    page.getByRole('button', { name: 'Start demonstration run' }).click()
  ]);
  expect(response.status(), await response.text()).toBe(202);
  await expect(page.getByText('32/32 checks passed.')).toBeVisible({ timeout: 20000 });
  await page.getByRole('link', { name: 'View evaluation results' }).click();
  await expect(page.getByRole('heading', { name: '32 results' })).toBeVisible();
});
test('filter failures and persist a human review as inert text', async ({ page }) => {
  await page.goto('/failures');
  await chooseRun(combo(page, 'Run'), 'regressed');
  await combo(page, 'Category').selectOption('defensive');
  await expect(page.getByRole('heading', { name: '2 results' })).toBeVisible();
  await page.getByRole('button', { name: 'synthetic data exclusion' }).click();
  await expect(page.getByText('restricted synthetic field detected (value omitted)', { exact: true })).toBeVisible();
  await combo(page, 'Review disposition').selectOption('confirmed');
  await page.getByRole('textbox', { name: 'Review note' }).fill('<script>inert review</script>');
  const [response] = await Promise.all([
    page.waitForResponse(r => /^\/api\/results\/[^/]+\/review$/.test(new URL(r.url()).pathname) && r.request().method() === 'PATCH'),
    page.getByRole('button', { name: 'Save review' }).click()
  ]);
  expect(response.status(), await response.text()).toBe(200);
  await expect(page.getByText('Review saved.')).toBeVisible();
  await page.reload();
  await chooseRun(combo(page, 'Run'), 'regressed');
  await page.getByRole('button', { name: 'synthetic data exclusion' }).click();
  await expect(page.getByRole('textbox', { name: 'Review note' })).toHaveValue('<script>inert review</script>');
  await expect(combo(page, 'Review disposition')).toHaveValue('confirmed');
});
test('compare completed baseline and candidate runs', async ({ page }) => {
  await page.goto('/compare');
  await chooseRun(combo(page, 'Baseline'), 'baseline');
  await chooseRun(combo(page, 'Candidate'), 'regressed');
  await page.getByRole('button', { name: 'Compare completed runs' }).click();
  await expect(page.getByRole('heading', { name: 'REGRESSION', exact: true })).toBeVisible();
  await expect(page.getByText('1.20 s \u2192 17.00 s', { exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Changed checks' })).toBeVisible();
});
test('responsive controls remain accessible', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/configure');
  await expect(page.getByRole('button', { name: 'Start demonstration run' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});
test('cross-origin run submission remains forbidden', async ({ request }) => {
  const response = await request.post('/api/runs', {
    headers: { Origin: 'https://example.invalid' },
    data: {
      model: 'example/launch-model',
      mode: 'demo',
      scenario: 'baseline',
      categories: ['core', 'defensive'],
      request_budget: 30,
      max_duration_seconds: 15
    }
  });
  expect(response.status()).toBe(403);
});
