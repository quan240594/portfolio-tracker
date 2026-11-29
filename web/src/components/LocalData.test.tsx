import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithProviders } from '../test/utils';
import { LOCAL_FLAG_KEY } from '../local/mode';
import { setLocalRuntime } from '../local/current';
import type { LocalRuntime, RuntimeState } from '../local/types';
import { LocalBanner, LocalDataBanner, statusLines } from './LocalDataBanner';
import { LocalSettingsDialog } from './LocalSettingsDialog';

const IDLE: RuntimeState = { queue: { pending: 0 }, persistent: true, configured: ['twelvedata'] };

function fakeRuntime(state: Partial<RuntimeState> = {}): LocalRuntime {
  const current = { ...IDLE, ...state };
  return {
    state: () => current,
    subscribe: () => () => undefined,
    exportBackup: vi.fn().mockResolvedValue('{"format":"portfolio-tracker-local-backup"}'),
    restoreBackup: vi.fn().mockResolvedValue(12),
    erase: vi.fn().mockResolvedValue(undefined),
    refreshPrices: vi.fn(),
    keys: vi.fn().mockReturnValue({ twelvedata: 'saved-key' }),
    setKeys: vi.fn(),
  };
}

describe('statusLines', () => {
  it('is quiet when everything is fine', () => {
    expect(statusLines(IDLE)).toEqual([]);
  });

  it('warns about storage, failed saves and failed tasks first, then the missing key and the last refresh', () => {
    const lines = statusLines({
      queue: { pending: 1, lastFailure: { job: 'refreshPrices', message: 'boom', at: '2026-11-29T10:00:00Z' } },
      persistent: false,
      saveError: 'quota',
      configured: [],
      lastRefreshAt: '2026-11-29T10:00:00Z',
    });
    expect(lines.map((line) => line.split(/[:.…]/)[0])).toEqual([
      'This browser blocks storage',
      'Saving failed',
      'Waiting for the next price request (the free providers allow a few a minute)',
      'A background task failed',
      'No Twelve Data key',
      'Prices updated 29-11, 11',
    ]);
  });

  it('says prices are being updated while a job runs', () => {
    expect(statusLines({ ...IDLE, queue: { pending: 1, running: 'refreshPrices' } })).toEqual(['Updating prices and data…']);
  });
});

describe('LocalDataBanner', () => {
  it('states that the data stays in the browser and refreshes prices on request', async () => {
    const user = userEvent.setup();
    const runtime = fakeRuntime();
    renderWithProviders(<LocalDataBanner runtime={runtime} />);
    const banner = screen.getByRole('complementary', { name: 'Your data' });
    expect(banner).toHaveTextContent('stored only in this browser, never on a server');
    await user.click(within(banner).getByRole('button', { name: 'Refresh prices' }));
    expect(runtime.refreshPrices).toHaveBeenCalledOnce();
  });

  it('disables the refresh while work is queued and opens the settings', async () => {
    const user = userEvent.setup();
    renderWithProviders(<LocalDataBanner runtime={fakeRuntime({ queue: { pending: 2, running: 'refreshPrices' } })} />);
    expect(screen.getByRole('button', { name: 'Refresh prices' })).toBeDisabled();
    await user.click(screen.getByRole('button', { name: 'Settings' }));
    expect(screen.getByRole('dialog', { name: 'Your data on this device' })).toBeInTheDocument();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('LocalBanner shows nothing until the runtime has started', () => {
    setLocalRuntime(undefined);
    const { container, unmount } = renderWithProviders(<LocalBanner />);
    expect(container).toBeEmptyDOMElement();
    unmount();
    setLocalRuntime(fakeRuntime());
    renderWithProviders(<LocalBanner />);
    expect(screen.getByRole('complementary', { name: 'Your data' })).toBeInTheDocument();
    setLocalRuntime(undefined);
  });
});

describe('LocalSettingsDialog', () => {
  const reload = vi.fn();
  beforeEach(() => {
    reload.mockReset();
    vi.spyOn(globalThis, 'location', 'get').mockReturnValue({ ...globalThis.location, reload } as Location);
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
    URL.createObjectURL = vi.fn().mockReturnValue('blob:backup');
    URL.revokeObjectURL = vi.fn();
  });

  function open(runtime = fakeRuntime()) {
    renderWithProviders(<LocalSettingsDialog open onClose={() => undefined} runtime={runtime} />);
    return runtime;
  }

  it('saves the keys the user typed, masked like passwords', async () => {
    const user = userEvent.setup();
    const runtime = open();
    const field = screen.getByLabelText('Twelve Data API key');
    expect(field).toHaveAttribute('type', 'password');
    expect(field).toHaveValue('saved-key');

    await user.clear(field);
    await user.type(field, 'new-key');
    await user.type(screen.getByLabelText('CoinGecko API key'), 'cg-key');
    await user.click(screen.getByRole('button', { name: 'Save keys' }));

    expect(runtime.setKeys).toHaveBeenCalledWith({ twelvedata: 'new-key', coingecko: 'cg-key' });
    expect(screen.getByRole('status')).toHaveTextContent('Saved');
  });

  it('explains why shares listed outside the US stay at cost', () => {
    open();
    expect(screen.getByText(/priced by EODHD/)).toBeInTheDocument();
  });

  it('downloads a backup file', async () => {
    const user = userEvent.setup();
    const runtime = open();
    await user.click(screen.getByRole('button', { name: 'Download backup' }));
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Backup downloaded'));
    expect(runtime.exportBackup).toHaveBeenCalledOnce();
    expect(URL.createObjectURL).toHaveBeenCalledOnce();
  });

  it('restores a backup file after confirmation and reloads, and shows the reason when the file is refused', async () => {
    const user = userEvent.setup();
    const runtime = open();
    vi.spyOn(globalThis, 'confirm').mockReturnValue(true);
    const input = screen.getByLabelText('Backup file');

    await user.upload(input, new File(['{"format":"portfolio-tracker-local-backup"}'], 'b.json', { type: 'application/json' }));
    await waitFor(() => expect(runtime.restoreBackup).toHaveBeenCalledWith('{"format":"portfolio-tracker-local-backup"}'));
    expect(await screen.findByText(/Restored 12 records/)).toBeInTheDocument();
    await waitFor(() => expect(reload).toHaveBeenCalled());

    vi.mocked(runtime.restoreBackup).mockRejectedValueOnce(new Error('This file is not a Portfolio Tracker backup.'));
    await user.upload(input, new File(['x'], 'other.json', { type: 'application/json' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('not a Portfolio Tracker backup');
  });

  it('does nothing when the restore is not confirmed', async () => {
    const user = userEvent.setup();
    const runtime = open();
    vi.spyOn(globalThis, 'confirm').mockReturnValue(false);
    await user.upload(screen.getByLabelText('Backup file'), new File(['{}'], 'b.json', { type: 'application/json' }));
    expect(runtime.restoreBackup).not.toHaveBeenCalled();
  });

  it('goes back to the demo without deleting anything', async () => {
    const user = userEvent.setup();
    localStorage.setItem(LOCAL_FLAG_KEY, '1');
    const runtime = open();
    await user.click(screen.getByRole('button', { name: /Back to the demo/ }));
    expect(localStorage.getItem(LOCAL_FLAG_KEY)).toBeNull();
    expect(reload).toHaveBeenCalled();
    expect(runtime.erase).not.toHaveBeenCalled();
  });

  it('deletes everything only after confirmation', async () => {
    const user = userEvent.setup();
    localStorage.setItem(LOCAL_FLAG_KEY, '1');
    const runtime = open();
    const confirm = vi.spyOn(globalThis, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);

    await user.click(screen.getByRole('button', { name: 'Delete all local data' }));
    expect(runtime.erase).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Delete all local data' }));
    await waitFor(() => expect(runtime.erase).toHaveBeenCalledOnce());
    expect(confirm).toHaveBeenCalledTimes(2);
    expect(localStorage.getItem(LOCAL_FLAG_KEY)).toBeNull();
    expect(reload).toHaveBeenCalled();
  });

  it('shows why deleting failed and keeps the data switch on', async () => {
    const user = userEvent.setup();
    localStorage.setItem(LOCAL_FLAG_KEY, '1');
    const runtime = open();
    vi.mocked(runtime.erase).mockRejectedValueOnce(new Error('database is locked'));
    vi.spyOn(globalThis, 'confirm').mockReturnValue(true);
    await user.click(screen.getByRole('button', { name: 'Delete all local data' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('database is locked');
    expect(localStorage.getItem(LOCAL_FLAG_KEY)).toBe('1');
  });
});
