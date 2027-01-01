import type { Metadata } from 'next';
import { BRAND } from '@milon-hobe/shared';
import { ConnectionsWorkspace } from '@/components/connections/connections-workspace';

export const metadata: Metadata = {
  title: `Exclusive Connections — ${BRAND.name}`,
  description: 'Manage your voluntary, mutual platform connections on Milon Hobe.',
};

export default function ConnectionsPage() {
  return <ConnectionsWorkspace />;
}
