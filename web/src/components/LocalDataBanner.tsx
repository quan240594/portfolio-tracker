import { useState, useSyncExternalStore } from 'react';
import { LocalSettingsDialog } from './LocalSettingsDialog';
import { getLocalRuntime } from '../local/current';
import type { LocalRuntime, RuntimeState } from '../local/types';

const BUTTON_CLASS =
  'inline-flex min-h-11 shrink-0 items-center justify-center rounded-lg bg-emerald-900 px-3 py-1 text-center text-xs leading-tight font-semibold text-emerald-50 hover:bg-emerald-800 focus-visible:outline-emerald-950 disabled:opacity-60 sm:min-h-0 sm:px-4 sm:py-1.5 sm:text-sm dark:bg-emerald-100 dark:text-emerald-950 dark:hover:bg-white dark:focus-visible:outline-emerald-100';

const time = (iso: string): string => new Date(iso).toLocaleString('nl-NL', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });

/** What the owner should know right now, most important first. */
export function statusLines(state: RuntimeState): string[] {
  const lines: string[] = [];
  if (!state.persistent) lines.push('This browser blocks storage: your data is lost when you close the tab. Download a backup.');
  if (state.saveError) lines.push(`Saving failed: ${state.saveError}`);
  if (state.queue.running) lines.push('Updating prices and data…');
  else if (state.queue.pending > 0) lines.push('Waiting for the next price request (the free providers allow a few a minute)…');
  if (state.queue.lastFailure) lines.push(`A background task failed: ${state.queue.lastFailure.message}`);
  if (!state.configured.includes('twelvedata')) lines.push('No Twelve Data key: US shares are valued at what you paid. Add a free key in Settings.');
  if (state.lastRefreshAt) lines.push(`Prices updated ${time(state.lastRefreshAt)}.`);
  return lines;
}

/** Shown instead of the demo banner when the app runs on the user's own data. */
export function LocalDataBanner({ runtime }: Readonly<{ runtime: LocalRuntime }>) {
  const state = useSyncExternalStore(runtime.subscribe, runtime.state);
  const [open, setOpen] = useState(false);
  const lines = statusLines(state);
  const busy = state.queue.pending > 0;
  return (
    <aside
      aria-label="Your data"
      className="sticky top-0 z-30 border-b border-emerald-200 bg-emerald-50 text-emerald-950 dark:border-emerald-900/60 dark:bg-emerald-950 dark:text-emerald-100 sm:static"
    >
      <div className="mx-auto flex max-w-7xl items-center gap-3 px-4 py-1.5 text-xs sm:gap-4 sm:px-6 sm:py-2 sm:text-sm">
        <div className="min-w-0 flex-1">
          <p>
            <strong className="font-semibold">Your data</strong> — stored only in this browser, never on a server.
          </p>
          <ul role="status" aria-live="polite" className="empty:hidden">
            {lines.map((line) => (
              <li key={line} className="opacity-90">
                {line}
              </li>
            ))}
          </ul>
        </div>
        <button type="button" className={BUTTON_CLASS} disabled={busy} onClick={runtime.refreshPrices}>
          Refresh prices
        </button>
        <button type="button" className={BUTTON_CLASS} onClick={() => setOpen(true)}>
          Settings
        </button>
      </div>
      {open && <LocalSettingsDialog open onClose={() => setOpen(false)} runtime={runtime} />}
    </aside>
  );
}

/** The banner of the running local backend (nothing until it has started). */
export function LocalBanner() {
  const runtime = getLocalRuntime();
  return runtime ? <LocalDataBanner runtime={runtime} /> : null;
}
