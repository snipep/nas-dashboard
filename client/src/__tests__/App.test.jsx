import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { vi, describe, test, expect } from 'vitest';
import App from '../App';

function jsonResponse(status, body) {
  return Promise.resolve({
    ok: status >= 200 && status < 300,
    status,
    headers: { get: () => 'application/json' },
    json: () => Promise.resolve(body),
  });
}

describe('App', () => {
  test('redirects an unauthenticated user to the login page', async () => {
    global.fetch = vi.fn(() => jsonResponse(401, { error: 'Not authenticated' }));
    render(<App />);
    expect(await screen.findByText(/NAS Dashboard Login/i)).toBeInTheDocument();
  });

  test('navigates away from the login page after a successful login', async () => {
    const user = { id: 1, username: 'admin', role: 'admin' };
    global.fetch = vi.fn((url) => {
      if (url.endsWith('/auth/me')) return jsonResponse(401, { error: 'Not authenticated' });
      if (url.endsWith('/auth/login')) return jsonResponse(200, user);
      if (url.includes('/files/list')) return jsonResponse(200, { path: '', entries: [] });
      return jsonResponse(404, { error: 'Not found' });
    });

    render(<App />);
    await screen.findByText(/NAS Dashboard Login/i);

    fireEvent.change(screen.getByLabelText(/username/i), { target: { value: 'admin' } });
    fireEvent.change(screen.getByLabelText(/password/i), { target: { value: 'adminpass' } });
    fireEvent.click(screen.getByRole('button', { name: /log in/i }));

    await waitFor(() => expect(screen.queryByText(/NAS Dashboard Login/i)).not.toBeInTheDocument());
  });
});
