import { expect, type Page, test } from '@playwright/test';

async function start(page: Page, settings: Record<string, unknown> = { onboarded: true }) {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  await page.addInitScript((s) => localStorage.setItem('d2dr:settings:settings', JSON.stringify(s)), settings);
  await page.goto('/');
  await expect(page.getByRole('tablist')).toBeVisible();
  return errors;
}

const search = (page: Page) => page.getByLabel('Поиск героя');

async function addBySearch(page: Page, query: string) {
  await search(page).fill(query);
  await search(page).press('Enter');
}

test('first run asks for rank and position', async ({ page }) => {
  await page.goto('/');
  const dialog = page.getByRole('dialog', { name: 'd2dr: советник драфта' });
  await expect(dialog).toBeVisible();
  await dialog.getByLabel('Ваш ранг').selectOption('LEGEND_ANCIENT');
  await dialog.getByRole('button', { name: '2', exact: true }).click();
  await dialog.getByRole('button', { name: 'Начать' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole('tab', { name: 'Для меня, поз. 2' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByLabel('Ранг', { exact: true })).toHaveValue('LEGEND_ANCIENT');
});

test('picks, bans and suggestions follow the draft', async ({ page }) => {
  const errors = await start(page);

  await addBySearch(page, 'пудж');
  await expect(page.getByLabel('Драфт').getByText('Pudge')).toBeVisible();

  await page.keyboard.press('F2');
  await addBySearch(page, 'войд');
  await page.getByRole('button', { name: 'Zeus' }).first().click({ button: 'left' });
  const enemies = page.locator('.team.enemy');
  await expect(enemies.getByText('Faceless Void')).toBeVisible();
  await expect(enemies.getByText('Zeus')).toBeVisible();

  await page.getByRole('button', { name: 'Anti-Mage' }).first().click({ modifiers: ['Control'] });
  await expect(page.getByRole('button', { name: 'Anti-Mage: убрать из банов' })).toBeVisible();

  // Picked and banned heroes never appear in suggestions; reasons are in Russian.
  const list = page.locator('.sugg-list');
  await expect(list.locator('.sugg-name', { hasText: /^Pudge$/ })).toHaveCount(0);
  await expect(list.locator('.sugg-name', { hasText: /^Anti-Mage$/ })).toHaveCount(0);
  await expect(list.locator('.reasons li').first()).toContainText(/Контрит|Слаб|Синергия|мете|контроль|инициац|урон|живуч|волны|BKB/);

  // The draft estimate appears once both teams have heroes.
  await expect(page.getByRole('meter', { name: 'Оценка драфта' })).toBeVisible();
  expect(errors).toEqual([]);
});

test('clicking a suggestion picks it and positions can be locked', async ({ page }) => {
  await start(page, { onboarded: true, myPos: 3 });
  const first = page.locator('.sugg').first();
  const name = await first.locator('.sugg-name').innerText();
  await first.click();
  const slot = page.locator('.team.ally .slot.filled').first();
  await expect(slot).toContainText(name);
  // Picked from "for me": position 3 is locked.
  await expect(slot.getByRole('button', { name: '3', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await slot.getByRole('button', { name: '1', exact: true }).click();
  await expect(slot.getByRole('button', { name: '1', exact: true })).toHaveAttribute('aria-pressed', 'true');
});

test('keyboard right after "name + Enter": position, undo, remove', async ({ page }) => {
  await start(page);
  await addBySearch(page, 'pudge');
  // Focus is still in the empty search box.
  await page.keyboard.press('3');
  const slot = page.locator('.team.ally .slot.filled').first();
  await expect(slot.getByRole('button', { name: '3', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(search(page)).toHaveValue('');
  await page.keyboard.press('Control+z');
  // Unlocked again: the chip shows the inferred position («~3»).
  await expect(slot.getByRole('button', { name: /^~?3$/ })).toHaveAttribute('aria-pressed', 'false');
  await page.keyboard.press('Backspace');
  await expect(page.locator('.team.ally .slot.filled')).toHaveCount(0);
});

test('double click on a suggestion picks one hero', async ({ page }) => {
  await start(page);
  await page.locator('.sugg').first().dblclick();
  await expect(page.locator('.team.ally .slot.filled')).toHaveCount(1);
});

test('keyboard: undo, remove last, new draft', async ({ page }) => {
  await start(page);
  await addBySearch(page, 'lion');
  await addBySearch(page, 'axe');
  await page.locator('body').click({ position: { x: 5, y: 5 } });
  const allies = page.locator('.team.ally .slot.filled');
  await expect(allies).toHaveCount(2);
  await page.keyboard.press('Backspace');
  await expect(allies).toHaveCount(1);
  await page.keyboard.press('Control+z');
  await expect(allies).toHaveCount(2);
  await page.keyboard.press('Control+n');
  await expect(allies).toHaveCount(0);
});

test('typing in settings keeps focus in the field being typed', async ({ page }) => {
  await start(page);
  await page.getByRole('button', { name: 'Настройки' }).click();
  const dialog = page.getByRole('dialog', { name: 'Настройки' });
  const steam = dialog.getByLabel('Steam ID или ссылка на профиль (необязательно)');
  await steam.click();
  await steam.pressSequentially('12345');
  await expect(steam).toHaveValue('12345');
  await expect(dialog.getByLabel('Токен STRATZ')).toHaveValue('');
});

test('first run: typing a token does not change the rank', async ({ page }) => {
  await page.goto('/');
  const dialog = page.getByRole('dialog', { name: 'd2dr: советник драфта' });
  await dialog.getByRole('button', { name: '3', exact: true }).click();
  const token = dialog.getByLabel('Токен STRATZ');
  await token.click();
  await token.pressSequentially('abc');
  await expect(token).toHaveValue('abc');
  await expect(dialog.getByLabel('Ваш ранг')).toHaveValue('ALL');
});

test('settings: weights and token check', async ({ page }) => {
  await start(page);
  await page.getByRole('button', { name: 'Настройки' }).click();
  const dialog = page.getByRole('dialog', { name: 'Настройки' });
  await dialog.getByLabel('Токен STRATZ').fill('demo-token');
  await dialog.getByRole('button', { name: 'Проверить' }).click();
  await expect(dialog.getByText('Токен работает')).toBeVisible();
  await dialog.getByLabel('Контрпик').fill('0');
  await dialog.getByRole('button', { name: 'Готово' }).click();
  await expect(dialog).toBeHidden();
});

for (const size of [{ width: 1360, height: 860 }, { width: 1100, height: 700 }]) {
  test(`layout fits ${size.width}x${size.height}`, async ({ page }) => {
    await page.setViewportSize(size);
    await start(page);
    for (const q of ['пудж', 'цм']) await addBySearch(page, q);
    await page.keyboard.press('F2');
    for (const q of ['фантомка', 'зевс']) await addBySearch(page, q);
    await page.mouse.move(2, 2);
    const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth);
    expect(scrollWidth).toBeLessThanOrEqual(size.width);
    await page.screenshot({ path: `test-results/layout-${size.width}x${size.height}.png` });
  });
}
