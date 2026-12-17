'use client';

import { Package, PanelLeftOpen, Plus, Search } from 'lucide-react';
import { IconButton, IconLink } from '@/components/ds/IconButton';
import { AccountMenu } from './ConversationList';

/** The slim stand-in for the conversation list while a panel has the stage (desktop only). */
export function ConversationRail({
  onNew,
  onSearch,
  onExpand,
}: {
  onNew: () => void;
  onSearch: () => void;
  /** Opens the full conversation list as an overlay. */
  onExpand: () => void;
}) {
  return (
    <nav aria-label="Conversations" data-testid="conversation-rail" className="hidden h-full flex-col items-center gap-3 bg-je-canvas py-4 xl:flex">
      <span aria-hidden="true" className="je-grad block h-6 w-6 rounded-[8px]" />
      <IconButton variant="grad" label="New chat" icon={Plus} onClick={onNew} />
      <IconButton label="Search" icon={Search} onClick={onSearch} />
      <IconLink label="Library" icon={Package} href="/app/library" />
      <IconButton label="Show conversations" icon={PanelLeftOpen} onClick={onExpand} />
      <div className="mt-auto">
        <AccountMenu />
      </div>
    </nav>
  );
}
