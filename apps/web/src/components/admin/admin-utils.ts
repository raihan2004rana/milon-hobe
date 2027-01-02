import type { AdminPermission } from '@milon-hobe/shared';

export type AdminSectionId =
  | 'overview'
  | 'users'
  | 'moderation'
  | 'verification'
  | 'restrictions'
  | 'appeals'
  | 'audit'
  | 'health'
  | 'analytics'
  | 'settings';

export interface AdminNavItem {
  id: AdminSectionId;
  label: string;
  requiredPermission: AdminPermission;
}

export const ADMIN_NAV_ITEMS: readonly AdminNavItem[] = [
  { id: 'overview', label: 'Overview', requiredPermission: 'admin.overview.read' },
  { id: 'users', label: 'Users', requiredPermission: 'users.read' },
  { id: 'moderation', label: 'Reports & Moderation', requiredPermission: 'moderation.read' },
  { id: 'verification', label: 'Verification', requiredPermission: 'verification.read' },
  { id: 'restrictions', label: 'Account Restrictions', requiredPermission: 'users.read' },
  { id: 'appeals', label: 'Appeals', requiredPermission: 'appeals.review' },
  { id: 'audit', label: 'Audit Logs', requiredPermission: 'audit_logs.read' },
  { id: 'health', label: 'System Health', requiredPermission: 'system_health.read' },
  { id: 'analytics', label: 'Operational Analytics', requiredPermission: 'analytics.read' },
  { id: 'settings', label: 'Settings & Providers', requiredPermission: 'settings.read' },
] as const;

export function getVisibleAdminNav(permissions: readonly AdminPermission[]): AdminNavItem[] {
  const permSet = new Set(permissions);
  return ADMIN_NAV_ITEMS.filter((item) => permSet.has(item.requiredPermission));
}

export function formatAdminLabel(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/_/g, ' ')
    .replace(/\b\w/g, (ch) => ch.toUpperCase());
}

export function formatIsoDateTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function statusBadgeClass(status: string): string {
  switch (status) {
    case 'ACTIVE':
    case 'VERIFIED':
    case 'HEALTHY':
    case 'healthy':
    case 'up':
    case 'CONFIGURED':
    case 'OVERTURNED':
      return 'border-[#C6EBD7] bg-[#F1FBF6] text-[#176841]';
    case 'SUSPENDED':
    case 'REJECTED':
    case 'down':
    case 'degraded':
    case 'PERMANENT_SUSPENSION':
    case 'TEMPORARY_SUSPENSION':
    case 'NOT_IMPLEMENTED':
      return 'border-[#F2C8DC] bg-[#FDF4F8] text-[#8F3764]';
    case 'RESTRICTED':
    case 'PENDING':
    case 'IN_REVIEW':
    case 'PENDING_VERIFICATION':
    case 'SUBMITTED':
    case 'UNDER_REVIEW':
    case 'DISABLED_BY_DEFAULT':
    case 'unconfigured':
      return 'border-[#F0DEC0] bg-[#FEF9EE] text-[#8A5A12]';
    default:
      return 'border-[#ECECF2] bg-[#F8F8FC] text-[#626275]';
  }
}

export function computeBarPercent(value: number, max: number): number {
  if (max <= 0 || value <= 0) return 0;
  return Math.max(4, Math.min(100, Math.round((value / max) * 100)));
}
