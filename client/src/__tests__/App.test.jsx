import { render, screen } from '@testing-library/react';
import { vi, describe, test, expect, beforeEach } from 'vitest';
import App from '../App';

beforeEach(() => {
  global.fetch = vi.fn(() =>
    Promise.resolve({
      ok: false,
      status: 401,
      headers: { get: () => 'application/json' },
      json: () => Promise.resolve({ error: 'Not authenticated' }),
    })
  );
});

describe('App', () => {
  test('redirects an unauthenticated user to the login page', async () => {
    render(<App />);
    expect(await screen.findByText(/NAS Dashboard Login/i)).toBeInTheDocument();
  });
});
