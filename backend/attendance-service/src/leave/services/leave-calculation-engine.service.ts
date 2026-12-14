import { HttpStatus, Injectable } from '@nestjs/common';
import {
  AccrualFrequencyType,
  LeaveEligibilityUnit,
  LeavePolicy,
  LeavePolicyVersion,
  LeaveRoundingMode,
  PartialMonthProrationMode,
} from '@prisma/client';
import { AppException } from '../../common/exceptions/app.exception';
import { ErrorCodes } from '../../common/constants/error-codes';

export type EmployeeLeaveClassification = 'NEW_JOINER' | 'OLD_EMPLOYEE' | 'FUTURE_JOINER' | 'INACTIVE';

export interface EligibilityEvaluation {
  classification: EmployeeLeaveClassification;
  isNewJoiner: boolean;
  isFutureJoiner: boolean;
  isTerminated: boolean;
  hasMissingDoj: boolean;
  eligibilityDate: string | null;
  durationValue: number;
  unit: LeaveEligibilityUnit;
}

export interface PolicyRuleSnapshot {
  leaveType: string;
  displayName: string;
  annualQuotaDays: number | null;
  newJoinerAnnualQuotaDays: number | null;
  newJoinerMonthlyRate: number | null;
  oldEmployeeAnnualQuotaDays: number | null;
  oldEmployeeMonthlyRate: number | null;
  allowHalfDay: boolean;
  minAdvanceNoticeDays: number;
  minApplicationDays: number | null;
  maxConsecutiveDays: number | null;
  maxAccumulationDays: number | null;
  allowNegativeBalance: boolean;
  isPaid: boolean;
  applicableCategories: string[] | null;
  requiresDocument: boolean;
  documentRequiredAfterDays: number | null;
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
  currentVersion: number;
}

export interface CompanyRuleParameters {
  companyId: string;
  leaveYearStartDate: string;
  leaveYearEndDate: string;
  todayInCompanyTimezone: string;
  monthlyAccrualEnabled: boolean;
  newJoinerProbationMonths: number;
  newJoinerEligibilityUnit: LeaveEligibilityUnit;
  newJoinerMaxPerMonth: number | null;
  newJoinerAccrualFrequency: AccrualFrequencyType;
  newJoinerJoiningMonthEligible: boolean;
  newJoinerPartialMonthMode: PartialMonthProrationMode;
  newJoinerCutoffDay: number;
  newJoinerCreditDay: number;
  newJoinerRoundingMode: LeaveRoundingMode;
  oldEmployeeCreditMethod: AccrualFrequencyType;
  oldEmployeeMonthlyAllocation: number | null;
  oldEmployeeProrationMode: PartialMonthProrationMode;
  oldEmployeeEffectiveDate: string | null;
}

export interface PeriodCreditBreakdown {
  periodMonth: string;
  creditDays: number;
  classification: EmployeeLeaveClassification;
  transactionType: 'MONTHLY_CREDIT' | 'YEARLY_CREDIT';
  eligible: boolean;
  reason: string;
  policyVersionNumber: number;
}

@Injectable()
export class LeaveCalculationEngineService {
  normalizeCompanyId(companyId?: string | null): string {
    const clean = String(companyId || 'DEFAULT').trim().toUpperCase();
    return clean || 'DEFAULT';
  }

  parseDateIso(dateStr?: string | null): { year: number; month: number; day: number } | null {
    if (!dateStr || typeof dateStr !== 'string') return null;
    const match = dateStr.trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (!match) return null;
    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    if (!Number.isFinite(year) || !Number.isFinite(month) || !Number.isFinite(day)) return null;
    if (month < 1 || month > 12 || day < 1 || day > 31) return null;
    const check = new Date(Date.UTC(year, month - 1, day));
    if (
      check.getUTCFullYear() !== year ||
      check.getUTCMonth() + 1 !== month ||
      check.getUTCDate() !== day
    ) {
      return null;
    }
    return { year, month, day };
  }

  getDaysInMonth(year: number, month: number): number {
    return new Date(Date.UTC(year, month, 0)).getUTCDate();
  }

  addDaysIso(dateStr: string, days: number): string | null {
    const parsed = this.parseDateIso(dateStr);
    if (!parsed) return null;
    const dt = new Date(Date.UTC(parsed.year, parsed.month - 1, parsed.day + days));
    return dt.toISOString().split('T')[0];
  }

  addMonthsClamped(dateStr: string, months: number): string | null {
    const parsed = this.parseDateIso(dateStr);
    if (!parsed) return null;
    const totalMonths = parsed.year * 12 + (parsed.month - 1) + months;
    const targetYear = Math.floor(totalMonths / 12);
    const targetMonth = (totalMonths % 12) + 1;
    const maxDay = this.getDaysInMonth(targetYear, targetMonth);
    const targetDay = Math.min(Math.max(1, parsed.day), maxDay);
    return `${targetYear}-${String(targetMonth).padStart(2, '0')}-${String(targetDay).padStart(2, '0')}`;
  }

  daysInclusive(startIso: string, endIso: string): number {
    const s = new Date(`${startIso.slice(0, 10)}T00:00:00.000Z`);
    const e = new Date(`${endIso.slice(0, 10)}T00:00:00.000Z`);
    if (isNaN(s.getTime()) || isNaN(e.getTime()) || e < s) return 0;
    return Math.floor((e.getTime() - s.getTime()) / (24 * 3600 * 1000)) + 1;
  }

  applyRounding(value: number, mode: LeaveRoundingMode = LeaveRoundingMode.HALF_DAY): number {
    if (!Number.isFinite(value)) return 0;
    switch (mode) {
      case LeaveRoundingMode.EXACT_2DEC:
        return Number(value.toFixed(2));
      case LeaveRoundingMode.CEIL_HALF:
        return Math.ceil(value * 2) / 2;
      case LeaveRoundingMode.FLOOR_HALF:
        return Math.floor(value * 2) / 2;
      case LeaveRoundingMode.HALF_DAY:
      default:
        return Math.round(value * 2) / 2;
    }
  }

  evaluateEligibility(params: {
    dateOfJoining?: string | null;
    asOfDate: string;
    durationValue: number;
    unit: LeaveEligibilityUnit;
    employmentStatus?: string | null;
  }): EligibilityEvaluation {
    const durationValue = Math.max(0, Math.trunc(params.durationValue || 0));
    const unit = params.unit ?? LeaveEligibilityUnit.MONTHS;
    const statusUpper = String(params.employmentStatus || 'ACTIVE').trim().toUpperCase();
    const isTerminated = statusUpper === 'TERMINATED';
    const asOf = params.asOfDate.trim().slice(0, 10);
    const parsedDoj = this.parseDateIso(params.dateOfJoining);

    if (isTerminated) {
      return {
        classification: 'INACTIVE',
        isNewJoiner: false,
        isFutureJoiner: false,
        isTerminated: true,
        hasMissingDoj: !parsedDoj,
        eligibilityDate: null,
        durationValue,
        unit,
      };
    }

    if (!parsedDoj) {
      return {
        classification: 'OLD_EMPLOYEE',
        isNewJoiner: false,
        isFutureJoiner: false,
        isTerminated: false,
        hasMissingDoj: true,
        eligibilityDate: null,
        durationValue,
        unit,
      };
    }

    const dojIso = `${parsedDoj.year}-${String(parsedDoj.month).padStart(2, '0')}-${String(parsedDoj.day).padStart(2, '0')}`;
    if (asOf < dojIso) {
      const eligibilityDate =
        durationValue <= 0
          ? dojIso
          : unit === LeaveEligibilityUnit.DAYS
          ? this.addDaysIso(dojIso, durationValue)
          : this.addMonthsClamped(dojIso, durationValue);
      return {
        classification: 'FUTURE_JOINER',
        isNewJoiner: false,
        isFutureJoiner: true,
        isTerminated: false,
        hasMissingDoj: false,
        eligibilityDate,
        durationValue,
        unit,
      };
    }

    if (durationValue <= 0) {
      return {
        classification: 'OLD_EMPLOYEE',
        isNewJoiner: false,
        isFutureJoiner: false,
        isTerminated: false,
        hasMissingDoj: false,
        eligibilityDate: dojIso,
        durationValue: 0,
        unit,
      };
    }

    const eligibilityDate =
      unit === LeaveEligibilityUnit.DAYS
        ? this.addDaysIso(dojIso, durationValue)
        : this.addMonthsClamped(dojIso, durationValue);

    const isNewJoiner = eligibilityDate !== null && asOf < eligibilityDate;
    return {
      classification: isNewJoiner ? 'NEW_JOINER' : 'OLD_EMPLOYEE',
      isNewJoiner,
      isFutureJoiner: false,
      isTerminated: false,
      hasMissingDoj: false,
      eligibilityDate,
      durationValue,
      unit,
    };
  }

  toPolicySnapshot(policy: Partial<LeavePolicy>): PolicyRuleSnapshot {
    const rawCategories = policy.applicableCategories;
    const applicableCategories = Array.isArray(rawCategories)
      ? rawCategories.map((c) => String(c).trim().toUpperCase()).filter(Boolean)
      : null;

    return {
      leaveType: String(policy.leaveType || ''),
      displayName: String(policy.displayName || policy.leaveType || ''),
      annualQuotaDays: policy.annualQuotaDays ?? null,
      newJoinerAnnualQuotaDays: policy.newJoinerAnnualQuotaDays ?? null,
      newJoinerMonthlyRate: policy.newJoinerMonthlyRate ?? null,
      oldEmployeeAnnualQuotaDays: policy.oldEmployeeAnnualQuotaDays ?? null,
      oldEmployeeMonthlyRate: policy.oldEmployeeMonthlyRate ?? null,
      allowHalfDay: policy.allowHalfDay ?? true,
      minAdvanceNoticeDays: policy.minAdvanceNoticeDays ?? 0,
      minApplicationDays: policy.minApplicationDays ?? null,
      maxConsecutiveDays: policy.maxConsecutiveDays ?? null,
      maxAccumulationDays: policy.maxAccumulationDays ?? null,
      allowNegativeBalance: policy.allowNegativeBalance ?? false,
      isPaid: policy.isPaid ?? true,
      applicableCategories,
      requiresDocument: policy.requiresDocument ?? false,
      documentRequiredAfterDays: policy.documentRequiredAfterDays ?? null,
      excludeWeekends: policy.excludeWeekends ?? true,
      excludeHolidays: policy.excludeHolidays ?? true,
      compOffExpiryDays: policy.compOffExpiryDays ?? null,
      allowYearEndReset: policy.allowYearEndReset ?? true,
      allowCarryForward: policy.allowCarryForward ?? true,
      allowEncashment: policy.allowEncashment ?? true,
      maxCarryForwardDays: policy.maxCarryForwardDays ?? null,
      maxEncashmentDays: policy.maxEncashmentDays ?? null,
      monthlyAccrualEnabled: policy.monthlyAccrualEnabled ?? true,
      newJoinerProbationMonths: policy.newJoinerProbationMonths ?? 0,
      newJoinerMaxPerMonth: policy.newJoinerMaxPerMonth ?? null,
      currentVersion: policy.currentVersion ?? 1,
    };
  }

  resolvePolicySnapshotAtDate(
    livePolicy: LeavePolicy,
    versions: LeavePolicyVersion[],
    targetDateIso: string,
  ): PolicyRuleSnapshot {
    const cleanDate = targetDateIso.slice(0, 10);
    const matching = versions
      .filter((v) => {
        const effFrom = v.effectiveFrom.toISOString().split('T')[0];
        const effTo = v.effectiveTo ? v.effectiveTo.toISOString().split('T')[0] : null;
        return effFrom <= cleanDate && (effTo === null || cleanDate <= effTo);
      })
      .sort((a, b) => b.versionNumber - a.versionNumber)[0];

    if (matching && matching.snapshot && typeof matching.snapshot === 'object') {
      return {
        ...this.toPolicySnapshot(livePolicy),
        ...this.toPolicySnapshot(matching.snapshot as Partial<LeavePolicy>),
        currentVersion: matching.versionNumber,
      };
    }

    return this.toPolicySnapshot(livePolicy);
  }

  listYearMonthsInPeriod(startIso: string, endIso: string): Array<{
    ym: string;
    monthStart: string;
    monthEnd: string;
    daysInMonth: number;
  }> {
    const s = this.parseDateIso(startIso);
    const e = this.parseDateIso(endIso);
    if (!s || !e) return [];
    const startIdx = s.year * 12 + (s.month - 1);
    const endIdx = e.year * 12 + (e.month - 1);
    if (endIdx < startIdx) return [];

    const out: Array<{ ym: string; monthStart: string; monthEnd: string; daysInMonth: number }> = [];
    for (let idx = startIdx; idx <= endIdx; idx += 1) {
      const yr = Math.floor(idx / 12);
      const mo = (idx % 12) + 1;
      const daysInMonth = this.getDaysInMonth(yr, mo);
      const ym = `${yr}-${String(mo).padStart(2, '0')}`;
      const fullStart = `${ym}-01`;
      const fullEnd = `${ym}-${String(daysInMonth).padStart(2, '0')}`;
      out.push({
        ym,
        monthStart: idx === startIdx && startIso > fullStart ? startIso.slice(0, 10) : fullStart,
        monthEnd: idx === endIdx && endIso < fullEnd ? endIso.slice(0, 10) : fullEnd,
        daysInMonth,
      });
    }
    return out;
  }

  isEmployeeEligibleForPolicy(
    policy: Pick<PolicyRuleSnapshot, 'applicableCategories'>,
    employeeStatus?: string | null,
  ): { eligible: boolean; reason?: string } {
    const statusUpper = String(employeeStatus || 'ACTIVE').trim().toUpperCase();
    if (statusUpper === 'TERMINATED') {
      return { eligible: false, reason: 'Employee is deactivated / terminated' };
    }
    if (Array.isArray(policy.applicableCategories) && policy.applicableCategories.length > 0) {
      if (!policy.applicableCategories.includes(statusUpper)) {
        return {
          eligible: false,
          reason: `Policy applies only to statuses: ${policy.applicableCategories.join(', ')}`,
        };
      }
    }
    return { eligible: true };
  }

  private resolveMonthlyRateForClass(params: {
    classification: 'NEW_JOINER' | 'OLD_EMPLOYEE';
    policy: PolicyRuleSnapshot;
    company: CompanyRuleParameters;
    totalMonthsInPeriod: number;
  }): number {
    const months = Math.max(1, params.totalMonthsInPeriod);
    if (params.classification === 'NEW_JOINER') {
      if (params.policy.newJoinerMonthlyRate !== null && params.policy.newJoinerMonthlyRate !== undefined) {
        return Math.max(0, params.policy.newJoinerMonthlyRate);
      }
      if (params.policy.newJoinerMaxPerMonth !== null && params.policy.newJoinerMaxPerMonth !== undefined) {
        return Math.max(0, params.policy.newJoinerMaxPerMonth);
      }
      const annual = params.policy.newJoinerAnnualQuotaDays ?? params.policy.annualQuotaDays ?? 0;
      if (annual <= 0) {
        return 0;
      }
      if (params.company.newJoinerMaxPerMonth !== null && params.company.newJoinerMaxPerMonth !== undefined) {
        // Fixed Days per Month configured by Admin (e.g., 1/month or 2/month during probation window)
        return Math.max(0, params.company.newJoinerMaxPerMonth);
      }
      return Math.max(0, annual / months);
    }

    if (params.policy.oldEmployeeMonthlyRate !== null && params.policy.oldEmployeeMonthlyRate !== undefined) {
      return Math.max(0, params.policy.oldEmployeeMonthlyRate);
    }
    if (params.company.oldEmployeeMonthlyAllocation !== null && params.company.oldEmployeeMonthlyAllocation !== undefined) {
      return Math.max(0, params.company.oldEmployeeMonthlyAllocation);
    }
    const annual = params.policy.oldEmployeeAnnualQuotaDays ?? params.policy.annualQuotaDays ?? 0;
    return Math.max(0, annual / months);
  }

  private resolveJoiningFactorForMonth(params: {
    dojIso: string;
    monthYm: string;
    joiningMonthEligible: boolean;
    partialMode: PartialMonthProrationMode;
    cutoffDay: number;
  }): number {
    if (!params.dojIso.startsWith(params.monthYm)) return 1;
    if (!params.joiningMonthEligible) return 0;
    const dojParsed = this.parseDateIso(params.dojIso);
    if (!dojParsed) return 1;

    switch (params.partialMode) {
      case PartialMonthProrationMode.CUTOFF_DAY:
        return dojParsed.day <= params.cutoffDay ? 1 : 0;
      case PartialMonthProrationMode.PRO_RATA_DAYS:
      case PartialMonthProrationMode.NONE:
      default:
        // Whole-month credit rule: any eligible joining date receives the full monthly rate
        return 1;
    }
  }

  /**
   * Computes monthly/yearly accrual schedule entries across `[periodStartDate, periodEndDate]` up to `asOfDate`.
   * Whole-month classification: joining months (passing cutoff rules) receive full monthly credit and
   * probation-completion months receive full Old Employee monthly credit without daily proration.
   */
  calculatePeriodCreditSchedule(params: {
    company: CompanyRuleParameters;
    livePolicy: LeavePolicy;
    policyVersions: LeavePolicyVersion[];
    dateOfJoining?: string | null;
    employmentStatus?: string | null;
    asOfDate?: string;
    currentAllocatedBalance?: number;
  }): {
    asOfEligibility: EligibilityEvaluation;
    schedule: PeriodCreditBreakdown[];
    totalEarnedToDate: number;
  } {
    const asOfDate = (params.asOfDate || params.company.todayInCompanyTimezone).slice(0, 10);
    const months = this.listYearMonthsInPeriod(
      params.company.leaveYearStartDate,
      params.company.leaveYearEndDate,
    );
    const totalMonthsInPeriod = Math.max(1, months.length);

    const asOfEligibility = this.evaluateEligibility({
      dateOfJoining: params.dateOfJoining,
      asOfDate,
      durationValue:
        params.livePolicy.newJoinerProbationMonths > 0
          ? params.livePolicy.newJoinerProbationMonths
          : params.company.newJoinerProbationMonths,
      unit: params.company.newJoinerEligibilityUnit,
      employmentStatus: params.employmentStatus,
    });

    const catCheck = this.isEmployeeEligibleForPolicy(
      this.toPolicySnapshot(params.livePolicy),
      params.employmentStatus,
    );
    if (!catCheck.eligible || asOfEligibility.isFutureJoiner || !params.livePolicy.isActive) {
      return { asOfEligibility, schedule: [], totalEarnedToDate: 0 };
    }

    const dojParsed = this.parseDateIso(params.dateOfJoining);
    const dojIso = dojParsed
      ? `${dojParsed.year}-${String(dojParsed.month).padStart(2, '0')}-${String(dojParsed.day).padStart(2, '0')}`
      : null;

    const probationDuration =
      params.livePolicy.newJoinerProbationMonths > 0
        ? params.livePolicy.newJoinerProbationMonths
        : params.company.newJoinerProbationMonths;

    const schedule: PeriodCreditBreakdown[] = [];
    let runningTotal = params.currentAllocatedBalance ?? 0;
    let periodCreditsSoFar = 0;

    // Determine whether Old Employee credits are YEARLY lump-sum when eligible
    const oldMethod = params.company.oldEmployeeCreditMethod ?? AccrualFrequencyType.YEARLY;
    let yearlyGrantedForOld = false;

    for (const m of months) {
      const creditDateIso = `${m.ym}-${String(Math.min(Math.max(1, params.company.newJoinerCreditDay), m.daysInMonth)).padStart(2, '0')}`;
      // Only accrue months that have started/reached asOfDate (and after DOJ if joined)
      if (m.monthStart > asOfDate) {
        continue;
      }
      if (dojIso && dojIso > m.monthEnd) {
        continue;
      }
      // For the current calendar month: wait until credit day OR count if already joined on/before asOfDate
      const evalDate = m.monthEnd <= asOfDate ? m.monthEnd : asOfDate;
      if (m.ym === asOfDate.slice(0, 7) && asOfDate < creditDateIso && (!dojIso || !dojIso.startsWith(m.ym))) {
        continue;
      }

      const policySnap = this.resolvePolicySnapshotAtDate(
        params.livePolicy,
        params.policyVersions,
        m.monthStart,
      );
      if (policySnap.annualQuotaDays === null) {
        continue;
      }

      // Evaluate against month end so if probation completes on ANY date in month `m` (1st..last day),
      // the entire month is classified as OLD_EMPLOYEE without daily splitting.
      const monthElig = this.evaluateEligibility({
        dateOfJoining: dojIso,
        asOfDate: m.monthEnd,
        durationValue: probationDuration,
        unit: params.company.newJoinerEligibilityUnit,
        employmentStatus: params.employmentStatus,
      });

      // Check old-employee effective date if configured
      const oldEffDate = params.company.oldEmployeeEffectiveDate;
      const effectiveOldAllowed = !oldEffDate || evalDate >= oldEffDate;

      const joinedThisMonth = Boolean(dojIso && dojIso.startsWith(m.ym));
      const joinFactor = joinedThisMonth
        ? this.resolveJoiningFactorForMonth({
            dojIso: dojIso!,
            monthYm: m.ym,
            joiningMonthEligible: params.company.newJoinerJoiningMonthEligible,
            partialMode: params.company.newJoinerPartialMonthMode,
            cutoffDay: params.company.newJoinerCutoffDay,
          })
        : 1;

      if (joinedThisMonth && joinFactor === 0) {
        schedule.push({
          periodMonth: m.ym,
          creditDays: 0,
          classification: monthElig.classification,
          transactionType: 'MONTHLY_CREDIT',
          eligible: false,
          reason: `Joined on ${dojIso}; joining month not eligible under cutoff policy`,
          policyVersionNumber: policySnap.currentVersion,
        });
        continue;
      }

      const eligDate = monthElig.eligibilityDate;
      let rawCredit = 0;
      let txType: 'MONTHLY_CREDIT' | 'YEARLY_CREDIT' = 'MONTHLY_CREDIT';
      let reason = '';

      if (!monthElig.isNewJoiner && effectiveOldAllowed) {
        if (oldMethod === AccrualFrequencyType.YEARLY) {
          if (yearlyGrantedForOld) {
            continue;
          }
          const remainingMonths = months.filter((mm) => mm.ym >= m.ym).length;
          const oldAnnual = policySnap.oldEmployeeAnnualQuotaDays ?? policySnap.annualQuotaDays ?? 0;
          if (params.company.oldEmployeeProrationMode === PartialMonthProrationMode.NONE) {
            rawCredit = Math.max(0, oldAnnual - periodCreditsSoFar);
          } else {
            // Grants full Old Employee entitlement for the remaining Old Employee months in this FY
            // without retroactively topping up prior New Joiner probation months.
            // (For senior employees Old from month 1 of FY, remainingMonths === totalMonthsInPeriod => full oldAnnual.)
            rawCredit = (oldAnnual * remainingMonths) / totalMonthsInPeriod;
          }
          yearlyGrantedForOld = true;
          txType = 'YEARLY_CREDIT';
          reason = `Old Employee yearly entitlement (DOJ eligibility met${eligDate ? ` on ${eligDate}` : ''})`;
        } else {
          const oldRate = this.resolveMonthlyRateForClass({
            classification: 'OLD_EMPLOYEE',
            policy: policySnap,
            company: params.company,
            totalMonthsInPeriod,
          });
          rawCredit = oldRate;
          txType = 'MONTHLY_CREDIT';
          reason = `Old Employee monthly credit (${m.ym})`;
        }
      } else {
        // NEW_JOINER phase
        if (params.company.newJoinerAccrualFrequency === AccrualFrequencyType.YEARLY) {
          if (yearlyGrantedForOld) {
            continue;
          }
          const njAnnual = policySnap.newJoinerAnnualQuotaDays ?? policySnap.annualQuotaDays ?? 0;
          const remainingMonths = months.filter((mm) => mm.ym >= m.ym).length;
          rawCredit = (njAnnual * remainingMonths) / totalMonthsInPeriod;
          yearlyGrantedForOld = true;
          txType = 'YEARLY_CREDIT';
          reason = `New Joiner yearly credit (${m.ym})`;
        } else {
          const njRate = this.resolveMonthlyRateForClass({
            classification: 'NEW_JOINER',
            policy: policySnap,
            company: params.company,
            totalMonthsInPeriod,
          });
          rawCredit = njRate;
          txType = 'MONTHLY_CREDIT';
          reason = `New Joiner monthly credit (${m.ym})`;
        }
      }

      let roundedCredit = Math.max(0, this.applyRounding(rawCredit, params.company.newJoinerRoundingMode));

      // Enforce annual quota limit for the FY (using highest configured class annual ceiling)
      const annualCap = Math.max(
        policySnap.annualQuotaDays ?? 0,
        policySnap.oldEmployeeAnnualQuotaDays ?? 0,
        policySnap.newJoinerAnnualQuotaDays ?? 0,
      );
      if (annualCap >= 0) {
        const annualHeadroom = Math.max(0, annualCap - periodCreditsSoFar);
        roundedCredit = Math.min(roundedCredit, Number(annualHeadroom.toFixed(2)));
      }

      if (policySnap.maxAccumulationDays !== null && policySnap.maxAccumulationDays !== undefined) {
        const capHeadroom = Math.max(0, policySnap.maxAccumulationDays - runningTotal);
        roundedCredit = Math.min(roundedCredit, Number(capHeadroom.toFixed(2)));
      }

      periodCreditsSoFar = Number((periodCreditsSoFar + roundedCredit).toFixed(2));
      runningTotal = Number((runningTotal + roundedCredit).toFixed(2));
      schedule.push({
        periodMonth: m.ym,
        creditDays: roundedCredit,
        classification: monthElig.classification,
        transactionType: txType,
        eligible: roundedCredit > 0,
        reason,
        policyVersionNumber: policySnap.currentVersion,
      });
    }

    const totalEarnedToDate = Number(
      schedule.reduce((acc, s) => acc + s.creditDays, 0).toFixed(2),
    );
    return { asOfEligibility, schedule, totalEarnedToDate };
  }

  validatePolicyConsistency(input: {
    minApplicationDays?: number | null;
    maxConsecutiveDays?: number | null;
    allowHalfDay?: boolean;
    requiresDocument?: boolean;
    documentRequiredAfterDays?: number | null;
    newJoinerCutoffDay?: number;
    newJoinerCreditDay?: number;
    compOffMinHoursHalf?: number;
    compOffMinHoursFull?: number;
  }): void {
    if (
      input.minApplicationDays !== null &&
      input.minApplicationDays !== undefined &&
      input.maxConsecutiveDays !== null &&
      input.maxConsecutiveDays !== undefined &&
      input.minApplicationDays > input.maxConsecutiveDays
    ) {
      throw new AppException(
        ErrorCodes.VALIDATION_FAILED,
        `minApplicationDays (${input.minApplicationDays}) cannot exceed maxConsecutiveDays (${input.maxConsecutiveDays})`,
        HttpStatus.BAD_REQUEST,
      );
    }
    if (
      input.newJoinerCutoffDay !== undefined &&
      (input.newJoinerCutoffDay < 1 || input.newJoinerCutoffDay > 31)
    ) {
      throw new AppException(
        ErrorCodes.VALIDATION_FAILED,
        'newJoinerCutoffDay must be between 1 and 31',
        HttpStatus.BAD_REQUEST,
      );
    }
    if (
      input.newJoinerCreditDay !== undefined &&
      (input.newJoinerCreditDay < 1 || input.newJoinerCreditDay > 31)
    ) {
      throw new AppException(
        ErrorCodes.VALIDATION_FAILED,
        'newJoinerCreditDay must be between 1 and 31',
        HttpStatus.BAD_REQUEST,
      );
    }
    if (
      input.compOffMinHoursHalf !== undefined &&
      input.compOffMinHoursFull !== undefined &&
      input.compOffMinHoursFull < input.compOffMinHoursHalf
    ) {
      throw new AppException(
        ErrorCodes.VALIDATION_FAILED,
        'compOffMinHoursFull must be greater than or equal to compOffMinHoursHalf',
        HttpStatus.BAD_REQUEST,
      );
    }
    if (
      input.documentRequiredAfterDays !== null &&
      input.documentRequiredAfterDays !== undefined &&
      input.documentRequiredAfterDays < 0
    ) {
      throw new AppException(
        ErrorCodes.VALIDATION_FAILED,
        'documentRequiredAfterDays cannot be negative',
        HttpStatus.BAD_REQUEST,
      );
    }
  }
}
