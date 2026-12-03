import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const follow = vi.fn();
const requestGmailAccess = vi.fn();
const recordAction = vi.fn();
const dismissDraft = vi.fn();
vi.mock('@/lib/api-client', () => ({
  api: {
    creators: { follow: (...a: unknown[]) => follow(...a) },
    social: { requestGmailAccess: () => requestGmailAccess() },
    drafts: { recordAction: (...a: unknown[]) => recordAction(...a), dismiss: (...a: unknown[]) => dismissDraft(...a) },
  },
}));
const toastOk = vi.fn();
const toastErr = vi.fn();
vi.mock('@/lib/toast', () => ({
  showSuccessToast: (...a: unknown[]) => toastOk(...a),
  showErrorToast: (...a: unknown[]) => toastErr(...a),
}));

import { WhatsNext, WHATS_NEXT_MAX } from './WhatsNext';
import type { SuggestedCreator, WhatsNextCard } from '@/lib/just-echo-client';

const handlers = () => ({ onOpenPanel: vi.fn(), onFillTake: vi.fn(), onRecord: vi.fn(), onChanged: vi.fn() });

const postKit: WhatsNextCard = { kind: 'post_kit', kitId: 'k1', title: 'Why buyers ghost', readyCount: 2, thumbnailUrl: null };
const radarTake: WhatsNextCard = {
  kind: 'radar_take', contentId: 'c1', title: 'Rates are falling', thumbnailUrl: null, creatorName: 'Pat Lender', creatorId: 'cr1', platform: 'youtube', url: 'https://y/1',
};
const radarStart = (creators: SuggestedCreator[] = []): WhatsNextCard => ({ kind: 'radar_start', creators, canPasteAny: true });
const nextVideo: WhatsNextCard = { kind: 'next_video', topic: 'What first time buyers get wrong', why: 'You talk about this a lot.' };
const bank = (gmail: 'connected' | 'available' | 'request' | 'off' = 'request'): WhatsNextCard => ({
  kind: 'bank_content', total: 9, breakdown: { videos: 5, files: 2, emails: 1, imports: 1 }, ways: { video: true, mbox: true, blog: true, gmail },
});
const upgrade: WhatsNextCard = { kind: 'upgrade', points: ['Unlimited kits. Free is a fixed number of kits in total.', 'Auto-post to your connected accounts.'], quota: { used: 3, limit: 5 } };
const teaser: WhatsNextCard = { kind: 'listing_reels_soon' };

const draftsReady = (count = 2): WhatsNextCard => ({
  kind: 'drafts_ready',
  count,
  drafts: [
    { kitId: 'd1', title: 'Why renters stay renters', createdAt: '2026-12-01T06:00:00Z' },
    { kitId: 'd2', title: null, createdAt: '2026-12-01T06:00:00Z' },
  ],
});

beforeEach(() => vi.clearAllMocks());

describe('WhatsNext cards', () => {
  it('renders nothing for an empty list', () => {
    const { container } = render(<WhatsNext cards={[]} {...handlers()} />);
    expect(container.firstChild).toBeNull();
  });

  it('shows at most four cards', () => {
    render(<WhatsNext cards={[postKit, radarTake, nextVideo, bank(), teaser]} {...handlers()} />);
    expect(WHATS_NEXT_MAX).toBe(4);
    expect(screen.queryByTestId('wn-listing-reels')).toBeNull();
    expect(screen.getByTestId('wn-bank')).toBeInTheDocument();
  });

  it('post_kit opens the kit panel', async () => {
    const h = handlers();
    render(<WhatsNext cards={[postKit]} {...h} />);
    expect(screen.getByText('Why buyers ghost')).toBeInTheDocument();
    expect(screen.getByText('2 kits are waiting to be scheduled.')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Post it' }));
    expect(h.onOpenPanel).toHaveBeenCalledWith({ kind: 'kit', id: 'k1' });
  });

  it('radar_take starts the take flow with the pick title', async () => {
    const h = handlers();
    render(<WhatsNext cards={[radarTake]} {...h} />);
    expect(screen.getByText('Pat Lender')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Write my take' }));
    expect(h.onFillTake).toHaveBeenCalledWith('Rates are falling');
  });

  it('next_video: Upload the video opens the video drop', async () => {
    const h = handlers();
    render(<WhatsNext cards={[nextVideo]} {...h} />);
    expect(screen.getByText('What first time buyers get wrong')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Upload the video' }));
    expect(h.onRecord).toHaveBeenCalled();
  });

  it('next_video hides Upload the video when video upload is off', () => {
    render(<WhatsNext cards={[nextVideo]} {...handlers()} onRecord={undefined} />);
    expect(screen.queryByRole('button', { name: 'Upload the video' })).toBeNull();
  });

  it('upgrade shows the real points, the quota and the billing link', () => {
    render(<WhatsNext cards={[upgrade]} {...handlers()} />);
    expect(screen.getByText('3 of 5 free kits used')).toBeInTheDocument();
    expect(screen.getByText(/Unlimited kits/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'See plans' })).toHaveAttribute('href', '/app/billing');
  });

  it('listing reels is a static teaser with no action', () => {
    render(<WhatsNext cards={[teaser]} {...handlers()} />);
    const card = screen.getByTestId('wn-listing-reels');
    expect(within(card).getByText('Listing reels')).toBeInTheDocument();
    expect(within(card).queryByRole('button')).toBeNull();
    expect(within(card).queryByRole('link')).toBeNull();
  });
});

describe('bank_content', () => {
  it('shows the count, the breakdown and promises no automatic drafts or clips', () => {
    render(<WhatsNext cards={[bank()]} {...handlers()} />);
    const card = screen.getByTestId('wn-bank');
    expect(within(card).getByText('9 things Echo knows about you')).toBeInTheDocument();
    expect(within(card).getByText('5 videos, 2 files, 1 email export, 1 import')).toBeInTheDocument();
    expect(within(card).getByText(/Echo uses what you bank when it writes in your voice/)).toBeInTheDocument();
    expect(card.textContent).not.toMatch(/draft|clip|automatic/i);
  });

  it('ways in: video drop, add sources, mbox how-to', async () => {
    const h = handlers();
    render(<WhatsNext cards={[bank('off')]} {...h} />);
    await userEvent.click(screen.getByRole('button', { name: 'Drop a video' }));
    expect(h.onRecord).toHaveBeenCalled();
    expect(screen.getByRole('link', { name: 'Add sources' })).toHaveAttribute('href', '/app/voice');
    expect(screen.getByRole('link', { name: /How to export email/ })).toHaveAttribute('href', '/guides/email-upload');
    expect(screen.queryByText(/Gmail/)).toBeNull();
  });

  it('gmail: connected, available, and request access once', async () => {
    const { rerender } = render(<WhatsNext cards={[bank('connected')]} {...handlers()} />);
    expect(screen.getByText('Gmail connected')).toBeInTheDocument();
    rerender(<WhatsNext cards={[bank('available')]} {...handlers()} />);
    expect(screen.getByRole('link', { name: 'Connect Gmail (beta)' })).toHaveAttribute('href', '/app/settings');
    requestGmailAccess.mockResolvedValue({ success: true, data: { requested: true, alreadyAllowed: false } });
    rerender(<WhatsNext cards={[bank('request')]} {...handlers()} />);
    await userEvent.click(screen.getByRole('button', { name: 'Request Gmail access (beta)' }));
    await waitFor(() => expect(requestGmailAccess).toHaveBeenCalledTimes(1));
    expect(await screen.findByText('Gmail access requested')).toBeInTheDocument();
  });
});

describe('radar_start', () => {
  const creators = [
    { name: 'Dana Lawyer', role: 'Real estate attorney', platform: 'youtube' as const, url: 'https://youtube.com/@dana', blurb: 'x' },
    { name: 'Sam Lender', role: 'Mortgage broker', platform: 'instagram' as const, url: 'https://instagram.com/sam', blurb: 'x' },
  ];

  it('with no suggestions it still offers paste any channel or profile, and says anyone can be repurposed', () => {
    render(<WhatsNext cards={[radarStart([])]} {...handlers()} />);
    expect(screen.getByText(/You can repurpose anyone you want/)).toBeInTheDocument();
    expect(screen.getByLabelText('Or paste any channel or profile')).toBeInTheDocument();
    expect(screen.queryByRole('list', { name: 'Suggested creators' })).toBeNull();
  });

  it('one-tap follow calls the existing follow route and refreshes', async () => {
    follow.mockResolvedValue({ success: true, creator: { id: 'x' }, initialContentCount: 3 });
    const h = handlers();
    render(<WhatsNext cards={[radarStart(creators)]} {...h} />);
    await userEvent.click(screen.getByRole('button', { name: 'Follow Dana Lawyer' }));
    await waitFor(() => expect(h.onChanged).toHaveBeenCalled());
    expect(follow).toHaveBeenCalledWith({ platform: 'youtube', creatorUrl: 'https://youtube.com/@dana' });
    expect(toastOk).toHaveBeenCalled();
  });

  it('a failed follow shows the error and does not refresh', async () => {
    follow.mockRejectedValue(new Error('Radar limit reached'));
    const h = handlers();
    render(<WhatsNext cards={[radarStart(creators)]} {...h} />);
    await userEvent.click(screen.getByRole('button', { name: 'Follow Sam Lender' }));
    await waitFor(() => expect(toastErr).toHaveBeenCalled());
    expect(h.onChanged).not.toHaveBeenCalled();
  });

  it('paste any: follows a channel, detecting the platform', async () => {
    follow.mockResolvedValue({ success: true, creator: { id: 'x' }, initialContentCount: 0 });
    const h = handlers();
    render(<WhatsNext cards={[radarStart([])]} {...h} />);
    await userEvent.type(screen.getByLabelText('Or paste any channel or profile'), 'https://www.youtube.com/@someone');
    await userEvent.click(screen.getByRole('button', { name: 'Follow' }));
    await waitFor(() => expect(follow).toHaveBeenCalledWith({ platform: 'youtube', creatorUrl: 'https://www.youtube.com/@someone' }));
    await waitFor(() => expect(h.onChanged).toHaveBeenCalled());
  });

  it('paste any: a single video or a non-video link is explained, not followed', async () => {
    render(<WhatsNext cards={[radarStart([])]} {...handlers()} />);
    const box = screen.getByLabelText('Or paste any channel or profile');
    await userEvent.type(box, 'https://www.youtube.com/watch?v=abc');
    await userEvent.click(screen.getByRole('button', { name: 'Follow' }));
    expect(await screen.findByText(/That is one video/)).toBeInTheDocument();
    await userEvent.clear(box);
    await userEvent.type(box, 'https://example.com/blog');
    await userEvent.click(screen.getByRole('button', { name: 'Follow' }));
    expect(await screen.findByText(/Paste a YouTube or Instagram channel or profile link/)).toBeInTheDocument();
    expect(follow).not.toHaveBeenCalled();
  });
});

describe('drafts_ready', () => {
  it('is the first card with the count, titles and an untitled fallback', () => {
    render(<WhatsNext cards={[draftsReady(), postKit]} {...handlers()} />);
    const card = screen.getByTestId('wn-drafts-ready');
    expect(within(card).getByText('2 drafts ready from your knowledge')).toBeInTheDocument();
    expect(within(card).getByText('Why renters stay renters')).toBeInTheDocument();
    expect(within(card).getByText('Untitled draft')).toBeInTheDocument();
    expect(screen.getAllByRole('region')[0]).toBe(card);
  });

  it('says 1 draft in the singular and links the rest to the library', () => {
    const one: WhatsNextCard = { kind: 'drafts_ready', count: 1, drafts: [{ kitId: 'd1', title: 'Why renters stay renters', createdAt: 'x' }] };
    const { unmount } = render(<WhatsNext cards={[one]} {...handlers()} />);
    expect(screen.getByText('1 draft ready from your knowledge')).toBeInTheDocument();
    unmount();
    render(<WhatsNext cards={[draftsReady(5)]} {...handlers()} />);
    expect(screen.getByRole('link', { name: '3 more in your library' })).toHaveAttribute('href', '/app/library');
  });

  it('Open shows the kit in the panel', async () => {
    const h = handlers();
    render(<WhatsNext cards={[draftsReady()]} {...h} />);
    await userEvent.click(screen.getByRole('button', { name: 'Open draft Why renters stay renters' }));
    expect(h.onOpenPanel).toHaveBeenCalledWith({ kind: 'kit', id: 'd1' });
  });

  it('Keep records reviewed and refreshes', async () => {
    recordAction.mockResolvedValue(undefined);
    const h = handlers();
    render(<WhatsNext cards={[draftsReady()]} {...h} />);
    await userEvent.click(screen.getByRole('button', { name: 'Keep draft Why renters stay renters' }));
    expect(recordAction).toHaveBeenCalledWith('d1', 'reviewed');
    await waitFor(() => expect(h.onChanged).toHaveBeenCalled());
  });

  it('Dismiss asks first, then deletes through the dismiss route', async () => {
    dismissDraft.mockResolvedValue(undefined);
    const h = handlers();
    render(<WhatsNext cards={[draftsReady()]} {...h} />);
    await userEvent.click(screen.getByRole('button', { name: 'Dismiss draft Why renters stay renters' }));
    expect(dismissDraft).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: 'Delete draft Why renters stay renters' }));
    expect(dismissDraft).toHaveBeenCalledWith('d1');
    await waitFor(() => expect(h.onChanged).toHaveBeenCalled());
  });

  it('a failed Keep shows the error and does not refresh', async () => {
    recordAction.mockRejectedValue(new Error('nope'));
    const h = handlers();
    render(<WhatsNext cards={[draftsReady()]} {...h} />);
    await userEvent.click(screen.getByRole('button', { name: 'Keep draft Why renters stay renters' }));
    await waitFor(() => expect(toastErr).toHaveBeenCalled());
    expect(h.onChanged).not.toHaveBeenCalled();
  });
});

describe('copy rules', () => {
  it('no em dashes in any card text', () => {
    render(<WhatsNext cards={[draftsReady(), postKit, radarStart([]), nextVideo, upgrade]} {...handlers()} />);
    expect(document.body.textContent).not.toMatch(/[—–]/);
    expect(document.body.textContent).not.toMatch(/#\w/);
  });
});
