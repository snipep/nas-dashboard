import { render, screen, waitFor, fireEvent, within } from '@testing-library/react';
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

  test('clears stale entries and shows an error when navigation fails', async () => {
    let callCount = 0;
    global.fetch = vi.fn(() => {
      callCount += 1;
      if (callCount === 1) {
        // Initial mount: list the root, which contains one directory entry.
        return Promise.resolve({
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
        });
      }
      // Navigating into the directory fails (e.g. permission denied).
      return Promise.resolve({
        ok: false,
        status: 403,
        headers: { get: () => 'application/json' },
        json: () => Promise.resolve({ error: 'Forbidden' }),
      });
    });

    render(<FileBrowser />);
    await waitFor(() => expect(screen.getByText(/CatCourse/)).toBeInTheDocument());

    fireEvent.click(screen.getByText(/CatCourse/));

    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Forbidden'));

    // The stale entry from the previous (successful) folder must not still be listed.
    const list = screen.getByRole('list');
    expect(within(list).queryByText(/CatCourse/)).not.toBeInTheDocument();
  });

  test('shows an error message when an upload fails', async () => {
    global.fetch = vi.fn((url, options) => {
      if (options && options.method === 'POST') {
        return Promise.resolve({
          ok: false,
          status: 500,
          headers: { get: () => 'application/json' },
          json: () => Promise.resolve({ error: 'Disk full' }),
        });
      }
      return Promise.resolve({
        ok: true,
        status: 200,
        headers: { get: () => 'application/json' },
        json: () => Promise.resolve({ path: '', entries: [] }),
      });
    });

    render(<FileBrowser />);
    await waitFor(() => expect(fetch).toHaveBeenCalled());

    const file = new File(['hello'], 'hello.txt', { type: 'text/plain' });
    const input = screen.getByLabelText(/Upload/i);
    fireEvent.change(input, { target: { files: [file] } });

    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Disk full'));
  });
});
