import { screen } from '@testing-library/react';
import { renderApp } from '../../test/utils';

vi.mock('../../config', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../config')>()), USE_MOCKS: true, LOCAL_DATA: true }));

describe('Trading 212 page when the data is kept in the browser', () => {
  it('explains the file import instead of offering a connection that cannot work', async () => {
    renderApp('/brokers');
    expect(await screen.findByRole('heading', { level: 1, name: 'Trading 212' })).toBeInTheDocument();
    expect(screen.getByText(/does not allow websites to call its API from a browser/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Transactions' })).toHaveAttribute('href', '/transactions');
    expect(screen.queryByLabelText('API key')).not.toBeInTheDocument();
  });
});
