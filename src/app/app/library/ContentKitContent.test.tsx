import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const kitsList = vi.fn();
const voice: { voices: { id: string; name: string }[]; isTeamsUser: boolean } = { voices: [], isTeamsUser: false };

vi.mock('@/lib/api-client', () => {
  const api = {
    contentKits: { list: (...a: unknown[]) => kitsList(...a) },
    clips: { list: () => Promise.resolve({ success: true, data: { uploads: [] } }) },
  };
  return { api, default: api };
});
vi.mock('@/contexts/voice-context', () => ({ useVoiceContext: () => voice }));
vi.mock('@/hooks/useScheduledKitCounts', () => ({ useScheduledKitCounts: () => ({ counts: {} }) }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/app/library',
}));

import ContentKitContent from './ContentKitContent';

const MINUTE = 60 * 1000;
/** All from the last hour, so every kit sits in the section that starts open. */
const kits = (n: number) =>
  Array.from({ length: n }, (_, i) => ({
    id: `k${i}`,
    title: `Kit ${i}`,
    createdAt: new Date(Date.now() - i * MINUTE).toISOString(),
    contentGenerated: true,
  }));
const page = (all: ReturnType<typeof kits>, limit: number, offset: number) => ({
  success: true,
  data: { kits: all.slice(offset, offset + limit) },
});
const serve = (n: number) => {
  const all = kits(n);
  kitsList.mockImplementation((limit: number, offset: number) => Promise.resolve(page(all, limit, offset)));
};
const searchBox = () => screen.getByPlaceholderText('Search kits...');

beforeEach(() => {
  window.localStorage.clear();
  kitsList.mockReset();
  voice.voices = [];
  voice.isTeamsUser = false;
});

describe('Library search and filters', () => {
  it('a search with no match says so and keeps the search box', async () => {
    serve(3);
    const user = userEvent.setup();
    render(<ContentKitContent />);
    await screen.findByText('Kit 0');
    await user.type(searchBox(), 'zzz');
    expect(screen.getByText('No kits match.')).toBeInTheDocument();
    expect(screen.queryByText('Your library is empty')).not.toBeInTheDocument();
    await user.clear(searchBox());
    expect(screen.getByText('Kit 0')).toBeInTheDocument();
  });

  it('a refresh keeps the search while the older kits load again', async () => {
    serve(45);
    const user = userEvent.setup();
    render(<ContentKitContent />);
    await screen.findByText('Kit 44');
    await user.type(searchBox(), 'Kit 44');

    const all = kits(45);
    let release = () => {};
    const older = new Promise<void>((resolve) => {
      release = resolve;
    });
    kitsList.mockImplementation(async (limit: number, offset: number) => {
      if (offset > 0) await older;
      return page(all, limit, offset);
    });
    await user.click(screen.getByTitle('Refresh'));
    await waitFor(() => expect(screen.queryByText('Kit 44')).not.toBeInTheDocument());
    expect(searchBox()).toHaveValue('Kit 44');
    // Not true yet: the older kits are still on their way.
    expect(screen.queryByText('No kits match.')).not.toBeInTheDocument();
    await act(async () => release());
    expect(await screen.findByText('Kit 44')).toBeInTheDocument();
  });

  it('a voice with no kits keeps the voice picker', async () => {
    voice.isTeamsUser = true;
    voice.voices = [{ id: 'v1', name: 'Second voice' }];
    serve(3);
    const user = userEvent.setup();
    render(<ContentKitContent />);
    await screen.findByText('Kit 0');
    await user.selectOptions(screen.getByRole('combobox'), 'v1');
    expect(screen.getByRole('combobox')).toHaveValue('v1');
    expect(screen.getByText('No kits match.')).toBeInTheDocument();
  });

  it('a library with nothing in it still says it is empty', async () => {
    serve(0);
    render(<ContentKitContent />);
    expect(await screen.findByText('Your library is empty')).toBeInTheDocument();
  });
});
