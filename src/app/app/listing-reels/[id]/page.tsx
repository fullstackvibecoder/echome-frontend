'use client';

import { useParams } from 'next/navigation';
import { ListingReelPanel } from '@/components/just-echo/panel/ListingReelPanel';

// Force dynamic rendering due to client hooks
export const dynamic = 'force-dynamic';

/** The reel panel as a full page. The /app layout guards sign-in; the ready email links here. */
export default function ListingReelPage() {
  const params = useParams<{ id: string }>();
  const id = Array.isArray(params?.id) ? params.id[0] : params?.id;
  return (
    // Not a shell route, so it brings its own Just Echo token scope.
    <div className="je je-canvas min-h-screen">
      <main className="mx-auto flex w-full max-w-[640px] flex-col gap-[20px] p-[20px]">
        <h1 className="text-[18px] font-bold">Listing reel</h1>
        {id ? <ListingReelPanel reelId={id} /> : <p className="text-[13px] text-je-muted">This reel could not be found.</p>}
      </main>
    </div>
  );
}
