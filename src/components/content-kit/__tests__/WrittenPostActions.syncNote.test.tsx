import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

const noteProps = vi.hoisted(() => ({ calls: [] as Array<Record<string, unknown>> }));
let canAutoPost = true;
vi.mock('@/lib/api-client', () => ({ api: { socialPosting: {}, contentKits: {} } }));
vi.mock('@/hooks/useSubscription', () => ({ useSubscription: () => ({ canAutoPost }) }));
vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }));
vi.mock('next/link', () => ({ default: ({ children }: { children: React.ReactNode }) => <a>{children}</a> }));
vi.mock('@/components/scheduling/ScheduledSyncNote', () => ({
  ScheduledSyncNote: (props: Record<string, unknown>) => { noteProps.calls.push(props); return <div data-testid="note" />; },
}));

import { WrittenPostActions } from '../WrittenPostActions';

describe('WrittenPostActions mounts the sync note', () => {
  beforeEach(() => { noteProps.calls.length = 0; canAutoPost = true; });

  it('passes the kit, source id, platform and written_post kind in the default row and the schedule row', () => {
    render(<WrittenPostActions platform="linkedin" contentKitId="k1" sourceOutputId="written:k1:linkedin" text="hi" connected />);
    const expected = { sourceOutputId: 'written:k1:linkedin', kitId: 'k1', platform: 'linkedin', outputKind: 'written_post' };
    expect(noteProps.calls.at(-1)).toMatchObject(expected);
    noteProps.calls.length = 0;
    fireEvent.click(screen.getByRole('button', { name: /Schedule/ }));
    expect(noteProps.calls.at(-1)).toMatchObject(expected);
  });

  it('does not query the calendar for a link-mode platform, where no post can exist (N8)', () => {
    render(<WrittenPostActions platform="x" contentKitId="k1" text="hi" connected={false} />);
    expect(noteProps.calls.at(-1)).toMatchObject({ enabled: false });
  });

  it('does not query the calendar on a plan without auto-post (N8)', () => {
    canAutoPost = false;
    render(<WrittenPostActions platform="linkedin" contentKitId="k1" text="hi" connected />);
    expect(noteProps.calls.at(-1)).toMatchObject({ enabled: false });
  });

  it('queries the calendar for an api-mode platform on a paid plan', () => {
    render(<WrittenPostActions platform="linkedin" contentKitId="k1" text="hi" connected />);
    expect(noteProps.calls.at(-1)?.enabled).toBe(true);
  });
});
