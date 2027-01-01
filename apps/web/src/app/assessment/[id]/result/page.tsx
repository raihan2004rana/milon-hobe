import type { Metadata } from 'next';
import { BRAND } from '@milon-hobe/shared';
import { AssessmentResultWorkspace } from '@/components/assessment/assessment-result-workspace';

export const metadata: Metadata = {
  title: `Reflection Result — ${BRAND.name}`,
  description: 'Your private, non-clinical personality reflection summary.',
};

interface AssessmentResultPageProps {
  params: Promise<{ id: string }>;
}

export default async function AssessmentResultPage({ params }: AssessmentResultPageProps) {
  const { id } = await params;
  return <AssessmentResultWorkspace attemptId={id} />;
}
