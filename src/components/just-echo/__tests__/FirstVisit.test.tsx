import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { FirstVisit } from '../FirstVisit';
import { Stage } from '../Stage';
import { SAMPLES } from '@/lib/just-echo/samples';

function setup(over: Partial<Parameters<typeof FirstVisit>[0]> = {}) {
  const props = {
    onOpenPanel: vi.fn(),
    onVideo: vi.fn(),
    outputsRef: { current: ['clips', 'posts'] as never },
    children: <textarea aria-label="box" />,
    ...over,
  };
  const utils = render(<FirstVisit {...props} />);
  return { ...utils, props };
}

describe('FirstVisit', () => {
  it('renders the headline, drop copy and Choose a video', () => {
    setup();
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Talk for 10 minutes. Get a week of content.');
    expect(screen.getByText('Drop a video of you talking')).toBeInTheDocument();
    expect(screen.getByText('5 to 30 minutes works best. Phone video is perfect.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Choose a video' })).toHaveAttribute('data-echo-drop');
  });

  it('renders the three idea cards and the box label', () => {
    setup();
    expect(screen.getByText('Parked between showings')).toBeInTheDocument();
    expect(screen.getByText('Getting ready in the morning')).toBeInTheDocument();
    expect(screen.getByText('Walking out of an appointment')).toBeInTheDocument();
    expect(
      screen.getByText("No video handy? Paste a link to someone else's video and Echo writes your take, or type an idea."),
    ).toBeInTheDocument();
    expect(screen.getByLabelText('box')).toBeInTheDocument();
  });

  it('Open the sample kit opens the sample panel', async () => {
    const { props } = setup();
    await userEvent.setup().click(screen.getByRole('button', { name: 'Open the sample kit' }));
    expect(props.onOpenPanel).toHaveBeenCalledWith({ kind: 'sample' });
  });

  it('each thumbnail opens the sample at its kit', async () => {
    const { props } = setup();
    const user = userEvent.setup();
    for (const sample of SAMPLES) {
      await user.click(screen.getByRole('button', { name: `Open the sample: ${sample.kitTitle}` }));
      expect(props.onOpenPanel).toHaveBeenLastCalledWith({ kind: 'sample', filter: { kit: sample.slug } });
    }
  });

  it('a chosen file goes to onVideo with the current outputs', () => {
    const { props, container } = setup();
    const file = new File(['x'], 'talk.mp4', { type: 'video/mp4' });
    fireEvent.change(container.querySelector('input[type="file"]')!, { target: { files: [file] } });
    expect(props.onVideo).toHaveBeenCalledWith(file, ['clips', 'posts']);
  });

  it('the sample card shows three captioned thumbnails', () => {
    setup();
    const card = screen.getByRole('region', { name: 'See a real one first' });
    expect(card.textContent).toContain('Real agents, real days');
    expect(card.querySelectorAll('img')).toHaveLength(3);
    expect(card.querySelectorAll('video')).toHaveLength(0);
    for (const s of SAMPLES) {
      expect(card.textContent).toContain(s.kitTitle);
      expect(card.querySelector(`img[src="${s.clip.thumb}"]`)).not.toBeNull();
    }
    // Each thumbnail carries a still caption (the first segment, lowercase as the founder spoke it).
    expect(card.querySelectorAll('[data-clip-captions]')).toHaveLength(3);
    expect(card.querySelector('[data-clip-captions]')!.textContent).toContain(SAMPLES[0].clip.captions[0].text.split(' ')[0]);
    expect(screen.queryByRole('button', { name: /in the sample$/ })).toBeNull();
  });

  it('has no em dash', () => {
    const { container } = setup();
    expect(container.textContent).not.toContain('—');
  });
});

describe('Stage with isNewUser', () => {
  const base = {
    mode: 'new' as const, firstName: 'Ara', suggestions: [], items: [], sending: false, notFound: false,
    draft: '', setDraft: vi.fn(), onSend: vi.fn(), onOpenPanel: vi.fn(), onConfirm: vi.fn(), confirmingId: null, onNew: vi.fn(), onVideo: vi.fn(),
  };
  it('shows FirstVisit for a new user, keeping the one Echo box', () => {
    render(<Stage {...base} isNewUser />);
    expect(screen.getByText('Drop a video of you talking')).toBeInTheDocument();
    expect(screen.getAllByTestId('echo-video-input').length).toBe(1);
    expect(screen.getAllByRole('textbox')).toHaveLength(1);
  });
  it('is not rendered when isNewUser is false', () => {
    render(<Stage {...base} isNewUser={false} />);
    expect(screen.queryByText('Drop a video of you talking')).toBeNull();
    expect(screen.getByText('What did you talk about today?')).toBeInTheDocument();
  });
  it('is not rendered in thread mode', () => {
    render(<Stage {...base} mode="thread" isNewUser />);
    expect(screen.queryByText('Drop a video of you talking')).toBeNull();
  });
});
