import { Button } from '@/components/ds/Button';
import { SAMPLE_KIT } from '@/lib/just-echo/sample-kit';
import { KitResultView } from '../thread/KitSections';

/** A finished kit, read-only, so new users see what they get before uploading. */
export function SamplePanel({ onMakeYourOwn }: { onMakeYourOwn: () => void }) {
  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center justify-between gap-3">
        <span className="rounded-full border border-je-faint px-[10px] py-1 text-[12px] font-bold text-je-muted">Sample</span>
        <Button variant="primary" onClick={onMakeYourOwn}>
          Make your own
        </Button>
      </div>
      <p className="text-[13px] text-je-muted">
        From one <span className="je-mono">{SAMPLE_KIT.sourceMinutes}</span> minute video.
      </p>
      <KitResultView
        readOnly
        title={SAMPLE_KIT.title}
        clips={SAMPLE_KIT.clips}
        slides={SAMPLE_KIT.slides}
        posts={SAMPLE_KIT.posts}
        blog={SAMPLE_KIT.blog}
      />
    </div>
  );
}
