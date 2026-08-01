import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { vi, describe, test, expect } from 'vitest';
import { AuthProvider } from '../context/AuthContext';
import AppHeader from '../components/AppHeader';

function jsonResponse(body, { ok = true, status = 200 } = {}) {
  return {
    ok,
    status,
    headers: { get: () => 'application/json' },
    json: () => Promise.resolve(body),
  };
}

function mockAuth(user) {
  const calls = [];
  global.fetch = vi.fn((url, options = {}) => {
    calls.push({ url, options });
    if (url.endsWith('/auth/logout')) return Promise.resolve(jsonResponse({ ok: true }));
    return Promise.resolve(jsonResponse(user));
  });
  return calls;
}

function renderHeader() {
  return render(
    <MemoryRouter>
      <AuthProvider>
        <AppHeader />
      </AuthProvider>
    </MemoryRouter>
  );
}

describe('AppHeader', () => {
  test('shows the logged-in username and an Admin link for admins', async () => {
    mockAuth({ id: 1, username: 'vishnu', role: 'admin' });
    renderHeader();

    await waitFor(() => expect(screen.getByText(/Signed in as vishnu/)).toBeInTheDocument());
    expect(screen.getByRole('link', { name: 'Admin' })).toHaveAttribute('href', '/admin');
  });

  test('hides the Admin link from non-admin users', async () => {
    mockAuth({ id: 2, username: 'student', role: 'user' });
    renderHeader();

    await waitFor(() => expect(screen.getByText(/Signed in as student/)).toBeInTheDocument());
    expect(screen.queryByRole('link', { name: 'Admin' })).not.toBeInTheDocument();
  });

  test('Logout posts to the logout endpoint and clears the session', async () => {
    const calls = mockAuth({ id: 2, username: 'student', role: 'user' });
    renderHeader();

    await waitFor(() => expect(screen.getByText(/Signed in as student/)).toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: 'Logout' }));

    await waitFor(() => {
      const logout = calls.find((c) => c.url.endsWith('/auth/logout'));
      expect(logout).toBeDefined();
      expect(logout.options.method).toBe('POST');
    });

    // With no user in context the header renders nothing at all.
    await waitFor(() => expect(screen.queryByText(/Signed in as/)).not.toBeInTheDocument());
  });
});
