import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, act, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { reelView } from '../thread/reel-test-fixtures';
import type { ReelProfile } from '@/lib/just-echo-client';

const m = {
  getListingReel: vi.fn(),
  reviseListingReel: vi.fn(),
  approveListingReel: vi.fn(),
  getReelProfile: vi.fn(),
  updateReelProfile: vi.fn(),
  confirmReelProfile: vi.fn(),
  getListingReelDownload: vi.fn(),
};
vi.mock('@/lib/just-echo-client', async (orig) => {
  const actual = await orig<typeof import('@/lib/just-echo-client')>();
  return {
    ...actual,
    getListingReel: (...a: unknown[]) => m.getListingReel(...a),
    reviseListingReel: (...a: unknown[]) => m.reviseListingReel(...a),
    approveListingReel: (...a: unknown[]) => m.approveListingReel(...a),
    getReelProfile: (...a: unknown[]) => m.getReelProfile(...a),
    updateReelProfile: (...a: unknown[]) => m.updateReelProfile(...a),
    confirmReelProfile: (...a: unknown[]) => m.confirmReelProfile(...a),
    getListingReelDownload: (...a: unknown[]) => m.getListingReelDownload(...a),
  };
});

import { JustEchoHttpError } from '@/lib/just-echo-client';
import { ListingReelPanel } from './ListingReelPanel';

const profile = (over: Partial<ReelProfile> = {}): ReelProfile => ({
  agentNames: 'Dana Reyes',
  teamName: 'Reyes Team',
  phone: '555-0100',
  brokerage: 'Harbor Realty',
  accentHex: '#C9C9C9',
  missing: [],
  sources: { agentNames: 'settings', brokerage: 'settings' },
  unconfirmed: [],
  ...over,
});

beforeEach(() => {
  Object.values(m).forEach((f) => f.mockReset());
  m.getReelProfile.mockResolvedValue(profile());
});
afterEach(() => vi.useRealTimers());

const open = async (view = reelView()) => {
  m.getListingReel.mockResolvedValue(view);
  render(<ListingReelPanel reelId="r1" refreshKey={0} />);
  await screen.findByLabelText('Reel video');
};
const user = () => userEvent.setup();

describe('ListingReelPanel', () => {
  it('approve disabled with flags or missing brokerage', async () => {
    await open(reelView({ canApprove: false, flags: [{ kind: 'frame', shotIndex: 1, atSec: 4, reason: 'A hand appears' }] }));
    expect((screen.getByRole('button', { name: 'Approve' }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText(/A hand appears/)).toBeTruthy();
    expect(screen.getByText(/0:04/)).toBeTruthy();
  });

  it('from you label for agent claims', async () => {
    await open(reelView({
      slots: [{ key: 's1', text: 'Walk to the cafes', claims: [
        { text: 'Open kitchen', origin: 'from_you' },
        { text: 'Near Cafe Roma', origin: 'web', sourceTitle: 'Roma Cafe', sourceUrl: 'https://example.com/roma' },
        { text: 'Zoned R2', origin: 'kb' },
      ] }],
    }));
    expect(screen.getByText('from you')).toBeTruthy();
    expect(screen.getByText('from your knowledge base')).toBeTruthy();
    const link = screen.getByRole('link', { name: 'Roma Cafe' });
    expect(link.getAttribute('href')).toBe('https://example.com/roma');
    expect(link.getAttribute('rel')).toBe('noopener noreferrer');
    expect(link.getAttribute('target')).toBe('_blank');
  });

  it('address edit sends address revise', async () => {
    await open(reelView({ address: '12 Oak St', addressOrigin: 'photo' }));
    expect(screen.getByText(/12 Oak St/)).toBeTruthy();
    expect(screen.getByText(/from the photo/)).toBeTruthy();
    m.reviseListingReel.mockResolvedValue(reelView({ address: '14 Oak St' }));
    const input = screen.getByLabelText('Address');
    const u = user();
    await u.clear(input);
    await u.type(input, '14 Oak St');
    await u.click(screen.getByRole('button', { name: 'Save address' }));
    expect(m.reviseListingReel).toHaveBeenCalledWith('r1', { kind: 'address', address: '14 Oak St' });
  });

  it('approved shows downloads and caption', async () => {
    m.getListingReelDownload.mockResolvedValue({ downloadUrl: 'https://dl/reel.mp4', claimsSheetUrl: 'https://dl/claims.txt', caption: 'Just listed on Oak St' });
    await open(reelView({ stage: 'approved', canApprove: false }));
    expect((await screen.findByRole('link', { name: 'Download reel' })).getAttribute('href')).toBe('https://dl/reel.mp4');
    expect(screen.getByRole('link', { name: 'Download claims' }).getAttribute('href')).toBe('https://dl/claims.txt');
    expect(screen.getByText('Just listed on Oak St')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Copy caption' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull();
  });

  it('approving shows the downloads from the response', async () => {
    await open();
    m.approveListingReel.mockResolvedValue({ downloadUrl: 'https://dl/a.mp4', claimsSheetUrl: 'https://dl/a.txt', caption: 'Fresh caption' });
    m.getListingReel.mockResolvedValue(reelView({ stage: 'approved', canApprove: false }));
    await user().click(screen.getByRole('button', { name: 'Approve' }));
    expect((await screen.findByRole('link', { name: 'Download reel' })).getAttribute('href')).toBe('https://dl/a.mp4');
    expect(screen.getByText('Fresh caption')).toBeTruthy();
  });

  it('remove shot sends remove_shot', async () => {
    await open(reelView({ canApprove: false, flags: [{ kind: 'frame', shotIndex: 2, atSec: 9, reason: 'Blurry' }] }));
    m.reviseListingReel.mockResolvedValue(reelView());
    await user().click(screen.getByRole('button', { name: 'Remove this shot' }));
    expect(m.reviseListingReel).toHaveBeenCalledWith('r1', { kind: 'remove_shot', shotIndex: 2 });
  });

  it('re-shoot sends reshoot and is disabled with none left', async () => {
    await open(reelView({ canApprove: false, reshootsLeft: 0, flags: [{ kind: 'frame', shotIndex: 1, atSec: 4, reason: 'Blurry' }] }));
    expect((screen.getByRole('button', { name: 'Re-shoot this shot' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('acknowledge staging clears via revise', async () => {
    await open(reelView({ canApprove: false, flags: [{ kind: 'staging_unchecked', reason: 'Staging was not checked' }] }));
    m.reviseListingReel.mockResolvedValue(reelView());
    await user().click(screen.getByRole('button', { name: 'I checked the staging' }));
    expect(m.reviseListingReel).toHaveBeenCalledWith('r1', { kind: 'acknowledge', flagKind: 'staging_unchecked' });
    expect(screen.queryByRole('button', { name: 'I checked the staging' })).toBeNull();
  });

  it('acknowledge frames sends frame_check_unavailable', async () => {
    await open(reelView({ canApprove: false, flags: [{ kind: 'frame_check_unavailable', reason: 'Frames not checked' }] }));
    m.reviseListingReel.mockResolvedValue(reelView());
    await user().click(screen.getByRole('button', { name: 'I checked these frames' }));
    expect(m.reviseListingReel).toHaveBeenCalledWith('r1', { kind: 'acknowledge', flagKind: 'frame_check_unavailable' });
  });

  it('unconfirmed brokerage shows confirm and approve stays disabled', async () => {
    m.getReelProfile.mockResolvedValue(profile({ brokerage: 'Harbor Realty', unconfirmed: ['brokerage'], sources: { brokerage: 'web', agentNames: 'settings' } }));
    await open(reelView({ canApprove: false, profileUnconfirmed: ['brokerage'], profileSources: { brokerage: 'web', agentNames: 'settings' } }));
    expect(await screen.findByText('from the web')).toBeTruthy();
    expect(screen.getByText('Dana Reyes')).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Approve' }) as HTMLButtonElement).disabled).toBe(true);
    m.confirmReelProfile.mockResolvedValue(profile());
    m.getListingReel.mockResolvedValue(reelView());
    await user().click(screen.getByRole('button', { name: 'Confirm brokerage' }));
    expect(m.confirmReelProfile).toHaveBeenCalledWith(['brokerage']);
  });

  it('missing brokerage input saves profile', async () => {
    m.getReelProfile.mockResolvedValue(profile({ brokerage: '', missing: ['brokerage'] }));
    await open(reelView({ canApprove: false, profileMissing: ['brokerage'] }));
    const input = await screen.findByLabelText('Brokerage');
    m.updateReelProfile.mockResolvedValue(profile());
    const u = user();
    await u.type(input, 'Harbor Realty');
    await u.click(screen.getByRole('button', { name: 'Save brokerage' }));
    expect(m.updateReelProfile).toHaveBeenCalledWith({ brokerage: 'Harbor Realty' });
  });

  it('refund shows the line, and refund needs confirmation', async () => {
    await open(reelView({ canApprove: false, reshootsLeft: 0, flags: [{ kind: 'frame', shotIndex: 1, atSec: 4, reason: 'Blurry' }] }));
    expect(screen.getByText("We couldn't make a clean clip from these photos.")).toBeTruthy();
    m.reviseListingReel.mockResolvedValue(reelView({ stage: 'failed', progressLabel: 'Your reel credit was returned.' }));
    const u = user();
    await u.click(screen.getByRole('button', { name: 'Refund this reel' }));
    expect(m.reviseListingReel).not.toHaveBeenCalled();
    expect(screen.getByText('Refund this reel? The video will be deleted.')).toBeTruthy();
    await u.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(m.reviseListingReel).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Refund this reel' })).toBeTruthy();
    await u.click(screen.getByRole('button', { name: 'Refund this reel' }));
    await u.click(screen.getByRole('button', { name: 'Yes, refund' }));
    expect(m.reviseListingReel).toHaveBeenCalledWith('r1', { kind: 'refund' });
    expect(await screen.findByText('Your reel credit was returned.')).toBeTruthy();
  });

  it('refund cap 409 shows inline', async () => {
    await open(reelView({ canApprove: false, reshootsLeft: 0, flags: [{ kind: 'frame', shotIndex: 1, atSec: 4, reason: 'Blurry' }] }));
    const msg = "You've used your refunds for this month. Email support and we'll sort it out.";
    m.reviseListingReel.mockRejectedValue(new JustEchoHttpError(msg, 409));
    const u = user();
    await u.click(screen.getByRole('button', { name: 'Refund this reel' }));
    await u.click(screen.getByRole('button', { name: 'Yes, refund' }));
    expect(await screen.findByText(msg)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Refund this reel' })).toBeTruthy();
  });

  it('no refund while re-shoots are left', async () => {
    await open(reelView({ canApprove: false, reshootsLeft: 1, flags: [{ kind: 'frame', shotIndex: 1, atSec: 4, reason: 'Blurry' }] }));
    expect(screen.queryByRole('button', { name: 'Refund this reel' })).toBeNull();
    expect(screen.queryByText("We couldn't make a clean clip from these photos.")).toBeNull();
  });

  it('reshoots used up shows the 409 line', async () => {
    await open(reelView({ format: 'prestige', reshootsLeft: 1, canApprove: false, flags: [{ kind: 'frame', shotIndex: 1, atSec: 4, reason: 'Blurry' }] }));
    m.reviseListingReel.mockRejectedValue(new JustEchoHttpError("This reel's re-shoots are used up.", 409));
    await user().click(screen.getByRole('button', { name: 'Re-shoot this shot' }));
    expect(await screen.findByText("This reel's re-shoots are used up.")).toBeTruthy();
  });

  it('format switch says it uses 1 re-shoot and sends format', async () => {
    await open(reelView({ format: 'prestige' }));
    expect(screen.getByText(/uses 1 re-shoot/i)).toBeTruthy();
    m.reviseListingReel.mockResolvedValue(reelView({ format: 'gameday' }));
    await user().click(screen.getByRole('button', { name: 'Switch to Game Day' }));
    expect(m.reviseListingReel).toHaveBeenCalledWith('r1', { kind: 'format', format: 'gameday' });
  });

  it('change something sends an edit_text revise', async () => {
    await open();
    m.reviseListingReel.mockResolvedValue(reelView());
    const u = user();
    await u.click(screen.getByRole('button', { name: 'Change something' }));
    await u.type(screen.getByLabelText('What should change?'), 'Say the kitchen is new');
    await u.click(screen.getByRole('button', { name: 'Send change' }));
    expect(m.reviseListingReel).toHaveBeenCalledWith('r1', { kind: 'edit_text', instruction: 'Say the kitchen is new' });
  });

  it('shows revisionError and the floor line', async () => {
    await open(reelView({ revisionError: 'That change did not work.', floor: true }));
    expect(screen.getByText('That change did not work.')).toBeTruthy();
    expect(screen.getByText(/little to say about this area/i)).toBeTruthy();
  });

  it('approve 409 "Updating your end card" shows inline and resumes polling', async () => {
    vi.useFakeTimers();
    m.getListingReel.mockResolvedValue(reelView());
    render(<ListingReelPanel reelId="r1" refreshKey={0} />);
    await act(async () => {});
    expect(m.getListingReel).toHaveBeenCalledTimes(1);
    m.approveListingReel.mockRejectedValue(new JustEchoHttpError('Updating your end card. Try again in a minute.', 409));
    await act(async () => { screen.getByRole('button', { name: 'Approve' }).click(); });
    expect(screen.getByText('Updating your end card. Try again in a minute.')).toBeTruthy();
    const before = m.getListingReel.mock.calls.length;
    await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
    expect(m.getListingReel.mock.calls.length).toBeGreaterThan(before);
  });

  it('polling stops at draft and resumes after revise', async () => {
    vi.useFakeTimers();
    m.getListingReel.mockResolvedValue(reelView({ stage: 'draft' }));
    render(<ListingReelPanel reelId="r1" refreshKey={0} />);
    await act(async () => {});
    await act(async () => { await vi.advanceTimersByTimeAsync(20000); });
    expect(m.getListingReel).toHaveBeenCalledTimes(1);
    m.reviseListingReel.mockResolvedValue(reelView({ stage: 'shots', videoUrl: undefined, canApprove: false }));
    m.getListingReel.mockResolvedValue(reelView({ stage: 'draft' }));
    await act(async () => { screen.getByRole('button', { name: 'Switch to Game Day' }).click(); });
    await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
    expect(m.getListingReel).toHaveBeenCalledTimes(2);
  });

  it('pending reel shows the shared steps, elapsed time and the leave-safe note', async () => {
    m.getListingReel.mockResolvedValue(reelView({ stage: 'shots', videoUrl: undefined, canApprove: false, startedAt: new Date(Date.now() - 31_000).toISOString(), shotsDone: 0, shotsTotal: 3 }));
    render(<ListingReelPanel reelId="r1" refreshKey={0} />);
    expect(await screen.findByText('Shot 1 of 3')).toBeTruthy();
    expect(screen.getByText(/so far/)).toBeTruthy();
    expect(screen.getByText('It is safe to leave this page. We will email you when it is ready.')).toBeTruthy();
  });

  it('failed reel shows the error', async () => {
    m.getListingReel.mockResolvedValue(reelView({ stage: 'failed', videoUrl: undefined, progressLabel: 'Something went wrong on our side. Your reel credit was returned.', canApprove: false }));
    render(<ListingReelPanel reelId="r1" refreshKey={0} />);
    expect(await screen.findByText('Something went wrong on our side. Your reel credit was returned.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull();
  });

  it('shows a plain line when the reel cannot be loaded', async () => {
    m.getListingReel.mockRejectedValue(new JustEchoHttpError('Not found', 404));
    render(<ListingReelPanel reelId="r1" refreshKey={0} />);
    expect(await screen.findByText('Could not load this reel.')).toBeTruthy();
    void within;
  });
});
