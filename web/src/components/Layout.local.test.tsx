import { screen } from '@testing-library/react';
import { renderApp } from '../test/utils';
import { setLocalRuntime } from '../local/current';
import type { LocalRuntime } from '../local/types';

vi.mock('../config', async (importOriginal) => ({ ...(await importOriginal<typeof import('../config')>()), USE_MOCKS: true, LOCAL_DATA: true }));

const STATE = { queue: { pending: 0 }, persistent: true, configured: ['twelvedata' as const] };
const runtime: LocalRuntime = {
  state: () => STATE,
  subscribe: () => () => undefined,
  exportBackup: vi.fn(),
  restoreBackup: vi.fn(),
  erase: vi.fn(),
  refreshPrices: vi.fn(),
  keys: () => ({}),
  setKeys: vi.fn(),
};

describe('Layout when the data is kept in the browser', () => {
  afterEach(() => setLocalRuntime(undefined));

  it('shows the data banner instead of the demo banner', async () => {
    setLocalRuntime(runtime);
    renderApp('/');
    expect(screen.getByRole('complementary', { name: 'Your data' })).toBeInTheDocument();
    expect(screen.queryByRole('complementary', { name: 'Demo mode' })).not.toBeInTheDocument();
    expect(await screen.findByRole('heading', { level: 1, name: 'Dashboard' })).toBeInTheDocument();
  });
});
