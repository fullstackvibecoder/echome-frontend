import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const replace = vi.fn();
let params = new URLSearchParams();
vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace }),
  useSearchParams: () => params,
  usePathname: () => '/app',
}));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: { name: 'Ana Lee', email: 'ana@x.com' }, logout: vi.fn() }) }));
vi.mock('@/hooks/useThemePref', () => ({ useThemePref: vi.fn() }));
vi.mock('@/components/ds/ThemeSwitch', () => ({ ThemeSwitch: () => <div /> }));
vi.mock('@/lib/api-client', () => ({ api: { drafts: { recordAction: vi.fn() } }, default: {} }));
vi.mock('@/hooks/just-echo/useConversation', () => ({
  useConversation: () => ({ items: [], loading: false, sending: false, notFound: false, confirmingId: null, send: vi.fn(), confirm: vi.fn() }),
}));
vi.mock('@/hooks/just-echo/useConversationList', () => ({
  useConversationList: () => ({ conversations: [], loading: false, error: false, refresh: vi.fn(), setTitle: vi.fn() }),
}));
vi.mock('@/hooks/just-echo/useHomeData', () => ({
  useHomeData: () => ({
    data: { isNewUser: false, justEcho: true, week: null, nextUp: null, ready: { items: [] }, knowledge: { count: 0, today: null, sparkline: null }, suggestions: [], whatsNext: [] },
    loading: false,
    error: false,
    refresh: vi.fn(),
  }),
}));
vi.mock('./panel/PanelHost', () => ({
  PanelHost: (p: { onToggleChat?: () => void; chatCollapsed?: boolean }) => (
    <section aria-label="Kit">
      {p.onToggleChat && <button onClick={p.onToggleChat}>{p.chatCollapsed ? 'Show chat' : 'Expand panel'}</button>}
    </section>
  ),
}));

import { JustEchoApp } from './JustEchoApp';

beforeEach(() => {
  params = new URLSearchParams();
  window.localStorage.clear();
  window.sessionStorage.clear();
});

describe('JustEchoApp output-first layout', () => {
  it('keeps the three-zone layout and no rail with no panel open', () => {
    const { container } = render(<JustEchoApp />);
    expect(screen.queryByTestId('conversation-rail')).toBeNull();
    expect(screen.queryByRole('separator')).toBeNull();
    expect(container.querySelector('[class*="xl:grid-cols-[208px_1fr_392px]"]')).not.toBeNull();
  });

  it('the sidebar may shrink below its content, so a long chat list scrolls inside it', () => {
    render(<JustEchoApp />);
    // Without this a grid item grows with its content and pushes the account row off screen.
    expect(screen.getByRole('button', { name: 'Search' }).closest('aside')).toHaveClass('min-h-0');
  });

  it('the open menu gives the list what is left under the close button, so the account row stays on screen', () => {
    render(<JustEchoApp />);
    fireEvent.click(screen.getByRole('button', { name: 'Conversations' }));
    const menu = screen.getByRole('button', { name: 'Close conversations' }).closest('aside');
    expect(menu).toHaveClass('flex', 'flex-col');
    expect(screen.getByLabelText('Account menu').closest('aside > div')).toHaveClass('min-h-0', 'flex-1');
  });

  it('with a panel open: rail, chat column width variable and a resize handle', () => {
    window.localStorage.setItem('je-chat-width', '520');
    params = new URLSearchParams('open=kit:abc');
    const { container } = render(<JustEchoApp />);
    expect(screen.getByTestId('conversation-rail')).toBeInTheDocument();
    expect(screen.getByRole('separator', { name: 'Resize chat' })).toHaveAttribute('aria-valuenow', '520');
    const grid = container.querySelector('[style*="--je-chat-w"]') as HTMLElement;
    expect(grid.style.getPropertyValue('--je-chat-w')).toBe('520px');
  });

  it('keyboard on the handle resizes and persists', async () => {
    params = new URLSearchParams('open=kit:abc');
    const user = userEvent.setup();
    render(<JustEchoApp />);
    const handle = screen.getByRole('separator', { name: 'Resize chat' });
    handle.focus();
    await user.keyboard('{ArrowRight}');
    expect(handle).toHaveAttribute('aria-valuenow', '464');
    expect(window.localStorage.getItem('je-chat-width')).toBe('464');
  });

  it('Expand folds the chat to a strip and Show chat restores it', async () => {
    params = new URLSearchParams('open=kit:abc');
    const user = userEvent.setup();
    const { container } = render(<JustEchoApp />);
    await user.click(screen.getByRole('button', { name: 'Expand panel' }));
    const grid = container.querySelector('[style*="--je-chat-w"]') as HTMLElement;
    expect(grid.style.getPropertyValue('--je-chat-w')).toBe('48px');
    expect(screen.queryByRole('separator')).toBeNull();
    // Both the panel control and the strip button offer the way back.
    await user.click(screen.getAllByRole('button', { name: 'Show chat' })[0]);
    expect(grid.style.getPropertyValue('--je-chat-w')).toBe('440px');
    expect(screen.getByRole('separator')).toBeInTheDocument();
  });

  it('the rail links to the Library', () => {
    params = new URLSearchParams('open=kit:abc');
    render(<JustEchoApp />);
    const rail = within(screen.getByTestId('conversation-rail'));
    expect(rail.getByRole('link', { name: 'Library' })).toHaveAttribute('href', '/app/library');
  });

  it('the rail opens the full list as an overlay', async () => {
    params = new URLSearchParams('open=kit:abc');
    const user = userEvent.setup();
    render(<JustEchoApp />);
    await user.click(screen.getByRole('button', { name: 'Show conversations' }));
    expect(screen.getAllByRole('button', { name: 'New chat', hidden: true }).length).toBeGreaterThan(1);
    expect(screen.getAllByRole('button', { name: 'Close conversations', hidden: true }).length).toBeGreaterThan(0);
  });
});
