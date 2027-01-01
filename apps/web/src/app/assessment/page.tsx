import type { Metadata } from 'next';
import { BRAND } from '@milon-hobe/shared';
import { AssessmentIntroWorkspace } from '@/components/assessment/assessment-intro-workspace';

export const metadata: Metadata = {
  title: `Personality Reflection — ${BRAND.name}`,
  description: 'A private, non-clinical social discovery reflection tool on Milon Hobe.',
};

export default function AssessmentPage() {
  return <AssessmentIntroWorkspace />;
}
