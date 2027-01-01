import type { Metadata } from 'next';
import { BRAND } from '@milon-hobe/shared';
import { MeetingsWorkspace } from '@/components/meetings/meetings-workspace';

export const metadata: Metadata = {
  title: `Meetings — ${BRAND.name}`,
  description: 'Consent-based in-person meeting coordination for active Exclusive Connections.',
};

export default function MeetingsPage() {
  return <MeetingsWorkspace />;
}
