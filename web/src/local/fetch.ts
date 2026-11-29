import type { LocalHost } from './host';

const requestUrl = (input: RequestInfo | URL): string => (typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);

/**
 * Routes the SPA's own API calls (and CSV uploads) to the local host and leaves every other request to the browser's `fetch`.
 * Returns a function that restores the original.
 */
export function installLocalFetch(host: LocalHost, target: { fetch: typeof fetch; location?: { href: string } } = globalThis): () => void {
  const native = target.fetch;
  const base = target.location?.href ?? 'http://localhost/';
  target.fetch = (input, init) => {
    const url = new URL(requestUrl(input), base);
    if (!host.owns(url)) return native.call(globalThis, input, init);
    return host.handle(new Request(input instanceof Request ? input : url, init));
  };
  return () => {
    target.fetch = native;
  };
}
