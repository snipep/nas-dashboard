import { render, screen, waitFor } from '@testing-library/react';
import { vi, describe, test, expect, beforeEach } from 'vitest';
import FileBrowser from '../components/FileBrowser';

beforeEach(() => {
  global.fetch = vi.fn(() =>
    Promise.resolve({
      ok: true,
      status: 200,
      headers: { get: () => 'application/json' },
      json: () =>
        Promise.resolve({
          path: '',
          entries: [
            { name: 'CatCourse', type: 'directory', size: 0, mtime: '2026-01-01T00:00:00.000Z' },
          ],
        }),
    })
  );
});

describe('FileBrowser', () => {
  test('renders entries returned from the list API', async () => {
    render(<FileBrowser />);
    await waitFor(() => expect(screen.getByText(/CatCourse/)).toBeInTheDocument());
  });
});
