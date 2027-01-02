import type { Metadata } from 'next';
import { AdminDashboard } from '@/components/admin/admin-dashboard';

export const metadata: Metadata = {
  title: 'Admin Console — Milon Hobe',
  description: 'Operational governance, moderation, verification, and deployment health.',
};

export default function AdminPage() {
  return <AdminDashboard />;
}
