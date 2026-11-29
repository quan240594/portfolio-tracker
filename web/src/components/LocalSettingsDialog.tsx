import { useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { Dialog } from './Dialog';
import { backupFileName } from '../local/backup';
import { PROVIDER_FIELDS, type ProviderKeys } from '../local/keys';
import { writeLocalFlag } from '../local/mode';
import type { LocalRuntime } from '../local/types';
import { downloadFile } from '../features/management/form';

type Notice = { kind: 'ok' | 'error'; text: string };

const BOX = 'rounded-lg border border-slate-200 p-4 dark:border-slate-800';

function NoticeLine({ notice }: Readonly<{ notice?: Notice }>) {
  if (!notice) return null;
  const tone = notice.kind === 'ok' ? 'text-emerald-700 dark:text-emerald-300' : 'text-red-700 dark:text-red-300';
  return (
    <p role={notice.kind === 'error' ? 'alert' : 'status'} className={`text-sm ${tone}`}>
      {notice.text}
    </p>
  );
}

function PriceSources({ runtime }: Readonly<{ runtime: LocalRuntime }>) {
  const [draft, setDraft] = useState<ProviderKeys>(() => runtime.keys());
  const [notice, setNotice] = useState<Notice>();
  const save = (event: FormEvent) => {
    event.preventDefault();
    runtime.setKeys(draft);
    setNotice({ kind: 'ok', text: 'Saved. Prices are being refreshed with these keys.' });
  };
  return (
    <section aria-labelledby="local-prices" className={BOX}>
      <h3 id="local-prices" className="font-semibold">
        Price sources
      </h3>
      <p className="muted mt-1 text-xs">
        The exchange rates of the ECB (Frankfurter) need no key. For quotes, add the free keys of the providers you want to use. They are
        kept in this browser only, sent to nobody but their provider, and left out of backups.
      </p>
      <form onSubmit={save} className="mt-3 space-y-3">
        {PROVIDER_FIELDS.map((field) => (
          <div key={field.id}>
            <label htmlFor={`local-key-${field.id}`} className="label">
              {field.label} API key
            </label>
            <input
              id={`local-key-${field.id}`}
              className="input"
              type="password"
              autoComplete="off"
              spellCheck={false}
              value={draft[field.id] ?? ''}
              onChange={(event) => setDraft({ ...draft, [field.id]: event.target.value })}
            />
            <p className="muted mt-1 text-xs">{field.hint}</p>
          </div>
        ))}
        <p className="muted text-xs">
          Shares listed outside the US (for example <code>ASML.AS</code>, <code>SMGB.L</code>) are priced by EODHD, which does not allow browsers to call it. They
          stay valued at what you paid until a price source that works in a browser is added.
        </p>
        <div className="flex flex-wrap items-center gap-3">
          <button type="submit" className="btn-primary">
            Save keys
          </button>
          <NoticeLine notice={notice} />
        </div>
      </form>
    </section>
  );
}

function Backup({ runtime }: Readonly<{ runtime: LocalRuntime }>) {
  const [notice, setNotice] = useState<Notice>();
  const fileInput = useRef<HTMLInputElement>(null);

  const download = async () => {
    downloadFile(backupFileName(), await runtime.exportBackup(), 'application/json');
    setNotice({ kind: 'ok', text: 'Backup downloaded. Keep it somewhere safe: it contains your transactions.' });
  };
  const restore = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    if (!globalThis.confirm('Replace everything in this browser with the contents of this backup?')) return;
    try {
      const count = await runtime.restoreBackup(await file.text());
      setNotice({ kind: 'ok', text: `Restored ${count} records. Reloading…` });
      setTimeout(() => globalThis.location.reload(), 600);
    } catch (error) {
      setNotice({ kind: 'error', text: error instanceof Error ? error.message : 'The backup could not be restored.' });
    }
  };

  return (
    <section aria-labelledby="local-backup" className={BOX}>
      <h3 id="local-backup" className="font-semibold">
        Backup and move to another device
      </h3>
      <p className="muted mt-1 text-xs">
        Your data lives in this browser only. Clearing site data, a private window or a locked-down profile can remove it, so keep a backup. Open the
        same page on another device and restore the file there to move your portfolio.
      </p>
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <button type="button" className="btn-secondary" onClick={() => void download()}>
          Download backup
        </button>
        <button type="button" className="btn-secondary" onClick={() => fileInput.current?.click()}>
          Restore from backup…
        </button>
        <input ref={fileInput} type="file" accept="application/json,.json" className="sr-only" aria-label="Backup file" tabIndex={-1} onChange={(event) => void restore(event)} />
      </div>
      <div className="mt-2">
        <NoticeLine notice={notice} />
      </div>
    </section>
  );
}

function Leave({ runtime }: Readonly<{ runtime: LocalRuntime }>) {
  const [notice, setNotice] = useState<Notice>();
  const backToDemo = () => {
    writeLocalFlag(false);
    globalThis.location.reload();
  };
  const erase = async () => {
    if (!globalThis.confirm('Delete all transactions, prices and keys stored in this browser? This cannot be undone. Download a backup first if unsure.')) return;
    try {
      await runtime.erase();
      writeLocalFlag(false);
      globalThis.location.reload();
    } catch (error) {
      setNotice({ kind: 'error', text: error instanceof Error ? error.message : 'The data could not be deleted.' });
    }
  };
  return (
    <section aria-labelledby="local-leave" className={BOX}>
      <h3 id="local-leave" className="font-semibold">
        Data on this device
      </h3>
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <button type="button" className="btn-secondary" onClick={backToDemo}>
          Back to the demo (keeps your data)
        </button>
        <button type="button" className="btn-danger" onClick={() => void erase()}>
          Delete all local data
        </button>
      </div>
      <div className="mt-2">
        <NoticeLine notice={notice} />
      </div>
    </section>
  );
}

export function LocalSettingsDialog({ open, onClose, runtime }: Readonly<{ open: boolean; onClose: () => void; runtime: LocalRuntime }>) {
  return (
    <Dialog open={open} onClose={onClose} size="lg" title="Your data on this device" description="Nothing here is sent to a server. Only price requests leave this browser, to the providers whose key you add.">
      <div className="space-y-4 text-sm">
        <PriceSources runtime={runtime} />
        <Backup runtime={runtime} />
        <Leave runtime={runtime} />
      </div>
    </Dialog>
  );
}
