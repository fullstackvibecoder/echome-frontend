// A clip edit never refetches the kit page: the page stays mounted (no loader, no lost
// unsaved post text) and the cards read the editor's newer copy. A carousel edit
// re-reads it quietly: no loader behind the open editor.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import React, { useState } from 'react';

const refresh = vi.hoisted(() => vi.fn());
const refreshQuietly = vi.hoisted(() => vi.fn());
const state = vi.hoisted(() => ({
  detail: null as unknown,
  lastEditorProps: null as null | Record<string, any>,
  lastCarouselProps: null as null | { onCarouselUpdate: () => void },
}));

vi.mock('next/navigation', () => ({ useParams: () => ({ id: 'kit1' }), useRouter: () => ({ push: vi.fn() }) }));
vi.mock('next/link', () => ({ default: ({ children, href }: any) => <a href={href}>{children}</a> }));
vi.mock('@/hooks/useContentKit', () => ({
  useContentKitDetail: () => ({
    item: { id: 'kit1', type: 'video', status: 'completed', title: 'Kit', createdAt: '2026-01-01T00:00:00Z' },
    detail: state.detail,
    loading: false,
    error: null,
    refresh,
    refreshQuietly,
  }),
}));
vi.mock('@/hooks/useGenerationProgress', () => ({
  useGenerationProgress: () => ({ progress: null, isComplete: false, hasError: false, carouselReady: false, carouselFailed: false }),
  mapStepToIndex: () => 0,
  GENERATION_STEPS: [],
  VIDEO_GENERATION_STEPS: [],
  isVideoStep: () => false,
}));
vi.mock('@/components/scheduling', () => ({ ScheduleModal: () => null, QuickScheduleModal: () => null }));
vi.mock('@/components/scheduling/SuggestedScheduleModal', () => ({ SuggestedScheduleModal: () => null }));
vi.mock('@/lib/content-kit-utils', () => ({ CONTENT_TYPE_CONFIG: { video: { label: 'Video', icon: 'v', color: '' } } }));
vi.mock('@/lib/api-client', () => ({ default: {} }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: { isAdmin: false } }) }));
vi.mock('@/lib/toast', () => ({ showErrorToast: vi.fn() }));
vi.mock('@/lib/clips/download-clip', () => ({ downloadClip: vi.fn() }));
vi.mock('@/contexts/voice-context', () => ({ useVoiceContext: () => ({ activeVoice: null, isTeamsUser: false }) }));
vi.mock('@/components/reels/ReelEditorModal', () => ({ default: () => null }));
vi.mock('@/components/ExportProgressModal', () => ({ ExportProgressModal: () => null }));
vi.mock('@/components/content-kit/OutputCard', () => ({
  OutputCard: ({ title, subtitle, onClick, platform }: any) =>
    platform === 'clip' ? (
      <button data-testid="clip-card" onClick={onClick}>
        {title} {subtitle}
      </button>
    ) : null,
}));
// Stand-in with the same property that matters: unsaved text lives in local state.
vi.mock('@/components/content-kit/InlineWrittenContent', () => ({
  InlineWrittenContent: () => {
    const [text, setText] = useState('original post');
    return <textarea data-testid="post" value={text} onChange={(e) => setText(e.target.value)} />;
  },
}));
vi.mock('@/components/content-kit/SubstackEditorModal', () => ({ default: () => null }));
vi.mock('@/components/content-kit/ClipEditorModal', () => ({
  default: (props: Record<string, any>) => {
    state.lastEditorProps = props;
    return <div data-testid="editor" data-duration={props.clip.duration} />;
  },
}));
vi.mock('@/components/content-kit/CarouselEditorModal', () => ({
  default: (props: { onCarouselUpdate: () => void }) => {
    state.lastCarouselProps = props;
    return null;
  },
}));
vi.mock('@/components/content-kit/carousel-editor-rules', () => ({ toEditorSlide: (s: unknown) => s }));
vi.mock('@/components/content-kit/EmptyStateCards', () => ({ EmptyStateCards: () => null }));
vi.mock('@/components/content-kit/KitNextStepCard', () => ({ KitNextStepCard: () => null, useKitNextStep: () => null }));
vi.mock('@/hooks/useSubscription', () => ({ useSubscription: () => ({ canAutoPost: false, loading: false }) }));
vi.mock('@/lib/just-echo/failed-platforms', () => ({ partialKitNote: () => null }));

import ContentKitDetailContent from '../ContentKitDetailContent';

const clip = { id: 'c1', title: 'Clip A', duration: 30, updatedAt: '2026-01-01T00:00:00Z', videoUploadId: 'u1', thumbnailUrl: 't', exports: [] };

beforeEach(() => {
  refresh.mockReset();
  refreshQuietly.mockReset();
  state.lastEditorProps = null;
  state.lastCarouselProps = null;
  state.detail = { contentKit: { id: 'kit1', title: 'Kit', contentLinkedin: 'post' }, clips: [clip], content: [] };
});

describe('kit page and the clip editor', () => {
  it('a clip edit and close keeps the page mounted, keeps unsaved post text and shows the new duration', async () => {
    render(<ContentKitDetailContent />);
    fireEvent.change(screen.getByTestId('post'), { target: { value: 'unsaved edit' } });
    fireEvent.click(screen.getByTestId('clip-card'));
    expect(screen.getByTestId('editor')).toBeTruthy();
    act(() => state.lastEditorProps!.onClipUpdated({ ...clip, duration: 75, updatedAt: '2026-01-01T00:05:00Z' }));
    act(() => state.lastEditorProps!.onClose());
    expect(screen.queryByText('Loading content...')).toBeNull();
    expect(refresh).not.toHaveBeenCalled();
    expect(refreshQuietly).not.toHaveBeenCalled();
    expect((screen.getByTestId('post') as HTMLTextAreaElement).value).toBe('unsaved edit');
    expect(screen.getByTestId('clip-card').textContent).toContain('1:15');
  });

  it('a save landing after close does not refetch either, and the next open gets the newer clip', async () => {
    render(<ContentKitDetailContent />);
    fireEvent.change(screen.getByTestId('post'), { target: { value: 'unsaved edit' } });
    fireEvent.click(screen.getByTestId('clip-card'));
    const props = state.lastEditorProps!;
    act(() => props.onClose());
    act(() => props.onClipUpdated({ ...clip, duration: 45, updatedAt: '2026-01-01T00:09:00Z' }));
    expect(refresh).not.toHaveBeenCalled();
    expect(refreshQuietly).not.toHaveBeenCalled();
    expect((screen.getByTestId('post') as HTMLTextAreaElement).value).toBe('unsaved edit');
    expect(screen.getByTestId('clip-card').textContent).toContain('0:45');
    fireEvent.click(screen.getByTestId('clip-card'));
    expect(screen.getByTestId('editor').getAttribute('data-duration')).toBe('45');
  });

  it('the editor is handed the newer clip while it is open', async () => {
    render(<ContentKitDetailContent />);
    fireEvent.click(screen.getByTestId('clip-card'));
    act(() => state.lastEditorProps!.onClipUpdated({ ...clip, duration: 61, updatedAt: '2026-01-01T00:07:00Z' }));
    // The editor receives the newer copy as its clip prop.
    expect(state.lastEditorProps!.clip.duration).toBe(61);
  });
});

describe('kit page and the carousel editor', () => {
  it('a carousel editor update re-reads the page quietly, never with the loader', () => {
    state.detail = {
      ...(state.detail as object),
      carousel: { slides: [{ slideNumber: 1, text: 'one', publicUrl: 'https://x/A-small.png' }] },
    };
    render(<ContentKitDetailContent />);
    act(() => state.lastCarouselProps!.onCarouselUpdate());
    expect({ quiet: refreshQuietly.mock.calls.length, loud: refresh.mock.calls.length }).toEqual({ quiet: 1, loud: 0 });
  });
});
