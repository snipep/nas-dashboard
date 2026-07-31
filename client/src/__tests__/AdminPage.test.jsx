import { render, screen, waitFor } from '@testing-library/react';
import { vi, describe, test, expect, beforeEach } from 'vitest';
import AdminPage from '../pages/AdminPage';

beforeEach(() => {
  global.fetch = vi.fn(() =>
    Promise.resolve({
      ok: true,
      status: 200,
      headers: { get: () => 'application/json' },
      json: () =>
        Promise.resolve([{ id: 1, username: 'admin', role: 'admin', created_at: '2026-01-01' }]),
    })
  );
});

describe('AdminPage', () => {
  test('renders the user list from the admin API', async () => {
    render(<AdminPage />);
    await waitFor(() => expect(screen.getByText(/admin \(admin\)/)).toBeInTheDocument());
  });
});
