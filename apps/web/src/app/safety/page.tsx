import type { Metadata } from 'next';
import { BRAND } from '@milon-hobe/shared';
import { SafetyCenterWorkspace } from '@/components/safety/safety-center-workspace';

export const metadata: Metadata = {
  title: `Safety Center — ${BRAND.name}`,
  description: 'Manage blocks, confidential safety reports, and appeals on Milon Hobe.',
};

export default function SafetyPage() {
  return <SafetyCenterWorkspace />;
}
