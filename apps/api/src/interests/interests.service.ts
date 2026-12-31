import { BadRequestException, Injectable } from '@nestjs/common';
import type { InterestCategory, InterestItem } from '@milon-hobe/shared';
import { AuditService } from '../audit/audit.service';
import { PrismaService } from '../database/prisma.service';

@Injectable()
export class InterestsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async listCatalog(): Promise<InterestItem[]> {
    const items = await this.prisma.interest.findMany({
      where: { isActive: true },
      orderBy: [{ category: 'asc' }, { sortOrder: 'asc' }, { label: 'asc' }],
      select: {
        slug: true,
        label: true,
        category: true,
      },
    });

    return items.map((item) => ({
      slug: item.slug,
      label: item.label,
      category: item.category as InterestCategory,
    }));
  }

  async getUserInterests(userId: string): Promise<InterestItem[]> {
    const rows = await this.prisma.userInterest.findMany({
      where: { userId, interest: { isActive: true } },
      orderBy: [{ interest: { category: 'asc' } }, { interest: { sortOrder: 'asc' } }],
      select: {
        interest: {
          select: {
            slug: true,
            label: true,
            category: true,
          },
        },
      },
    });

    return rows.map((row) => ({
      slug: row.interest.slug,
      label: row.interest.label,
      category: row.interest.category as InterestCategory,
    }));
  }

  async replaceUserInterests(
    userId: string,
    slugs: string[],
    ipAddress?: string,
  ): Promise<InterestItem[]> {
    const found =
      slugs.length > 0
        ? await this.prisma.interest.findMany({
            where: { slug: { in: slugs }, isActive: true },
            select: { id: true, slug: true, label: true, category: true },
          })
        : [];

    if (found.length !== slugs.length) {
      throw new BadRequestException('One or more selected interests are invalid or inactive');
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.userInterest.deleteMany({ where: { userId } });
      if (found.length > 0) {
        await tx.userInterest.createMany({
          data: found.map((interest) => ({ userId, interestId: interest.id })),
        });
      }
      await this.audit.record(
        {
          actorUserId: userId,
          action: 'USER_INTERESTS_UPDATED',
          targetType: 'user_interests',
          targetId: userId,
          metadata: { count: found.length },
          ipAddress,
        },
        tx,
      );
    });

    return found.map((item) => ({
      slug: item.slug,
      label: item.label,
      category: item.category as InterestCategory,
    }));
  }
}
