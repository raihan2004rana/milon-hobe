import type { Metadata } from 'next';
import { BRAND } from '@milon-hobe/shared';
import { ModerationWorkspace } from '@/components/safety/moderation-workspace';

export const metadata: Metadata = {
  title: `Moderation — ${BRAND.name}`,
  description: 'Authorized Trust & Safety moderation workspace.',
};

export default function ModerationPage() {
  return <ModerationWorkspace />;
}
