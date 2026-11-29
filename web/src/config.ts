import { readLocalFlag } from './local/mode';

function trimTrailingSlashes(value: string): string {
  let end = value.length;
  while (end > 0 && value[end - 1] === '/') end--;
  return value.slice(0, end);
}

export const API_BASE_URL: string = trimTrailingSlashes(import.meta.env.VITE_API_BASE_URL || '/api');

export const USE_MOCKS: boolean =
  import.meta.env.VITE_USE_MOCKS === 'true' || import.meta.env.MODE === 'mock';

/**
 * The demo build running on the user's own data: the SPA keeps its portfolio in this browser (IndexedDB) and a backend that runs in
 * the page answers its API calls (`src/local`). Chosen at runtime ("Switch to real data" in the demo banner), only ever in the mock/Pages build.
 */
export const LOCAL_DATA: boolean = USE_MOCKS && readLocalFlag();

/**
 * Whether company logos are requested from the server (`GET /api/logos/<symbol>`). Off in the demo (mock mode, the GitHub Pages
 * build) and in unit tests, where every logo is the neutral monogram and no request is made; `VITE_LOGOS=on` turns it on in mock
 * mode (the Playwright run that checks the image path), `VITE_LOGOS=off` turns it off everywhere.
 */
export const LOGOS_ENABLED: boolean =
  import.meta.env.VITE_LOGOS === 'on' || (import.meta.env.VITE_LOGOS !== 'off' && !USE_MOCKS && import.meta.env.MODE !== 'test');

/** Accepts only a credential-free https URL; anything else (http, javascript:, garbage, empty) yields undefined. */
export function parseRealAppUrl(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  if (!trimmed) return undefined;
  try {
    const url = new URL(trimmed);
    return url.protocol === 'https:' && url.username === '' && url.password === '' ? url.href : undefined;
  } catch {
    return undefined;
  }
}

/** Address of the user's own deployed app (build-time `VITE_REAL_APP_URL`); the demo banner links there when valid. */
export const REAL_APP_URL: string | undefined = parseRealAppUrl(import.meta.env.VITE_REAL_APP_URL);

/**
 * React Router basename derived from Vite's `BASE_URL` (set via `VITE_BASE_PATH`):
 * "/portfolio-tracker/" → "/portfolio-tracker", "/" (or a relative base) → undefined.
 */
export function routerBasename(baseUrl: string = import.meta.env.BASE_URL): string | undefined {
  const trimmed = trimTrailingSlashes(baseUrl);
  return trimmed.startsWith('/') ? trimmed : undefined;
}
