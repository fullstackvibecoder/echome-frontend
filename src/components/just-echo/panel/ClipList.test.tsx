import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

vi.mock('@/lib/api-client', () => ({ api: { clips: { getCaptions: () => Promise.reject(new Error('offline')) } } }));
vi.mock('@/components/content-kit/ClipEditorModal', () => ({
  default: ({ clip, onClipUpdated, onClose }: { clip: { title: string }; onClipUpdated?: (c: unknown) => void; onClose: () => void }) => (
    <div data-testid="editor">
      {clip.title}
      <button onClick={() => onClipUpdated?.({ ...clip, id: 'b', title: 'Second (edited)', updatedAt: '2026-12-16T12:00:00Z' })}>touch</button>
      <button onClick={onClose}>close editor</button>
    </div>
  ),
}));
vi.mock('@/components/ExportProgressModal', () => ({ ExportProgressModal: () => null }));

import { ClipList } from './ClipList';
import type { VideoClip } from '@/lib/api-client';
import { resetClipCaptionCache } from '@/lib/just-echo/clip-captions';

const clips = [
  { id: 'a', title: 'First', duration: 65, videoUploadId: 'u' },
  { id: 'b', title: 'Second', duration: 9, videoUploadId: 'u' },
] as unknown as VideoClip[];

describe('ClipList', () => {
  it('renders a card per clip with its duration and opens the editor on click', async () => {
    render(<ClipList clips={clips} uploadId="u" />);
    expect(screen.getByText('First')).toBeInTheDocument();
    expect(screen.getByText('1:05')).toBeInTheDocument();
    expect(screen.getByText('0:09')).toBeInTheDocument();
    expect(screen.queryByTestId('editor')).toBeNull();
    await userEvent.click(screen.getByText('Second'));
    expect(screen.getByTestId('editor')).toHaveTextContent('Second');
  });
});

describe('ClipList keeps what the editor changed', () => {
  it('shows the editor\'s newer copy on the card and on the next open', async () => {
    render(<ClipList clips={clips} uploadId="u" />);
    await userEvent.click(screen.getByText('Second'));
    await userEvent.click(screen.getByText('touch'));
    await userEvent.click(screen.getByText('close editor'));
    expect(screen.getByText('Second (edited)')).toBeInTheDocument();
    await userEvent.click(screen.getByText('Second (edited)'));
    expect(screen.getByTestId('editor')).toHaveTextContent('Second (edited)');
  });
});

// jsdom does not implement `inert`. A browser keeps anything under an inert element out of the tab order and out of
// reach of keys and screen readers: this is a keyboard user's Tab to `el` and Enter, as a browser lets it happen.
async function tabToAndEnter(el: HTMLElement) {
  if (el.closest('[inert]')) return;
  act(() => el.focus());
  await userEvent.keyboard('{Enter}');
}

describe('ClipList cards behind the editor', () => {
  it("are inert while the editor is open on A: B's card cannot be reached or activated, and the editor stays on A", async () => {
    render(<ClipList clips={clips} uploadId="u" />);
    await userEvent.click(screen.getByText('First'));
    expect(screen.getByTestId('editor')).toHaveTextContent('First');
    const cardB = screen.getByText('Second').closest('button')!;
    await tabToAndEnter(cardB);
    expect(screen.getByTestId('editor')).toHaveTextContent('First');
    expect(cardB.closest('[inert]')).not.toBeNull();
    // The editor is not under it, so nothing the editor shows inside itself is either.
    expect(screen.getByTestId('editor').closest('[inert]')).toBeNull();
  });

  it('closing the editor lifts it, and selecting B then opens B in a new editor', async () => {
    render(<ClipList clips={clips} uploadId="u" />);
    await userEvent.click(screen.getByText('First'));
    await userEvent.click(screen.getByText('close editor'));
    expect(screen.queryByTestId('editor')).toBeNull();
    const cardB = screen.getByText('Second').closest('button')!;
    expect(cardB.closest('[inert]')).toBeNull();
    await tabToAndEnter(cardB);
    expect(screen.getByTestId('editor')).toHaveTextContent('Second');
  });
});

describe('ClipList captions', () => {
  const fetchMock = vi.fn();
  let triggers: Array<(v: boolean) => void> = [];
  beforeEach(() => {
    resetClipCaptionCache();
    triggers = [];
    fetchMock.mockReset();
    fetchMock.mockImplementation(async () => new Response('1\n00:00:00,000 --> 00:00:02,000\npanel caption\n'));
    vi.stubGlobal('fetch', fetchMock);
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        constructor(cb: (e: Array<{ isIntersecting: boolean }>) => void) {
          triggers.push((v) => cb([{ isIntersecting: v }]));
        }
        observe() {}
        disconnect() {}
      },
    );
  });
  afterEach(() => vi.unstubAllGlobals());

  const withCaps = [
    { id: 'a', title: 'Has captions', duration: 30, videoUploadId: 'u', thumbnailUrl: '/a.jpg', captionUrl: 'https://s/a.srt', captionsBurnedIn: false, hasCaptions: true },
    { id: 'b', title: 'Burned in', duration: 30, videoUploadId: 'u', thumbnailUrl: '/b.jpg', captionUrl: 'https://s/b.srt', captionsBurnedIn: true, hasCaptions: true },
    { id: 'c', title: 'No captions', duration: 30, videoUploadId: 'u', thumbnailUrl: '/c.jpg', captionsBurnedIn: false, hasCaptions: false },
  ] as unknown as VideoClip[];

  it('fetches lazily and shows a still caption only on the clip that needs one', async () => {
    const { container } = render(<ClipList clips={withCaps} uploadId="u" />);
    expect(container.querySelectorAll('[data-clip-captions]')).toHaveLength(1);
    expect(fetchMock).not.toHaveBeenCalled();
    act(() => triggers.forEach((t) => t(true)));
    await waitFor(() => expect(container.querySelector('[data-clip-captions]')?.textContent).toBe('panel caption'));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith('https://s/a.srt');
  });

  it('caches per url when the same clip renders twice', async () => {
    const dup = [withCaps[0], { ...withCaps[0], id: 'a2' }] as unknown as VideoClip[];
    const { container } = render(<ClipList clips={dup} uploadId="u" />);
    act(() => triggers.forEach((t) => t(true)));
    await waitFor(() => expect(container.querySelectorAll('[data-clip-captions]')[1].textContent).toBe('panel caption'));
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
