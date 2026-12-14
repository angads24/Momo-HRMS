import { HttpStatus, Inject, Injectable, Logger, Optional } from '@nestjs/common';
import {
  AccrualFrequencyType,
  ApprovalStatus,
  LeaveDayType,
  LeaveEligibilityUnit,
  LeaveLedgerTransactionType,
  LeaveRoundingMode,
  PartialMonthProrationMode,
  Prisma,
} from '@prisma/client';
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
import {
  AdjustLeaveBalanceDto,
  ApplyLeaveDto,
  CancelLeaveDto,
  ReviewDecisionDto,
} from '../dto/leave.dto';
import { CompOffService } from './comp-off.service';
import { LeaveCalculationEngineService } from './leave-calculation-engine.service';
import { LeaveMonthlyAccrualService } from './leave-monthly-accrual.service';
import { LeavePolicyService, SYSTEM_LEAVE_TYPES } from './leave-policy.service';
import { LeaveSettlementService } from './leave-settlement.service';

@Injectable()
export class LeaveService {
  private readonly logger = new Logger(LeaveService.name);
  private readonly engine: LeaveCalculationEngineService;

  constructor(
    private readonly prisma: PrismaService,
    private readonly policyService: LeavePolicyService,
    private readonly compOffService: CompOffService,
    @Inject(EMPLOYEE_PROVIDER) private readonly employeeProvider: EmployeeProvider,
    private readonly notificationClient: NotificationClientService,
    @Optional() private readonly settlementService?: LeaveSettlementService,
    @Optional() engine?: LeaveCalculationEngineService,
    @Optional() private readonly accrualService?: LeaveMonthlyAccrualService,
  ) {
    this.engine = engine ?? new LeaveCalculationEngineService();
  }

  private async resolveEmployeeContext(rawEmployeeId: string): Promise<{
    canonicalId: string;
    candidateIds: string[];
    companyId: string;
    employmentStatus?: string;
    fullName?: string;
    email?: string;
    departmentName?: string;
    dateOfJoining?: string | null;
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
      departmentName: info?.departmentName,
      dateOfJoining: info?.dateOfJoining ?? null,
    };
  }

  private async resolveLeavePeriodContext(
    targetYear?: number,
    companyId = 'DEFAULT',
  ) {
    const normCompany = this.policyService.normalizeCompanyId(companyId);
    const fallbackToday = new Date().toISOString().split('T')[0];
    const currentCalendarYear = new Date().getUTCFullYear();

    if (!this.settlementService) {
      const yr = targetYear ?? currentCalendarYear;
      const periodStartDate = `${yr}-01-01`;
      const periodEndDate = `${yr}-12-31`;
      const asOfDate = yr < currentCalendarYear ? periodEndDate : fallbackToday;
      return {
        companyId: normCompany,
        leaveYear: yr,
        leaveYearKey: `${yr}_${periodStartDate}_${periodEndDate}`,
        leaveYearLabel: String(yr),
        periodStartDate,
        periodEndDate,
        asOfDate,
        monthlyAccrualEnabled: true,
        newJoinerProbationMonths: 6,
        newJoinerEligibilityUnit: LeaveEligibilityUnit.MONTHS,
        newJoinerMaxPerMonth: 1 as number | null,
        newJoinerAccrualFrequency: AccrualFrequencyType.MONTHLY,
        newJoinerJoiningMonthEligible: true,
        newJoinerPartialMonthMode: PartialMonthProrationMode.CUTOFF_DAY,
        newJoinerCutoffDay: 15,
        newJoinerCreditDay: 1,
        newJoinerRoundingMode: LeaveRoundingMode.HALF_DAY,
        oldEmployeeCreditMethod: AccrualFrequencyType.YEARLY,
        oldEmployeeMonthlyAllocation: null as number | null,
        oldEmployeeProrationMode: PartialMonthProrationMode.CUTOFF_DAY,
        oldEmployeeEffectiveDate: null as string | null,
      };
    }

    const config = await this.settlementService.getCompanyConfig(normCompany);
    const rules = {
      companyId: config.companyId,
      monthlyAccrualEnabled: config.monthlyAccrualEnabled ?? true,
      newJoinerProbationMonths: config.newJoinerProbationMonths ?? 6,
      newJoinerEligibilityUnit: config.newJoinerEligibilityUnit ?? LeaveEligibilityUnit.MONTHS,
      newJoinerMaxPerMonth: config.newJoinerMaxPerMonth ?? null,
      newJoinerAccrualFrequency: config.newJoinerAccrualFrequency ?? AccrualFrequencyType.MONTHLY,
      newJoinerJoiningMonthEligible: config.newJoinerJoiningMonthEligible ?? true,
      newJoinerPartialMonthMode: config.newJoinerPartialMonthMode ?? PartialMonthProrationMode.CUTOFF_DAY,
      newJoinerCutoffDay: config.newJoinerCutoffDay ?? 15,
      newJoinerCreditDay: config.newJoinerCreditDay ?? 1,
      newJoinerRoundingMode: config.newJoinerRoundingMode ?? LeaveRoundingMode.HALF_DAY,
      oldEmployeeCreditMethod: config.oldEmployeeCreditMethod ?? AccrualFrequencyType.YEARLY,
      oldEmployeeMonthlyAllocation: config.oldEmployeeMonthlyAllocation ?? null,
      oldEmployeeProrationMode: config.oldEmployeeProrationMode ?? PartialMonthProrationMode.CUTOFF_DAY,
      oldEmployeeEffectiveDate: config.oldEmployeeEffectiveDate ?? null,
    };
    const yr = targetYear ?? config.currentLeaveYear;
    if (yr === config.currentLeaveYear) {
      return {
        leaveYear: yr,
        leaveYearKey: config.currentLeaveYearKey || `${yr}_${config.leaveYearStartDate}_${config.leaveYearEndDate}`,
        leaveYearLabel: config.currentLeaveYearLabel || String(yr),
        periodStartDate: config.leaveYearStartDate,
        periodEndDate: config.leaveYearEndDate,
        asOfDate: config.todayInCompanyTimezone,
        ...rules,
      };
    }
    if (yr === config.nextLeaveYear) {
      return {
        leaveYear: yr,
        leaveYearKey: config.nextLeaveYearKey || `${yr}_${config.nextLeaveYearStartDate}_${config.nextLeaveYearEndDate}`,
        leaveYearLabel: config.nextLeaveYearLabel || String(yr),
        periodStartDate: config.nextLeaveYearStartDate,
        periodEndDate: config.nextLeaveYearEndDate,
        asOfDate: config.todayInCompanyTimezone,
        ...rules,
      };
    }

    const crossesYear =
      config.endMonth < config.startMonth ||
      (config.endMonth === config.startMonth && config.endDay < config.startDay);
    const endYear = crossesYear ? yr + 1 : yr;
    const clamp = (y: number, m: number, d: number) => {
      const maxD = new Date(Date.UTC(y, m, 0)).getUTCDate();
      return `${y}-${String(m).padStart(2, '0')}-${String(Math.min(d, maxD)).padStart(2, '0')}`;
    };
    const periodStartDate = clamp(yr, config.startMonth, config.startDay);
    const periodEndDate = clamp(endYear, config.endMonth, config.endDay);
    const asOfDate = yr < config.currentLeaveYear ? periodEndDate : config.todayInCompanyTimezone;
    const leaveYearLabel = yr === endYear ? String(yr) : `${yr}–${endYear}`;
    return {
      leaveYear: yr,
      leaveYearKey: `${yr}_${periodStartDate}_${periodEndDate}`,
      leaveYearLabel,
      periodStartDate,
      periodEndDate,
      asOfDate,
      ...rules,
    };
  }

  private async ensureBalanceRow(
    tx: Prisma.TransactionClient,
    companyId: string,
    employeeId: string,
    year: number,
    leaveYearKey: string,
    leaveType: string,
    defaultQuota: number,
  ) {
    return tx.leaveBalance.upsert({
      where: {
        companyId_employeeId_year_leaveType: {
          companyId,
          employeeId,
          year,
          leaveType,
        },
      },
      update: {},
      create: {
        companyId,
        employeeId,
        year,
        leaveYearKey,
        leaveType,
        openingBalance: 0,
        allocatedDays: defaultQuota,
        creditedDays: defaultQuota,
        usedDays: 0,
        pendingDays: 0,
      },
    });
  }

  private async appendLedgerEntry(
    tx: Prisma.TransactionClient,
    data: {
      companyId: string;
      employeeId: string;
      leaveType: string;
      leaveYearKey: string;
      leaveYear: number;
      periodMonth?: string | null;
      transactionType: LeaveLedgerTransactionType;
      days: number;
      balanceAfter?: number | null;
      policyVersionNumber?: number | null;
      classificationAtEvent?: string | null;
      idempotencyKey?: string | null;
      referenceId?: string | null;
      description?: string | null;
      createdByUserId?: string | null;
      metadata?: Record<string, any> | null;
    },
  ) {
    if (!tx.leaveLedgerTransaction) return;
    try {
      await tx.leaveLedgerTransaction.create({
        data: {
          companyId: data.companyId,
          employeeId: data.employeeId,
          leaveType: data.leaveType,
          leaveYearKey: data.leaveYearKey,
          leaveYear: data.leaveYear,
          periodMonth: data.periodMonth ?? null,
          transactionType: data.transactionType,
          days: data.days,
          balanceAfter: data.balanceAfter ?? null,
          policyVersionNumber: data.policyVersionNumber ?? null,
          classificationAtEvent: data.classificationAtEvent ?? null,
          idempotencyKey: data.idempotencyKey ?? null,
          referenceId: data.referenceId ?? null,
          description: data.description ?? null,
          createdByUserId: data.createdByUserId ?? null,
          metadata: data.metadata ? (data.metadata as unknown as Prisma.InputJsonValue) : Prisma.JsonNull,
        },
      });
    } catch (err: any) {
      if (err?.code !== 'P2002') throw err;
    }
  }

  async getBalances(employeeId: string, year?: number, companyId?: string) {
    const emp = await this.resolveEmployeeContext(employeeId);
    const resolvedCompanyId = companyId
      ? this.policyService.normalizeCompanyId(companyId)
      : emp.companyId;
    const periodCtx = await this.resolveLeavePeriodContext(year, resolvedCompanyId);
    const targetYear = periodCtx.leaveYear;
    const policies = await this.policyService.getPolicies(false, resolvedCompanyId);

    // Sync idempotent earned credits up to asOfDate when accrual service is active
    if (this.accrualService && this.settlementService) {
      const cfg = await this.settlementService.getCompanyConfig(resolvedCompanyId);
      if (targetYear === cfg.currentLeaveYear) {
        await this.accrualService.syncEmployeeAccrualForPeriod({
          companyId: resolvedCompanyId,
          config: cfg,
          employee: {
            employeeCode: emp.canonicalId,
            dateOfJoining: emp.dateOfJoining,
            employmentStatus: emp.employmentStatus,
          },
          policies,
          asOfDate: periodCtx.asOfDate,
        });
      }
    }

    const existingBalances = await this.prisma.leaveBalance.findMany({
      where: {
        companyId: resolvedCompanyId,
        employeeId: { in: emp.candidateIds },
        year: targetYear,
      },
    });

    const allYearRows = await this.prisma.leaveBalance.findMany({
      where: {
        companyId: resolvedCompanyId,
        employeeId: { in: emp.candidateIds },
      },
      select: { year: true, leaveYearKey: true },
    });
    const availableYears = Array.from(
      new Set([targetYear, ...allYearRows.map((r) => r.year)]),
    ).sort((a, b) => b - a);

    const compOffWallet = await this.compOffService.getAvailableCompOffSummary(
      emp.candidateIds,
      undefined,
      resolvedCompanyId,
    );

    const results = [];
    for (const policy of policies) {
      const eligCheck = this.engine.isEmployeeEligibleForPolicy(
        this.engine.toPolicySnapshot(policy),
        emp.employmentStatus,
      );
      if (policy.leaveType === SYSTEM_LEAVE_TYPES.COMP_OFF) {
        results.push({
          leaveType: policy.leaveType,
          displayName: policy.displayName,
          description: policy.description,
          year: targetYear,
          leaveYearKey: periodCtx.leaveYearKey,
          leaveYearLabel: periodCtx.leaveYearLabel,
          openingBalance: 0,
          allocatedDays: compOffWallet.totalEarned,
          creditedDays: compOffWallet.totalEarned,
          newlyAllocatedDays: compOffWallet.totalEarned,
          carriedForwardDays: 0,
          usedDays: compOffWallet.usedDays,
          pendingDays: compOffWallet.pendingLeaveDays,
          expiredDays: compOffWallet.expiredDays,
          adjustmentDays: 0,
          reversedDays: 0,
          closingBalance: compOffWallet.remainingCredits,
          availableDays: compOffWallet.availableDays,
          annualQuotaDays: null,
          allowHalfDay: policy.allowHalfDay,
          minAdvanceNoticeDays: policy.minAdvanceNoticeDays,
          maxConsecutiveDays: null,
          excludeWeekends: policy.excludeWeekends,
          excludeHolidays: policy.excludeHolidays,
          requiresDocument: policy.requiresDocument ?? false,
          allowNegativeBalance: false,
          isPaid: true,
          eligible: eligCheck.eligible,
          policyVersion: policy.currentVersion ?? 1,
        });
        continue;
      }

      const row = existingBalances.find((b) => b.leaveType === policy.leaveType);
      const isUnlimitedPolicy =
        policy.leaveType === SYSTEM_LEAVE_TYPES.UNPAID ||
        (policy.annualQuotaDays === null && row === undefined);
      const openingBalance = Number(row?.openingBalance ?? 0);
      const carriedForwardDays = Number(row?.carriedForwardDays ?? 0);
      const used = Number(row?.usedDays ?? 0);
      const pending = Number(row?.pendingDays ?? 0);
      const adjustmentDays = Number(row?.adjustmentDays ?? 0);
      const reversedDays = Number(row?.reversedDays ?? 0);
      const expiredDays = Number(row?.expiredDays ?? 0);

      const probationDuration =
        policy.newJoinerProbationMonths > 0
          ? policy.newJoinerProbationMonths
          : periodCtx.newJoinerProbationMonths;
      const tenureEval = this.engine.evaluateEligibility({
        dateOfJoining: emp.dateOfJoining,
        asOfDate: periodCtx.asOfDate,
        durationValue: probationDuration,
        unit: periodCtx.newJoinerEligibilityUnit,
        employmentStatus: emp.employmentStatus,
      });

      let allocated: number;
      let creditedDays: number;
      let newlyAllocatedDays: number;

      if (isUnlimitedPolicy) {
        allocated = Number(row?.allocatedDays ?? 0);
        creditedDays = Number(row?.creditedDays ?? 0);
        newlyAllocatedDays = 0;
      } else if (tenureEval.isFutureJoiner || tenureEval.isTerminated || !eligCheck.eligible) {
        creditedDays = 0;
        newlyAllocatedDays = 0;
        allocated = Number((openingBalance + carriedForwardDays).toFixed(2));
      } else {
        const hasAdminOverride =
          row !== undefined &&
          row.newlyAllocatedDays !== null &&
          row.newlyAllocatedDays !== undefined;
        const annualPolicyQuota = Number(policy.annualQuotaDays ?? row?.allocatedDays ?? 0);

        const versions = this.prisma.leavePolicyVersion
          ? await this.prisma.leavePolicyVersion.findMany({
              where: { companyId: resolvedCompanyId, leaveType: policy.leaveType },
              orderBy: { versionNumber: 'asc' },
            })
          : [];
        const companyEngineParams = {
          companyId: resolvedCompanyId,
          leaveYearStartDate: periodCtx.periodStartDate,
          leaveYearEndDate: periodCtx.periodEndDate,
          todayInCompanyTimezone: periodCtx.asOfDate,
          monthlyAccrualEnabled: periodCtx.monthlyAccrualEnabled,
          newJoinerProbationMonths: probationDuration,
          newJoinerEligibilityUnit: periodCtx.newJoinerEligibilityUnit,
          newJoinerMaxPerMonth: periodCtx.newJoinerMaxPerMonth,
          newJoinerAccrualFrequency: periodCtx.newJoinerAccrualFrequency,
          newJoinerJoiningMonthEligible: periodCtx.newJoinerJoiningMonthEligible,
          newJoinerPartialMonthMode: periodCtx.newJoinerPartialMonthMode,
          newJoinerCutoffDay: periodCtx.newJoinerCutoffDay,
          newJoinerCreditDay: periodCtx.newJoinerCreditDay,
          newJoinerRoundingMode: periodCtx.newJoinerRoundingMode,
          oldEmployeeCreditMethod: periodCtx.oldEmployeeCreditMethod,
          oldEmployeeMonthlyAllocation: periodCtx.oldEmployeeMonthlyAllocation,
          oldEmployeeProrationMode: periodCtx.oldEmployeeProrationMode,
          oldEmployeeEffectiveDate: periodCtx.oldEmployeeEffectiveDate,
        };

        if (hasAdminOverride) {
          allocated = Number(row!.allocatedDays);
          creditedDays = Number(row!.creditedDays ?? row!.newlyAllocatedDays ?? 0);
          newlyAllocatedDays = Number(row!.newlyAllocatedDays);
        } else {
          // Earned credits up to today/asOfDate (re-evaluated live so DOJ corrections take effect immediately)
          const calcToDate = this.engine.calculatePeriodCreditSchedule({
            company: companyEngineParams,
            livePolicy: policy,
            policyVersions: versions,
            dateOfJoining: emp.dateOfJoining,
            employmentStatus: emp.employmentStatus,
            asOfDate: periodCtx.asOfDate,
          });
          creditedDays = calcToDate.totalEarnedToDate;

          // Entire Financial Year entitlement (DOJ-to-FY-End) shown on employee UI cards
          const fullYearCalc = this.engine.calculatePeriodCreditSchedule({
            company: {
              ...companyEngineParams,
              todayInCompanyTimezone: periodCtx.periodEndDate,
            },
            livePolicy: policy,
            policyVersions: versions,
            dateOfJoining: emp.dateOfJoining,
            employmentStatus: emp.employmentStatus,
            asOfDate: periodCtx.periodEndDate,
          });
          newlyAllocatedDays = fullYearCalc.totalEarnedToDate;
          allocated = Number((openingBalance + carriedForwardDays + newlyAllocatedDays).toFixed(2));
        }

        if (annualPolicyQuota < 0) {
          allocated = 0;
        }
      }

      const closingBalance = isUnlimitedPolicy
        ? 0
        : Number((allocated + adjustmentDays + reversedDays - used - expiredDays).toFixed(2));
      const availableRaw = Number((closingBalance - pending).toFixed(2));
      const available = isUnlimitedPolicy
        ? null
        : policy.allowNegativeBalance
        ? availableRaw
        : Math.max(0, availableRaw);

      results.push({
        leaveType: policy.leaveType,
        displayName: policy.displayName,
        description: policy.description,
        year: targetYear,
        leaveYearKey: periodCtx.leaveYearKey,
        leaveYearLabel: periodCtx.leaveYearLabel,
        openingBalance,
        allocatedDays: allocated,
        creditedDays,
        newlyAllocatedDays,
        carriedForwardDays,
        usedDays: used,
        pendingDays: pending,
        expiredDays,
        adjustmentDays,
        reversedDays,
        closingBalance,
        availableDays: available,
        annualQuotaDays: policy.annualQuotaDays,
        classification: tenureEval.classification,
        eligibilityDate: tenureEval.eligibilityDate,
        allowHalfDay: policy.allowHalfDay,
        minAdvanceNoticeDays: policy.minAdvanceNoticeDays,
        minApplicationDays: policy.minApplicationDays ?? null,
        maxConsecutiveDays: policy.maxConsecutiveDays ?? null,
        excludeWeekends: policy.excludeWeekends,
        excludeHolidays: policy.excludeHolidays,
        requiresDocument: policy.requiresDocument ?? false,
        documentRequiredAfterDays: policy.documentRequiredAfterDays ?? null,
        allowNegativeBalance: policy.allowNegativeBalance ?? false,
        isPaid: policy.isPaid ?? true,
        eligible: eligCheck.eligible,
        ineligibleReason: eligCheck.reason ?? null,
        policyVersion: policy.currentVersion ?? 1,
      });
    }

    const overallElig = this.engine.evaluateEligibility({
      dateOfJoining: emp.dateOfJoining,
      asOfDate: periodCtx.asOfDate,
      durationValue: periodCtx.newJoinerProbationMonths,
      unit: periodCtx.newJoinerEligibilityUnit,
      employmentStatus: emp.employmentStatus,
    });

    return {
      employeeId: emp.canonicalId,
      companyId: resolvedCompanyId,
      year: targetYear,
      leaveYearKey: periodCtx.leaveYearKey,
      leaveYearLabel: periodCtx.leaveYearLabel,
      leaveYearStartDate: periodCtx.periodStartDate,
      leaveYearEndDate: periodCtx.periodEndDate,
      availableYears,
      classification: overallElig.classification,
      eligibilityDate: overallElig.eligibilityDate,
      dateOfJoining: emp.dateOfJoining ?? null,
      balances: results,
      compOffSummary: compOffWallet,
    };
  }

  async getYearlySummary(employeeId: string, year?: number, companyId?: string) {
    const emp = await this.resolveEmployeeContext(employeeId);
    const resolvedCompanyId = companyId
      ? this.policyService.normalizeCompanyId(companyId)
      : emp.companyId;
    const allBalances = await this.prisma.leaveBalance.findMany({
      where: {
        companyId: resolvedCompanyId,
        employeeId: { in: emp.candidateIds },
        ...(year ? { year } : {}),
      },
      orderBy: [{ year: 'desc' }, { leaveType: 'asc' }],
    });

    const years = Array.from(new Set(allBalances.map((b) => b.year))).sort((a, b) => b - a);
    const currentCtx = await this.resolveLeavePeriodContext(undefined, resolvedCompanyId);
    if (!year && !years.includes(currentCtx.leaveYear)) {
      years.unshift(currentCtx.leaveYear);
    }

    const summaries = [];
    for (const yr of years) {
      const dash = await this.getBalances(employeeId, yr, resolvedCompanyId);
      summaries.push({
        year: yr,
        leaveYearKey: dash.leaveYearKey,
        leaveYearLabel: dash.leaveYearLabel,
        leaveYearStartDate: dash.leaveYearStartDate,
        leaveYearEndDate: dash.leaveYearEndDate,
        classification: dash.classification,
        eligibilityDate: dash.eligibilityDate,
        items: dash.balances.map((b) => ({
          financialYear: dash.leaveYearLabel,
          leaveYearKey: dash.leaveYearKey,
          leaveType: b.leaveType,
          displayName: b.displayName,
          openingBalance: b.openingBalance,
          monthlyCredits: b.creditedDays,
          annualAllocation: b.annualQuotaDays,
          totalEarned: b.allocatedDays,
          usedLeaves: b.usedDays,
          pendingLeaves: b.pendingDays,
          carryForward: b.carriedForwardDays,
          expiredLeaves: b.expiredDays,
          adjustments: b.adjustmentDays,
          reversals: b.reversedDays,
          closingBalance: b.closingBalance,
          availableBalance: b.availableDays,
        })),
      });
    }

    return {
      employeeId: emp.canonicalId,
      companyId: resolvedCompanyId,
      availableYears: years,
      summaries,
    };
  }

  async getHistory(
    employeeId: string,
    filters?: {
      year?: number;
      leaveYearKey?: string;
      leaveType?: string;
      transactionType?: string;
      status?: string;
    },
    companyId?: string,
  ) {
    const emp = await this.resolveEmployeeContext(employeeId);
    const resolvedCompanyId = companyId
      ? this.policyService.normalizeCompanyId(companyId)
      : emp.companyId;
    const normLeaveType = filters?.leaveType
      ? this.policyService.normalizeLeaveTypeCode(filters.leaveType)
      : undefined;

    const ledgerWhere: Prisma.LeaveLedgerTransactionWhereInput = {
      companyId: resolvedCompanyId,
      employeeId: { in: emp.candidateIds },
      ...(filters?.year ? { leaveYear: filters.year } : {}),
      ...(filters?.leaveYearKey ? { leaveYearKey: filters.leaveYearKey } : {}),
      ...(normLeaveType ? { leaveType: normLeaveType } : {}),
      ...(filters?.transactionType
        ? { transactionType: filters.transactionType as LeaveLedgerTransactionType }
        : {}),
    };

    const [transactions, leaveRequests, compOffRequests] = await Promise.all([
      this.prisma.leaveLedgerTransaction
        ? this.prisma.leaveLedgerTransaction.findMany({
            where: ledgerWhere,
            orderBy: { createdAt: 'desc' },
            take: 250,
          })
        : Promise.resolve([]),
      this.prisma.leaveRequest.findMany({
        where: {
          companyId: resolvedCompanyId,
          employeeId: { in: emp.candidateIds },
          ...(normLeaveType ? { leaveType: normLeaveType } : {}),
          ...(filters?.status ? { status: filters.status as ApprovalStatus } : {}),
        },
        orderBy: { createdAt: 'desc' },
        take: 150,
      }),
      this.prisma.compOffGrantRequest.findMany({
        where: {
          companyId: resolvedCompanyId,
          employeeId: { in: emp.candidateIds },
          ...(filters?.status ? { status: filters.status as ApprovalStatus } : {}),
        },
        orderBy: { createdAt: 'desc' },
        take: 100,
      }),
    ]);

    return {
      employeeId: emp.canonicalId,
      companyId: resolvedCompanyId,
      transactions,
      leaveRequests,
      compOffRequests,
    };
  }

  async previewLeave(
    startDate: string,
    endDate: string,
    leaveType: string,
    dayType: LeaveDayType = LeaveDayType.FULL_DAY,
    companyId = 'DEFAULT',
  ) {
    const compId = this.policyService.normalizeCompanyId(companyId);
    const policy = await this.policyService.getPolicyByType(leaveType, compId);
    return this.policyService.calculateLeaveDays(startDate, endDate, dayType, policy);
  }

  async applyLeave(authEmployeeId: string, dto: ApplyLeaveDto) {
    const targetEmp = dto.employeeId || authEmployeeId;
    const emp = await this.resolveEmployeeContext(targetEmp);
    const compId = emp.companyId;
    const dayType = dto.dayType ?? LeaveDayType.FULL_DAY;

    if (String(emp.employmentStatus || 'ACTIVE').toUpperCase() === 'TERMINATED') {
      throw new AppException(
        ErrorCodes.FORBIDDEN,
        'Deactivated employees cannot apply for leave',
        HttpStatus.FORBIDDEN,
      );
    }

    const policy = await this.policyService.getPolicyByType(dto.leaveType, compId);
    if (!policy.isActive) {
      throw new AppException(
        ErrorCodes.VALIDATION_FAILED,
        `${policy.displayName} is currently disabled by policy`,
        HttpStatus.BAD_REQUEST,
      );
    }

    const catElig = this.engine.isEmployeeEligibleForPolicy(
      this.engine.toPolicySnapshot(policy),
      emp.employmentStatus,
    );
    if (!catElig.eligible) {
      throw new AppException(
        ErrorCodes.FORBIDDEN,
        catElig.reason || `You are not eligible for ${policy.displayName}`,
        HttpStatus.FORBIDDEN,
      );
    }

    if (dayType !== LeaveDayType.FULL_DAY && !policy.allowHalfDay) {
      throw new AppException(
        ErrorCodes.VALIDATION_FAILED,
        `Half-day leave is not allowed for ${policy.displayName}`,
        HttpStatus.BAD_REQUEST,
      );
    }

    const startUtc = this.policyService.parseDateOnlyUtc(dto.startDate);
    const endUtc = this.policyService.parseDateOnlyUtc(dto.endDate);

    if (emp.dateOfJoining && dto.startDate < emp.dateOfJoining.slice(0, 10)) {
      throw new AppException(
        ErrorCodes.VALIDATION_FAILED,
        `Leave start date (${dto.startDate}) cannot be earlier than your Date of Joining (${emp.dateOfJoining.slice(0, 10)})`,
        HttpStatus.BAD_REQUEST,
      );
    }

    if (policy.minAdvanceNoticeDays > 0) {
      const todayStr = new Date().toISOString().split('T')[0];
      const todayUtc = this.policyService.parseDateOnlyUtc(todayStr);
      const diffDays = Math.floor((startUtc.getTime() - todayUtc.getTime()) / (24 * 3600 * 1000));
      if (diffDays < policy.minAdvanceNoticeDays) {
        throw new AppException(
          ErrorCodes.VALIDATION_FAILED,
          `${policy.displayName} requires at least ${policy.minAdvanceNoticeDays} day(s) advance notice`,
          HttpStatus.BAD_REQUEST,
        );
      }
    }

    const breakdown = await this.policyService.calculateLeaveDays(
      dto.startDate,
      dto.endDate,
      dayType,
      policy,
    );

    if (breakdown.totalDays <= 0) {
      throw new AppException(
        ErrorCodes.VALIDATION_FAILED,
        'Selected date range contains 0 working days (all selected dates are weekends or public holidays)',
        HttpStatus.BAD_REQUEST,
      );
    }

    if (policy.minApplicationDays && breakdown.totalDays < policy.minApplicationDays) {
      throw new AppException(
        ErrorCodes.VALIDATION_FAILED,
        `${policy.displayName} requires at least ${policy.minApplicationDays} day(s) per request`,
        HttpStatus.BAD_REQUEST,
      );
    }
    if (policy.maxConsecutiveDays && breakdown.totalDays > policy.maxConsecutiveDays) {
      throw new AppException(
        ErrorCodes.VALIDATION_FAILED,
        `${policy.displayName} cannot exceed ${policy.maxConsecutiveDays} day(s) per request`,
        HttpStatus.BAD_REQUEST,
      );
    }
    if (policy.requiresDocument) {
      const afterDays = policy.documentRequiredAfterDays ?? 0;
      if (breakdown.totalDays > afterDays && !dto.attachmentUrl?.trim()) {
        throw new AppException(
          ErrorCodes.VALIDATION_FAILED,
          `Supporting document is required for ${policy.displayName} requests above ${afterDays} day(s)`,
          HttpStatus.BAD_REQUEST,
        );
      }
    }

    const leaveYear = this.settlementService
      ? await this.settlementService.resolveLeaveYearForDate(startUtc, compId)
      : startUtc.getUTCFullYear();
    const periodCtx = await this.resolveLeavePeriodContext(leaveYear, compId);

    const approvers = this.employeeProvider.getHierarchyApprovers
      ? await this.employeeProvider.getHierarchyApprovers(emp.canonicalId)
      : null;
    const requestedTargetEmail = (dto.targetHrEmail || dto.metadata?.hrEmail || '').trim().toLowerCase();
    const plan = resolveHierarchyRoutingPlan(approvers, requestedTargetEmail, dto.metadata?.requesterRole);
    const targetHrEmail = plan.primaryTargetEmail;
    const employeeName = dto.metadata?.employeeName || emp.fullName || emp.canonicalId;
    const employeeEmail = dto.metadata?.employeeEmail || emp.email || '';
    const departmentName = dto.metadata?.departmentName || emp.departmentName || '';

    // Check overlapping team/company leaves so HR sees context
    const overlappingPeersCount = await this.prisma.leaveRequest.count({
      where: {
        employeeId: { notIn: emp.candidateIds },
        status: ApprovalStatus.APPROVED,
        startDate: { lte: endUtc },
        endDate: { gte: startUtc },
      },
    });

    const normalizedLeaveType = policy.leaveType;
    const probationDuration =
      policy.newJoinerProbationMonths > 0
        ? policy.newJoinerProbationMonths
        : periodCtx.newJoinerProbationMonths;
    const tenureEval = this.engine.evaluateEligibility({
      dateOfJoining: emp.dateOfJoining,
      asOfDate: periodCtx.asOfDate,
      durationValue: probationDuration,
      unit: periodCtx.newJoinerEligibilityUnit,
      employmentStatus: emp.employmentStatus,
    });

    const created = await this.prisma.$transaction(async (tx) => {
      // Overlap check inside transaction to prevent concurrent overlapping applications
      const overlapping = await tx.leaveRequest.findMany({
        where: {
          companyId: compId,
          employeeId: { in: emp.candidateIds },
          status: { in: [ApprovalStatus.PENDING, ApprovalStatus.APPROVED] },
          startDate: { lte: endUtc },
          endDate: { gte: startUtc },
        },
      });
      const hasConflict = overlapping.some((existing) => {
        if (dayType === LeaveDayType.FULL_DAY || existing.dayType === LeaveDayType.FULL_DAY) {
          return true;
        }
        return existing.dayType === dayType;
      });
      if (hasConflict) {
        throw new AppException(
          ErrorCodes.CONFLICT,
          'You already have an active or pending leave request overlapping these dates',
          HttpStatus.CONFLICT,
        );
      }

      let balanceAfter = 0;

      if (normalizedLeaveType === SYSTEM_LEAVE_TYPES.COMP_OFF) {
        const wallet = await this.compOffService.getAvailableCompOffSummary(
          emp.candidateIds,
          tx,
          compId,
        );
        if (wallet.availableDays < breakdown.totalDays) {
          throw new AppException(
            ErrorCodes.VALIDATION_FAILED,
            `Insufficient Comp-Off balance. Available: ${wallet.availableDays} day(s), Requested: ${breakdown.totalDays} day(s)`,
            HttpStatus.UNPROCESSABLE_ENTITY,
          );
        }
        await this.ensureBalanceRow(
          tx,
          compId,
          emp.canonicalId,
          leaveYear,
          periodCtx.leaveYearKey,
          SYSTEM_LEAVE_TYPES.COMP_OFF,
          wallet.totalEarned,
        );
        const balUpd = await tx.leaveBalance.update({
          where: {
            companyId_employeeId_year_leaveType: {
              companyId: compId,
              employeeId: emp.canonicalId,
              year: leaveYear,
              leaveType: SYSTEM_LEAVE_TYPES.COMP_OFF,
            },
          },
          data: { pendingDays: { increment: breakdown.totalDays } },
        });
        balanceAfter = Number(
          (balUpd.allocatedDays - balUpd.usedDays - balUpd.pendingDays).toFixed(2),
        );
      } else if (normalizedLeaveType !== SYSTEM_LEAVE_TYPES.UNPAID && policy.annualQuotaDays !== null) {
        const versions = tx.leavePolicyVersion
          ? await tx.leavePolicyVersion.findMany({
              where: { companyId: compId, leaveType: normalizedLeaveType },
              orderBy: { versionNumber: 'asc' },
            })
          : [];
        const calc = this.engine.calculatePeriodCreditSchedule({
          company: {
            companyId: compId,
            leaveYearStartDate: periodCtx.periodStartDate,
            leaveYearEndDate: periodCtx.periodEndDate,
            todayInCompanyTimezone: periodCtx.asOfDate,
            monthlyAccrualEnabled: periodCtx.monthlyAccrualEnabled,
            newJoinerProbationMonths: probationDuration,
            newJoinerEligibilityUnit: periodCtx.newJoinerEligibilityUnit,
            newJoinerMaxPerMonth: periodCtx.newJoinerMaxPerMonth,
            newJoinerAccrualFrequency: periodCtx.newJoinerAccrualFrequency,
            newJoinerJoiningMonthEligible: periodCtx.newJoinerJoiningMonthEligible,
            newJoinerPartialMonthMode: periodCtx.newJoinerPartialMonthMode,
            newJoinerCutoffDay: periodCtx.newJoinerCutoffDay,
            newJoinerCreditDay: periodCtx.newJoinerCreditDay,
            newJoinerRoundingMode: periodCtx.newJoinerRoundingMode,
            oldEmployeeCreditMethod: periodCtx.oldEmployeeCreditMethod,
            oldEmployeeMonthlyAllocation: periodCtx.oldEmployeeMonthlyAllocation,
            oldEmployeeProrationMode: periodCtx.oldEmployeeProrationMode,
            oldEmployeeEffectiveDate: periodCtx.oldEmployeeEffectiveDate,
          },
          livePolicy: policy,
          policyVersions: versions,
          dateOfJoining: emp.dateOfJoining,
          employmentStatus: emp.employmentStatus,
          asOfDate: periodCtx.asOfDate,
        });

        const balance = await this.ensureBalanceRow(
          tx,
          compId,
          emp.canonicalId,
          leaveYear,
          periodCtx.leaveYearKey,
          normalizedLeaveType,
          calc.totalEarnedToDate,
        );
        const hasAdminOverride =
          balance.newlyAllocatedDays !== null && balance.newlyAllocatedDays !== undefined;
        // Backend strictly enforces earned/accrued quota up to today/asOfDate unless Admin manually set quota
        const effectiveAllocated = hasAdminOverride
          ? Number(balance.allocatedDays)
          : Number(((balance.openingBalance ?? 0) + (balance.carriedForwardDays ?? 0) + calc.totalEarnedToDate).toFixed(2));
        const closingPool = Number(
          (
            effectiveAllocated +
            Number(balance.adjustmentDays ?? 0) +
            Number(balance.reversedDays ?? 0) -
            Number(balance.usedDays) -
            Number(balance.expiredDays ?? 0)
          ).toFixed(2),
        );
        const available = Number((closingPool - Number(balance.pendingDays)).toFixed(2));

        if (available < breakdown.totalDays && !policy.allowNegativeBalance) {
          throw new AppException(
            ErrorCodes.VALIDATION_FAILED,
            `Insufficient ${policy.displayName} balance (${tenureEval.classification}). Available: ${Math.max(0, available)} day(s), Requested: ${breakdown.totalDays} day(s)`,
            HttpStatus.UNPROCESSABLE_ENTITY,
          );
        }

        const updatedBal = await tx.leaveBalance.update({
          where: { id: balance.id },
          data: {
            pendingDays: { increment: breakdown.totalDays },
            ...(!hasAdminOverride && effectiveAllocated !== balance.allocatedDays
              ? { allocatedDays: effectiveAllocated, creditedDays: calc.totalEarnedToDate }
              : {}),
          },
        });
        balanceAfter = Number(
          (
            updatedBal.allocatedDays +
            (updatedBal.adjustmentDays ?? 0) +
            (updatedBal.reversedDays ?? 0) -
            updatedBal.usedDays -
            (updatedBal.expiredDays ?? 0) -
            updatedBal.pendingDays
          ).toFixed(2),
        );
      } else {
        await this.ensureBalanceRow(
          tx,
          compId,
          emp.canonicalId,
          leaveYear,
          periodCtx.leaveYearKey,
          normalizedLeaveType,
          0,
        );
        await tx.leaveBalance.update({
          where: {
            companyId_employeeId_year_leaveType: {
              companyId: compId,
              employeeId: emp.canonicalId,
              year: leaveYear,
              leaveType: normalizedLeaveType,
            },
          },
          data: { pendingDays: { increment: breakdown.totalDays } },
        });
      }

      const count = await tx.leaveRequest.count();
      let cleanId = `LV-${String(count + 1).padStart(3, '0')}`;
      if (await tx.leaveRequest.findUnique({ where: { id: cleanId } })) {
        cleanId = `LV-${Date.now().toString().slice(-6)}`;
      }

      const reqCreated = await tx.leaveRequest.create({
        data: {
          id: cleanId,
          companyId: compId,
          employeeId: emp.canonicalId,
          leaveType: normalizedLeaveType,
          leaveYearKey: periodCtx.leaveYearKey,
          dayType,
          startDate: startUtc,
          endDate: endUtc,
          totalDays: breakdown.totalDays,
          reason: dto.reason.trim(),
          attachmentUrl: dto.attachmentUrl?.trim() || null,
          targetHrEmail,
          status: ApprovalStatus.PENDING,
          policyVersionUsed: policy.currentVersion ?? 1,
          metadata: {
            ...(dto.metadata || {}),
            companyId: compId,
            leaveYear,
            leaveYearKey: periodCtx.leaveYearKey,
            classification: tenureEval.classification,
            employeeName,
            employeeEmail,
            departmentName,
            requesterRole: plan.requesterRole,
            approverScope: plan.approverScope,
            targetManagerId: plan.managerId,
            targetManagerName: plan.managerName,
            targetManagerEmail: plan.managerEmail,
            targetHrEmails: plan.targetHrEmails,
            hrEmail: targetHrEmail,
            breakdown,
            overlappingPeersCount,
          } as unknown as Prisma.InputJsonValue,
        },
      });

      await this.appendLedgerEntry(tx, {
        companyId: compId,
        employeeId: emp.canonicalId,
        leaveType: normalizedLeaveType,
        leaveYearKey: periodCtx.leaveYearKey,
        leaveYear,
        periodMonth: dto.startDate.slice(0, 7),
        transactionType: LeaveLedgerTransactionType.LEAVE_APPLICATION,
        days: 0,
        balanceAfter,
        policyVersionNumber: policy.currentVersion ?? 1,
        classificationAtEvent: tenureEval.classification,
        idempotencyKey: `APPLY:${reqCreated.id}`,
        referenceId: reqCreated.id,
        description: `Applied for ${breakdown.totalDays} day(s) of ${policy.displayName} (${dto.startDate} to ${dto.endDate})`,
        createdByUserId: emp.canonicalId,
      });

      return reqCreated;
    });

    this.logger.log(
      `Created leave request ${created.id} for ${emp.canonicalId} (${dto.leaveType}, ${breakdown.totalDays}d: ${dto.startDate}..${dto.endDate}, scope=${plan.approverScope})`,
    );

    void dispatchHierarchyRequestNotifications(this.notificationClient, plan, {
      type: 'LEAVE_REQUESTED',
      title: `${policy.displayName} Request`,
      body: `${employeeName} requested ${breakdown.totalDays} day(s) of ${policy.displayName} (${dto.startDate} to ${dto.endDate}). Reason: ${dto.reason.trim()}`,
      metadata: {
        leaveRequestId: created.id,
        employeeId: emp.canonicalId,
        employeeName,
        employeeEmail,
        leaveType: dto.leaveType,
        dayType,
        startDate: dto.startDate,
        endDate: dto.endDate,
        totalDays: breakdown.totalDays,
        overlappingPeersCount,
        reason: dto.reason.trim(),
      },
    });

    return created;
  }

  async reviewLeave(
    id: string,
    reviewerUserId: string,
    dto: ReviewDecisionDto,
    reviewerAuth?: ReviewerAuthInfo,
  ) {
    const request = await this.prisma.leaveRequest.findUnique({ where: { id } });
    if (!request) {
      throw new AppException(ErrorCodes.NOT_FOUND, 'Leave request not found', HttpStatus.NOT_FOUND);
    }
    if (request.status !== ApprovalStatus.PENDING) {
      throw new AppException(
        ErrorCodes.INVALID_STATE_TRANSITION,
        `Leave request is already ${request.status}`,
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    }

    const emp = await this.resolveEmployeeContext(request.employeeId);
    assertCanReviewByHierarchy(request.employeeId, emp.candidateIds, request.metadata, reviewerAuth);
    const meta = (request.metadata as Record<string, any> | null) || {};
    const compId = this.policyService.normalizeCompanyId(request.companyId || meta.companyId || emp.companyId);
    const isApproved = dto.status === 'APPROVED';
    const reviewerName = dto.reviewerName?.trim() || dto.reviewerEmail?.trim() || 'HR Administrator';
    const metaYear = Number(meta.leaveYear);
    const leaveYear = Number.isFinite(metaYear) && metaYear > 0 ? metaYear : request.startDate.getUTCFullYear();
    const leaveYearKey = request.leaveYearKey || String(meta.leaveYearKey || leaveYear);
    const now = new Date();

    const updated = await this.prisma.$transaction(async (tx) => {
      // Atomic conditional transition guard so concurrent reviews cannot process twice
      if (tx.leaveRequest.updateMany) {
        const claimed = await tx.leaveRequest.updateMany({
          where: { id, status: ApprovalStatus.PENDING },
          data: {
            status: isApproved ? ApprovalStatus.APPROVED : ApprovalStatus.REJECTED,
            reviewedByUserId: reviewerUserId,
            reviewedByName: reviewerName,
            reviewedAt: now,
            reviewComment: dto.comment?.trim() || null,
          },
        });
        if (claimed.count === 0) {
          throw new AppException(
            ErrorCodes.INVALID_STATE_TRANSITION,
            'Leave request has already been reviewed',
            HttpStatus.CONFLICT,
          );
        }
      }

      let balanceAfter: number | null = null;
      const bal = await tx.leaveBalance.findUnique({
        where: {
          companyId_employeeId_year_leaveType: {
            companyId: compId,
            employeeId: request.employeeId,
            year: leaveYear,
            leaveType: request.leaveType,
          },
        },
      });

      if (isApproved) {
        if (request.leaveType === SYSTEM_LEAVE_TYPES.COMP_OFF) {
          await this.compOffService.deductCreditsFifo(emp.candidateIds, request.totalDays, tx);
        }
        if (bal) {
          const updBal = await tx.leaveBalance.update({
            where: { id: bal.id },
            data: {
              pendingDays: Math.max(0, Number((bal.pendingDays - request.totalDays).toFixed(2))),
              usedDays: Number((bal.usedDays + request.totalDays).toFixed(2)),
            },
          });
          balanceAfter = Number(
            (
              updBal.allocatedDays +
              (updBal.adjustmentDays ?? 0) +
              (updBal.reversedDays ?? 0) -
              updBal.usedDays -
              (updBal.expiredDays ?? 0) -
              updBal.pendingDays
            ).toFixed(2),
          );
        }
      } else if (bal) {
        const updBal = await tx.leaveBalance.update({
          where: { id: bal.id },
          data: {
            pendingDays: Math.max(0, Number((bal.pendingDays - request.totalDays).toFixed(2))),
          },
        });
        balanceAfter = Number(
          (
            updBal.allocatedDays +
            (updBal.adjustmentDays ?? 0) +
            (updBal.reversedDays ?? 0) -
            updBal.usedDays -
            (updBal.expiredDays ?? 0) -
            updBal.pendingDays
          ).toFixed(2),
        );
      }

      const updReq = await tx.leaveRequest.update({
        where: { id },
        data: {
          status: isApproved ? ApprovalStatus.APPROVED : ApprovalStatus.REJECTED,
          reviewedByUserId: reviewerUserId,
          reviewedByName: reviewerName,
          reviewedAt: now,
          reviewComment: dto.comment?.trim() || null,
        },
      });

      await this.appendLedgerEntry(tx, {
        companyId: compId,
        employeeId: request.employeeId,
        leaveType: request.leaveType,
        leaveYearKey,
        leaveYear,
        periodMonth: this.policyService.formatDateOnlyUtc(request.startDate).slice(0, 7),
        transactionType: isApproved
          ? LeaveLedgerTransactionType.APPROVED
          : LeaveLedgerTransactionType.REJECTED,
        days: isApproved ? -Number(request.totalDays) : 0,
        balanceAfter,
        policyVersionNumber: request.policyVersionUsed ?? null,
        classificationAtEvent: meta.classification ?? null,
        idempotencyKey: `REVIEW:${id}:${isApproved ? 'APPROVED' : 'REJECTED'}`,
        referenceId: id,
        description: isApproved
          ? `Approved ${request.totalDays}d ${request.leaveType} leave by ${reviewerName}`
          : `Rejected ${request.totalDays}d ${request.leaveType} leave by ${reviewerName}`,
        createdByUserId: reviewerUserId,
      });

      return updReq;
    });

    // If approved full-day leave covers today, immediately mark employee ON_LEAVE in employee-service
    if (isApproved && request.dayType === LeaveDayType.FULL_DAY) {
      const todayStr = new Date().toISOString().split('T')[0];
      const todayUtc = this.policyService.parseDateOnlyUtc(todayStr);
      if (request.startDate <= todayUtc && request.endDate >= todayUtc) {
        if (this.employeeProvider.setEmployeeLeaveStatus) {
          await this.employeeProvider.setEmployeeLeaveStatus(request.employeeId, 'ON_LEAVE');
        }
      }
    }

    const startStr = this.policyService.formatDateOnlyUtc(request.startDate);
    const endStr = this.policyService.formatDateOnlyUtc(request.endDate);

    void this.notificationClient.sendNotification({
      recipientId: request.employeeId,
      recipientType: 'EMPLOYEE',
      type: isApproved ? 'LEAVE_APPROVED' : 'LEAVE_REJECTED',
      title: isApproved ? 'Leave Request Approved' : 'Leave Request Rejected',
      body: isApproved
        ? `Your ${request.leaveType.replace(/_/g, ' ')} leave (${startStr} to ${endStr}, ${request.totalDays} day(s)) was approved by ${reviewerName}.`
        : `Your ${request.leaveType.replace(/_/g, ' ')} leave (${startStr} to ${endStr}) was rejected by ${reviewerName}.${dto.comment ? ` Note: ${dto.comment}` : ''}`,
      metadata: {
        leaveRequestId: request.id,
        employeeId: request.employeeId,
        employeeName: meta.employeeName || request.employeeId,
        leaveType: request.leaveType,
        startDate: startStr,
        endDate: endStr,
        totalDays: request.totalDays,
        status: updated.status,
        approvedByName: reviewerName,
        comment: dto.comment,
      },
    });

    return updated;
  }

  async cancelLeave(id: string, authEmployeeId: string, dto?: CancelLeaveDto) {
    const request = await this.prisma.leaveRequest.findUnique({ where: { id } });
    if (!request) {
      throw new AppException(ErrorCodes.NOT_FOUND, 'Leave request not found', HttpStatus.NOT_FOUND);
    }
    if (request.status !== ApprovalStatus.PENDING && request.status !== ApprovalStatus.APPROVED) {
      throw new AppException(
        ErrorCodes.INVALID_STATE_TRANSITION,
        'Only PENDING or APPROVED leave requests can be cancelled',
        HttpStatus.BAD_REQUEST,
      );
    }
    const emp = await this.resolveEmployeeContext(authEmployeeId);
    if (!emp.candidateIds.includes(request.employeeId)) {
      throw new AppException(ErrorCodes.FORBIDDEN, 'Cannot cancel another employee leave', HttpStatus.FORBIDDEN);
    }

    const cancelDays =
      dto?.cancelDays !== undefined ? Number(dto.cancelDays) : Number(request.totalDays);
    if (
      isNaN(cancelDays) ||
      cancelDays <= 0 ||
      cancelDays > Number(request.totalDays)
    ) {
      throw new AppException(
        ErrorCodes.VALIDATION_FAILED,
        `cancelDays must be between 0.5 and ${request.totalDays}`,
        HttpStatus.BAD_REQUEST,
      );
    }
    const isPartialCancel =
      request.status === ApprovalStatus.APPROVED && cancelDays < Number(request.totalDays);
    if (request.status === ApprovalStatus.PENDING && cancelDays < Number(request.totalDays)) {
      throw new AppException(
        ErrorCodes.VALIDATION_FAILED,
        'Pending leave requests must be cancelled in full',
        HttpStatus.BAD_REQUEST,
      );
    }

    const meta = (request.metadata as Record<string, any> | null) || {};
    const compId = this.policyService.normalizeCompanyId(request.companyId || meta.companyId || emp.companyId);
    const metaYear = Number(meta.leaveYear);
    const leaveYear = Number.isFinite(metaYear) && metaYear > 0 ? metaYear : request.startDate.getUTCFullYear();
    const leaveYearKey = request.leaveYearKey || String(meta.leaveYearKey || leaveYear);

    return this.prisma.$transaction(async (tx) => {
      if (tx.leaveRequest.updateMany && !isPartialCancel) {
        const claimed = await tx.leaveRequest.updateMany({
          where: { id, status: request.status },
          data: {
            status: ApprovalStatus.CANCELLED,
            cancellationRequestedAt: new Date(),
            cancellationReason: dto?.reason?.trim() || null,
          },
        });
        if (claimed.count === 0) {
          throw new AppException(
            ErrorCodes.INVALID_STATE_TRANSITION,
            'Leave request has already been cancelled',
            HttpStatus.CONFLICT,
          );
        }
      }

      const bal = await tx.leaveBalance.findUnique({
        where: {
          companyId_employeeId_year_leaveType: {
            companyId: compId,
            employeeId: request.employeeId,
            year: leaveYear,
            leaveType: request.leaveType,
          },
        },
      });

      let balanceAfter: number | null = null;
      if (request.status === ApprovalStatus.APPROVED) {
        if (request.leaveType === SYSTEM_LEAVE_TYPES.COMP_OFF) {
          await this.compOffService.restoreCreditsFifo(emp.candidateIds, cancelDays, tx);
        }
        if (bal) {
          const updBal = await tx.leaveBalance.update({
            where: { id: bal.id },
            data: {
              // Preserve gross approved deductions in usedDays and track cancellations via reversedDays
              // so Available = Opening + Credits + Reversals + Adjustments - Approved deductions - Expiries.
              reversedDays: Number(((bal.reversedDays ?? 0) + cancelDays).toFixed(2)),
            },
          });
          balanceAfter = Number(
            (
              updBal.allocatedDays +
              (updBal.adjustmentDays ?? 0) +
              (updBal.reversedDays ?? 0) -
              updBal.usedDays -
              (updBal.expiredDays ?? 0) -
              updBal.pendingDays
            ).toFixed(2),
          );
        }
      } else if (bal) {
        const updBal = await tx.leaveBalance.update({
          where: { id: bal.id },
          data: {
            pendingDays: Math.max(0, Number((bal.pendingDays - cancelDays).toFixed(2))),
          },
        });
        balanceAfter = Number(
          (
            updBal.allocatedDays +
            (updBal.adjustmentDays ?? 0) +
            (updBal.reversedDays ?? 0) -
            updBal.usedDays -
            (updBal.expiredDays ?? 0) -
            updBal.pendingDays
          ).toFixed(2),
        );
      }

      const remainingTotal = Number((Number(request.totalDays) - cancelDays).toFixed(2));
      const updatedReq = await tx.leaveRequest.update({
        where: { id },
        data: isPartialCancel
          ? {
              totalDays: remainingTotal,
              cancellationRequestedAt: new Date(),
              cancellationReason: dto?.reason?.trim() || `Partially cancelled (${cancelDays}d)`,
            }
          : {
              status: ApprovalStatus.CANCELLED,
              cancellationRequestedAt: new Date(),
              cancellationReason: dto?.reason?.trim() || null,
            },
      });

      await this.appendLedgerEntry(tx, {
        companyId: compId,
        employeeId: request.employeeId,
        leaveType: request.leaveType,
        leaveYearKey,
        leaveYear,
        periodMonth: this.policyService.formatDateOnlyUtc(request.startDate).slice(0, 7),
        transactionType:
          request.status === ApprovalStatus.APPROVED
            ? LeaveLedgerTransactionType.REVERSAL
            : LeaveLedgerTransactionType.CANCELLED,
        days: request.status === ApprovalStatus.APPROVED ? cancelDays : 0,
        balanceAfter,
        policyVersionNumber: request.policyVersionUsed ?? null,
        idempotencyKey: isPartialCancel ? null : `CANCEL:${id}:${request.status}`,
        referenceId: id,
        description: isPartialCancel
          ? `Partially cancelled ${cancelDays}d of approved ${request.leaveType} leave`
          : `Cancelled ${request.status.toLowerCase()} ${request.totalDays}d ${request.leaveType} leave`,
        createdByUserId: authEmployeeId,
      });

      return updatedReq;
    });
  }

  async getMyLeaves(employeeId: string) {
    const emp = await this.resolveEmployeeContext(employeeId);
    return this.prisma.leaveRequest.findMany({
      where: { employeeId: { in: emp.candidateIds } },
      orderBy: { createdAt: 'desc' },
    });
  }

  async listLeaves(status?: ApprovalStatus, employeeId?: string, hrEmail?: string, companyId?: string) {
    let empIds: string[] = [];
    if (employeeId) {
      const emp = await this.resolveEmployeeContext(employeeId);
      empIds = emp.candidateIds;
    }

    const list = await this.prisma.leaveRequest.findMany({
      where: {
        ...(companyId ? { companyId: this.policyService.normalizeCompanyId(companyId) } : {}),
        ...(status ? { status } : {}),
        ...(empIds.length > 0 ? { employeeId: { in: empIds } } : {}),
      },
      orderBy: { createdAt: 'desc' },
    });

    if (hrEmail) {
      return list.filter((item) => matchesApproverEmailFilter(item.targetHrEmail, item.metadata, hrEmail));
    }
    return list;
  }

  async getTodayApprovedLeaves(dateStr?: string) {
    const targetDateStr = dateStr || new Date().toISOString().split('T')[0];
    const targetUtc = this.policyService.parseDateOnlyUtc(targetDateStr);
    return this.prisma.leaveRequest.findMany({
      where: {
        status: ApprovalStatus.APPROVED,
        startDate: { lte: targetUtc },
        endDate: { gte: targetUtc },
      },
      orderBy: { startDate: 'asc' },
    });
  }

  async getApprovedLeaveForEmployeeOnDate(employeeId: string, date: Date) {
    const emp = await this.resolveEmployeeContext(employeeId);
    const dateStr = this.policyService.formatDateOnlyUtc(date);
    const dateUtc = this.policyService.parseDateOnlyUtc(dateStr);
    return this.prisma.leaveRequest.findFirst({
      where: {
        employeeId: { in: emp.candidateIds },
        status: ApprovalStatus.APPROVED,
        startDate: { lte: dateUtc },
        endDate: { gte: dateUtc },
      },
      orderBy: { dayType: 'asc' },
    });
  }

  async getTeamCalendar(startDateStr: string, endDateStr: string, companyId = 'DEFAULT') {
    const compId = this.policyService.normalizeCompanyId(companyId);
    const startUtc = this.policyService.parseDateOnlyUtc(startDateStr);
    const endUtc = this.policyService.parseDateOnlyUtc(endDateStr);
    const [leaves, holidays] = await Promise.all([
      this.prisma.leaveRequest.findMany({
        where: {
          companyId: compId,
          status: { in: [ApprovalStatus.APPROVED, ApprovalStatus.PENDING] },
          startDate: { lte: endUtc },
          endDate: { gte: startUtc },
        },
        orderBy: { startDate: 'asc' },
      }),
      this.prisma.publicHoliday.findMany({
        where: { companyId: compId, date: { gte: startUtc, lte: endUtc } },
        orderBy: { date: 'asc' },
      }),
    ]);

    return { leaves, holidays };
  }

  async adjustBalance(dto: AdjustLeaveBalanceDto, actorUserId?: string) {
    const normalizedLeaveType = this.policyService.normalizeLeaveTypeCode(dto.leaveType);
    const emp = await this.resolveEmployeeContext(dto.employeeId);
    const compId = dto.companyId
      ? this.policyService.normalizeCompanyId(dto.companyId)
      : emp.companyId;
    const periodCtx = await this.resolveLeavePeriodContext(dto.year, compId);

    return this.prisma.$transaction(async (tx) => {
      const existing = await tx.leaveBalance.findUnique({
        where: {
          companyId_employeeId_year_leaveType: {
            companyId: compId,
            employeeId: emp.canonicalId,
            year: dto.year,
            leaveType: normalizedLeaveType,
          },
        },
      });
      const prevAllocated = existing?.allocatedDays ?? 0;
      const delta = Number((dto.allocatedDays - prevAllocated).toFixed(2));
      const carriedForwardDays = Math.min(existing?.carriedForwardDays ?? 0, dto.allocatedDays);
      const newlyAllocatedDays = Math.max(0, dto.allocatedDays - carriedForwardDays);
      const nextAdj = Number(((existing?.adjustmentDays ?? 0) + delta).toFixed(2));

      const saved = await tx.leaveBalance.upsert({
        where: {
          companyId_employeeId_year_leaveType: {
            companyId: compId,
            employeeId: emp.canonicalId,
            year: dto.year,
            leaveType: normalizedLeaveType,
          },
        },
        update: {
          allocatedDays: dto.allocatedDays,
          carriedForwardDays,
          newlyAllocatedDays,
          adjustmentDays: nextAdj,
          leaveYearKey: periodCtx.leaveYearKey,
        },
        create: {
          companyId: compId,
          employeeId: emp.canonicalId,
          year: dto.year,
          leaveYearKey: periodCtx.leaveYearKey,
          leaveType: normalizedLeaveType,
          allocatedDays: dto.allocatedDays,
          newlyAllocatedDays: dto.allocatedDays,
          adjustmentDays: delta,
          carriedForwardDays: 0,
          usedDays: 0,
          pendingDays: 0,
        },
      });

      await this.appendLedgerEntry(tx, {
        companyId: compId,
        employeeId: emp.canonicalId,
        leaveType: normalizedLeaveType,
        leaveYearKey: periodCtx.leaveYearKey,
        leaveYear: dto.year,
        transactionType: LeaveLedgerTransactionType.ADMIN_ADJUSTMENT,
        days: delta,
        balanceAfter: Number(
          (saved.allocatedDays - saved.usedDays - saved.pendingDays).toFixed(2),
        ),
        description: dto.reason || `Admin adjusted quota from ${prevAllocated}d to ${dto.allocatedDays}d`,
        createdByUserId: actorUserId || 'ADMIN',
      });

      return saved;
    });
  }

  /**
   * Authorizes whether the caller can act on `requestedEmployeeId`.
   * Matches any identifier belonging to the caller (UUID, employeeCode, userId) so mobile
   * requests sending `employeeCode` succeed when the gateway forwards `userId`/`username`.
   */
  async resolveAuthorizedTargetEmployee(
    auth: { employeeId?: string; userId?: string; roles?: string[] },
    requestedEmployeeId?: string,
    forbiddenMessage = 'Employees can only view or manage their own leave records',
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

