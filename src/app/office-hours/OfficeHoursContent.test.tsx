import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: null }) }));
vi.mock('@/lib/fonts', () => ({ spaceGrotesk: { variable: '' } }));

import { OfficeHoursContent } from './OfficeHoursContent';

const fetchMock = vi.fn();

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => vi.unstubAllEnvs());

describe('office hours page', () => {
  it('flag off: shows the schedule, join link and sign-up notice, makes no fetch', async () => {
    vi.stubEnv('NEXT_PUBLIC_OFFICE_HOURS_REGISTRATION', 'false');
    render(<OfficeHoursContent />);
    await act(async () => {});
    expect(screen.getByText(/Sign-up opens soon/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Save my seat' })).toBeNull();
    expect(screen.getAllByRole('link', { name: /Join/ })[0].getAttribute('href')).toBe('https://meet.tryechome.com');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('flag on: blocks a bad email, then posts the contract body and shows success', async () => {
    vi.stubEnv('NEXT_PUBLIC_OFFICE_HOURS_REGISTRATION', 'true');
    fetchMock.mockImplementation(async (url: string) => {
      if (url.includes('/office-hours/next')) return { ok: true, json: async () => ({ nextSessionDate: '2026-12-01', joinUrl: 'https://meet.tryechome.com' }) };
      return { ok: true, json: async () => ({ ok: true, product: 'echome', nextSessionDate: '2026-12-01', joinUrl: 'https://meet.tryechome.com' }) };
    });
    render(<OfficeHoursContent />);
    await act(async () => {});
    const save = screen.getByRole('button', { name: 'Save my seat' });
    fireEvent.click(save);
    expect(await screen.findByText(/Add your email/)).toBeTruthy();
    expect(fetchMock.mock.calls.some(([u]) => String(u).includes('/register'))).toBe(false);

    fireEvent.change(screen.getByLabelText(/^Email/), { target: { value: 'me@x.co' } });
    fireEvent.click(save);
    await waitFor(() => expect(screen.getByText(/Check your email for the calendar invite/)).toBeTruthy());
    const call = fetchMock.mock.calls.find(([u]) => String(u).includes('/register'))!;
    expect(JSON.parse(call[1].body)).toEqual({ product: 'echome', email: 'me@x.co', company: '' });
    expect(screen.getAllByText(/Tuesday, December 1, 2026 at 11:30 AM ET/).length).toBeGreaterThan(0);
  });

  it('flag on: a failed save shows a plain message and the join link', async () => {
    vi.stubEnv('NEXT_PUBLIC_OFFICE_HOURS_REGISTRATION', 'true');
    fetchMock.mockImplementation(async (url: string) =>
      url.includes('/next') ? { ok: false, status: 500 } : { ok: false, status: 500 },
    );
    render(<OfficeHoursContent />);
    await act(async () => {});
    fireEvent.change(screen.getByLabelText(/^Email/), { target: { value: 'me@x.co' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save my seat' }));
    expect(await screen.findByText(/could not save your seat/)).toBeTruthy();
    expect(screen.getAllByRole('link', { name: /Join/ }).length).toBeGreaterThan(1);
  });
});
