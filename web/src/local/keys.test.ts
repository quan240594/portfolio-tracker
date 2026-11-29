import { KEYS_STORAGE_KEY, PROVIDER_FIELDS, pricesEnv, readKeys, writeKeys } from './keys';

describe('provider keys', () => {
  it('stores trimmed keys of known providers and nothing else', () => {
    writeKeys({ twelvedata: '  abc  ', alphavantage: '   ' });
    expect(localStorage.getItem(KEYS_STORAGE_KEY)).toBe('{"twelvedata":"abc"}');
    expect(readKeys()).toEqual({ twelvedata: 'abc' });
  });

  it('removes the entry when no key is left', () => {
    writeKeys({ twelvedata: 'abc' });
    writeKeys({ twelvedata: '' });
    expect(localStorage.getItem(KEYS_STORAGE_KEY)).toBeNull();
  });

  it('ignores unknown providers, wrong types and damaged storage', () => {
    localStorage.setItem(KEYS_STORAGE_KEY, JSON.stringify({ twelvedata: 'k', eodhd: 'not offered', alphavantage: 5 }));
    expect(readKeys()).toEqual({ twelvedata: 'k' });
    localStorage.setItem(KEYS_STORAGE_KEY, 'not json');
    expect(readKeys()).toEqual({});
    localStorage.setItem(KEYS_STORAGE_KEY, 'null');
    expect(readKeys()).toEqual({});
  });

  it('maps keys to the environment variables of the price service', () => {
    expect(pricesEnv({ twelvedata: 'a', coingecko: 'c' })).toEqual({ TWELVEDATA_API_KEY: 'a', COINGECKO_API_KEY: 'c' });
    expect(pricesEnv({})).toEqual({});
  });

  it('does not offer a provider the browser cannot call', () => {
    expect(PROVIDER_FIELDS.map((field) => field.id)).not.toContain('eodhd');
  });
});
