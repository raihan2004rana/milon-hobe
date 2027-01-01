import type { Metadata } from 'next';
import { BRAND } from '@milon-hobe/shared';
import { ConnectionDetailWorkspace } from '@/components/connections/connection-detail-workspace';

export const metadata: Metadata = {
  title: `Connection Details — ${BRAND.name}`,
  description: 'View and manage your Exclusive Connection.',
};

interface ConnectionDetailPageProps {
  params: Promise<{ id: string }>;
}

export default async function ConnectionDetailPage({ params }: ConnectionDetailPageProps) {
  const { id } = await params;
  return <ConnectionDetailWorkspace connectionId={id} />;
}
