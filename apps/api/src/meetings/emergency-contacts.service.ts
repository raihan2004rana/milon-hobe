import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { randomUUID } from 'crypto';
import {
  MEETING_CONFIG,
  type CreateEmergencyContactRequest,
  type EmergencyContactDto,
  type EmergencyContactMethod,
  type UpdateEmergencyContactRequest,
} from '@milon-hobe/shared';
import { AuditService } from '../audit/audit.service';
import { PrismaService } from '../database/prisma.service';

export function maskContactValue(method: EmergencyContactMethod, value: string): string {
  const trimmed = value.trim();
  if (method === 'EMAIL') {
    const atIndex = trimmed.indexOf('@');
    if (atIndex <= 0) {
      return '***';
    }
    const local = trimmed.slice(0, atIndex);
    const domain = trimmed.slice(atIndex + 1);
    const visible = local.slice(0, Math.min(2, local.length));
    return `${visible}***@${domain}`;
  }
  const digits = trimmed.replace(/\s+/g, '');
  if (digits.length <= 4) {
    return '***';
  }
  return `***${digits.slice(-4)}`;
}

const CONTACT_SELECT = {
  id: true,
  label: true,
  contactMethod: true,
  contactValue: true,
  isVerified: true,
  createdAt: true,
} as const;

@Injectable()
export class EmergencyContactsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async listOwn(userId: string): Promise<EmergencyContactDto[]> {
    const rows = await this.prisma.emergencyContact.findMany({
      where: { userId },
      orderBy: [{ createdAt: 'asc' }],
      take: MEETING_CONFIG.maxEmergencyContacts,
      select: CONTACT_SELECT,
    });
    return rows.map((r) => this.mapDto(r));
  }

  async createOwn(
    userId: string,
    input: CreateEmergencyContactRequest,
    ipAddress?: string,
  ): Promise<EmergencyContactDto> {
    const consent = await this.prisma.userConsent.findFirst({
      where: { userId, consentType: 'EMERGENCY_CONTACT_DATA_PROCESSING' },
      orderBy: [{ recordedAt: 'desc' }, { id: 'desc' }],
      select: { granted: true },
    });

    if (!consent || !consent.granted) {
      throw new BadRequestException(
        'Explicit active EMERGENCY_CONTACT_DATA_PROCESSING consent is required to add an emergency contact.',
      );
    }

    const count = await this.prisma.emergencyContact.count({ where: { userId } });
    if (count >= MEETING_CONFIG.maxEmergencyContacts) {
      throw new ConflictException(
        `You can save at most ${MEETING_CONFIG.maxEmergencyContacts} emergency contacts.`,
      );
    }

    const created = await this.prisma.emergencyContact.create({
      data: {
        id: randomUUID(),
        userId,
        label: input.label.trim(),
        contactMethod: input.contactMethod,
        contactValue: input.contactValue.trim(),
        isVerified: false,
      },
      select: CONTACT_SELECT,
    });

    await this.audit.record({
      actorUserId: userId,
      action: 'EMERGENCY_CONTACT_CREATED',
      targetType: 'EmergencyContact',
      targetId: created.id,
      metadata: { outcome: 'created' },
      ipAddress,
    });

    return this.mapDto(created);
  }

  async updateOwn(
    userId: string,
    contactId: string,
    input: UpdateEmergencyContactRequest,
    ipAddress?: string,
  ): Promise<EmergencyContactDto> {
    const existing = await this.prisma.emergencyContact.findFirst({
      where: { id: contactId, userId },
      select: { id: true },
    });
    if (!existing) {
      throw new NotFoundException('Emergency contact not found');
    }

    const updated = await this.prisma.emergencyContact.update({
      where: { id: existing.id },
      data: {
        ...(input.label !== undefined ? { label: input.label.trim() } : {}),
        ...(input.contactMethod !== undefined ? { contactMethod: input.contactMethod } : {}),
        ...(input.contactValue !== undefined
          ? { contactValue: input.contactValue.trim(), isVerified: false }
          : {}),
      },
      select: CONTACT_SELECT,
    });

    await this.audit.record({
      actorUserId: userId,
      action: 'EMERGENCY_CONTACT_UPDATED',
      targetType: 'EmergencyContact',
      targetId: updated.id,
      metadata: { outcome: 'updated' },
      ipAddress,
    });

    return this.mapDto(updated);
  }

  async deleteOwn(
    userId: string,
    contactId: string,
    ipAddress?: string,
  ): Promise<{ deleted: true }> {
    const result = await this.prisma.emergencyContact.deleteMany({
      where: { id: contactId, userId },
    });
    if (result.count === 0) {
      throw new NotFoundException('Emergency contact not found');
    }

    await this.audit.record({
      actorUserId: userId,
      action: 'EMERGENCY_CONTACT_DELETED',
      targetType: 'EmergencyContact',
      targetId: contactId,
      metadata: { outcome: 'deleted' },
      ipAddress,
    });

    return { deleted: true };
  }

  private mapDto(row: {
    id: string;
    label: string;
    contactMethod: string;
    contactValue: string;
    isVerified: boolean;
    createdAt: Date;
  }): EmergencyContactDto {
    const method = row.contactMethod as EmergencyContactMethod;
    return {
      id: row.id,
      label: row.label,
      contactMethod: method,
      maskedValue: maskContactValue(method, row.contactValue),
      isVerified: row.isVerified,
      createdAt: row.createdAt.toISOString(),
    };
  }
}
