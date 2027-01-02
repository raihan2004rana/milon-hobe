import type { Metadata } from 'next';
import { BRAND } from '@milon-hobe/shared';
import { ChatWorkspace } from '@/components/chat/chat-workspace';

export const metadata: Metadata = {
  title: `Messages — ${BRAND.name}`,
  description: 'Private real-time conversations for active Exclusive Connections.',
};

interface MessagesPageProps {
  searchParams: Promise<{ connection?: string }>;
}

export default async function MessagesPage({ searchParams }: MessagesPageProps) {
  const params = await searchParams;
  return <ChatWorkspace initialConnectionId={params.connection ?? null} />;
}
