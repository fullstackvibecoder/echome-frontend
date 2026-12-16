import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import React from 'react';
import { BROLL_TEXT_MAX_CHARS, defaultSingleBlockText, textTooLong } from '../broll-style-table';

const getByKitId = vi.hoisted(() => vi.fn());
const composeMock = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api-client', () => ({
  api: {
    brollReels: {
      getBRollLibrary: () =>
        Promise.resolve({
          clips: [{ id: 'c1', url: 'u', thumbnailUrl: 't', category: 'realestate' }],
          categories: ['realestate'],
        }),
      getByKitId,
      getUserClips: () => Promise.resolve({ clips: [] }),
      compose: composeMock,
    },
    reels: { getProject: vi.fn(), getRenderStatus: vi.fn() },
  },
}));
vi.mock('../BRollStrip', () => ({ BRollStrip: () => null }));
vi.mock('@/components/content-kit/PostCaptionBlock', () => ({ PostCaptionBlock: () => null }));
vi.mock('@/components/content-kit/VisualPostActions', () => ({ VisualPostActions: () => null }));

import ReelEditorModal from '../ReelEditorModal';

const PLACEHOLDER = 'A punchy phrase or sentence...';

describe('text block cap', () => {
  it('is 300 and counts characters', () => {
    expect(BROLL_TEXT_MAX_CHARS).toBe(300);
    expect(textTooLong('a'.repeat(300))).toBe(false);
    expect(textTooLong('a'.repeat(301))).toBe(true);
  });

  it('counts UTF-16 code units, so 150 emoji fit and 151 do not', () => {
    expect(textTooLong('\u{1F600}'.repeat(150))).toBe(false);
    expect(textTooLong('\u{1F600}'.repeat(151))).toBe(true);
  });
});

describe('defaultSingleBlockText', () => {
  const sentence = 'This is a sentence of exactly fifty characters ok.';

  it('keeps leading whole sentences that fit and ends on a sentence end', () => {
    const post = Array.from({ length: 11 }, () => sentence).join(' ');
    expect(post.length).toBeGreaterThan(550);
    const out = defaultSingleBlockText(post);
    expect(out.length).toBeLessThanOrEqual(300);
    expect(out.length).toBeGreaterThan(200);
    expect(out.endsWith('.')).toBe(true);
    expect(post.startsWith(out)).toBe(true);
  });

  it('returns a short caption unchanged', () => {
    expect(defaultSingleBlockText('Short one. Two!')).toBe('Short one. Two!');
  });

  it('does not end a sentence at a decimal point', () => {
    // "3." sits at the 300 limit: the old splitter stopped there.
    const lead = `It grew ${'x'.repeat(260)} by 3`;
    const post = `Sentence one is here. ${lead}.5 times over. Next.`;
    expect(post.indexOf('3.') + 2).toBeLessThanOrEqual(300);
    expect(defaultSingleBlockText(post)).toBe('Sentence one is here.');
  });

  it('does not end a sentence at an abbreviation', () => {
    const post = `First sentence. Use tools e.g. this one ${'z'.repeat(270)}. Done.`;
    expect(defaultSingleBlockText(post)).toBe('First sentence.');
  });

  it('ends a sentence before a capital, a digit or a quote', () => {
    const post = `One. "Two." 3 is next. Q${'q'.repeat(300)}`;
    expect(defaultSingleBlockText(post)).toBe('One. "Two." 3 is next.');
  });

  it('is empty when the first sentence is over the cap', () => {
    expect(defaultSingleBlockText(`${'word '.repeat(70)}end. Next one.`)).toBe('');
  });
});

describe('ReelEditorModal text cap', () => {
  beforeEach(() => {
    composeMock.mockReset();
    getByKitId.mockReset().mockResolvedValue({ id: 'p1', templateId: 'broll-compose-bold_impact' });
    localStorage.clear();
  });

  it('puts maxLength 300 on the segment inputs and the single block', async () => {
    render(<ReelEditorModal open onClose={() => {}} contentKitId="k1" />);
    const boxes = await screen.findAllByPlaceholderText(PLACEHOLDER);
    for (const b of boxes) expect(b.getAttribute('maxlength')).toBe('300');
    fireEvent.click(screen.getByText('Single Block'));
    const single = screen.getByPlaceholderText('One complete idea. 8-15 words.');
    expect(single.getAttribute('maxlength')).toBe('300');
  });

  it('shows a red counter and disables Render for a restored 301-character draft', async () => {
    localStorage.setItem(
      'reel-editor-draft:k1',
      JSON.stringify({
        projectId: 'p1',
        mode: 'segments',
        segments: [
          { text: 'a'.repeat(301), duration: 3 },
          { text: 'short', duration: 3 },
        ],
      }),
    );
    render(<ReelEditorModal open onClose={() => {}} contentKitId="k1" />);
    const counter = await screen.findByText('301 / 300');
    expect(counter.className).toContain('text-red-400');
    expect(screen.getByRole('alert', { name: '' }).textContent).toContain('Each text block can be up to 300 characters.');
    const generate = screen.getByRole('button', { name: 'Generate Reel' });
    expect(generate).toBeDisabled();
    fireEvent.click(generate);
    expect(composeMock).not.toHaveBeenCalled();
  });

  it('keeps Render enabled at exactly 300 characters', async () => {
    localStorage.setItem(
      'reel-editor-draft:k1',
      JSON.stringify({
        projectId: 'p1',
        mode: 'segments',
        segments: [
          { text: 'a'.repeat(300), duration: 3 },
          { text: 'short', duration: 3 },
        ],
      }),
    );
    render(<ReelEditorModal open onClose={() => {}} contentKitId="k1" />);
    const counter = await screen.findByText('300 / 300');
    expect(counter.className).not.toContain('text-red-400');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Generate Reel' })).not.toBeDisabled());
  });
});

function overCapProject(extra: Record<string, unknown> = {}) {
  return {
    id: 'p1',
    templateId: 'broll-compose-bold_impact',
    outputUrl: 'https://x/out.mp4',
    generatedContent: {
      segmentOverlays: [
        { segmentId: 's0', text: 'a'.repeat(301), position: 'center', duration: 3 },
        { segmentId: 's1', text: 'short', position: 'center', duration: 3 },
      ],
      durationS: 6,
    },
    ...extra,
  };
}

describe('ReelEditorModal text cap on a rendered reel', () => {
  beforeEach(() => {
    composeMock.mockReset();
    localStorage.clear();
  });

  it('disables Re-generate for an over-cap saved reel and never composes', async () => {
    getByKitId.mockReset().mockResolvedValue(overCapProject());
    render(<ReelEditorModal open onClose={() => {}} contentKitId="k1" />);
    const regen = await screen.findByRole('button', { name: /Re-generate/ });
    expect(regen).toBeDisabled();
    expect(screen.getByTestId('text-too-long')).toBeTruthy();
    fireEvent.click(regen);
    expect(composeMock).not.toHaveBeenCalled();
  });

  it('disables Render new version when a restored draft is over the cap', async () => {
    getByKitId.mockReset().mockResolvedValue(
      overCapProject({
        generatedContent: {
          segmentOverlays: [
            { segmentId: 's0', text: 'fine', position: 'center', duration: 3 },
            { segmentId: 's1', text: 'short', position: 'center', duration: 3 },
          ],
          durationS: 6,
        },
      }),
    );
    localStorage.setItem(
      'reel-editor-draft:k1',
      JSON.stringify({
        projectId: 'p1',
        mode: 'segments',
        segments: [
          { text: 'b'.repeat(301), duration: 3 },
          { text: 'short', duration: 3 },
        ],
      }),
    );
    render(<ReelEditorModal open onClose={() => {}} contentKitId="k1" />);
    const render2 = await screen.findByRole('button', { name: 'Render new version' });
    expect(render2).toBeDisabled();
    fireEvent.click(render2);
    expect(composeMock).not.toHaveBeenCalled();
  });
});

describe('Single Block default from the Instagram post', () => {
  beforeEach(() => {
    composeMock.mockReset();
    getByKitId.mockReset().mockResolvedValue({ id: 'p1', templateId: 'broll-compose-bold_impact' });
    localStorage.clear();
  });

  it('opens at 300 characters or fewer, on a sentence end, with Render enabled', async () => {
    const post = Array.from({ length: 11 }, (_, i) => `Sentence number ${i} says something useful here.`).join(' ');
    expect(post.length).toBeGreaterThan(450);
    render(<ReelEditorModal open onClose={() => {}} contentKitId="k1" instagramCaption={post} />);
    await screen.findAllByPlaceholderText(PLACEHOLDER);
    fireEvent.click(screen.getByText('Single Block'));
    const single = screen.getByPlaceholderText('One complete idea. 8-15 words.') as HTMLTextAreaElement;
    expect(single.value.length).toBeGreaterThan(0);
    expect(single.value.length).toBeLessThanOrEqual(300);
    expect(single.value.endsWith('.')).toBe(true);
    expect(screen.queryByTestId('text-too-long')).toBeNull();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Generate Reel' })).not.toBeDisabled());
  });

  it('starts empty when the first sentence is over 300', async () => {
    const post = `${'word '.repeat(70)}end. Then more.`;
    render(<ReelEditorModal open onClose={() => {}} contentKitId="k1" instagramCaption={post} />);
    await screen.findAllByPlaceholderText(PLACEHOLDER);
    fireEvent.click(screen.getByText('Single Block'));
    expect((screen.getByPlaceholderText('One complete idea. 8-15 words.') as HTMLTextAreaElement).value).toBe('');
  });
});
