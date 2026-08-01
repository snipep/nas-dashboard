import { render, screen, waitFor, fireEvent, within } from '@testing-library/react';
import { vi, describe, test, expect, beforeEach, afterEach } from 'vitest';
import FileBrowser from '../components/FileBrowser';

function jsonResponse(body, { ok = true, status = 200 } = {}) {
  return {
    ok,
    status,
    headers: { get: () => 'application/json' },
    json: () => Promise.resolve(body),
  };
}

const ONE_DIRECTORY = {
  path: '',
  entries: [{ name: 'CatCourse', type: 'directory', size: 0, mtime: '2026-01-01T00:00:00.000Z' }],
};

// Records every fetch call so a test can assert both the write request and the
// listing refresh that must follow it.
function mockApi({ writeResponse = jsonResponse({ ok: true }), listing = ONE_DIRECTORY } = {}) {
  const calls = [];
  global.fetch = vi.fn((url, options = {}) => {
    calls.push({ url, options });
    if (options.method && options.method !== 'GET') return Promise.resolve(writeResponse);
    return Promise.resolve(jsonResponse(listing));
  });
  return calls;
}

const listCalls = (calls) => calls.filter((c) => c.url.startsWith('/api/files/list'));
const writeCall = (calls) => calls.find((c) => c.options.method && c.options.method !== 'GET');

beforeEach(() => {
  mockApi();
});

afterEach(() => {
  vi.restoreAllMocks();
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
        return Promise.resolve(jsonResponse(ONE_DIRECTORY));
      }
      // Navigating into the directory fails (e.g. permission denied).
      return Promise.resolve(jsonResponse({ error: 'Forbidden' }, { ok: false, status: 403 }));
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
    mockApi({ listing: { path: '', entries: [] } });
    mockXhr({ status: 500, responseText: JSON.stringify({ error: 'Disk full' }) });

    render(<FileBrowser />);
    await waitFor(() => expect(fetch).toHaveBeenCalled());

    const file = new File(['hello'], 'hello.txt', { type: 'text/plain' });
    fireEvent.change(screen.getByLabelText(/Upload/i), { target: { files: [file] } });

    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Disk full'));
  });

  test('reports upload progress while the request is in flight', async () => {
    mockApi({ listing: { path: '', entries: [] } });
    const finish = mockXhr({ deferOnload: true });

    render(<FileBrowser />);
    await waitFor(() => expect(fetch).toHaveBeenCalled());

    const file = new File(['hello'], 'hello.txt', { type: 'text/plain' });
    fireEvent.change(screen.getByLabelText(/Upload/i), { target: { files: [file] } });

    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Uploading... 50%'));

    finish();
    await waitFor(() => expect(screen.queryByRole('status')).not.toBeInTheDocument());
  });
});

describe('FileBrowser file management', () => {
  test('New Folder prompts for a name, calls mkdir, and refreshes', async () => {
    const calls = mockApi();
    vi.spyOn(window, 'prompt').mockReturnValue('NewBatch2026');

    render(<FileBrowser />);
    await waitFor(() => expect(screen.getByText(/CatCourse/)).toBeInTheDocument());
    const listsBefore = listCalls(calls).length;

    fireEvent.click(screen.getByText('New Folder'));

    await waitFor(() => expect(writeCall(calls)).toBeDefined());
    const call = writeCall(calls);
    expect(call.url).toBe('/api/files/mkdir');
    expect(call.options.method).toBe('POST');
    expect(JSON.parse(call.options.body)).toEqual({ path: 'NewBatch2026' });

    await waitFor(() => expect(listCalls(calls).length).toBeGreaterThan(listsBefore));
  });

  test('New Folder does nothing when the prompt is cancelled', async () => {
    const calls = mockApi();
    vi.spyOn(window, 'prompt').mockReturnValue(null);

    render(<FileBrowser />);
    await waitFor(() => expect(screen.getByText(/CatCourse/)).toBeInTheDocument());

    fireEvent.click(screen.getByText('New Folder'));
    expect(writeCall(calls)).toBeUndefined();
  });

  test('Rename prompts for a new name and calls the rename endpoint', async () => {
    const calls = mockApi();
    vi.spyOn(window, 'prompt').mockReturnValue('DogCourse');

    render(<FileBrowser />);
    await waitFor(() => expect(screen.getByText(/CatCourse/)).toBeInTheDocument());
    const listsBefore = listCalls(calls).length;

    fireEvent.click(screen.getByLabelText('Rename CatCourse'));

    await waitFor(() => expect(writeCall(calls)).toBeDefined());
    const call = writeCall(calls);
    expect(call.url).toBe('/api/files/rename');
    expect(JSON.parse(call.options.body)).toEqual({ path: 'CatCourse', newName: 'DogCourse' });

    await waitFor(() => expect(listCalls(calls).length).toBeGreaterThan(listsBefore));
  });

  test('Delete asks for confirmation before calling the delete endpoint', async () => {
    const calls = mockApi();
    vi.spyOn(window, 'confirm').mockReturnValue(true);

    render(<FileBrowser />);
    await waitFor(() => expect(screen.getByText(/CatCourse/)).toBeInTheDocument());
    const listsBefore = listCalls(calls).length;

    fireEvent.click(screen.getByLabelText('Delete CatCourse'));

    await waitFor(() => expect(writeCall(calls)).toBeDefined());
    const call = writeCall(calls);
    expect(call.url).toBe('/api/files/delete');
    expect(call.options.method).toBe('DELETE');
    expect(JSON.parse(call.options.body)).toEqual({ path: 'CatCourse' });

    await waitFor(() => expect(listCalls(calls).length).toBeGreaterThan(listsBefore));
  });

  test('Delete is not sent when the confirmation is declined', async () => {
    const calls = mockApi();
    vi.spyOn(window, 'confirm').mockReturnValue(false);

    render(<FileBrowser />);
    await waitFor(() => expect(screen.getByText(/CatCourse/)).toBeInTheDocument());

    fireEvent.click(screen.getByLabelText('Delete CatCourse'));
    expect(writeCall(calls)).toBeUndefined();
  });

  test('Move prompts for a destination and calls the move endpoint', async () => {
    const calls = mockApi();
    vi.spyOn(window, 'prompt').mockReturnValue('Archive/CatCourse');

    render(<FileBrowser />);
    await waitFor(() => expect(screen.getByText(/CatCourse/)).toBeInTheDocument());

    fireEvent.click(screen.getByLabelText('Move CatCourse'));

    await waitFor(() => expect(writeCall(calls)).toBeDefined());
    const call = writeCall(calls);
    expect(call.url).toBe('/api/files/move');
    expect(JSON.parse(call.options.body)).toEqual({ from: 'CatCourse', to: 'Archive/CatCourse' });
  });

  test('surfaces a backend permission error through the existing alert banner', async () => {
    mockApi({
      writeResponse: jsonResponse({ error: 'Write access required' }, { ok: false, status: 403 }),
    });
    vi.spyOn(window, 'confirm').mockReturnValue(true);

    render(<FileBrowser />);
    await waitFor(() => expect(screen.getByText(/CatCourse/)).toBeInTheDocument());

    fireEvent.click(screen.getByLabelText('Delete CatCourse'));

    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent('Write access required')
    );
  });

  test('an unreadable entry is listed but not openable', async () => {
    mockApi({
      listing: { path: '', entries: [{ name: 'broken.lnk', type: 'unknown', size: 0, mtime: null }] },
    });

    render(<FileBrowser />);
    await waitFor(() => expect(screen.getByText(/broken.lnk/)).toBeInTheDocument());

    // Only the three action buttons - no "open" button for a stat failure.
    const row = screen.getByRole('listitem');
    expect(within(row).getAllByRole('button').map((b) => b.textContent)).toEqual([
      'Rename',
      'Move',
      'Delete',
    ]);
  });
});

// Replaces XMLHttpRequest with a stub whose send() drives one progress event
// and then completes. Returns a function that completes a deferred upload.
function mockXhr({ status = 200, responseText = '{"ok":true}', deferOnload = false } = {}) {
  let complete = () => {};
  // Must be a `function` (not an arrow) so `new XMLHttpRequest()` is legal.
  global.XMLHttpRequest = vi.fn(function () {
    const xhr = {
      upload: {},
      withCredentials: false,
      status: 0,
      responseText: '',
      open: vi.fn(),
      send: vi.fn(() => {
        if (xhr.upload.onprogress) {
          xhr.upload.onprogress({ lengthComputable: true, loaded: 50, total: 100 });
        }
        complete = () => {
          xhr.status = status;
          xhr.responseText = responseText;
          xhr.onload();
        };
        if (!deferOnload) complete();
      }),
    };
    return xhr;
  });
  return () => complete();
}
