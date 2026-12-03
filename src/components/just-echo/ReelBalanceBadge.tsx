export function ReelBalanceBadge({ balance }: { balance: number }) {
  if (!(balance > 0)) return null;
  return (
    <span className="rounded-full border border-je-hair px-2.5 py-1 text-[14px] font-medium text-je-muted">
      {balance === 1 ? '1 reel left' : `${balance} reels left`}
    </span>
  );
}
