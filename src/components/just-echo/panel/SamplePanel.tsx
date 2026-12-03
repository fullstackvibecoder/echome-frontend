import { Button } from '@/components/ds/Button';
import { BreakdownAnimation } from '../BreakdownAnimation';

/** One video breaking down into captioned clips and a kit, so new users see what Echo does before uploading. */
export function SamplePanel({ onMakeYourOwn }: { onMakeYourOwn: () => void }) {
  return (
    <div data-sample-panel tabIndex={-1} className="@container flex flex-col gap-4 rounded-[16px] outline-none">
      <span className="flex items-center gap-2">
        <h2 className="text-[18px] font-black">How Echo works</h2>
        <span className="rounded-full border border-je-faint px-[10px] py-1 text-[13px] font-bold text-je-muted">Sample</span>
      </span>
      <p className="text-[14px] text-je-muted">Echo finds the best moments in a long video and cuts them into captioned clips. Posts, a carousel and a blog come with them.</p>
      <BreakdownAnimation />
      <Button variant="primary" onClick={onMakeYourOwn} className="self-start">
        Make your own
      </Button>
    </div>
  );
}
