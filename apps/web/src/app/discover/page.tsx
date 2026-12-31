import type { Metadata } from 'next';
import { BRAND } from '@milon-hobe/shared';
import { MatchingWorkspace } from '@/components/discover/matching-workspace';

export const metadata: Metadata = {
  title: `Discover — ${BRAND.name}`,
  description:
    'Review your live random matching status, accept or skip proposals, and view matching history.',
};

export default function DiscoverPage() {
  return <MatchingWorkspace />;
}
