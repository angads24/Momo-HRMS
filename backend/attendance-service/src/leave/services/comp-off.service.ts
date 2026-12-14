import { HttpStatus, Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { ApprovalStatus, LeaveLedgerTransactionType, Prisma } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { AppException } from '../../common/exceptions/app.exception';
import { ErrorCodes } from '../../common/constants/error-codes';
import {
  EMPLOYEE_PROVIDER,
  EmployeeProvider,
} from '../../employee/interfaces/employee-provider.interface';
import { NotificationClientService } from '../../notifications/notification-client.service';
import {
  assertCanReviewByHierarchy,
  dispatchHierarchyRequestNotifications,
  matchesApproverEmailFilter,
  resolveHierarchyRoutingPlan,
  ReviewerAuthInfo,
} from '../../notifications/hierarchy-routing.util';
import { RequestCompOffDto } from '../dto/comp-off.dto';
import { ReviewDecisionDto } from '../dto/leave.dto';
import { LeavePolicyService, SYSTEM_LEAVE_TYPES } from './leave-policy.service';
import { LeaveSettlementService } from './leave-settlement.service';

@Injectable()
export class CompOffService {
  private readonly logger = new Logger(CompOffService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly policyService: LeavePolicyService,
    @Inject(EMPLOYEE_PROVIDER) private readonly employeeProvider: EmployeeProvider,
    private readonly notificationClient: NotificationClientService,
    @Optional() private readonly settlementService?: LeaveSettlementService,
  ) {}

  private async resolveEmployeeContext(rawEmployeeId: string): Promise<{
    canonicalId: string;
    candidateIds: string[];
    companyId: string;
    employmentStatus?: string;
    fullName?: string;
    email?: string;
  }> {
    const candidateIds = this.employeeProvider.resolveEmployeeIdentifiers
      ? await this.employeeProvider.resolveEmployeeIdentifiers(rawEmployeeId)
      : [rawEmployeeId];
    const info = this.employeeProvider.getEmployeeContactInfo
      ? await this.employeeProvider.getEmployeeContactInfo(rawEmployeeId)
      : null;

    const canonicalId = info?.employeeCode || rawEmployeeId;
    const companyId = this.policyService.normalizeCompanyId(info?.companyId || 'DEFAULT');
    return {
      canonicalId,
      candidateIds: Array.from(new Set([canonicalId, rawEmployeeId, ...candidateIds].filter(Boolean))),
      companyId,
      employmentStatus: info?.employmentStatus,
      fullName: info?.fullName,
      email: info?.email,
    };
  }

  private async getCompanyCompOffRules(companyId: string) {
    if (!this.settlementService) {
      return {
        compOffEnabled: true,
        compOffMinHoursHalf: 4,
        compOffMinHoursFull: 8,
        compOffDefaultExpiryDays: null as number | null,
      };
    }
    const cfg = await this.settlementService.getCompanyConfig(companyId);
    return {
      compOffEnabled: cfg.compOffEnabled ?? true,
      compOffMinHoursHalf: cfg.compOffMinHoursHalf ?? 4,
      compOffMinHoursFull: cfg.compOffMinHoursFull ?? 8,
      compOffDefaultExpiryDays: cfg.compOffDefaultExpiryDays ?? null,
    };
  }

  async requestCompOff(authEmployeeId: string, dto: RequestCompOffDto) {
    const targetEmp = dto.employeeId || authEmployeeId;
    const emp = await this.resolveEmployeeContext(targetEmp);
    if (String(emp.employmentStatus || 'ACTIVE').toUpperCase() === 'TERMINATED') {
      throw new AppException(
        ErrorCodes.FORBIDDEN,
        'Deactivated employees cannot request Comp-Off grants',
        HttpStatus.FORBIDDEN,
      );
    }
    const coRules = await this.getCompanyCompOffRules(emp.companyId);
    if (!coRules.compOffEnabled) {
      throw new AppException(
        ErrorCodes.VALIDATION_FAILED,
        'Comp-Off earning is disabled for this company policy',
        HttpStatus.BAD_REQUEST,
      );
    }
    const workedDate = this.policyService.parseDateOnlyUtc(dto.workedDate);

    if (isNaN(workedDate.getTime())) {
      throw new AppException(ErrorCodes.VALIDATION_FAILED, 'Invalid workedDate', HttpStatus.BAD_REQUEST);
    }

    const todayStr = new Date().toISOString().split('T')[0];
    const todayUtc = this.policyService.parseDateOnlyUtc(todayStr);
    if (workedDate > todayUtc) {
      throw new AppException(
        ErrorCodes.VALIDATION_FAILED,
        'Comp-Off can only be requested for a date you have already worked (today or earlier)',
        HttpStatus.BAD_REQUEST,
      );
    }

    const existing = await this.prisma.compOffGrantRequest.findFirst({
      where: {
        companyId: emp.companyId,
        employeeId: { in: emp.candidateIds },
        workedDate,
        status: { in: [ApprovalStatus.PENDING, ApprovalStatus.APPROVED] },
      },
    });
    if (existing) {
      throw new AppException(
        ErrorCodes.CONFLICT,
        `A ${existing.status.toLowerCase()} Comp-Off request already exists for ${dto.workedDate}`,
        HttpStatus.CONFLICT,
      );
    }

    // Optionally link an AttendanceSession from that workedDate
    let linkedSessionId = dto.attendanceSessionId?.trim() || null;
    let workedHours = dto.workedHours ?? null;

    if (linkedSessionId) {
      const session = await this.prisma.attendanceSession.findUnique({
        where: { id: linkedSessionId },
      });
      if (session && workedHours === null) {
        workedHours = Number((session.totalWorkingSeconds / 3600).toFixed(2));
      }
    } else {
      const daySessions = await this.prisma.attendanceSession.findMany({
        where: {
          employeeId: { in: emp.candidateIds },
          attendanceDate: workedDate,
        },
        orderBy: { totalWorkingSeconds: 'desc' },
      });
      if (daySessions.length > 0) {
        linkedSessionId = daySessions[0].id;
        if (workedHours === null) {
          const totalSecs = daySessions.reduce((acc, s) => acc + (s.totalWorkingSeconds || 0), 0);
          workedHours = Number((totalSecs / 3600).toFixed(2));
        }
      }
    }

    const count = await this.prisma.compOffGrantRequest.count();
    let cleanId = `CO-${String(count + 1).padStart(3, '0')}`;
    if (await this.prisma.compOffGrantRequest.findUnique({ where: { id: cleanId } })) {
      cleanId = `CO-${Date.now().toString().slice(-6)}`;
    }

    const approvers = this.employeeProvider.getHierarchyApprovers
      ? await this.employeeProvider.getHierarchyApprovers(emp.canonicalId)
      : null;
    const requestedTargetEmail = (dto.targetHrEmail || dto.metadata?.hrEmail || '').trim().toLowerCase();
    const plan = resolveHierarchyRoutingPlan(approvers, requestedTargetEmail, dto.metadata?.requesterRole);
    const targetHrEmail = plan.primaryTargetEmail;
    const employeeName = dto.metadata?.employeeName || emp.fullName || emp.canonicalId;
    const employeeEmail = dto.metadata?.employeeEmail || emp.email || '';

    const created = await this.prisma.compOffGrantRequest.create({
      data: {
        id: cleanId,
        companyId: emp.companyId,
        employeeId: emp.canonicalId,
        workedDate,
        daysRequested: dto.daysRequested,
        workedHours,
        attendanceSessionId: linkedSessionId,
        reason: dto.reason.trim(),
        targetHrEmail,
        status: ApprovalStatus.PENDING,
        metadata: {
          ...(dto.metadata || {}),
          companyId: emp.companyId,
          employeeName,
          employeeEmail,
          requesterRole: plan.requesterRole,
          approverScope: plan.approverScope,
          targetManagerId: plan.managerId,
          targetManagerName: plan.managerName,
          targetManagerEmail: plan.managerEmail,
          targetHrEmails: plan.targetHrEmails,
          hrEmail: targetHrEmail,
        },
      },
    });

    this.logger.log(
      `Created Comp-Off grant request ${created.id} for ${emp.canonicalId} (${dto.daysRequested}d on ${dto.workedDate}, scope=${plan.approverScope})`,
    );

    void dispatchHierarchyRequestNotifications(this.notificationClient, plan, {
      type: 'COMP_OFF_REQUESTED',
      title: 'Comp-Off Grant Request',
      body: `${employeeName} requested ${dto.daysRequested} day(s) Comp-Off for working on ${dto.workedDate}. Reason: ${dto.reason.trim()}`,
      metadata: {
        compOffRequestId: created.id,
        employeeId: emp.canonicalId,
        employeeName,
        employeeEmail,
        workedDate: dto.workedDate,
        daysRequested: dto.daysRequested,
        workedHours,
        attendanceSessionId: linkedSessionId,
        reason: dto.reason.trim(),
      },
    });

    return created;
  }

  async reviewCompOff(
    id: string,
    reviewerUserId: string,
    dto: ReviewDecisionDto,
    reviewerAuth?: ReviewerAuthInfo,
  ) {
    const request = await this.prisma.compOffGrantRequest.findUnique({
      where: { id },
    });
    if (!request) {
      throw new AppException(ErrorCodes.NOT_FOUND, 'Comp-Off grant request not found', HttpStatus.NOT_FOUND);
    }
    if (request.status !== ApprovalStatus.PENDING) {
      throw new AppException(
        ErrorCodes.INVALID_STATE_TRANSITION,
        `Comp-Off request is already ${request.status}`,
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    }

    const emp = await this.resolveEmployeeContext(request.employeeId);
    assertCanReviewByHierarchy(request.employeeId, emp.candidateIds, request.metadata, reviewerAuth);

    const compId = this.policyService.normalizeCompanyId(request.companyId || emp.companyId);
    const policy = await this.policyService.getPolicyByType(SYSTEM_LEAVE_TYPES.COMP_OFF, compId);
    const coRules = await this.getCompanyCompOffRules(compId);
    const isApproved = dto.status === 'APPROVED';
    const reviewerName = dto.reviewerName?.trim() || dto.reviewerEmail?.trim() || 'HR Administrator';
    const now = new Date();

    const updated = await this.prisma.$transaction(async (tx) => {
      if (tx.compOffGrantRequest.updateMany) {
        const claim = await tx.compOffGrantRequest.updateMany({
          where: { id, status: ApprovalStatus.PENDING },
          data: {
            status: isApproved ? ApprovalStatus.APPROVED : ApprovalStatus.REJECTED,
            reviewedByUserId: reviewerUserId,
            reviewedByName: reviewerName,
            reviewedAt: now,
            reviewComment: dto.comment?.trim() || null,
          },
        });
        if (claim.count === 0) {
          throw new AppException(
            ErrorCodes.INVALID_STATE_TRANSITION,
            'Comp-Off request was already processed concurrently',
            HttpStatus.CONFLICT,
          );
        }
      }
      const updatedReq = await tx.compOffGrantRequest.update({
        where: { id },
        data: {
          status: isApproved ? ApprovalStatus.APPROVED : ApprovalStatus.REJECTED,
          reviewedByUserId: reviewerUserId,
          reviewedByName: reviewerName,
          reviewedAt: now,
          reviewComment: dto.comment?.trim() || null,
        },
      });

      if (isApproved) {
        const expiryDays = policy.compOffExpiryDays ?? coRules.compOffDefaultExpiryDays;
        let expiresAt: Date | null = null;
        if (expiryDays && expiryDays > 0) {
          expiresAt = new Date(request.workedDate.getTime());
          expiresAt.setUTCDate(expiresAt.getUTCDate() + expiryDays);
        }

        await tx.compOffCredit.create({
          data: {
            companyId: compId,
            employeeId: request.employeeId,
            grantRequestId: request.id,
            grantedDays: request.daysRequested,
            usedDays: 0,
            expiredDays: 0,
            remainingDays: request.daysRequested,
            earnedDate: request.workedDate,
            expiresAt,
            isExpired: false,
          },
        });

        const year = this.settlementService
          ? await this.settlementService.resolveLeaveYearForDate(request.workedDate, compId)
          : request.workedDate.getUTCFullYear();
        const bal = await tx.leaveBalance.upsert({
          where: {
            companyId_employeeId_year_leaveType: {
              companyId: compId,
              employeeId: request.employeeId,
              year,
              leaveType: SYSTEM_LEAVE_TYPES.COMP_OFF,
            },
          },
          update: {
            allocatedDays: { increment: request.daysRequested },
            creditedDays: { increment: request.daysRequested },
          },
          create: {
            companyId: compId,
            employeeId: request.employeeId,
            year,
            leaveYearKey: String(year),
            leaveType: SYSTEM_LEAVE_TYPES.COMP_OFF,
            allocatedDays: request.daysRequested,
            creditedDays: request.daysRequested,
            usedDays: 0,
            pendingDays: 0,
          },
        });

        if (tx.leaveLedgerTransaction) {
          const workedDateIso = this.policyService.formatDateOnlyUtc(request.workedDate);
          await tx.leaveLedgerTransaction.create({
            data: {
              companyId: compId,
              employeeId: request.employeeId,
              leaveType: SYSTEM_LEAVE_TYPES.COMP_OFF,
              leaveYearKey: String(year),
              leaveYear: year,
              periodMonth: workedDateIso.slice(0, 7),
              transactionType: LeaveLedgerTransactionType.MONTHLY_CREDIT,
              days: request.daysRequested,
              balanceAfter: Number((bal.allocatedDays - bal.usedDays - (bal.expiredDays ?? 0)).toFixed(2)),
              idempotencyKey: `COMPOFF_EARN:${request.id}`,
              referenceId: request.id,
              description: `Comp-Off earned (+${request.daysRequested}d) for work on ${workedDateIso}`,
              createdByUserId: reviewerUserId,
            },
          }).catch((e: any) => {
            if (e?.code !== 'P2002') throw e;
          });
        }
      }

      return updatedReq;
    });

    const meta = (request.metadata as Record<string, any>) || {};
    const workedDateStr = this.policyService.formatDateOnlyUtc(request.workedDate);

    void this.notificationClient.sendNotification({
      recipientId: request.employeeId,
      recipientType: 'EMPLOYEE',
      type: isApproved ? 'COMP_OFF_APPROVED' : 'COMP_OFF_REJECTED',
      title: isApproved ? 'Comp-Off Grant Approved' : 'Comp-Off Grant Rejected',
      body: isApproved
        ? `Your Comp-Off request for ${workedDateStr} (+${request.daysRequested} day) was approved by ${reviewerName}.`
        : `Your Comp-Off request for ${workedDateStr} was rejected by ${reviewerName}.${dto.comment ? ` Note: ${dto.comment}` : ''}`,
      metadata: {
        compOffRequestId: request.id,
        employeeId: request.employeeId,
        employeeName: meta.employeeName || request.employeeId,
        workedDate: workedDateStr,
        daysRequested: request.daysRequested,
        status: updated.status,
        approvedByName: reviewerName,
        comment: dto.comment,
      },
    });

    return updated;
  }

  async cancelCompOff(id: string, authEmployeeId: string) {
    const request = await this.prisma.compOffGrantRequest.findUnique({ where: { id } });
    if (!request) {
      throw new AppException(ErrorCodes.NOT_FOUND, 'Comp-Off request not found', HttpStatus.NOT_FOUND);
    }
    if (request.status !== ApprovalStatus.PENDING) {
      throw new AppException(
        ErrorCodes.INVALID_STATE_TRANSITION,
        'Only PENDING Comp-Off requests can be cancelled',
        HttpStatus.BAD_REQUEST,
      );
    }
    const emp = await this.resolveEmployeeContext(authEmployeeId);
    if (!emp.candidateIds.includes(request.employeeId)) {
      throw new AppException(ErrorCodes.FORBIDDEN, 'Cannot cancel another employee request', HttpStatus.FORBIDDEN);
    }

    return this.prisma.compOffGrantRequest.update({
      where: { id },
      data: { status: ApprovalStatus.CANCELLED },
    });
  }

  async getMyCompOffs(employeeId: string) {
    const emp = await this.resolveEmployeeContext(employeeId);
    const [requests, credits, wallet] = await Promise.all([
      this.prisma.compOffGrantRequest.findMany({
        where: { employeeId: { in: emp.candidateIds } },
        include: { credit: true },
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.compOffCredit.findMany({
        where: { employeeId: { in: emp.candidateIds } },
        orderBy: { earnedDate: 'desc' },
      }),
      this.getAvailableCompOffSummary(emp.candidateIds),
    ]);

    return {
      summary: wallet,
      requests,
      credits,
    };
  }

  async listCompOffs(status?: ApprovalStatus, employeeId?: string, hrEmail?: string) {
    let empIds: string[] = [];
    if (employeeId) {
      const emp = await this.resolveEmployeeContext(employeeId);
      empIds = emp.candidateIds;
    }

    const list = await this.prisma.compOffGrantRequest.findMany({
      where: {
        ...(status ? { status } : {}),
        ...(empIds.length > 0 ? { employeeId: { in: empIds } } : {}),
      },
      include: { credit: true },
      orderBy: { createdAt: 'desc' },
    });

    if (hrEmail) {
      return list.filter((item) => matchesApproverEmailFilter(item.targetHrEmail, item.metadata, hrEmail));
    }
    return list;
  }

  async getAvailableCompOffSummary(
    candidateIds: string[],
    tx?: Prisma.TransactionClient,
    companyId = 'DEFAULT',
  ): Promise<{
    totalEarned: number;
    usedDays: number;
    expiredDays: number;
    remainingCredits: number;
    pendingLeaveDays: number;
    availableDays: number;
  }> {
    const db = tx ?? this.prisma;
    const compId = this.policyService.normalizeCompanyId(companyId);
    const todayStr = new Date().toISOString().split('T')[0];
    const todayUtc = this.policyService.parseDateOnlyUtc(todayStr);

    const allCredits = await db.compOffCredit.findMany({
      where: {
        employeeId: { in: candidateIds },
      },
    });

    const activeCredits = allCredits.filter(
      (c) =>
        (!c.companyId || c.companyId === compId) &&
        !c.isExpired &&
        (!c.expiresAt || c.expiresAt >= todayUtc),
    );
    const expiredList = allCredits.filter(
      (c) =>
        (!c.companyId || c.companyId === compId) &&
        (Boolean(c.isExpired) || (c.expiresAt !== null && c.expiresAt < todayUtc)),
    );

    const totalEarned = allCredits
      .filter((c) => !c.companyId || c.companyId === compId)
      .reduce((sum, c) => sum + Number(c.grantedDays || 0), 0);
    const remainingCredits = activeCredits.reduce((sum, c) => sum + Number(c.remainingDays || 0), 0);
    const usedDays = allCredits
      .filter((c) => !c.companyId || c.companyId === compId)
      .reduce(
        (sum, c) =>
          sum +
          Number(
            c.usedDays !== undefined && c.usedDays !== null && Number(c.usedDays) > 0
              ? c.usedDays
              : Math.max(0, Number(c.grantedDays || 0) - Number(c.remainingDays || 0) - Number(c.expiredDays || 0)),
          ),
        0,
      );
    const expiredDays = expiredList.reduce(
      (sum, c) =>
        sum + Number(c.expiredDays !== undefined && Number(c.expiredDays) > 0 ? c.expiredDays : c.remainingDays || 0),
      0,
    );

    const pendingLeaves = await db.leaveRequest.findMany({
      where: {
        employeeId: { in: candidateIds },
        leaveType: SYSTEM_LEAVE_TYPES.COMP_OFF,
        status: ApprovalStatus.PENDING,
      },
      select: { totalDays: true },
    });

    const pendingLeaveDays = pendingLeaves.reduce((sum, l) => sum + Number(l.totalDays || 0), 0);
    const availableDays = Math.max(0, Number((remainingCredits - pendingLeaveDays).toFixed(2)));

    return {
      totalEarned: Number(totalEarned.toFixed(2)),
      usedDays: Number(usedDays.toFixed(2)),
      expiredDays: Number(expiredDays.toFixed(2)),
      remainingCredits: Number(remainingCredits.toFixed(2)),
      pendingLeaveDays: Number(pendingLeaveDays.toFixed(2)),
      availableDays,
    };
  }

  async deductCreditsFifo(
    candidateIds: string[],
    daysToDeduct: number,
    tx: Prisma.TransactionClient,
  ): Promise<void> {
    const todayStr = new Date().toISOString().split('T')[0];
    const todayUtc = this.policyService.parseDateOnlyUtc(todayStr);

    const credits = await tx.compOffCredit.findMany({
      where: {
        employeeId: { in: candidateIds },
        isExpired: false,
        remainingDays: { gt: 0 },
        OR: [{ expiresAt: null }, { expiresAt: { gte: todayUtc } }],
      },
      orderBy: [{ expiresAt: 'asc' }, { earnedDate: 'asc' }],
    });

    let remainingToDeduct = daysToDeduct;
    for (const credit of credits) {
      if (remainingToDeduct <= 0) break;
      const take = Math.min(Number(credit.remainingDays), remainingToDeduct);
      await tx.compOffCredit.update({
        where: { id: credit.id },
        data: {
          usedDays: Number((Number(credit.usedDays || 0) + take).toFixed(2)),
          remainingDays: Number((Number(credit.remainingDays) - take).toFixed(2)),
        },
      });
      remainingToDeduct = Number((remainingToDeduct - take).toFixed(2));
    }

    if (remainingToDeduct > 0.001) {
      throw new AppException(
        ErrorCodes.CONFLICT,
        'Insufficient available Comp-Off credits to approve this leave request',
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    }
  }

  async restoreCreditsFifo(
    candidateIds: string[],
    daysToRestore: number,
    tx: Prisma.TransactionClient,
  ): Promise<void> {
    const todayStr = new Date().toISOString().split('T')[0];
    const todayUtc = this.policyService.parseDateOnlyUtc(todayStr);

    const credits = await tx.compOffCredit.findMany({
      where: {
        employeeId: { in: candidateIds },
        isExpired: false,
        OR: [{ expiresAt: null }, { expiresAt: { gte: todayUtc } }],
      },
      orderBy: [{ expiresAt: 'desc' }, { earnedDate: 'desc' }],
    });

    let left = daysToRestore;
    for (const credit of credits) {
      if (left <= 0) break;
      const maxRestorable = Math.max(
        0,
        Number((Number(credit.grantedDays) - Number(credit.remainingDays) - Number(credit.expiredDays || 0)).toFixed(2)),
      );
      if (maxRestorable <= 0) continue;
      const give = Math.min(maxRestorable, left);
      await tx.compOffCredit.update({
        where: { id: credit.id },
        data: {
          usedDays: Math.max(0, Number((Number(credit.usedDays || 0) - give).toFixed(2))),
          remainingDays: Number((Number(credit.remainingDays) + give).toFixed(2)),
        },
      });
      left = Number((left - give).toFixed(2));
    }
  }

  /**
   * Finds attendance sessions over the last 45 days on weekends or public holidays
   * where the employee worked >= configured threshold and hasn't claimed Comp-Off yet.
   */
  async getEligibleDates(employeeId: string) {
    const emp = await this.resolveEmployeeContext(employeeId);
    const coRules = await this.getCompanyCompOffRules(emp.companyId);
    if (!coRules.compOffEnabled) {
      return [];
    }
    const minSeconds = Math.round(coRules.compOffMinHoursHalf * 3600);
    const todayStr = new Date().toISOString().split('T')[0];
    const endUtc = this.policyService.parseDateOnlyUtc(todayStr);
    const startUtc = new Date(endUtc.getTime());
    startUtc.setUTCDate(startUtc.getUTCDate() - 45);

    const [sessions, holidays, existingGrants] = await Promise.all([
      this.prisma.attendanceSession.findMany({
        where: {
          employeeId: { in: emp.candidateIds },
          attendanceDate: { gte: startUtc, lte: endUtc },
          totalWorkingSeconds: { gte: minSeconds },
        },
        orderBy: { attendanceDate: 'desc' },
      }),
      this.prisma.publicHoliday.findMany({
        where: { companyId: emp.companyId, date: { gte: startUtc, lte: endUtc } },
      }),
      this.prisma.compOffGrantRequest.findMany({
        where: {
          employeeId: { in: emp.candidateIds },
          workedDate: { gte: startUtc, lte: endUtc },
          status: { in: [ApprovalStatus.PENDING, ApprovalStatus.APPROVED] },
        },
      }),
    ]);

    const holidaySet = new Map(
      holidays.map((h) => [this.policyService.formatDateOnlyUtc(h.date), h.name]),
    );
    const claimedSet = new Set(
      existingGrants.map((g) => this.policyService.formatDateOnlyUtc(g.workedDate)),
    );

    const byDate = new Map<string, { sessionId: string; totalSeconds: number }>();
    for (const s of sessions) {
      const dateStr = this.policyService.formatDateOnlyUtc(s.attendanceDate);
      const prev = byDate.get(dateStr);
      if (!prev) {
        byDate.set(dateStr, { sessionId: s.id, totalSeconds: s.totalWorkingSeconds });
      } else {
        prev.totalSeconds += s.totalWorkingSeconds;
      }
    }

    const suggestions: Array<{
      workedDate: string;
      attendanceSessionId: string;
      workedHours: number;
      suggestedDays: 0.5 | 1;
      dayLabel: string;
    }> = [];

    for (const [dateStr, info] of byDate.entries()) {
      if (claimedSet.has(dateStr)) continue;
      const d = this.policyService.parseDateOnlyUtc(dateStr);
      const dayOfWeek = d.getUTCDay();
      const holidayName = holidaySet.get(dateStr);
      const isWeekend = dayOfWeek === 0 || dayOfWeek === 6;

      if (!isWeekend && !holidayName) continue;

      const workedHours = Number((info.totalSeconds / 3600).toFixed(2));
      const suggestedDays: 0.5 | 1 =
        workedHours >= coRules.compOffMinHoursFull ? 1 : 0.5;
      suggestions.push({
        workedDate: dateStr,
        attendanceSessionId: info.sessionId,
        workedHours,
        suggestedDays,
        dayLabel: holidayName
          ? `Holiday (${holidayName})`
          : dayOfWeek === 0
          ? 'Sunday Shift'
          : 'Saturday Shift',
      });
    }

    return suggestions;
  }

  async resolveAuthorizedTargetEmployee(
    auth: { employeeId?: string; userId?: string; roles?: string[] },
    requestedEmployeeId?: string,
    forbiddenMessage = 'Employees can only view or request their own Comp-Off records',
  ): Promise<string> {
    const fallback = auth?.employeeId || auth?.userId || '';
    const trimmed = requestedEmployeeId?.trim();
    if (!trimmed || trimmed === auth?.employeeId || trimmed === auth?.userId) {
      return trimmed || fallback;
    }
    const roles = (auth?.roles ?? []).map((r) => String(r).toUpperCase());
    if (roles.some((r) => ['ADMIN', 'SUPER_ADMIN', 'HR', 'HR_ADMIN', 'MANAGER'].includes(r))) {
      return trimmed;
    }
    const ownIds = new Set<string>();
    for (const seed of [auth?.employeeId, auth?.userId]) {
      if (!seed) continue;
      ownIds.add(seed);
      const ctx = await this.resolveEmployeeContext(seed);
      for (const cid of ctx.candidateIds) ownIds.add(cid);
    }
    if (ownIds.has(trimmed)) {
      return trimmed;
    }
    throw new AppException(ErrorCodes.FORBIDDEN, forbiddenMessage, HttpStatus.FORBIDDEN);
  }
}

