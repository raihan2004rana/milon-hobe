import type { Metadata } from 'next';
import { BRAND } from '@milon-hobe/shared';
import { MeetingDetailWorkspace } from '@/components/meetings/meeting-detail-workspace';

export const metadata: Metadata = {
  title: `Meeting Details — ${BRAND.name}`,
  description: 'Review consent, schedule, and safety check-ins for an in-person meeting.',
};

interface MeetingDetailPageProps {
  params: Promise<{ id: string }>;
}

export default async function MeetingDetailPage({ params }: MeetingDetailPageProps) {
  const { id } = await params;
  return <MeetingDetailWorkspace meetingId={id} />;
}
