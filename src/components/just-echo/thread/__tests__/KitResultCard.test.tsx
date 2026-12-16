import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, render, screen, fireEvent, waitFor } from '@testing-library/react';

const get = vi.fn();
vi.mock('@/lib/api-client', () => ({ api: { contentKits: { get: (...a: unknown[]) => get(...a) }, clips: { getCaptions: () => Promise.resolve({ data: {} }) } } }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock('@/components/content-kit/InlineWrittenContent', () => ({ InlineWrittenContent: () => null }));
vi.mock('@/components/content-kit/SubstackEditorModal', () => ({ default: () => null }));
vi.mock('@/components/content-kit/CarouselEditorModal', () => ({ default: () => null }));
vi.mock('@/components/content-kit/ClipEditorModal', () => ({ default: () => null }));
vi.mock('@/components/ExportProgressModal', () => ({ ExportProgressModal: () => null }));

import { KitResultCard, sortClips } from '../KitResultCard';
import { KitResultView } from '../KitSections';

const clip = (id: string, qualityScore: number | null, extra: Record<string, unknown> = {}) =>
  ({ id, title: `Clip ${id}`, duration: 45, videoUploadId: 'u1', qualityScore: qualityScore ?? undefined, ...extra }) as never;

function kitResponse(over: { kit?: Record<string, unknown>; clips?: unknown[]; carousel?: unknown } = {}) {
  return {
    success: true,
    data: {
      kit: { id: 'k1', title: 'My kit', videoUploadId: 'u1', requestedOutputs: null, ...over.kit },
      clips: over.clips ?? [],
      carousel: over.carousel ?? null,
    },
  };
}

beforeEach(() => get.mockReset());

describe('sortClips', () => {
  it('orders best first with nulls last', () => {
    expect(sortClips([clip('a', 72), clip('b', null), clip('c', 88)]).map((c) => c.id)).toEqual(['c', 'a', 'b']);
  });
  it('keeps ties stable', () => {
    expect(sortClips([clip('a', 80), clip('b', 80), clip('c', null), clip('d', null)]).map((c) => c.id)).toEqual(['a', 'b', 'c', 'd']);
  });
});

describe('KitResultCard', () => {
  it('shows scored clips, the best badge and the reason line only when present', async () => {
    get.mockResolvedValue(
      kitResponse({ clips: [clip('a', 72, { selectionReason: '' }), clip('b', 88, { selectionReason: 'A clear rule with a real example.' }), clip('c', null)] }),
    );
    render(<KitResultCard kitId="k1" onOpenPanel={vi.fn()} />);
    expect(await screen.findByText('Best one')).toBeTruthy();
    expect(screen.getByText('88')).toBeTruthy();
    expect(screen.getByText('72')).toBeTruthy();
    expect(screen.getByText('A clear rule with a real example.')).toBeTruthy();
    expect(screen.getByText('3 clips')).toBeTruthy();
  });

  it('renders no clips or carousel section for a blog-only kit', async () => {
    get.mockResolvedValue(kitResponse({ kit: { requestedOutputs: ['blog'], contentBlog: '# Why rates matter\n\nBody' } }));
    render(<KitResultCard kitId="k1" onOpenPanel={vi.fn()} />);
    expect(await screen.findByText('Why rates matter')).toBeTruthy();
    expect(screen.queryByText(/clips?$/i)).toBeNull();
    expect(screen.queryByText(/0 clips/)).toBeNull();
    expect(screen.queryByText(/Carousel/)).toBeNull();
  });

  it('opens the calendar and the kit panels', async () => {
    get.mockResolvedValue(kitResponse({ clips: [clip('a', 80)] }));
    const onOpenPanel = vi.fn();
    render(<KitResultCard kitId="k1" onOpenPanel={onOpenPanel} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Schedule it this week' }));
    expect(onOpenPanel).toHaveBeenCalledWith({ kind: 'calendar' });
    fireEvent.click(screen.getByRole('button', { name: 'Open full kit' }));
    expect(onOpenPanel).toHaveBeenCalledWith({ kind: 'kit', id: 'k1' });
  });

  it('a chip fills the box and does not send', async () => {
    get.mockResolvedValue(kitResponse({ clips: [clip('a', 80)] }));
    const setDraft = vi.fn();
    const onSend = vi.fn();
    render(<KitResultCard kitId="k1" onOpenPanel={vi.fn()} setDraft={setDraft} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Swap the photo on slide 1' }));
    expect(setDraft).toHaveBeenCalledWith('Swap the photo on slide 1');
    expect(onSend).not.toHaveBeenCalled();
  });

  it('says so when the kit cannot load', async () => {
    get.mockResolvedValue({ success: false });
    render(<KitResultCard kitId="k1" onOpenPanel={vi.fn()} />);
    await waitFor(() => expect(screen.getByText('Could not load this kit.')).toBeTruthy());
  });
});

describe('KitResultView read only', () => {
  it('hides Schedule and the chips', () => {
    render(
      <KitResultView
        readOnly
        title="Sample"
        clips={[{ title: 'One', seconds: 45, score: 88 }]}
        slides={['/a.png']}
        posts={{ linkedin: 'hi' }}
        blog={{ lead: 'Lead', questions: ['Why?'] }}
        onSchedule={vi.fn()}
        onTry={vi.fn()}
      />,
    );
    expect(screen.queryByRole('button', { name: 'Schedule it this week' })).toBeNull();
    expect(screen.queryByText('Try saying')).toBeNull();
    expect(screen.getByText('Best one')).toBeTruthy();
    expect(screen.getByText('88')).toBeTruthy();
  });
});

describe('KitResultCard captions', () => {
  const fetchMock = vi.fn();
  let trigger: ((v: boolean) => void)[] = [];
  beforeEach(() => {
    fetchMock.mockReset();
    fetchMock.mockImplementation(async () => new Response('1\n00:00:00,000 --> 00:00:02,000\nreal caption\n'));
    vi.stubGlobal('fetch', fetchMock);
    trigger = [];
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        constructor(cb: (e: Array<{ isIntersecting: boolean }>) => void) {
          trigger.push((v) => cb([{ isIntersecting: v }]));
        }
        observe() {}
        disconnect() {}
      },
    );
  });

  it('fetches the SRT only once the card is near the viewport and shows it on the poster', async () => {
    get.mockResolvedValue(
      kitResponse({
        clips: [clip('a', 80, { thumbnailUrl: '/t.jpg', captionUrl: 'https://s/real-a.srt', captionsBurnedIn: false, hasCaptions: true, captionStyle: 'modern' })],
      }),
    );
    const { container } = render(<KitResultCard kitId="k1" onOpenPanel={vi.fn()} />);
    await screen.findByText('Best one');
    expect(fetchMock).not.toHaveBeenCalled();
    act(() => trigger.forEach((t) => t(true)));
    await waitFor(() => expect(container.querySelector('[data-clip-captions]')?.textContent).toBe('real caption'));
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('draws no overlay for a burned-in clip and never fetches its SRT', async () => {
    get.mockResolvedValue(
      kitResponse({ clips: [clip('a', 80, { thumbnailUrl: '/t.jpg', captionUrl: 'https://s/real-b.srt', captionsBurnedIn: true, hasCaptions: true })] }),
    );
    const { container } = render(<KitResultCard kitId="k1" onOpenPanel={vi.fn()} />);
    await screen.findByText('Best one');
    act(() => trigger.forEach((t) => t(true)));
    expect(container.querySelector('[data-clip-captions]')).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('adaptKit caption ids', () => {
  it('passes uploadId, clipId and captionConfig so thread cards fetch the burned pages', async () => {
    const { adaptKit } = await import('../KitResultCard');
    const cfg = { positionXY: { x: 0.5, y: 0.3 }, sizeScale: 1.2 };
    const out = adaptKit({
      kit: { id: 'k1', title: 'K', videoUploadId: 'u1', requestedOutputs: null },
      clips: [clip('c1', 80, { captionConfig: cfg }), clip('c2', 70, { videoUploadId: 'u2' })],
      carousel: null,
    } as never);
    expect(out.clips[0]).toMatchObject({ uploadId: 'u1', clipId: 'c1', captionConfig: cfg });
    expect(out.clips[1]).toMatchObject({ uploadId: 'u2', clipId: 'c2' });
  });
});
