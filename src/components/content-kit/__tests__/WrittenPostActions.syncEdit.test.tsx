import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

// vitest.setup.ts runs vi.resetAllMocks() after each test: hoist the mocks and re-arm them in beforeEach.
const schedule = vi.hoisted(() => vi.fn());
const createReminder = vi.hoisted(() => vi.fn());
const kitUpdate = vi.hoisted(() => vi.fn());
const toast = vi.hoisted(() => Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }));
vi.mock('@/lib/api-client', () => ({ api: { socialPosting: { schedule, createReminder }, contentKits: { update: kitUpdate } } }));
vi.mock('@/hooks/useSubscription', () => ({ useSubscription: () => ({ canAutoPost: true }) }));
vi.mock('sonner', () => ({ toast }));
vi.mock('next/link', () => ({ default: ({ children }: { children: React.ReactNode }) => <a>{children}</a> }));
vi.mock('@/components/scheduling/ScheduledSyncNote', () => ({ ScheduledSyncNote: () => null }));

import { WrittenPostActions } from '../WrittenPostActions';

describe('WrittenPostActions tells the scheduled-post note when it saves the text to the kit (FU-E)', () => {
  const heard: Array<Record<string, unknown> | undefined> = [];
  const listener = (e: Event) => { heard.push((e as CustomEvent).detail); };

  beforeEach(() => {
    heard.length = 0;
    schedule.mockReset().mockResolvedValue({ success: true });
    createReminder.mockReset().mockResolvedValue({ success: true });
    kitUpdate.mockReset().mockResolvedValue({ success: true });
    window.addEventListener('echome:output-edited', listener);
  });
  afterEach(() => { window.removeEventListener('echome:output-edited', listener); vi.restoreAllMocks(); });

  const open = () => render(
    <WrittenPostActions platform="linkedin" contentKitId="k1" sourceOutputId="written:k1:linkedin" text="the live text" connected fieldName="contentLinkedin" />,
  );

  it('Post now fires after the text is saved', async () => {
    open();
    fireEvent.click(screen.getByRole('button', { name: /Post now/i }));
    await waitFor(() => expect(kitUpdate).toHaveBeenCalledWith('k1', { contentLinkedin: 'the live text' }));
    await waitFor(() => expect(heard).toEqual([{ kitId: 'k1' }]));
  });

  it('Post now fires nothing when the text save fails', async () => {
    kitUpdate.mockRejectedValue(new Error('down'));
    open();
    fireEvent.click(screen.getByRole('button', { name: /Post now/i }));
    await waitFor(() => expect(kitUpdate).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 50));
    expect(heard).toEqual([]);
  });

  it('Schedule fires after the text is saved', async () => {
    open();
    fireEvent.click(screen.getByRole('button', { name: /^Schedule$/ }));
    fireEvent.change(document.querySelector('input[type="datetime-local"]') as HTMLInputElement, { target: { value: '2099-01-01T10:00' } });
    fireEvent.click(screen.getAllByRole('button', { name: /^Schedule$/ })[0]);
    await waitFor(() => expect(schedule).toHaveBeenCalled());
    await waitFor(() => expect(kitUpdate).toHaveBeenCalledWith('k1', { contentLinkedin: 'the live text' }));
    await waitFor(() => expect(heard).toEqual([{ kitId: 'k1' }]));
  });
});
