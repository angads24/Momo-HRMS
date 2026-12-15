import { HttpStatus, Injectable, Logger, OnModuleInit, Optional } from '@nestjs/common';
import { LeaveDayType, LeavePolicy, LeavePolicyVersion, Prisma } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { AppException } from '../../common/exceptions/app.exception';
import { ErrorCodes } from '../../common/constants/error-codes';
import { CreateLeavePolicyDto, CreatePublicHolidayDto, UpdateLeavePolicyDto } from '../dto/leave.dto';
import { LeaveCalculationEngineService } from './leave-calculation-engine.service';

export const SYSTEM_LEAVE_TYPES = {
  CASUAL: 'CASUAL',
  SICK: 'SICK',
  EARNED: 'EARNED',
  COMP_OFF: 'COMP_OFF',
  UNPAID: 'UNPAID',
} as const;

export interface LeaveDaysBreakdown {
  totalDays: number;
  calendarDays: number;
  excludedWeekends: number;
  excludedHolidays: number;
  holidayNames: string[];
}

export interface MonthlyAccrualSnapshot {
  totalMonthsInPeriod: number;
  eligibleMonthsInPeriod: number;
  elapsedEligibleMonths: number;
  proratedYearQuota: number;
  accruedQuotaToDate: number;
}

export interface NewJoinerTenureStatus {
  isNewJoiner: boolean;
  probationMonths: number;
  probationEndDate: string | null;
}

const DEFAULT_POLICIES: Array<{
  leaveType: string;
  displayName: string;
  description: string;
  annualQuotaDays: number | null;
  allowHalfDay: boolean;
  minAdvanceNoticeDays: number;
  maxConsecutiveDays: number | null;
  excludeWeekends: boolean;
  excludeHolidays: boolean;
  compOffExpiryDays: number | null;
  allowYearEndReset: boolean;
  allowCarryForward: boolean;
  allowEncashment: boolean;
  maxCarryForwardDays: number | null;
  maxEncashmentDays: number | null;
  monthlyAccrualEnabled: boolean;
  newJoinerProbationMonths: number;
  newJoinerMaxPerMonth: number | null;
  isSystem: boolean;
}> = [
  {
    leaveType: SYSTEM_LEAVE_TYPES.CASUAL,
    displayName: 'Casual Leave',
    description: 'Short-term personal leave for planned or urgent personal matters.',
    annualQuotaDays: 12,
    allowHalfDay: true,
    minAdvanceNoticeDays: 0,
    maxConsecutiveDays: null,
    excludeWeekends: true,
    excludeHolidays: true,
    compOffExpiryDays: null,
    allowYearEndReset: true,
    allowCarryForward: true,
    allowEncashment: true,
    maxCarryForwardDays: null,
    maxEncashmentDays: null,
    monthlyAccrualEnabled: true,
    newJoinerProbationMonths: 0,
    newJoinerMaxPerMonth: null,
    isSystem: false,
  },
  {
    leaveType: SYSTEM_LEAVE_TYPES.SICK,
    displayName: 'Sick Leave',
    description: 'Medical and health-related absence.',
    annualQuotaDays: 6,
    allowHalfDay: true,
    minAdvanceNoticeDays: 0,
    maxConsecutiveDays: null,
    excludeWeekends: true,
    excludeHolidays: true,
    compOffExpiryDays: null,
    allowYearEndReset: true,
    allowCarryForward: false,
    allowEncashment: false,
    maxCarryForwardDays: null,
    maxEncashmentDays: null,
    monthlyAccrualEnabled: true,
    newJoinerProbationMonths: 0,
    newJoinerMaxPerMonth: null,
    isSystem: false,
  },
  {
    leaveType: SYSTEM_LEAVE_TYPES.EARNED,
    displayName: 'Earned Leave',
    description: 'Planned vacation, privilege, or retroactive leave.',
    annualQuotaDays: 12,
    allowHalfDay: false,
    minAdvanceNoticeDays: 0,
    maxConsecutiveDays: null,
    excludeWeekends: true,
    excludeHolidays: true,
    compOffExpiryDays: null,
    allowYearEndReset: true,
    allowCarryForward: true,
    allowEncashment: true,
    maxCarryForwardDays: null,
    maxEncashmentDays: null,
    monthlyAccrualEnabled: true,
    newJoinerProbationMonths: 0,
    newJoinerMaxPerMonth: null,
    isSystem: false,
  },
  {
    leaveType: SYSTEM_LEAVE_TYPES.COMP_OFF,
    displayName: 'Compensatory Off',
    description: 'Leave redeemed from HR-approved Comp-Off credits earned on extra/weekend shifts.',
    annualQuotaDays: null,
    allowHalfDay: true,
    minAdvanceNoticeDays: 0,
    maxConsecutiveDays: null,
    excludeWeekends: true,
    excludeHolidays: true,
    compOffExpiryDays: null,
    allowYearEndReset: false,
    allowCarryForward: false,
    allowEncashment: false,
    maxCarryForwardDays: null,
    maxEncashmentDays: null,
    monthlyAccrualEnabled: false,
    newJoinerProbationMonths: 0,
    newJoinerMaxPerMonth: null,
    isSystem: true,
  },
  {
    leaveType: SYSTEM_LEAVE_TYPES.UNPAID,
    displayName: 'Unpaid Leave (LOP)',
    description: 'Loss-of-pay leave when paid quotas and Comp-Off balances are exhausted.',
    annualQuotaDays: null,
    allowHalfDay: true,
    minAdvanceNoticeDays: 0,
    maxConsecutiveDays: null,
    excludeWeekends: true,
    excludeHolidays: true,
    compOffExpiryDays: null,
    allowYearEndReset: false,
    allowCarryForward: false,
    allowEncashment: false,
    maxCarryForwardDays: null,
    maxEncashmentDays: null,
    monthlyAccrualEnabled: false,
    newJoinerProbationMonths: 0,
    newJoinerMaxPerMonth: null,
    isSystem: true,
  },
];

@Injectable()
export class LeavePolicyService implements OnModuleInit {
  private readonly logger = new Logger(LeavePolicyService.name);
  private readonly engine: LeaveCalculationEngineService;

  constructor(
    private readonly prisma: PrismaService,
    @Optional() engine?: LeaveCalculationEngineService,
  ) {
    this.engine = engine ?? new LeaveCalculationEngineService();
  }

  normalizeCompanyId(companyId?: string | null): string {
    return this.engine.normalizeCompanyId(companyId);
  }

  normalizeLeaveTypeCode(raw: string): string {
    const normalized = String(raw || '')
      .trim()
      .toUpperCase()
      .replace(/[\s-]+/g, '_')
      .replace(/[^A-Z0-9_]/g, '')
      .replace(/^_+|_+$/g, '')
      .slice(0, 64);
    if (!normalized || normalized.length < 2) {
      throw new AppException(
        ErrorCodes.VALIDATION_FAILED,
        'Leave policy code must contain at least 2 alphanumeric characters',
        HttpStatus.BAD_REQUEST,
      );
    }
    return normalized;
  }

  async onModuleInit(): Promise<void> {
    try {
      await this.ensureDefaultPolicies('DEFAULT');
    } catch (err) {
      this.logger.warn(`Deferred default leave policy seeding: ${(err as Error).message}`);
    }
  }

  async ensureDefaultPolicies(companyId = 'DEFAULT'): Promise<void> {
    const compId = this.normalizeCompanyId(companyId);
    const existing = await this.prisma.leavePolicy.findMany({
      where: { companyId: compId },
      select: { leaveType: true },
    });
    if (existing.length > 0) {
      return;
    }
    const defaultEffectiveFrom = this.parseDateOnlyUtc(new Date().toISOString().split('T')[0]);
    for (const def of DEFAULT_POLICIES) {
      await this.prisma.leavePolicy.upsert({
        where: { companyId_leaveType: { companyId: compId, leaveType: def.leaveType } },
        update: {},
        create: { ...def, companyId: compId, effectiveFrom: defaultEffectiveFrom },
      });
    }
  }

  async getPolicies(includeInactive = false, companyId = 'DEFAULT'): Promise<LeavePolicy[]> {
    const compId = this.normalizeCompanyId(companyId);
    await this.ensureDefaultPolicies(compId);
    return this.prisma.leavePolicy.findMany({
      where: {
        companyId: compId,
        ...(includeInactive ? {} : { isActive: true }),
      },
      orderBy: [{ isSystem: 'asc' }, { createdAt: 'asc' }, { leaveType: 'asc' }],
    });
  }

  async getPolicyByType(leaveType: string, companyId = 'DEFAULT'): Promise<LeavePolicy> {
    const compId = this.normalizeCompanyId(companyId);
    await this.ensureDefaultPolicies(compId);
    const code = this.normalizeLeaveTypeCode(leaveType);
    const policy = await this.prisma.leavePolicy.findUnique({
      where: { companyId_leaveType: { companyId: compId, leaveType: code } },
    });
    if (!policy) {
      throw new AppException(
        ErrorCodes.NOT_FOUND,
        `Leave policy for ${code} not found in company ${compId}`,
        HttpStatus.NOT_FOUND,
      );
    }
    return policy;
  }

  private async recordPolicyVersionAndAudit(
    tx: Prisma.TransactionClient,
    params: {
      policy: LeavePolicy;
      action: 'CREATE' | 'UPDATE' | 'DELETE';
      previousValue: Record<string, any> | null;
      versionNumber: number;
      effectiveFrom: Date;
      effectiveTo?: Date | null;
      actor?: { userId?: string; name?: string };
      reason?: string;
    },
  ): Promise<void> {
    const compId = this.normalizeCompanyId(params.policy.companyId);
    if (params.action === 'CREATE' || params.action === 'UPDATE') {
      if (tx.leavePolicyVersion) {
        if (params.action === 'UPDATE') {
          const prevDay = new Date(params.effectiveFrom.getTime());
          prevDay.setUTCDate(prevDay.getUTCDate() - 1);
          await tx.leavePolicyVersion.updateMany({
            where: { policyId: params.policy.id, effectiveTo: null },
            data: { effectiveTo: prevDay },
          });
        }
        await tx.leavePolicyVersion.create({
          data: {
            policyId: params.policy.id,
            companyId: compId,
            leaveType: params.policy.leaveType,
            versionNumber: params.versionNumber,
            effectiveFrom: params.effectiveFrom,
            effectiveTo: params.effectiveTo ?? null,
            snapshot: this.engine.toPolicySnapshot(params.policy) as unknown as Prisma.InputJsonValue,
            changedByUserId: params.actor?.userId || null,
            changedByName: params.actor?.name || null,
            changeReason: params.reason || null,
          },
        });
      }
    }
    if (tx.leavePolicyAuditLog) {
      await tx.leavePolicyAuditLog.create({
        data: {
          companyId: compId,
          leaveType: params.policy.leaveType,
          action: params.action,
          versionNumber: params.versionNumber,
          previousValue: params.previousValue
            ? (params.previousValue as unknown as Prisma.InputJsonValue)
            : Prisma.JsonNull,
          newValue: this.engine.toPolicySnapshot(params.policy) as unknown as Prisma.InputJsonValue,
          changedByUserId: params.actor?.userId || null,
          changedByName: params.actor?.name || null,
          reason: params.reason || null,
        },
      });
    }
  }

  async createPolicy(
    dto: CreateLeavePolicyDto,
    actor?: { userId?: string; name?: string },
    companyId = 'DEFAULT',
  ): Promise<LeavePolicy> {
    const compId = this.normalizeCompanyId(dto.companyId || companyId);
    await this.ensureDefaultPolicies(compId);
    const displayName = dto.displayName.trim();
    if (!displayName) {
      throw new AppException(
        ErrorCodes.VALIDATION_FAILED,
        'Display name is required',
        HttpStatus.BAD_REQUEST,
      );
    }
    this.engine.validatePolicyConsistency({
      minApplicationDays: dto.minApplicationDays,
      maxConsecutiveDays: dto.maxConsecutiveDays,
      allowHalfDay: dto.allowHalfDay,
      requiresDocument: dto.requiresDocument,
      documentRequiredAfterDays: dto.documentRequiredAfterDays,
    });
    const code = this.normalizeLeaveTypeCode(dto.leaveType || displayName);
    const existing = await this.prisma.leavePolicy.findUnique({
      where: { companyId_leaveType: { companyId: compId, leaveType: code } },
    });
    if (existing) {
      throw new AppException(
        ErrorCodes.CONFLICT,
        `Leave policy "${code}" already exists in company ${compId}`,
        HttpStatus.CONFLICT,
      );
    }

    const effectiveFrom = dto.effectiveFrom
      ? this.parseDateOnlyUtc(dto.effectiveFrom)
      : this.parseDateOnlyUtc(new Date().toISOString().split('T')[0]);
    const effectiveTo = dto.effectiveTo ? this.parseDateOnlyUtc(dto.effectiveTo) : null;

    return this.prisma.$transaction(async (tx) => {
      const created = await tx.leavePolicy.create({
        data: {
          companyId: compId,
          leaveType: code,
          displayName,
          description: dto.description?.trim() || null,
          annualQuotaDays: dto.annualQuotaDays === undefined ? 0 : dto.annualQuotaDays,
          newJoinerAnnualQuotaDays: dto.newJoinerAnnualQuotaDays ?? null,
          newJoinerMonthlyRate: dto.newJoinerMonthlyRate ?? null,
          oldEmployeeAnnualQuotaDays: dto.oldEmployeeAnnualQuotaDays ?? null,
          oldEmployeeMonthlyRate: dto.oldEmployeeMonthlyRate ?? null,
          allowHalfDay: dto.allowHalfDay ?? true,
          minAdvanceNoticeDays: dto.minAdvanceNoticeDays ?? 0,
          minApplicationDays: dto.minApplicationDays ?? null,
          maxConsecutiveDays: dto.maxConsecutiveDays ?? null,
          maxAccumulationDays: dto.maxAccumulationDays ?? null,
          allowNegativeBalance: dto.allowNegativeBalance ?? false,
          isPaid: dto.isPaid ?? true,
          applicableCategories:
            dto.applicableCategories !== undefined
              ? dto.applicableCategories === null
                ? Prisma.JsonNull
                : (dto.applicableCategories as unknown as Prisma.InputJsonValue)
              : Prisma.JsonNull,
          requiresDocument: dto.requiresDocument ?? false,
          documentRequiredAfterDays: dto.documentRequiredAfterDays ?? null,
          excludeWeekends: dto.excludeWeekends ?? true,
          excludeHolidays: dto.excludeHolidays ?? true,
          compOffExpiryDays: dto.compOffExpiryDays ?? null,
          allowYearEndReset: dto.allowYearEndReset ?? true,
          allowCarryForward: dto.allowCarryForward ?? true,
          allowEncashment: dto.allowEncashment ?? true,
          maxCarryForwardDays: dto.maxCarryForwardDays ?? null,
          maxEncashmentDays: dto.maxEncashmentDays ?? null,
          monthlyAccrualEnabled: dto.monthlyAccrualEnabled ?? true,
          newJoinerProbationMonths: dto.newJoinerProbationMonths ?? 0,
          newJoinerMaxPerMonth: dto.newJoinerMaxPerMonth ?? null,
          effectiveFrom,
          effectiveTo,
          currentVersion: 1,
          isSystem: false,
          isActive: dto.isActive ?? true,
        },
      });
      await this.recordPolicyVersionAndAudit(tx, {
        policy: created,
        action: 'CREATE',
        previousValue: null,
        versionNumber: 1,
        effectiveFrom,
        effectiveTo,
        actor,
        reason: dto.changeReason || 'Initial policy creation',
      });
      return created;
    });
  }

  async updatePolicy(
    leaveType: string,
    dto: UpdateLeavePolicyDto,
    actor?: { userId?: string; name?: string },
    companyId = 'DEFAULT',
  ): Promise<LeavePolicy> {
    const compId = this.normalizeCompanyId(companyId);
    const existing = await this.getPolicyByType(leaveType, compId);
    this.engine.validatePolicyConsistency({
      minApplicationDays: dto.minApplicationDays ?? existing.minApplicationDays,
      maxConsecutiveDays: dto.maxConsecutiveDays ?? existing.maxConsecutiveDays,
      allowHalfDay: dto.allowHalfDay ?? existing.allowHalfDay,
      requiresDocument: dto.requiresDocument ?? existing.requiresDocument,
      documentRequiredAfterDays: dto.documentRequiredAfterDays ?? existing.documentRequiredAfterDays,
    });

    const nextVersion = (existing.currentVersion ?? 1) + 1;
    const effectiveFrom = dto.effectiveFrom
      ? this.parseDateOnlyUtc(dto.effectiveFrom)
      : this.parseDateOnlyUtc(new Date().toISOString().split('T')[0]);
    const effectiveTo =
      dto.effectiveTo !== undefined
        ? dto.effectiveTo
          ? this.parseDateOnlyUtc(dto.effectiveTo)
          : null
        : existing.effectiveTo;

    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.leavePolicy.update({
        where: { companyId_leaveType: { companyId: compId, leaveType: existing.leaveType } },
        data: {
          ...(dto.displayName !== undefined ? { displayName: dto.displayName.trim() } : {}),
          ...(dto.description !== undefined ? { description: dto.description?.trim() || null } : {}),
          ...(dto.annualQuotaDays !== undefined ? { annualQuotaDays: dto.annualQuotaDays } : {}),
          ...(dto.newJoinerAnnualQuotaDays !== undefined
            ? { newJoinerAnnualQuotaDays: dto.newJoinerAnnualQuotaDays }
            : {}),
          ...(dto.newJoinerMonthlyRate !== undefined
            ? { newJoinerMonthlyRate: dto.newJoinerMonthlyRate }
            : {}),
          ...(dto.oldEmployeeAnnualQuotaDays !== undefined
            ? { oldEmployeeAnnualQuotaDays: dto.oldEmployeeAnnualQuotaDays }
            : {}),
          ...(dto.oldEmployeeMonthlyRate !== undefined
            ? { oldEmployeeMonthlyRate: dto.oldEmployeeMonthlyRate }
            : {}),
          ...(dto.allowHalfDay !== undefined ? { allowHalfDay: dto.allowHalfDay } : {}),
          ...(dto.minAdvanceNoticeDays !== undefined
            ? { minAdvanceNoticeDays: dto.minAdvanceNoticeDays }
            : {}),
          ...(dto.minApplicationDays !== undefined
            ? { minApplicationDays: dto.minApplicationDays }
            : {}),
          ...(dto.maxConsecutiveDays !== undefined
            ? { maxConsecutiveDays: dto.maxConsecutiveDays }
            : {}),
          ...(dto.maxAccumulationDays !== undefined
            ? { maxAccumulationDays: dto.maxAccumulationDays }
            : {}),
          ...(dto.allowNegativeBalance !== undefined
            ? { allowNegativeBalance: dto.allowNegativeBalance }
            : {}),
          ...(dto.isPaid !== undefined ? { isPaid: dto.isPaid } : {}),
          ...(dto.applicableCategories !== undefined
            ? {
                applicableCategories:
                  dto.applicableCategories === null
                    ? Prisma.JsonNull
                    : (dto.applicableCategories as unknown as Prisma.InputJsonValue),
              }
            : {}),
          ...(dto.requiresDocument !== undefined ? { requiresDocument: dto.requiresDocument } : {}),
          ...(dto.documentRequiredAfterDays !== undefined
            ? { documentRequiredAfterDays: dto.documentRequiredAfterDays }
            : {}),
          ...(dto.excludeWeekends !== undefined ? { excludeWeekends: dto.excludeWeekends } : {}),
          ...(dto.excludeHolidays !== undefined ? { excludeHolidays: dto.excludeHolidays } : {}),
          ...(dto.compOffExpiryDays !== undefined ? { compOffExpiryDays: dto.compOffExpiryDays } : {}),
          ...(dto.allowYearEndReset !== undefined
            ? { allowYearEndReset: dto.allowYearEndReset }
            : {}),
          ...(dto.allowCarryForward !== undefined
            ? { allowCarryForward: dto.allowCarryForward }
            : {}),
          ...(dto.allowEncashment !== undefined ? { allowEncashment: dto.allowEncashment } : {}),
          ...(dto.maxCarryForwardDays !== undefined
            ? { maxCarryForwardDays: dto.maxCarryForwardDays }
            : {}),
          ...(dto.maxEncashmentDays !== undefined
            ? { maxEncashmentDays: dto.maxEncashmentDays }
            : {}),
          ...(dto.monthlyAccrualEnabled !== undefined
            ? { monthlyAccrualEnabled: dto.monthlyAccrualEnabled }
            : {}),
          ...(dto.newJoinerProbationMonths !== undefined
            ? { newJoinerProbationMonths: dto.newJoinerProbationMonths }
            : {}),
          ...(dto.newJoinerMaxPerMonth !== undefined
            ? { newJoinerMaxPerMonth: dto.newJoinerMaxPerMonth }
            : {}),
          ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
          effectiveFrom,
          effectiveTo,
          currentVersion: nextVersion,
        },
      });
      await this.recordPolicyVersionAndAudit(tx, {
        policy: updated,
        action: 'UPDATE',
        previousValue: this.engine.toPolicySnapshot(existing),
        versionNumber: nextVersion,
        effectiveFrom,
        effectiveTo,
        actor,
        reason: dto.changeReason || 'Policy rules updated',
      });
      return updated;
    });
  }

  async deletePolicy(
    leaveType: string,
    actor?: { userId?: string; name?: string },
    companyId = 'DEFAULT',
  ): Promise<{ success: boolean }> {
    const compId = this.normalizeCompanyId(companyId);
    const existing = await this.getPolicyByType(leaveType, compId);
    if (
      existing.isSystem ||
      existing.leaveType === SYSTEM_LEAVE_TYPES.COMP_OFF ||
      existing.leaveType === SYSTEM_LEAVE_TYPES.UNPAID
    ) {
      throw new AppException(
        ErrorCodes.VALIDATION_FAILED,
        `${existing.displayName} is a built-in system policy and cannot be deleted (you can disable it instead).`,
        HttpStatus.BAD_REQUEST,
      );
    }

    const requestCount = await this.prisma.leaveRequest.count({
      where: { companyId: compId, leaveType: existing.leaveType },
    });
    if (requestCount > 0) {
      throw new AppException(
        ErrorCodes.CONFLICT,
        `${existing.displayName} has ${requestCount} existing leave request(s) and cannot be deleted. Disable it instead to preserve history.`,
        HttpStatus.CONFLICT,
      );
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.leaveBalance.deleteMany({
        where: {
          companyId: compId,
          leaveType: existing.leaveType,
          usedDays: 0,
          pendingDays: 0,
        },
      });
      await tx.leavePolicy.delete({
        where: { companyId_leaveType: { companyId: compId, leaveType: existing.leaveType } },
      });
      await this.recordPolicyVersionAndAudit(tx, {
        policy: existing,
        action: 'DELETE',
        previousValue: this.engine.toPolicySnapshot(existing),
        versionNumber: existing.currentVersion ?? 1,
        effectiveFrom: new Date(),
        actor,
        reason: 'Policy deleted',
      });
    });

    return { success: true };
  }

  async getPolicyVersions(leaveType: string, companyId = 'DEFAULT'): Promise<LeavePolicyVersion[]> {
    const compId = this.normalizeCompanyId(companyId);
    const code = this.normalizeLeaveTypeCode(leaveType);
    return this.prisma.leavePolicyVersion.findMany({
      where: { companyId: compId, leaveType: code },
      orderBy: { versionNumber: 'desc' },
    });
  }

  async getPolicyAuditLogs(companyId = 'DEFAULT', leaveType?: string) {
    const compId = this.normalizeCompanyId(companyId);
    return this.prisma.leavePolicyAuditLog.findMany({
      where: {
        companyId: compId,
        ...(leaveType ? { leaveType: this.normalizeLeaveTypeCode(leaveType) } : {}),
      },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
  }

  async listHolidays(year?: number, companyId = 'DEFAULT') {
    const compId = this.normalizeCompanyId(companyId);
    const where: Prisma.PublicHolidayWhereInput = {
      companyId: compId,
      ...(year
        ? {
            date: {
              gte: new Date(`${year}-01-01T00:00:00.000Z`),
              lte: new Date(`${year}-12-31T23:59:59.999Z`),
            },
          }
        : {}),
    };
    return this.prisma.publicHoliday.findMany({
      where,
      orderBy: { date: 'asc' },
    });
  }

  async createHoliday(dto: CreatePublicHolidayDto, companyId = 'DEFAULT') {
    const compId = this.normalizeCompanyId(companyId);
    const date = this.parseDateOnlyUtc(dto.date);
    return this.prisma.publicHoliday.upsert({
      where: { companyId_date: { companyId: compId, date } },
      update: {
        name: dto.name.trim(),
        officeId: dto.officeId?.trim() || null,
      },
      create: {
        companyId: compId,
        date,
        name: dto.name.trim(),
        officeId: dto.officeId?.trim() || null,
      },
    });
  }

  async deleteHoliday(id: string, companyId = 'DEFAULT') {
    const compId = this.normalizeCompanyId(companyId);
    const existing = await this.prisma.publicHoliday.findFirst({
      where: { id, companyId: compId },
    });
    if (!existing) {
      throw new AppException(ErrorCodes.NOT_FOUND, 'Public holiday not found', HttpStatus.NOT_FOUND);
    }
    await this.prisma.publicHoliday.delete({ where: { id } });
    return { success: true };
  }

  parseDateOnlyUtc(dateStr: string): Date {
    return new Date(`${dateStr.trim()}T00:00:00.000Z`);
  }

  formatDateOnlyUtc(date: Date): string {
    return date.toISOString().split('T')[0];
  }

  parseYearMonthIndex(dateStr?: string | null): number | null {
    if (!dateStr || typeof dateStr !== 'string') return null;
    const match = dateStr.trim().match(/^(\d{4})-(\d{2})/);
    if (!match) return null;
    const year = Number(match[1]);
    const month = Number(match[2]);
    if (!Number.isFinite(year) || !Number.isFinite(month) || month < 1 || month > 12) {
      return null;
    }
    return year * 12 + (month - 1);
  }

  /**
   * Resolves effective joining month index:
   * - Joined on or before 15th -> joining month counts
   * - Joined after 15th -> starts from next month
   */
  parseEffectiveJoinYearMonthIndex(dateStr?: string | null): number | null {
    if (!dateStr || typeof dateStr !== 'string') return null;
    const match = dateStr.trim().match(/^(\d{4})-(\d{2})(?:-(\d{2}))?/);
    if (!match) return null;
    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = match[3] ? Number(match[3]) : 1;
    if (!Number.isFinite(year) || !Number.isFinite(month) || month < 1 || month > 12) {
      return null;
    }
    const baseYm = year * 12 + (month - 1);
    return Number.isFinite(day) && day > 15 ? baseYm + 1 : baseYm;
  }

  roundHalfDay(value: number): number {
    return Math.round(value * 2) / 2;
  }

  formatYearMonthFromIndex(ymIndex: number): string {
    const year = Math.floor(ymIndex / 12);
    const month = (ymIndex % 12) + 1;
    return `${year}-${String(month).padStart(2, '0')}`;
  }

  /**
   * 1-based month index from effective joining month (first eligible month = 1, next = 2, ...).
   */
  getMonthIndexSinceJoining(
    dateOfJoining: string | null | undefined,
    ymIndex: number,
  ): number | null {
    const joinYm = this.parseEffectiveJoinYearMonthIndex(dateOfJoining);
    if (joinYm === null) return null;
    const diff = ymIndex - joinYm + 1;
    return diff >= 1 ? diff : null;
  }

  addMonthsClamped(dateStr: string, months: number): string | null {
    const match = dateStr.trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (!match) return null;
    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    if (!Number.isFinite(year) || !Number.isFinite(month) || !Number.isFinite(day) || month < 1 || month > 12) {
      return null;
    }
    const totalMonths = year * 12 + (month - 1) + months;
    const targetYear = Math.floor(totalMonths / 12);
    const targetMonth = (totalMonths % 12) + 1;
    const maxDay = new Date(Date.UTC(targetYear, targetMonth, 0)).getUTCDate();
    const targetDay = Math.min(Math.max(1, day), maxDay);
    return `${targetYear}-${String(targetMonth).padStart(2, '0')}-${String(targetDay).padStart(2, '0')}`;
  }

  /**
   * Checks whether an employee is still within their initial New Joiner probation period
   * measured from DOJ to `asOfDate` (today in company timezone).
   */
  evaluateNewJoinerStatus(
    dateOfJoining: string | null | undefined,
    asOfDate: string,
    probationMonths: number,
  ): NewJoinerTenureStatus {
    const cleanMonths = Math.max(0, Math.trunc(probationMonths || 0));
    if (!dateOfJoining || cleanMonths <= 0) {
      return {
        isNewJoiner: false,
        probationMonths: cleanMonths,
        probationEndDate: null,
      };
    }
    const probationEndDate = this.addMonthsClamped(dateOfJoining, cleanMonths);
    if (!probationEndDate) {
      return {
        isNewJoiner: false,
        probationMonths: cleanMonths,
        probationEndDate: null,
      };
    }
    const cleanAsOf = asOfDate.trim().slice(0, 10);
    return {
      isNewJoiner: cleanAsOf < probationEndDate,
      probationMonths: cleanMonths,
      probationEndDate,
    };
  }

  calculateMonthlyAccrualSnapshot(params: {
    periodStartDate: string;
    periodEndDate: string;
    asOfDate: string;
    dateOfJoining?: string | null;
    annualQuotaDays: number;
    monthlyAccrualEnabled: boolean;
    monthlyRateCap?: number | null;
  }): MonthlyAccrualSnapshot {
    const startYm = this.parseYearMonthIndex(params.periodStartDate);
    const endYm = this.parseYearMonthIndex(params.periodEndDate);
    const asOfYm = this.parseYearMonthIndex(params.asOfDate);

    if (startYm === null || endYm === null || endYm < startYm) {
      return {
        totalMonthsInPeriod: 12,
        eligibleMonthsInPeriod: 12,
        elapsedEligibleMonths: 12,
        proratedYearQuota: params.annualQuotaDays,
        accruedQuotaToDate: params.annualQuotaDays,
      };
    }

    const totalMonthsInPeriod = endYm - startYm + 1;
    const joinYm = this.parseEffectiveJoinYearMonthIndex(params.dateOfJoining);

    if (!params.monthlyAccrualEnabled) {
      const joinedAfterPeriod = joinYm !== null && joinYm > endYm;
      const quota = joinedAfterPeriod ? 0 : params.annualQuotaDays;
      return {
        totalMonthsInPeriod,
        eligibleMonthsInPeriod: joinedAfterPeriod ? 0 : totalMonthsInPeriod,
        elapsedEligibleMonths: joinedAfterPeriod ? 0 : totalMonthsInPeriod,
        proratedYearQuota: quota,
        accruedQuotaToDate: quota,
      };
    }

    if (joinYm !== null && joinYm > endYm) {
      return {
        totalMonthsInPeriod,
        eligibleMonthsInPeriod: 0,
        elapsedEligibleMonths: 0,
        proratedYearQuota: 0,
        accruedQuotaToDate: 0,
      };
    }

    const effectiveStartYm = joinYm !== null ? Math.max(startYm, joinYm) : startYm;
    const eligibleMonthsInPeriod = Math.max(0, endYm - effectiveStartYm + 1);
    const proratedYearQuota = this.roundHalfDay(
      (params.annualQuotaDays * eligibleMonthsInPeriod) / totalMonthsInPeriod,
    );

    const effectiveAsOfYm = asOfYm !== null ? Math.min(asOfYm, endYm) : endYm;
    const elapsedEligibleMonths =
      effectiveAsOfYm < effectiveStartYm
        ? 0
        : Math.min(eligibleMonthsInPeriod, effectiveAsOfYm - effectiveStartYm + 1);

    const baseMonthlyRate = params.annualQuotaDays / totalMonthsInPeriod;
    const effectiveMonthlyRate =
      params.monthlyRateCap !== null && params.monthlyRateCap !== undefined
        ? Math.min(baseMonthlyRate, Math.max(0, params.monthlyRateCap))
        : baseMonthlyRate;
    const accruedQuotaToDate = this.roundHalfDay(
      Math.min(proratedYearQuota, elapsedEligibleMonths * effectiveMonthlyRate),
    );

    return {
      totalMonthsInPeriod,
      eligibleMonthsInPeriod,
      elapsedEligibleMonths,
      proratedYearQuota,
      accruedQuotaToDate,
    };
  }

  async calculateWorkingDaysByMonth(
    startDateStr: string,
    endDateStr: string,
    dayType: LeaveDayType,
    policy: LeavePolicy,
  ): Promise<Map<string, number>> {
    const byMonth = new Map<string, number>();
    if (dayType !== LeaveDayType.FULL_DAY) {
      const breakdown = await this.calculateLeaveDays(startDateStr, endDateStr, dayType, policy);
      if (breakdown.totalDays > 0) {
        byMonth.set(startDateStr.trim().slice(0, 7), breakdown.totalDays);
      }
      return byMonth;
    }

    const start = this.parseDateOnlyUtc(startDateStr);
    const end = this.parseDateOnlyUtc(endDateStr);
    if (isNaN(start.getTime()) || isNaN(end.getTime()) || end < start) {
      return byMonth;
    }

    const holidays = policy.excludeHolidays
      ? await this.prisma.publicHoliday.findMany({
          where: { date: { gte: start, lte: end } },
        })
      : [];
    const holidaySet = new Set(holidays.map((h) => this.formatDateOnlyUtc(h.date)));

    const cursor = new Date(start.getTime());
    while (cursor <= end) {
      const dayOfWeek = cursor.getUTCDay();
      const isoDate = this.formatDateOnlyUtc(cursor);
      const isWeekend = dayOfWeek === 0 || dayOfWeek === 6;

      if (!(policy.excludeWeekends && isWeekend) && !(policy.excludeHolidays && holidaySet.has(isoDate))) {
        const ym = isoDate.slice(0, 7);
        byMonth.set(ym, Number(((byMonth.get(ym) ?? 0) + 1).toFixed(2)));
      }
      cursor.setUTCDate(cursor.getUTCDate() + 1);
    }

    return byMonth;
  }

  async calculateLeaveDays(
    startDateStr: string,
    endDateStr: string,
    dayType: LeaveDayType,
    policy: LeavePolicy,
  ): Promise<LeaveDaysBreakdown> {
    const start = this.parseDateOnlyUtc(startDateStr);
    const end = this.parseDateOnlyUtc(endDateStr);

    if (isNaN(start.getTime()) || isNaN(end.getTime())) {
      throw new AppException(ErrorCodes.VALIDATION_FAILED, 'Invalid leave date range', HttpStatus.BAD_REQUEST);
    }
    if (end < start) {
      throw new AppException(
        ErrorCodes.VALIDATION_FAILED,
        'endDate must be on or after startDate',
        HttpStatus.BAD_REQUEST,
      );
    }

    if (dayType !== LeaveDayType.FULL_DAY && start.getTime() !== end.getTime()) {
      throw new AppException(
        ErrorCodes.VALIDATION_FAILED,
        'Half-day leave can only be requested for a single day (startDate and endDate must match)',
        HttpStatus.BAD_REQUEST,
      );
    }

    const holidays = policy.excludeHolidays
      ? await this.prisma.publicHoliday.findMany({
          where: {
            date: {
              gte: start,
              lte: end,
            },
          },
        })
      : [];

    const holidayMap = new Map<string, string>();
    for (const h of holidays) {
      holidayMap.set(this.formatDateOnlyUtc(h.date), h.name);
    }

    let calendarDays = 0;
    let excludedWeekends = 0;
    let excludedHolidays = 0;
    const holidayNames: string[] = [];
    let workingDays = 0;

    const cursor = new Date(start.getTime());
    while (cursor <= end) {
      calendarDays += 1;
      const dayOfWeek = cursor.getUTCDay();
      const isoDate = this.formatDateOnlyUtc(cursor);
      const isWeekend = dayOfWeek === 0 || dayOfWeek === 6;
      const holidayName = holidayMap.get(isoDate);

      if (policy.excludeWeekends && isWeekend) {
        excludedWeekends += 1;
      } else if (policy.excludeHolidays && holidayName) {
        excludedHolidays += 1;
        holidayNames.push(`${holidayName} (${isoDate})`);
      } else {
        workingDays += 1;
      }

      cursor.setUTCDate(cursor.getUTCDate() + 1);
    }

    const totalDays =
      dayType !== LeaveDayType.FULL_DAY ? (workingDays > 0 ? 0.5 : 0) : workingDays;

    return {
      totalDays,
      calendarDays,
      excludedWeekends,
      excludedHolidays,
      holidayNames,
    };
  }
}

