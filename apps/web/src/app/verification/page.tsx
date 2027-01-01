import type { Metadata } from 'next';
import { BRAND } from '@milon-hobe/shared';
import { VerificationWorkspace } from '@/components/verification/verification-workspace';

export const metadata: Metadata = {
  title: `Verification Center — ${BRAND.name}`,
  description: 'Manage adult eligibility and optional identity verification on Milon Hobe.',
};

export default function VerificationPage() {
  return <VerificationWorkspace />;
}
