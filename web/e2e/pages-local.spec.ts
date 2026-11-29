import { expect, test, type Page, type Route } from '@playwright/test';

// The "your own data on this device" mode of the GitHub Pages build: the API, CSV import and price jobs run in the page and
// the portfolio lives in IndexedDB. The price providers are faked at the network level (with the CORS headers a browser needs).
const BASE = '/portfolio-tracker/';
const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization, content-type', 'access-control-allow-methods': 'GET, OPTIONS' };
const CSV = [
  'date,type,symbol,quantity,price,fee,currency,note,fxRate',
  '2026-01-05,BUY,AAPL,10,200,1,USD,,',
  '2026-02-02,BUY,ASML.AS,2,700,1,EUR,,',
].join('\n');

const json = (route: Route, body: unknown) => route.fulfill({ status: 200, headers: { ...CORS, 'content-type': 'application/json' }, body: JSON.stringify(body) });

/** Records every request to a host outside the page's own origin and answers the providers the price jobs call. */
async function fakeProviders(page: Page): Promise<string[]> {
  const outside: string[] = [];
  await page.route(/^https:\/\/(api\.frankfurter\.dev|api\.twelvedata\.com)\//, async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    outside.push(`${request.method()} ${url.host}${url.pathname}`);
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
    if (url.host === 'api.frankfurter.dev') {
      const range = /(\d{4}-\d{2}-\d{2})\.\.(\d{4}-\d{2}-\d{2})$/.exec(url.pathname);
      if (url.pathname.endsWith('/latest')) return json(route, { base: 'EUR', date: '2026-11-27', rates: { USD: 1.16 } });
      return json(route, { base: 'EUR', rates: { [range?.[2] ?? '2026-11-27']: { USD: 1.15 } } });
    }
    if (request.headers().authorization !== 'apikey e2e-key') return route.fulfill({ status: 401, headers: CORS, body: '{"code":401,"status":"error","message":"bad key"}' });
    if (url.pathname === '/quote') return json(route, { symbol: 'AAPL', currency: 'USD', close: '230.12', previous_close: '228.5', timestamp: Math.floor(Date.now() / 1000) });
    if (url.pathname === '/time_series') return json(route, { meta: { currency: 'USD' }, values: [{ datetime: '2026-11-26', close: '229.00' }, { datetime: '2026-11-27', close: '230.12' }] });
    return route.fulfill({ status: 404, headers: CORS, body: '{"code":404,"status":"error","message":"not available"}' });
  });
  return outside;
}

test.describe('GitHub Pages build with your own data on this device', () => {
  test('imports a CSV, prices it with the pasted key, keeps it across reloads, backs up and erases', async ({ page }) => {
    const outside = await fakeProviders(page);
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    // Nothing but the page's own server and the two faked providers may be contacted.
    page.on('request', (request) => {
      const { hostname, host } = new URL(request.url());
      if (hostname !== 'localhost' && !/^(api\.frankfurter\.dev|api\.twelvedata\.com)$/.test(host)) errors.push(`unexpected request to ${host}`);
    });

    await page.goto(BASE);
    await page.getByRole('button', { name: 'Switch to real data' }).click();
    await page.getByRole('button', { name: 'Use my own data on this device' }).click();
    const banner = page.getByRole('complementary', { name: 'Your data' });
    await expect(banner).toContainText('stored only in this browser');
    await expect(page.getByRole('complementary', { name: 'Demo mode' })).toHaveCount(0);
    await expect(page.getByRole('heading', { name: 'No transactions yet' })).toBeVisible();

    await banner.getByRole('button', { name: 'Settings' }).click();
    await page.getByLabel('Twelve Data API key').fill('e2e-key');
    await page.getByRole('button', { name: 'Save keys' }).click();
    await page.keyboard.press('Escape');

    await page.goto(`${BASE}transactions?action=import`);
    await page.locator('input[type=file]').setInputFiles({ name: 'history.csv', mimeType: 'text/csv', buffer: Buffer.from(CSV) });
    await page.getByRole('button', { name: 'Upload & import' }).click();
    await expect(page.getByText('Imported 2 of 2 rows')).toBeVisible();
    await page.getByRole('button', { name: 'Done' }).click();

    await page.goto(`${BASE}holdings`);
    // 10 AAPL at the faked close of US$ 230.12 and the faked rate of 1.16 USD per EUR; the ASML.AS holding has no price source here.
    await expect(page.getByRole('row', { name: /AAPL/ })).toContainText('1.983,79');
    await expect(page.getByRole('row', { name: /ASML\.AS/ })).toBeVisible();
    expect(outside).toContain('GET api.twelvedata.com/quote');

    await page.reload();
    await expect(page.getByRole('row', { name: /AAPL/ })).toBeVisible();

    await page.getByRole('button', { name: 'Settings' }).click();
    const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Download backup' }).click()]);
    expect(download.suggestedFilename()).toMatch(/^portfolio-tracker-backup-\d{4}-\d{2}-\d{2}\.json$/);

    page.once('dialog', (dialog) => void dialog.accept());
    await page.getByRole('button', { name: 'Delete all local data' }).click();
    await expect(page.getByRole('complementary', { name: 'Demo mode' })).toBeVisible();
    expect(errors).toEqual([]);
  });

  test('the demo stays the default for a visitor', async ({ page }) => {
    await page.goto(BASE);
    await expect(page.getByRole('complementary', { name: 'Demo mode' })).toBeVisible();
    await expect(page.getByRole('complementary', { name: 'Your data' })).toHaveCount(0);
  });
});
