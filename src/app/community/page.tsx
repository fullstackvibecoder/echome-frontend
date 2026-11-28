import CommunityPageContent from './CommunityPageContent';

import { OFFICE_HOURS_CONFIG, OFFICE_HOURS_ENABLED } from '@/lib/community-config';

export const metadata = OFFICE_HOURS_ENABLED
  ? {
      title: 'Community & Office Hours',
      description: `Join weekly office hours, get expert tips, and connect with creators using EchoMe. Every ${OFFICE_HOURS_CONFIG.dayOfWeek} at 11:30 AM ET.`,
    }
  : {
      title: 'Community',
      description: 'Answers to common questions about EchoMe, and how to reach the team.',
    };

export default function CommunityPage() {
  return <CommunityPageContent />;
}
