import type { Metadata } from 'next';
import { BRAND } from '@milon-hobe/shared';
import { AssessmentQuestionWorkspace } from '@/components/assessment/assessment-question-workspace';

export const metadata: Metadata = {
  title: `Assessment — ${BRAND.name}`,
  description: 'Complete or resume your private personality reflection.',
};

interface AssessmentAttemptPageProps {
  params: Promise<{ id: string }>;
}

export default async function AssessmentAttemptPage({ params }: AssessmentAttemptPageProps) {
  const { id } = await params;
  return <AssessmentQuestionWorkspace attemptId={id} />;
}
