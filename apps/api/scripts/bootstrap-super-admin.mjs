/**
 * Milon Hobe — One-Time Secure First-Admin Bootstrap CLI Script
 *
 * Security design:
 * - NO public HTTP endpoint exists to grant SUPER_ADMIN.
 * - Requires explicit env vars: DATABASE_URL, BOOTSTRAP_ADMIN_EMAIL, CONFIRM_BOOTSTRAP_SUPER_ADMIN=YES.
 * - Never sets or resets passwords and never creates hardcoded credentials.
 * - Fails closed if any active SUPER_ADMIN already exists.
 * - Target user must already exist, be email-verified, not deleted, and ACTIVE.
 * - Writes an immutable ADMIN_BOOTSTRAP_SUPER_ADMIN audit event atomically.
 */
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';

const databaseUrl = process.env['DATABASE_URL'];
const email = process.env['BOOTSTRAP_ADMIN_EMAIL']?.trim().toLowerCase();
const confirm = process.env['CONFIRM_BOOTSTRAP_SUPER_ADMIN'];

if (!databaseUrl) {
  console.error('Error: DATABASE_URL is required.');
  process.exit(1);
}
if (!email || !email.includes('@')) {
  console.error('Error: BOOTSTRAP_ADMIN_EMAIL must be a valid existing account email.');
  process.exit(1);
}
if (confirm !== 'YES') {
  console.error(
    'Error: Set CONFIRM_BOOTSTRAP_SUPER_ADMIN=YES to acknowledge this one-time action.',
  );
  process.exit(1);
}

const adapter = new PrismaPg({ connectionString: databaseUrl });
const prisma = new PrismaClient({ adapter });

try {
  await prisma.$transaction(async (tx) => {
    const existingSuperAdmins = await tx.userRoleAssignment.count({
      where: { role: 'SUPER_ADMIN', revokedAt: null },
    });
    if (existingSuperAdmins > 0) {
      throw new Error(
        'Refusing to bootstrap: an active SUPER_ADMIN already exists. Use the authenticated Admin Console role API instead.',
      );
    }

    const user = await tx.user.findUnique({
      where: { email },
      select: { id: true, accountStatus: true, emailVerifiedAt: true, deletedAt: true },
    });
    if (!user || user.deletedAt !== null) {
      throw new Error('Target user account does not exist.');
    }
    if (!user.emailVerifiedAt) {
      throw new Error('Target user email must be verified before granting SUPER_ADMIN.');
    }
    if (user.accountStatus !== 'ACTIVE') {
      throw new Error(`Target user must be ACTIVE (current status: ${user.accountStatus}).`);
    }

    await tx.userRoleAssignment.create({
      data: {
        userId: user.id,
        role: 'SUPER_ADMIN',
        grantedById: null,
      },
    });

    await tx.auditLog.create({
      data: {
        actorUserId: null,
        action: 'ADMIN_BOOTSTRAP_SUPER_ADMIN',
        targetType: 'UserRoleAssignment',
        targetId: user.id,
        outcome: 'GRANTED',
        reason: 'ONE_TIME_CLI_BOOTSTRAP',
        metadata: { role: 'SUPER_ADMIN' },
      },
    });

    console.log(`SUCCESS: Granted SUPER_ADMIN to account ${user.id}.`);
  });
} finally {
  await prisma.$disconnect();
}
