const { test, expect } = require('@playwright/test');
const { createServer } = require('node:http');
const { once } = require('node:events');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');

const phone = { width: 412, height: 915 };
test.use({
  browserName: 'chromium', viewport: phone, isMobile: true, hasTouch: true,
  screenshot: 'only-on-failure', trace: 'retain-on-failure'
});

let server;
test.beforeAll(async () => {
  const html = readFileSync(join(__dirname, '..', 'index.html'));
  server = createServer((req, res) => {
    if (req.url !== '/') return res.writeHead(404).end();
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(html);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
});
test.afterAll(async () => {
  if (server?.listening) await new Promise(resolve => server.close(resolve));
});
test.beforeEach(async ({ page }) => {
  await page.goto('http://127.0.0.1:' + server.address().port);
});

const button = (scope, name) => scope.getByRole('button', { name, exact: true });
const names = page => page.locator('#homeResults .drink-name');
const field = (page, name) => page.locator('form [name="' + name + '"]');

async function startQuick(page, name) {
  await button(page, '⚡ Quick Add').tap();
  await field(page, 'name').fill(name);
}

async function saveQuick(page, name) {
  await startQuick(page, name);
  await button(page, 'Save Quick Add').tap();
  await expect(button(page, 'Finish Recipe')).toBeVisible();
  await button(page, '💾 Saved').tap();
  await expect(page.locator('#drinkSearch')).toBeVisible();
}

test('Quick Add saves a name alone and search finds it', async ({ page }) => {
  await saveQuick(page, 'Basil Gimlet');
  await page.locator('#drinkSearch').fill('gimlet');
  await expect(names(page)).toHaveText(['Basil Gimlet']);
});

test('two drafts recover independently after reload', async ({ page }) => {
  await startQuick(page, 'Rooftop draft');
  await field(page, 'notes').fill('Ask about the garnish.');
  await button(page, '💾 Saved').tap();
  await button(page, 'Keep Draft').tap();
  await startQuick(page, 'Back bar draft');
  await page.reload();
  await page.getByText('Drafts (2)', { exact: true }).tap();
  for (const [name, note] of [['Rooftop draft', 'Ask about the garnish.'], ['Back bar draft', '']]) {
    const entry = page.locator('.draft-entry').filter({ hasText: name });
    await button(entry, 'Continue Editing').tap();
    await expect(field(page, 'name')).toHaveValue(name);
    await expect(field(page, 'notes')).toHaveValue(note);
    await button(page, '💾 Saved').tap();
  }
});

test('restoring the full form preserves fields and scroll position', async ({ page }) => {
  await button(page, '＋ Add Drink').tap();
  await field(page, 'name').fill('Midnight Spritz');
  await field(page, 'notes').fill('Serve in a tall glass.');
  await button(page, '💾 Save Drink').scrollIntoViewIfNeeded();
  const scroll = () => page.locator('main').evaluate(el => el.scrollTop);
  const before = await scroll();
  expect(before).toBeGreaterThan(0);
  await button(page, 'Minimize BoozeBrowser').tap();
  await button(page, 'Restore BoozeBrowser').tap();
  await expect(field(page, 'name')).toHaveValue('Midnight Spritz');
  await expect(field(page, 'notes')).toHaveValue('Serve in a tall glass.');
  await expect.poll(scroll).toBe(before);
});

test('canceling JSON preview leaves the archive intact', async ({ page }) => {
  await saveQuick(page, 'Porch Paloma');
  const original = await names(page).allTextContents();
  expect(original).toContain('Porch Paloma');
  await button(page, '🧾 Backup').tap();
  const chooser = page.waitForEvent('filechooser');
  await button(page, 'Import JSON').tap();
  await (await chooser).setFiles({
    name: 'sample.json', mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify({ drinks: [{ id: 'sample', name: 'Backup Collins' }] }))
  });
  await expect(page.locator('#modal')).toContainText('1 ready');
  await expect(button(page, 'Replace Current Drinks')).toBeVisible();
  await button(page, 'Cancel').tap();
  await button(page, '💾 Saved').tap();
  await expect(names(page)).toHaveText(original);
});

test('short mobile viewport leaves space to scroll and restores the layout on resize', async ({ page }) => {
  const search = page.locator('#drinkSearch');
  await search.fill('a');
  await page.setViewportSize({ width: 412, height: 340 });
  await expect(page.locator('.logo')).toBeHidden();
  await expect(page.locator('.bottomnav')).toBeInViewport();
  const list = page.locator('.home-scroll');
  expect(await list.evaluate(el => el.clientHeight)).toBeGreaterThan(180);
  await names(page).last().scrollIntoViewIfNeeded();
  expect(await list.evaluate(el => el.scrollTop)).toBeGreaterThan(0);
  await expect(search).toBeInViewport();
  await page.setViewportSize(phone);
  await expect(search).toHaveValue('a');
  await expect(page.locator('.logo')).toBeVisible();
  await expect(button(page, '⚡ Quick Add')).toBeInViewport();
  await button(page, 'Clear').tap();
  await expect(search).toHaveValue('');
});

test('filters combine with search and survive opening a drink and going back', async ({ page }) => {
  const search = page.locator('#drinkSearch');
  await search.fill('a');
  await button(page, 'Filters').tap();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Sort by').selectOption('name');
  await dialog.getByLabel('Minimum rating').selectOption('4');
  await dialog.getByLabel('Favorites only').check();
  await button(dialog, 'Apply').tap();
  await expect(names(page)).toHaveText(['Espresso Martini', 'Spicy Pineapple Margarita']);
  await button(page.locator('.drink-card').first(), 'Open').tap();
  await expect(page.getByRole('heading', { name: 'Espresso Martini' })).toBeVisible();
  await button(page, '←').tap();
  await expect(search).toHaveValue('a');
  await expect(names(page)).toHaveText(['Espresso Martini', 'Spicy Pineapple Margarita']);
  await button(page, 'Filters').tap();
  await dialog.getByLabel('Base spirit').selectOption('vodka');
  await button(dialog, 'Cancel').tap();
  await expect(names(page)).toHaveCount(2);
  await button(page, 'Filters').tap();
  await dialog.getByLabel('Base spirit').selectOption('vodka');
  await button(dialog, 'Apply').tap();
  await expect(names(page)).toHaveText(['Espresso Martini']);
  await search.fill('old');
  await button(page, 'Reset filters & sort').tap();
  await expect(names(page)).toHaveText(['Old Fashioned']);
  await expect(search).toHaveValue('old');
});

test('a Quick Add without a spirit stays visible under Unfinished on narrow phones', async ({ page }) => {
  await saveQuick(page, 'Late Night');
  await page.locator('#drinkSearch').fill('night');
  await page.setViewportSize({ width: 360, height: 340 });
  await expect(button(page, 'Filters')).toBeInViewport({ ratio: 1 });
  await button(page, 'Filters').tap();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Unfinished recipes only').check();
  await button(dialog, 'Apply').tap();
  await button(page, 'Clear').tap();
  await expect(names(page)).toHaveText(['Late Night']);
  await button(page, 'Filters').tap();
  await button(dialog, 'Reset filters & sort').tap();
  await expect(names(page)).toHaveCount(4);
});
