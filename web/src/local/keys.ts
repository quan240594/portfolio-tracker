/** Provider API keys of the local-data mode: kept only in this browser's localStorage, never in the data snapshot or a backup. */
export const KEYS_STORAGE_KEY = 'pt-local-keys';

/** Providers the browser can call itself (they answer CORS preflights for the way the price service sends the key). EODHD sends no CORS headers and Finnhub rejects its key header, so neither is offered. */
export const PROVIDER_FIELDS = [
  { id: 'twelvedata', env: 'TWELVEDATA_API_KEY', label: 'Twelve Data', hint: 'US stocks and ETFs (quotes and price history). Free: 800 credits a day.' },
  { id: 'alphavantage', env: 'ALPHAVANTAGE_API_KEY', label: 'Alpha Vantage', hint: 'Company profile, sector and earnings dates. Free: 25 calls a day.' },
  { id: 'coingecko', env: 'COINGECKO_API_KEY', label: 'CoinGecko', hint: 'Crypto prices (free demo key).' },
] as const;

export type ProviderId = (typeof PROVIDER_FIELDS)[number]['id'];
export type ProviderKeys = Partial<Record<ProviderId, string>>;

const KNOWN: ReadonlySet<string> = new Set(PROVIDER_FIELDS.map((field) => field.id));

export function readKeys(storage: Pick<Storage, 'getItem'> = localStorage): ProviderKeys {
  try {
    const parsed: unknown = JSON.parse(storage.getItem(KEYS_STORAGE_KEY) ?? '{}');
    if (typeof parsed !== 'object' || parsed === null) return {};
    const keys: ProviderKeys = {};
    for (const [id, value] of Object.entries(parsed)) {
      if (KNOWN.has(id) && typeof value === 'string' && value.trim() !== '') keys[id as ProviderId] = value.trim();
    }
    return keys;
  } catch {
    return {};
  }
}

/** Replaces the stored keys; blank values are dropped. */
export function writeKeys(keys: ProviderKeys, storage: Pick<Storage, 'setItem' | 'removeItem'> = localStorage): void {
  const clean = Object.fromEntries(Object.entries(keys).filter(([id, value]) => KNOWN.has(id) && typeof value === 'string' && value.trim() !== '').map(([id, value]) => [id, value.trim()]));
  if (Object.keys(clean).length === 0) storage.removeItem(KEYS_STORAGE_KEY);
  else storage.setItem(KEYS_STORAGE_KEY, JSON.stringify(clean));
}

/** The environment `parsePricesConfig` reads. */
export function pricesEnv(keys: ProviderKeys): Record<string, string> {
  const env: Record<string, string> = {};
  for (const field of PROVIDER_FIELDS) {
    const value = keys[field.id];
    if (value) env[field.env] = value;
  }
  return env;
}
