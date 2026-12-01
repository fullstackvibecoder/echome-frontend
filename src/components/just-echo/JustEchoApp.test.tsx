import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const replace = vi.fn();
let params = new URLSearchParams();
vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace }),
  useSearchParams: () => params,
  usePathname: () => '/app',
}));

vi.mock('@/hooks/useAuth', () => ({
  useAuth: () => ({ user: { name: 'Ana Lee', email: 'ana@x.com' }, logout: vi.fn() }),
}));
vi.mock('@/hooks/useThemePref', () => ({ useThemePref: vi.fn(() => ({ pref: 'system', resolved: 'light', setPref: vi.fn() })) }));
vi.mock('@/components/ds/ThemeSwitch', () => ({ ThemeSwitch: () => <div data-testid="theme" /> }));
vi.mock('@/lib/api-client', () => ({
  default: {
    contentKits: { list: () => Promise.resolve({ data: { kits: [] } }) },
    clips: { list: () => Promise.resolve({ data: { uploads: [] } }) },
  },
}));

type ConvOpts = {
  conversationId: string | null;
  panel: unknown;
  onCreated: (id: string) => void;
  onPanel: (t: unknown) => void;
  onTitle: (id: string, title: string) => void;
  onJobDone?: () => void;
};
let lastOpts: ConvOpts | null = null;
let convState = { items: [] as unknown[], loading: false, sending: false, notFound: false, confirmingId: null as string | null };
const send = vi.fn();
let sendResult: boolean | undefined;
let sendDeferred: Promise<boolean> | null = null;
vi.mock('@/hooks/just-echo/useConversation', () => ({
  useConversation: (o: ConvOpts) => {
    lastOpts = o;
    return { ...convState, send: (t: string) => { send(t); o.onCreated('11111111-1111-4111-8111-111111111111'); return sendDeferred ?? Promise.resolve(sendResult); }, confirm: vi.fn() };
  },
}));
const setTitle = vi.fn();
const listRefresh = vi.fn();
let listConversations: Array<{ id: string; title: string | null; updatedAt: string; thumbnailUrl: null; jobRunning: boolean }> = [];
vi.mock('@/hooks/just-echo/useConversationList', () => ({
  useConversationList: () => ({ conversations: listConversations, loading: false, error: false, refresh: listRefresh, setTitle }),
}));
const homeRefresh = vi.fn();
let isNewUser = false;
let homeLoading = false;
let readyItems: Array<{ kind: string; id: string; title?: string }> = [];
vi.mock('@/hooks/just-echo/useHomeData', () => ({
  useHomeData: () => ({
    data: homeLoading
      ? null
      : { isNewUser, justEcho: true, week: null, nextUp: null, ready: { items: readyItems }, knowledge: { count: 0, today: null, sparkline: null }, suggestions: [] },
    loading: homeLoading,
    error: false,
    refresh: homeRefresh,
  }),
}));

import { JustEchoApp } from './JustEchoApp';

const UUID = '22222222-2222-4222-8222-222222222222';

beforeEach(() => {
  replace.mockReset();
  send.mockReset();
  sendResult = undefined;
  sendDeferred = null;
  params = new URLSearchParams();
  lastOpts = null;
  isNewUser = false;
  homeLoading = false;
  readyItems = [];
  window.sessionStorage.clear();
  setTitle.mockReset();
  listRefresh.mockReset();
  homeRefresh.mockReset();
  listConversations = [];
  convState = { items: [], loading: false, sending: false, notFound: false, confirmingId: null };
});

describe('JustEchoApp', () => {
  it('renders the new-conversation stage with no c param', () => {
    render(<JustEchoApp />);
    expect(screen.getByText('What did you talk about today?')).toBeInTheDocument();
    expect(lastOpts?.conversationId).toBeNull();
  });

  it('opens a thread from ?c= and a panel from ?open=kit:abc', () => {
    params = new URLSearchParams(`c=${UUID}&open=kit:abc`);
    render(<JustEchoApp />);
    expect(lastOpts?.conversationId).toBe(UUID);
    expect(lastOpts?.panel).toEqual({ kind: 'kit', id: 'abc' });
    expect(screen.queryByText('What did you talk about today?')).toBeNull();
    expect(screen.getByRole('region', { name: 'Kit' })).toBeInTheDocument();
  });

  it('renders the not-available state for ?c= that 404s', () => {
    params = new URLSearchParams(`c=${UUID}`);
    convState.notFound = true;
    const { unmount } = render(<JustEchoApp />);
    expect(screen.getByText('This conversation is not available.')).toBeInTheDocument();
    unmount();
    params = new URLSearchParams('c=garbage');
    convState.notFound = false;
    render(<JustEchoApp />);
    expect(lastOpts?.conversationId).toBeNull();
    expect(screen.getByText('This conversation is not available.')).toBeInTheDocument();
  });

  it('sending from the new stage sets ?c= to the created id', async () => {
    const user = userEvent.setup();
    render(<JustEchoApp />);
    await user.type(screen.getByRole('textbox'), 'hello{Enter}');
    expect(send).toHaveBeenCalledWith('hello');
    expect(replace).toHaveBeenCalledWith('/app?c=11111111-1111-4111-8111-111111111111', { scroll: false });
  });

  it('sending clears the box', async () => {
    const user = userEvent.setup();
    render(<JustEchoApp />);
    const box = screen.getByRole('textbox') as HTMLTextAreaElement;
    await user.type(box, 'hello{Enter}');
    expect(send).toHaveBeenCalledTimes(1);
    expect(box.value).toBe('');
    await user.keyboard('{Enter}');
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('a send that failed before streaming restores the text if the box is still empty', async () => {
    const user = userEvent.setup();
    sendResult = false;
    render(<JustEchoApp />);
    const box = screen.getByRole('textbox') as HTMLTextAreaElement;
    await user.type(box, 'hello{Enter}');
    expect(box.value).toBe('hello');
  });

  it('a failed send does not overwrite text typed meanwhile', async () => {
    const user = userEvent.setup();
    let fail!: () => void;
    sendDeferred = new Promise<boolean>((r) => (fail = () => r(false)));
    render(<JustEchoApp />);
    const box = screen.getByRole('textbox') as HTMLTextAreaElement;
    await user.type(box, 'hello{Enter}');
    await user.type(box, 'other');
    await act(async () => {
      fail();
      await sendDeferred;
    });
    expect(box.value).toBe('other');
  });

  it('the first message shows before the conversation is created', () => {
    convState.items = [{ kind: 'user', key: 'u', text: 'hello there' }];
    render(<JustEchoApp />);
    expect(screen.getByText('hello there')).toBeInTheDocument();
    expect(screen.queryByText('What did you talk about today?')).toBeNull();
  });

  it('the box keeps focus after the first send', async () => {
    const user = userEvent.setup();
    const { rerender } = render(<JustEchoApp />);
    await user.type(screen.getByRole('textbox'), 'hello{Enter}');
    convState.items = [{ kind: 'user', key: 'u', text: 'hello' }];
    rerender(<JustEchoApp />);
    expect(screen.getByRole('textbox')).toHaveFocus();
    params = new URLSearchParams('c=11111111-1111-4111-8111-111111111111');
    rerender(<JustEchoApp />);
    expect(screen.getByRole('textbox')).toHaveFocus();
  });

  it('opening a receipt panel replaces the default side and closing restores it', async () => {
    const user = userEvent.setup();
    params = new URLSearchParams(`c=${UUID}`);
    const { container } = render(<JustEchoApp />);
    const sideBefore = container.querySelector('[data-side]')!;
    expect(within(sideBefore as HTMLElement).queryByRole('region', { name: 'Kit' })).toBeNull();
    act(() => lastOpts!.onPanel({ kind: 'kit', id: 'abc' }));
    expect(screen.getByRole('region', { name: 'Kit' })).toBeInTheDocument();
    expect(replace).toHaveBeenCalledWith(`/app?c=${UUID}&open=kit%3Aabc`, { scroll: false });
    await user.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('region', { name: 'Kit' })).toBeNull();
    expect(replace).toHaveBeenLastCalledWith(`/app?c=${UUID}`, { scroll: false });
  });

  it('Cmd+K opens search and Escape closes it', async () => {
    const user = userEvent.setup();
    render(<JustEchoApp />);
    expect(screen.queryByRole('dialog')).toBeNull();
    await user.keyboard('{Meta>}k{/Meta}');
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('exactly one .je element in the tree', () => {
    const { container } = render(<JustEchoApp />);
    expect(container.querySelectorAll('.je')).toHaveLength(1);
  });

  it('a panel event right after the conversation is created keeps ?c=', () => {
    render(<JustEchoApp />);
    act(() => {
      lastOpts!.onCreated('abc-id');
      lastOpts!.onPanel({ kind: 'voice' });
    });
    const url = replace.mock.calls[replace.mock.calls.length - 1][0] as string;
    expect(url).toContain('c=abc-id');
    expect(url).toContain('open=voice');
  });

  it('Escape closes the open panel', async () => {
    const user = userEvent.setup();
    params = new URLSearchParams(`c=${UUID}&open=voice`);
    render(<JustEchoApp />);
    expect(screen.getByRole('region', { name: 'Your voice' })).toBeInTheDocument();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('region', { name: 'Your voice' })).toBeNull();
    expect(replace).toHaveBeenLastCalledWith(`/app?c=${UUID}`, { scroll: false });
  });

  it('Escape while Cmd+K is open closes only the search', async () => {
    const user = userEvent.setup();
    params = new URLSearchParams(`c=${UUID}&open=voice`);
    render(<JustEchoApp />);
    await user.keyboard('{Meta>}k{/Meta}');
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByRole('region', { name: 'Your voice' })).toBeInTheDocument();
  });

  it('back navigation to an earlier written URL resyncs', () => {
    const { rerender } = render(<JustEchoApp />);
    act(() => lastOpts!.onCreated('A'));
    params = new URLSearchParams('c=A');
    rerender(<JustEchoApp />);
    act(() => lastOpts!.onCreated('B'));
    params = new URLSearchParams('c=B');
    rerender(<JustEchoApp />);
    params = new URLSearchParams('c=A');
    rerender(<JustEchoApp />);
    act(() => lastOpts!.onPanel({ kind: 'voice' }));
    const url = replace.mock.calls[replace.mock.calls.length - 1][0] as string;
    expect(url).toContain('c=A');
    expect(url).not.toContain('c=B');
    expect(url).toContain('open=voice');
  });

  it('Make your own focuses the drop button on the first-visit screen', async () => {
    const user = userEvent.setup();
    isNewUser = true;
    params = new URLSearchParams('open=sample');
    render(<JustEchoApp />);
    await user.click(screen.getByRole('button', { name: 'Make your own' }));
    await vi.waitFor(() => expect(document.activeElement).toBe(document.querySelector('[data-echo-drop]')));
    expect(document.activeElement).toHaveAccessibleName('Choose a video');
  });

  it('Make your own falls back to the Echo box when there is no drop button', async () => {
    const user = userEvent.setup();
    params = new URLSearchParams('open=sample');
    render(<JustEchoApp />);
    await user.click(screen.getByRole('button', { name: 'Make your own' }));
    await vi.waitFor(() => expect(document.activeElement).toBe(document.querySelector('[data-echo-input]')));
  });

  it('routes the title event to the sidebar list', () => {
    render(<JustEchoApp />);
    act(() => lastOpts?.onTitle('c1', 'Rate hike talk'));
    expect(setTitle).toHaveBeenCalledWith('c1', 'Rate hike talk');
  });

  it('refreshes the this-week panel and the list when a job in the open thread finishes', () => {
    render(<JustEchoApp />);
    act(() => lastOpts?.onJobDone?.());
    expect(homeRefresh).toHaveBeenCalledTimes(1);
    expect(listRefresh).toHaveBeenCalledTimes(1);
  });

  it('refreshes the this-week panel when the list stops showing a running job', () => {
    const row = (jobRunning: boolean) => [{ id: 'a', title: 'A', updatedAt: '', thumbnailUrl: null, jobRunning }];
    listConversations = row(true);
    const { rerender } = render(<JustEchoApp />);
    expect(homeRefresh).not.toHaveBeenCalled();
    listConversations = row(false);
    rerender(<JustEchoApp />);
    expect(homeRefresh).toHaveBeenCalledTimes(1);
  });

  describe('sample kit on the right for a user with no kits', () => {
    it('shows the labelled sample by default, not the empty home side', () => {
      isNewUser = true;
      render(<JustEchoApp />);
      const side = document.querySelector('[data-side]') as HTMLElement;
      expect(within(side).getByText('Sample')).toBeInTheDocument();
      expect(within(side).getByRole('button', { name: 'Make your own' })).toBeInTheDocument();
      expect(within(side).queryByText('things Echo knows about you')).toBeNull();
      expect(replace).not.toHaveBeenCalled();
    });

    it('shows the normal home side once the user has kits', () => {
      isNewUser = false;
      render(<JustEchoApp />);
      const side = document.querySelector('[data-side]') as HTMLElement;
      expect(within(side).queryByText('Sample')).toBeNull();
      expect(within(side).getByText('things Echo knows about you')).toBeInTheDocument();
    });

    it('shows neither while the home data loads', () => {
      isNewUser = true;
      homeLoading = true;
      render(<JustEchoApp />);
      const side = document.querySelector('[data-side]') as HTMLElement;
      expect(within(side).queryByText('Sample')).toBeNull();
      expect(within(side).queryByText('things Echo knows about you')).toBeNull();
    });

    it('does not flash the home side before the sample when loading ends', () => {
      isNewUser = true;
      homeLoading = true;
      const { rerender } = render(<JustEchoApp />);
      homeLoading = false;
      rerender(<JustEchoApp />);
      const side = document.querySelector('[data-side]') as HTMLElement;
      expect(within(side).getByText('Sample')).toBeInTheDocument();
      expect(within(side).queryByText('things Echo knows about you')).toBeNull();
    });

    it('shows the home side while a job is processing', () => {
      isNewUser = true;
      readyItems = [{ kind: 'running', id: 'j1', title: 'My video' }];
      render(<JustEchoApp />);
      const side = document.querySelector('[data-side]') as HTMLElement;
      expect(within(side).queryByText('Sample')).toBeNull();
      expect(within(side).getByText('things Echo knows about you')).toBeInTheDocument();
    });

    it('closing it shows the home side and keeps it closed after a re-render', async () => {
      isNewUser = true;
      const { rerender } = render(<JustEchoApp />);
      const side = document.querySelector('[data-side]') as HTMLElement;
      await userEvent.setup().click(within(side).getByRole('button', { name: 'Close' }));
      expect(within(side).queryByText('Sample')).toBeNull();
      expect(within(side).getByText('things Echo knows about you')).toBeInTheDocument();
      rerender(<JustEchoApp />);
      expect(within(side).queryByText('Sample')).toBeNull();
    });

    it('stays closed for the session after a reload', () => {
      isNewUser = true;
      window.sessionStorage.setItem('je-sample-dismissed', '1');
      render(<JustEchoApp />);
      const side = document.querySelector('[data-side]') as HTMLElement;
      expect(within(side).queryByText('Sample')).toBeNull();
      expect(within(side).getByText('things Echo knows about you')).toBeInTheDocument();
    });

    describe('only one breakdown animation on screen', () => {
      const original = window.matchMedia;
      const wide = (matches: boolean) => {
        window.matchMedia = ((q: string) => ({
          matches: matches && q.includes('min-width: 1280px'),
          media: q,
          addEventListener: () => {},
          removeEventListener: () => {},
          addListener: () => {},
          removeListener: () => {},
          onchange: null,
          dispatchEvent: () => false,
        })) as unknown as typeof window.matchMedia;
      };
      afterEach(() => {
        window.matchMedia = original;
      });
      const count = () => document.querySelectorAll('[data-breakdown]').length;

      it('wide with the panel open: the panel has it, the card is a slim link', () => {
        wide(true);
        isNewUser = true;
        render(<JustEchoApp />);
        expect(count()).toBe(1);
        expect(document.querySelector('[data-side] [data-breakdown]')).not.toBeNull();
        expect(screen.getByRole('button', { name: /See how Echo works/ })).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Open the sample kit' })).toBeNull();
      });

      it('wide with the panel closed: the card shows it inline', () => {
        wide(true);
        isNewUser = true;
        window.sessionStorage.setItem('je-sample-dismissed', '1');
        render(<JustEchoApp />);
        expect(count()).toBe(1);
        expect(document.querySelector('[data-side] [data-breakdown]')).toBeNull();
        expect(screen.getByRole('button', { name: 'Open the sample kit' })).toBeInTheDocument();
      });

      it('closing the panel brings the inline animation back, still just one', async () => {
        wide(true);
        isNewUser = true;
        render(<JustEchoApp />);
        const side = document.querySelector('[data-side]') as HTMLElement;
        await userEvent.setup().click(within(side).getByRole('button', { name: 'Close' }));
        expect(count()).toBe(1);
        expect(screen.getByRole('button', { name: 'Open the sample kit' })).toBeInTheDocument();
      });

      it('the slim link focuses the open panel', async () => {
        wide(true);
        isNewUser = true;
        render(<JustEchoApp />);
        await userEvent.setup().click(screen.getByRole('button', { name: /See how Echo works/ }));
        expect(document.activeElement).toBe(document.querySelector('[data-sample-panel]'));
      });
    });

    it('the first-visit card opens the sample panel', async () => {
      const user = userEvent.setup();
      isNewUser = true;
      render(<JustEchoApp />);
      await user.click(screen.getByRole('button', { name: 'Open the sample kit' }));
      expect(replace).toHaveBeenLastCalledWith('/app?open=sample', { scroll: false });
    });
  });
});
