import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, act } from '@testing-library/react';
import React from 'react';
import { previewDurations, buildWizardComposeInput, wizardOverlayPosition, buildBRollComposeInput, defaultBRollPosition } from '../broll-style-table';
import SegmentPreview from '../SegmentPreview';
import { StyledTextOverlay } from '../BRollReelWizard';

const getByKitId = vi.hoisted(() => vi.fn());
vi.mock('axios', () => ({
  default: { create: () => ({ get: vi.fn(), post: vi.fn(), interceptors: { request: { use: vi.fn() }, response: { use: vi.fn() } } }) },
}));
vi.mock('@/lib/api-client', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api-client')>('@/lib/api-client');
  return {
    ...actual,
    api: {
      ...actual.api,
      brollReels: {
        getBRollLibrary: () =>
          Promise.resolve({
            clips: [{ id: 'c1', url: 'u', thumbnailUrl: 't', category: 'realestate' }],
            categories: ['realestate'],
          }),
        getByKitId,
        getUserClips: () => Promise.resolve({ clips: [] }),
        compose: vi.fn(),
      },
      reels: { ...actual.api.reels, getProject: vi.fn(), getRenderStatus: vi.fn() },
    },
  };
});
vi.mock('../BRollStrip', () => ({ BRollStrip: () => null }));
vi.mock('@/components/content-kit/PostCaptionBlock', () => ({ PostCaptionBlock: () => null }));
vi.mock('@/components/content-kit/VisualPostActions', () => ({ VisualPostActions: () => null }));

import ReelEditorModal from '../ReelEditorModal';
import { api as realApi } from '@/lib/api-client';

describe('reopening a saved B-roll project', () => {
  const saved = {
    template_id: 'broll-compose-neon_glow',
    generated_content: {
      segment_overlays: [
        { segment_id: 'clip_0', text: 'first words', position: 'center', duration: 5 },
        { segment_id: 'clip_1', text: 'second words', position: 'center', duration: 4 },
      ],
      text_scale: 0.7,
      duration_s: 9,
    },
  };

  it('reads duration, text_scale and duration_s from the saved project', () => {
    const p = realApi.reels._transformProject({ id: 'p1', ...saved });
    expect(p.generatedContent?.segmentOverlays.map((o) => o.duration)).toEqual([5, 4]);
    expect(p.generatedContent?.textScale).toBe(0.7);
    expect(p.generatedContent?.durationS).toBe(9);
  });

  beforeEach(() => {
    getByKitId.mockReset().mockResolvedValue(
      realApi.reels._transformProject({ id: 'p1', output_url: 'https://x/out.mp4', ...saved }),
    );
  });

  it('starts from the saved lengths and text size, so a render of the saved values is not stale', async () => {
    render(<ReelEditorModal open onClose={() => {}} contentKitId="k1" />);
    const first = (await screen.findByLabelText('Seconds for segment 1')) as HTMLInputElement;
    await waitFor(() => expect(first.value).toBe('5'));
    expect((screen.getByLabelText('Seconds for segment 2') as HTMLInputElement).value).toBe('4');
    expect(screen.getByText('70%')).toBeTruthy();
    // Nothing changed since the render: the download stays offered, no "render new version".
    expect(screen.getByRole('link', { name: /Download Reel/ })).toBeTruthy();
    expect(screen.queryByText(/haven't been rendered yet/)).toBeNull();
  });

  it('splits a saved total equally when the project has no per-segment lengths', async () => {
    getByKitId.mockResolvedValue(
      realApi.reels._transformProject({
        id: 'p2',
        generated_content: {
          segment_overlays: [
            { segment_id: 'clip_0', text: 'a b', position: 'center' },
            { segment_id: 'clip_1', text: 'c d', position: 'center' },
          ],
          duration_s: 10,
        },
      }),
    );
    render(<ReelEditorModal open onClose={() => {}} contentKitId="k1" />);
    const first = (await screen.findByLabelText('Seconds for segment 1')) as HTMLInputElement;
    await waitFor(() => expect(first.value).toBe('5'));
  });
});

describe('reopening a B-roll project saved before durationS existed', () => {
  const old = (over: Record<string, unknown> = {}) =>
    realApi.reels._transformProject({
      id: 'old',
      output_url: 'https://x/out.mp4',
      output_duration_ms: 30000,
      template_id: 'broll-compose-bold_impact',
      generated_content: {
        segment_overlays: [
          { segment_id: 'clip_0', text: 'a b', position: 'center' },
          { segment_id: 'clip_1', text: 'c d', position: 'center' },
          { segment_id: 'clip_2', text: 'e f', position: 'center' },
        ],
      },
      ...over,
    });

  it('splits the rendered length equally, not 3 s each, and the saved render is not stale', async () => {
    getByKitId.mockResolvedValue(old());
    render(<ReelEditorModal open onClose={() => {}} contentKitId="k1" />);
    const first = (await screen.findByLabelText('Seconds for segment 1')) as HTMLInputElement;
    await waitFor(() => expect(first.value).toBe('10'));
    expect((screen.getByLabelText('Seconds for segment 3') as HTMLInputElement).value).toBe('10');
    expect(screen.getByRole('link', { name: /Download Reel/ })).toBeTruthy();
    expect(screen.queryByText(/haven't been rendered yet/)).toBeNull();
  });

  it('clamps each share to 0.5-30 s', async () => {
    getByKitId.mockResolvedValue(old({ output_duration_ms: 200000 }));
    render(<ReelEditorModal open onClose={() => {}} contentKitId="k1" />);
    const first = (await screen.findByLabelText('Seconds for segment 1')) as HTMLInputElement;
    await waitFor(() => expect(first.value).toBe('30'));
  });

  it('a durationS of the project still wins over the rendered length', async () => {
    getByKitId.mockResolvedValue(old({ generated_content: { segment_overlays: [{ text: 'a', position: 'center' }, { text: 'b', position: 'center' }], duration_s: 8 } }));
    render(<ReelEditorModal open onClose={() => {}} contentKitId="k1" />);
    const first = (await screen.findByLabelText('Seconds for segment 1')) as HTMLInputElement;
    await waitFor(() => expect(first.value).toBe('4'));
  });
});

describe('subtitle bar position', () => {
  it('one helper decides it: bottom for the bar, centre for the rest', () => {
    expect(defaultBRollPosition('subtitle_bar')).toBe('bottom');
    expect(defaultBRollPosition('bold_impact')).toBe('center');
  });

  it('the editor compose input and the preview both use it', () => {
    const base = { clipId: 'c', contentKitId: 'k', textScale: 0.5, segments: [{ text: 'hi', duration: 3 }], singleBlockText: 'hello' };
    for (const mode of ['segments', 'single'] as const) {
      const bar = buildBRollComposeInput({ ...base, style: 'subtitle_bar', mode });
      expect(bar.textOverlays?.every((o) => o.position === 'bottom')).toBe(true);
      const other = buildBRollComposeInput({ ...base, style: 'bold_impact', mode });
      expect(other.textOverlays?.every((o) => o.position === 'center')).toBe(true);
    }
    // The preview draws the bar at the lower third without being told.
    const { rerender } = render(<SegmentPreview segments={[{ text: 'hello there', duration: 3 }]} style="subtitle_bar" />);
    const barTop = screen.getByTestId('broll-block').style.top;
    rerender(<SegmentPreview segments={[{ text: 'hello there', duration: 3 }]} style="subtitle_bar" position="bottom" />);
    expect(screen.getByTestId('broll-block').style.top).toBe(barTop);
    rerender(<SegmentPreview segments={[{ text: 'hello there', duration: 3 }]} style="bold_impact" />);
    expect(screen.getByTestId('broll-block').style.top).not.toBe(barTop);
  });
});

describe('preview timing and text position', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('holds the last segment so the loop is never shorter than 3 s, like the export', () => {
    expect(previewDurations([{ duration: 1 }, { duration: 1 }])).toEqual([1, 2]);
    expect(previewDurations([{ duration: 2 }, { duration: 4 }])).toEqual([2, 4]);
    expect(previewDurations([{ duration: 0.5 }])).toEqual([3]);
  });

  it('keeps the second of two 1 s segments on screen until 3 s, then loops', () => {
    render(
      <SegmentPreview
        segments={[{ text: 'one', duration: 1 }, { text: 'two', duration: 1 }]}
        style="bold_impact"
      />,
    );
    const shown = () => screen.getByTestId('overlay-area').textContent;
    expect(shown()).toBe('one');
    act(() => { vi.advanceTimersByTime(1000); });
    expect(shown()).toBe('two');
    act(() => { vi.advanceTimersByTime(1900); });
    expect(shown()).toBe('two');
    act(() => { vi.advanceTimersByTime(200); });
    expect(shown()).toBe('one');
  });

  it('lifts the glyphs 0.2 em so they sit as high in their box as the export draws them', () => {
    render(<SegmentPreview segments={[]} style="story_cards" singleBlockText="Hello there" />);
    const line = screen.getByTestId('broll-block').querySelector('[data-line]') as HTMLElement;
    expect(line.style.transform).toBe('translateY(-0.2em)');
  });
});

describe('wizard subtitle bar', () => {
  it('sends the bar at the bottom whatever the AI overlay said, and keeps other styles as they were', () => {
    expect(wizardOverlayPosition('subtitle_bar', 'center')).toBe('bottom');
    expect(wizardOverlayPosition('subtitle_bar', 'top')).toBe('bottom');
    expect(wizardOverlayPosition('bold_impact', 'top')).toBe('top');
    expect(wizardOverlayPosition('bold_impact', 'whatever')).toBe('center');
    const input = buildWizardComposeInput({
      clipIds: ['a'],
      style: 'subtitle_bar',
      overlays: [{ text: 'hi', position: 'center' }, { text: '  ', position: 'center' }],
    });
    expect(input.textOverlays).toEqual([{ text: 'hi', position: 'bottom' }]);
  });

  it('draws the bar where the export puts it, 75% down the frame', () => {
    render(<StyledTextOverlay text="Hello" styleId="subtitle_bar" />);
    expect(screen.getByTestId('wizard-subtitle-bar').style.top).toBe('75%');
  });
});
