// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest';

// next/font only runs inside the Next compiler.
vi.mock('@/lib/fonts', () => ({ spaceGrotesk: { variable: '' } }));

import { render, screen } from '@testing-library/react';
import { CommunitySection } from './CommunitySection';
import { SubscribeCard } from '@/components/blog/SubscribeCard';
import { OFFICE_HOURS_ENABLED, FAQS } from '@/lib/community-config';

describe('office hours paused (OFFICE_HOURS_ENABLED=false)', () => {
  it('ships paused', () => {
    expect(OFFICE_HOURS_ENABLED).toBe(false);
  });

  it('community section shows no office hours card, join link or calendar button, but keeps the FAQ', () => {
    const { container } = render(<CommunitySection />);
    expect(container.textContent).not.toMatch(/office hours/i);
    expect(screen.queryByText('Join the call')).toBeNull();
    expect(screen.queryByText('Add to Calendar')).toBeNull();
    expect(container.querySelector('a[href="https://meet.tryechome.com"]')).toBeNull();
    expect(screen.getByText('Questions')).toBeTruthy();
    expect(screen.getByText(FAQS[0].question)).toBeTruthy();
  });

  it('no FAQ answer promises office hours', () => {
    for (const f of FAQS) expect(f.answer).not.toMatch(/office hours/i);
  });

  it('blog subscribe card does not mention office hours', () => {
    const { container } = render(<SubscribeCard />);
    expect(container.textContent).not.toMatch(/office hours/i);
  });
});
