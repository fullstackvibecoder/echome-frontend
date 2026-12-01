import type { Metadata } from 'next';
import { Suspense } from 'react';
import ReelsBuyContent from './ReelsBuyContent';

export const metadata: Metadata = {
  title: 'Listing Reels | EchoMe',
  description:
    'Send your listing photos and get a story reel back. Every fact is sourced and every frame is checked against your photos. You approve before anything leaves.',
};

export default function ReelsPage() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-background" aria-hidden="true" />}>
      <ReelsBuyContent />
    </Suspense>
  );
}
