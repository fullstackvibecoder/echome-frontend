import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

// vitest.setup.ts runs vi.resetAllMocks() after each test: hoist the mocks and re-arm them in beforeEach.
const kitApi = vi.hoisted(() => ({ update: vi.fn(), regenerate: vi.fn() }));
const listAccounts = vi.hoisted(() => vi.fn());
const toast = vi.hoisted(() => Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }));

vi.mock('@/lib/api-client', () => ({ api: { contentKits: kitApi, socialPosting: { listAccounts } } }));
vi.mock('sonner', () => ({ toast }));
vi.mock('@/components/feedback-thumbs', () => ({ FeedbackThumbs: () => null }));
vi.mock('@/components/teleprompter/TeleprompterModal', () => ({ TeleprompterModal: () => null }));
vi.mock('../WrittenPostActions', () => ({ WrittenPostActions: () => null }));

import { InlineWrittenContent } from '../InlineWrittenContent';

describe('InlineWrittenContent tells the scheduled-post note about saved text', () => {
  const heard: Array<Record<string, unknown> | undefined> = [];
  const listener = (e: Event) => { heard.push((e as CustomEvent).detail); };

  beforeEach(() => {
    heard.length = 0;
    kitApi.update.mockReset().mockResolvedValue({ success: true });
    kitApi.regenerate.mockReset().mockResolvedValue({ success: true, data: { kit: { contentLinkedin: 'A fresh post' } } });
    listAccounts.mockReset().mockResolvedValue({ success: true, data: { accounts: [] } });
    vi.spyOn(console, 'error').mockImplementation(() => {});
    window.addEventListener('echome:output-edited', listener);
  });
  afterEach(() => { window.removeEventListener('echome:output-edited', listener); vi.restoreAllMocks(); });

  const open = () => render(
    <InlineWrittenContent contentKitId="k1" content={{ linkedin: 'An old post' }} onContentUpdate={() => {}} />,
  );

  it('R7: Save fires after the kit column is written, and not when it fails', async () => {
    open();
    fireEvent.click(screen.getByRole('button', { name: /^Save$/ }));
    await waitFor(() => expect(kitApi.update).toHaveBeenCalledWith('k1', { contentLinkedin: 'An old post' }));
    await waitFor(() => expect(heard).toEqual([{ kitId: 'k1' }]));
  });

  it('R7: a failed Save fires nothing', async () => {
    kitApi.update.mockRejectedValue(new Error('down'));
    open();
    fireEvent.click(screen.getByRole('button', { name: /^Save$/ }));
    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    expect(heard).toEqual([]);
  });

  it('R5: Regenerate fires once the new text is written, and not when it fails', async () => {
    open();
    fireEvent.click(screen.getByRole('button', { name: /Regenerate/ }));
    await waitFor(() => expect(kitApi.regenerate).toHaveBeenCalledWith('k1', { platforms: ['linkedin'] }));
    await waitFor(() => expect(heard).toEqual([{ kitId: 'k1' }]));
  });

  it('R5: a failed Regenerate fires nothing', async () => {
    kitApi.regenerate.mockRejectedValue(new Error('down'));
    open();
    fireEvent.click(screen.getByRole('button', { name: /Regenerate/ }));
    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    expect(heard).toEqual([]);
  });

  it('R5: a Regenerate that answers success:false fires nothing', async () => {
    kitApi.regenerate.mockResolvedValue({ success: false });
    open();
    fireEvent.click(screen.getByRole('button', { name: /Regenerate/ }));
    await waitFor(() => expect(kitApi.regenerate).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 50));
    expect(heard).toEqual([]);
  });
});
