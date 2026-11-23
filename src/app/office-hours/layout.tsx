import type { Metadata } from 'next';
import { SiteNav } from '@/components/landing/SiteNav';
import { SiteFooter } from '@/components/landing/SiteFooter';

export const metadata: Metadata = {
  title: 'EchoMe Office Hours: live help every Tuesday',
  description:
    'Live help with EchoMe every Tuesday at 11:30 AM Eastern. Bring a question and see it done live. Starts December 1, 2026.',
  openGraph: {
    title: 'EchoMe Office Hours',
    description: 'Live help with EchoMe every Tuesday at 11:30 AM Eastern.',
    url: 'https://www.tryechome.com/office-hours',
  },
  alternates: { canonical: 'https://www.tryechome.com/office-hours' },
};

export default function OfficeHoursLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-screen bg-background text-foreground flex flex-col">
      <SiteNav />
      <main className="flex-1">{children}</main>
      <SiteFooter />
    </div>
  );
}
