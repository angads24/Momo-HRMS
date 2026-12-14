import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import {
  LeaveLedgerTransactionType,
  LeavePolicy,
  LeavePolicyVersion,
  Prisma,
  YearEndRunStatus,
} from '@prisma/client';
import { PrismaService } from '../../database/prisma.service';
import {
  EMPLOYEE_PROVIDER,
  EmployeeProvider,
  EmployeeSettlementSummary,
} from '../../employee/interfaces/employee-provider.interface';
import {
  CompanyRuleParameters,
  LeaveCalculationEngineService,
} from './leave-calculation-engine.service';
import { LeavePolicyService, SYSTEM_LEAVE_TYPES } from './leave-policy.service';
import { EnrichedLeaveYearConfig, LeaveSettlementService } from './leave-settlement.service';

@Injectable()
export class LeaveMonthlyAccrualService {
  private readonly logger = new Logger(LeaveMonthlyAccrualService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly policyService: LeavePolicyService,
    private readonly engine: LeaveCalculationEngineService,
    @Inject(EMPLOYEE_PROVIDER) private readonly employeeProvider: EmployeeProvider,
    @Optional() private readonly settlementService?: LeaveSettlementService,
  ) {}

  toCompanyRuleParameters(cfg: EnrichedLeaveYearConfig): CompanyRuleParameters {
    return {
      companyId: cfg.companyId,
      leaveYearStartDate: cfg.leaveYearStartDate,
      leaveYearEndDate: cfg.leaveYearEndDate,
      todayInCompanyTimezone: cfg.todayInCompanyTimezone,
      monthlyAccrualEnabled: cfg.monthlyAccrualEnabled,
      newJoinerProbationMonths: cfg.newJoinerProbationMonths,
      newJoinerEligibilityUnit: cfg.newJoinerEligibilityUnit,
      newJoinerMaxPerMonth: cfg.newJoinerMaxPerMonth,
      newJoinerAccrualFrequency: cfg.newJoinerAccrualFrequency,
      newJoinerJoiningMonthEligible: cfg.newJoinerJoiningMonthEligible,
      newJoinerPartialMonthMode: cfg.newJoinerPartialMonthMode,
      newJoinerCutoffDay: cfg.newJoinerCutoffDay,
      newJoinerCreditDay: cfg.newJoinerCreditDay,
      newJoinerRoundingMode: cfg.newJoinerRoundingMode,
      oldEmployeeCreditMethod: cfg.oldEmployeeCreditMethod,
      oldEmployeeMonthlyAllocation: cfg.oldEmployeeMonthlyAllocation,
      oldEmployeeProrationMode: cfg.oldEmployeeProrationMode,
      oldEmployeeEffectiveDate: cfg.oldEmployeeEffectiveDate,
    };
  }

  /**
   * Idempotently reconciles & posts all due MONTHLY_CREDIT / YEARLY_CREDIT ledger transactions
   * for one employee in one leave year up to `asOfDate`.
   */
  async syncEmployeeAccrualForPeriod(params: {
    companyId: string;
    config: EnrichedLeaveYearConfig;
    employee: {
      employeeCode: string;
      dateOfJoining?: string | null;
      employmentStatus?: string | null;
    };
    policies?: LeavePolicy[];
    asOfDate?: string;
    tx?: Prisma.TransactionClient;
  }): Promise<{ creditedEntries: number; skippedEntries: number }> {
    const db = params.tx ?? this.prisma;
    const compId = this.engine.normalizeCompanyId(params.companyId);
    const asOfDate = (params.asOfDate || params.config.todayInCompanyTimezone).slice(0, 10);
    const policies =
      params.policies ?? (await this.policyService.getPolicies(false, compId));

    const companyParams = this.toCompanyRuleParameters(params.config);
    const leaveYear = params.config.currentLeaveYear;
    const leaveYearKey = params.config.currentLeaveYearKey;
    let creditedEntries = 0;
    let skippedEntries = 0;

    for (const policy of policies) {
      if (
        !policy.isActive ||
        policy.leaveType === SYSTEM_LEAVE_TYPES.COMP_OFF ||
        policy.leaveType === SYSTEM_LEAVE_TYPES.UNPAID ||
        policy.annualQuotaDays === null
      ) {
        continue;
      }

      const versions: LeavePolicyVersion[] = db.leavePolicyVersion
        ? await db.leavePolicyVersion.findMany({
            where: { companyId: compId, leaveType: policy.leaveType },
            orderBy: { versionNumber: 'asc' },
          })
        : [];

      const existingBal = await db.leaveBalance.findUnique({
        where: {
          companyId_employeeId_year_leaveType: {
            companyId: compId,
            employeeId: params.employee.employeeCode,
            year: leaveYear,
            leaveType: policy.leaveType,
          },
        },
      });

      const hasAdminOverride =
        existingBal !== null &&
        existingBal.newlyAllocatedDays !== null &&
        existingBal.newlyAllocatedDays !== undefined &&
        (existingBal.creditedDays ?? 0) === 0;

      // Ensure balance row exists first inside transaction
      let currentBal = existingBal;
      if (!currentBal) {
        currentBal = await db.leaveBalance.create({
          data: {
            companyId: compId,
            employeeId: params.employee.employeeCode,
            year: leaveYear,
            leaveYearKey,
            leaveType: policy.leaveType,
            openingBalance: 0,
            allocatedDays: 0,
            newlyAllocatedDays: null,
            creditedDays: 0,
            carriedForwardDays: 0,
            usedDays: 0,
            pendingDays: 0,
          },
        });
      } else if (!currentBal.leaveYearKey) {
        currentBal = await db.leaveBalance.update({
          where: { id: currentBal.id },
          data: { leaveYearKey },
        });
      }

      if (hasAdminOverride) {
        skippedEntries += 1;
        continue;
      }

      // Check existing accrual ledger entries for this employee + leaveType + FY
      const existingAccrualTxs = db.leaveLedgerTransaction
        ? await db.leaveLedgerTransaction.findMany({
            where: {
              companyId: compId,
              employeeId: params.employee.employeeCode,
              leaveYearKey,
              leaveType: policy.leaveType,
              transactionType: {
                in: [
                  LeaveLedgerTransactionType.MONTHLY_CREDIT,
                  LeaveLedgerTransactionType.YEARLY_CREDIT,
                ],
              },
            },
            select: { idempotencyKey: true, days: true, periodMonth: true },
          })
        : [];

      // Normalize legacy pre-ledger balance rows on first ledger sync so stale default quotas are corrected safely
      if (existingAccrualTxs.length === 0 && currentBal.allocatedDays > 0 && (currentBal.creditedDays ?? 0) === 0) {
        currentBal = await db.leaveBalance.update({
          where: { id: currentBal.id },
          data: {
            allocatedDays: currentBal.carriedForwardDays ?? 0,
          },
        });
      }

      const existingKeys = new Set(existingAccrualTxs.map((t) => t.idempotencyKey).filter(Boolean));

      const calc = this.engine.calculatePeriodCreditSchedule({
        company: companyParams,
        livePolicy: policy,
        policyVersions: versions,
        dateOfJoining: params.employee.dateOfJoining,
        employmentStatus: params.employee.employmentStatus,
        asOfDate,
        currentAllocatedBalance: currentBal.creditedDays ?? 0,
      });

      for (const entry of calc.schedule) {
        if (!entry.eligible || entry.creditDays <= 0) {
          skippedEntries += 1;
          continue;
        }
        const txType =
          entry.transactionType === 'YEARLY_CREDIT'
            ? LeaveLedgerTransactionType.YEARLY_CREDIT
            : LeaveLedgerTransactionType.MONTHLY_CREDIT;
        const periodToken =
          txType === LeaveLedgerTransactionType.YEARLY_CREDIT
            ? leaveYearKey
            : entry.periodMonth;
        const idempotencyKey = `ACCRUAL:${compId}:${params.employee.employeeCode}:${leaveYearKey}:${policy.leaveType}:${txType}:${periodToken}`;

        if (existingKeys.has(idempotencyKey)) {
          skippedEntries += 1;
          continue;
        }

        const nextCredited: number = Number(((currentBal.creditedDays ?? 0) + entry.creditDays).toFixed(2));
        const nextAllocated: number = Number(
          (
            (currentBal.openingBalance ?? 0) +
            (currentBal.carriedForwardDays ?? 0) +
            nextCredited
          ).toFixed(2),
        );
        const balanceAfter = Number(
          (
            nextAllocated +
            (currentBal.adjustmentDays ?? 0) +
            (currentBal.reversedDays ?? 0) -
            (currentBal.usedDays ?? 0) -
            (currentBal.expiredDays ?? 0)
          ).toFixed(2),
        );

        try {
          if (db.leaveLedgerTransaction) {
            await db.leaveLedgerTransaction.create({
              data: {
                companyId: compId,
                employeeId: params.employee.employeeCode,
                leaveType: policy.leaveType,
                leaveYearKey,
                leaveYear,
                periodMonth: entry.periodMonth,
                transactionType: txType,
                days: entry.creditDays,
                balanceAfter,
                policyVersionNumber: entry.policyVersionNumber,
                classificationAtEvent: entry.classification,
                idempotencyKey,
                referenceId: policy.id,
                description: entry.reason,
                createdByUserId: 'SYSTEM_ACCRUAL',
              },
            });
          }

          currentBal = await db.leaveBalance.update({
            where: { id: currentBal.id },
            data: {
              creditedDays: nextCredited,
              allocatedDays: nextAllocated,
              leaveYearKey,
            },
          });
          existingKeys.add(idempotencyKey);
          creditedEntries += 1;
        } catch (err: any) {
          // Concurrent duplicate idempotency key (Prisma P2002) is safe to skip
          if (err?.code === 'P2002') {
            skippedEntries += 1;
          } else {
            throw err;
          }
        }
      }

      // Reconcile balance totals to the active schedule whenever rules (e.g., 6-month New Joiner toggle) or DOJ change.
      const expectedCredited = Number(calc.totalEarnedToDate.toFixed(2));
      const expectedAllocated = Number(
        (
          (currentBal.openingBalance ?? 0) +
          (currentBal.carriedForwardDays ?? 0) +
          expectedCredited
        ).toFixed(2),
      );
      if (
        Number((currentBal.creditedDays ?? 0).toFixed(2)) !== expectedCredited ||
        Number((currentBal.allocatedDays ?? 0).toFixed(2)) !== expectedAllocated
      ) {
        currentBal = await db.leaveBalance.update({
          where: { id: currentBal.id },
          data: {
            creditedDays: expectedCredited,
            allocatedDays: expectedAllocated,
            leaveYearKey,
          },
        });
      }
    }

    return { creditedEntries, skippedEntries };
  }

  /**
   * Marks expired Comp-Off credits as expired and records EXPIRED ledger rows once per credit.
   */
  async expireCompOffCredits(
    companyId = 'DEFAULT',
    asOfDateIso?: string,
  ): Promise<{ expiredCount: number; expiredDaysTotal: number }> {
    const compId = this.engine.normalizeCompanyId(companyId);
    const todayStr = (asOfDateIso || new Date().toISOString().split('T')[0]).slice(0, 10);
    const todayUtc = this.policyService.parseDateOnlyUtc(todayStr);

    const overdue = await this.prisma.compOffCredit.findMany({
      where: {
        companyId: compId,
        isExpired: false,
        remainingDays: { gt: 0 },
        expiresAt: { lt: todayUtc },
      },
    });

    let expiredCount = 0;
    let expiredDaysTotal = 0;

    for (const credit of overdue) {
      const idempotencyKey = `COMPOFF_EXPIRE:${credit.id}`;
      await this.prisma.$transaction(async (tx) => {
        const res = await tx.compOffCredit.updateMany({
          where: { id: credit.id, isExpired: false, remainingDays: { gt: 0 } },
          data: {
            isExpired: true,
            expiredDays: credit.remainingDays,
            remainingDays: 0,
          },
        });
        if (res.count === 0) return;

        const year = credit.earnedDate.getUTCFullYear();
        const bal = await tx.leaveBalance.findUnique({
          where: {
            companyId_employeeId_year_leaveType: {
              companyId: compId,
              employeeId: credit.employeeId,
              year,
              leaveType: SYSTEM_LEAVE_TYPES.COMP_OFF,
            },
          },
        });
        if (bal) {
          await tx.leaveBalance.update({
            where: { id: bal.id },
            data: { expiredDays: { increment: credit.remainingDays } },
          });
        }

        if (tx.leaveLedgerTransaction) {
          try {
            await tx.leaveLedgerTransaction.create({
              data: {
                companyId: compId,
                employeeId: credit.employeeId,
                leaveType: SYSTEM_LEAVE_TYPES.COMP_OFF,
                leaveYearKey: String(year),
                leaveYear: year,
                periodMonth: todayStr.slice(0, 7),
                transactionType: LeaveLedgerTransactionType.EXPIRED,
                days: -credit.remainingDays,
                idempotencyKey,
                referenceId: credit.grantRequestId,
                description: `Comp-Off credit from ${credit.earnedDate.toISOString().split('T')[0]} expired on ${credit.expiresAt?.toISOString().split('T')[0]}`,
                createdByUserId: 'SYSTEM_CRON',
              },
            });
          } catch (err: any) {
            if (err?.code !== 'P2002') throw err;
          }
        }
        expiredCount += 1;
        expiredDaysTotal += credit.remainingDays;
      });
    }

    return { expiredCount, expiredDaysTotal };
  }

  /**
   * Executes or safely retries monthly leave accrual across all active employees of a company.
   */
  async runAccrualForCompany(params: {
    companyId?: string;
    triggeredBy?: 'CRON' | 'ADMIN' | 'RETRY';
    now?: Date;
  }) {
    const compId = this.engine.normalizeCompanyId(params.companyId || 'DEFAULT');
    const now = params.now ?? new Date();
    const cfg = this.settlementService
      ? await this.settlementService.getCompanyConfig(compId, now)
      : null;

    if (!cfg) {
      return {
        companyId: compId,
        status: YearEndRunStatus.COMPLETED,
        creditedCount: 0,
        skippedCount: 0,
        failedCount: 0,
      };
    }

    const periodMonth = cfg.todayInCompanyTimezone.slice(0, 7);
    const policies = await this.policyService.getPolicies(false, compId);

    let employees: EmployeeSettlementSummary[] = [];
    if (this.employeeProvider.listEmployeesForSettlement) {
      employees = await this.employeeProvider.listEmployeesForSettlement(compId);
    }

    let jobRun = await this.prisma.monthlyAccrualJobRun.upsert({
      where: {
        companyId_leaveYearKey_periodMonth: {
          companyId: compId,
          leaveYearKey: cfg.currentLeaveYearKey,
          periodMonth,
        },
      },
      update: {
        status: YearEndRunStatus.IN_PROGRESS,
        triggeredBy: params.triggeredBy || 'CRON',
        totalEmployees: employees.length,
        errorSummary: null,
      },
      create: {
        companyId: compId,
        leaveYearKey: cfg.currentLeaveYearKey,
        leaveYear: cfg.currentLeaveYear,
        periodMonth,
        status: YearEndRunStatus.IN_PROGRESS,
        triggeredBy: params.triggeredBy || 'CRON',
        totalEmployees: employees.length,
      },
    });

    let creditedCount = 0;
    let skippedCount = 0;
    let failedCount = 0;
    const errors: string[] = [];

    for (const emp of employees) {
      try {
        const res = await this.prisma.$transaction((tx) =>
          this.syncEmployeeAccrualForPeriod({
            companyId: compId,
            config: cfg,
            employee: emp,
            policies,
            tx,
          }),
        );
        creditedCount += res.creditedEntries;
        skippedCount += res.skippedEntries;
      } catch (err) {
        failedCount += 1;
        errors.push(`${emp.employeeCode}: ${(err as Error).message}`);
      }
    }

    await this.expireCompOffCredits(compId, cfg.todayInCompanyTimezone);

    const finalStatus =
      failedCount > 0 && creditedCount === 0
        ? YearEndRunStatus.FAILED
        : failedCount > 0
        ? YearEndRunStatus.PARTIAL
        : YearEndRunStatus.COMPLETED;

    jobRun = await this.prisma.monthlyAccrualJobRun.update({
      where: { id: jobRun.id },
      data: {
        status: finalStatus,
        creditedCount,
        skippedCount,
        failedCount,
        errorSummary: errors.length > 0 ? errors.join(' | ').slice(0, 2000) : null,
        completedAt: new Date(),
      },
    });

    this.logger.log(
      `Accrual run [${compId} ${periodMonth}]: status=${finalStatus}, credited=${creditedCount}, skipped=${skippedCount}, failed=${failedCount}`,
    );

    return jobRun;
  }

  async runAllCompaniesAccrual(now: Date = new Date()) {
    const companies = this.settlementService
      ? await this.settlementService.listCompanies(now)
      : [];
    let processedCompanies = 0;
    let failedCompanies = 0;
    for (const cfg of companies) {
      try {
        await this.runAccrualForCompany({
          companyId: cfg.companyId,
          triggeredBy: 'CRON',
          now,
        });
        processedCompanies += 1;
      } catch (err) {
        failedCompanies += 1;
        this.logger.error(`Accrual failed for company ${cfg.companyId}: ${(err as Error).message}`);
      }
    }
    return { checkedCompanies: companies.length, processedCompanies, failedCompanies };
  }

  async listAccrualRuns(companyId = 'DEFAULT') {
    const compId = this.engine.normalizeCompanyId(companyId);
    return this.prisma.monthlyAccrualJobRun.findMany({
      where: { companyId: compId },
      orderBy: [{ periodMonth: 'desc' }, { createdAt: 'desc' }],
      take: 36,
    });
  }
}
