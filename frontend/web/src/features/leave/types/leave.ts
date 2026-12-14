export type LeaveType = string;
export type LeaveDayType = 'FULL_DAY' | 'FIRST_HALF' | 'SECOND_HALF';
export type ApprovalStatus = 'PENDING' | 'APPROVED' | 'REJECTED' | 'CANCELLED';

export interface LeavePolicy {
  id: string;
  companyId?: string;
  leaveType: LeaveType;
  displayName: string;
  description?: string | null;
  annualQuotaDays: number | null;
  newJoinerAnnualQuotaDays?: number | null;
  newJoinerMonthlyRate?: number | null;
  oldEmployeeAnnualQuotaDays?: number | null;
  oldEmployeeMonthlyRate?: number | null;
  allowHalfDay: boolean;
  minAdvanceNoticeDays: number;
  minApplicationDays?: number | null;
  maxConsecutiveDays: number | null;
  maxAccumulationDays?: number | null;
  allowNegativeBalance?: boolean;
  isPaid?: boolean;
  applicableCategories?: string[] | null;
  requiresDocument?: boolean;
  documentRequiredAfterDays?: number | null;
  excludeWeekends: boolean;
  excludeHolidays: boolean;
  compOffExpiryDays: number | null;
  allowYearEndReset?: boolean;
  allowCarryForward?: boolean;
  allowEncashment?: boolean;
  maxCarryForwardDays?: number | null;
  maxEncashmentDays?: number | null;
  monthlyAccrualEnabled?: boolean;
  newJoinerProbationMonths?: number;
  newJoinerMaxPerMonth?: number | null;
  effectiveFrom?: string;
  effectiveTo?: string | null;
  currentVersion?: number;
  isSystem?: boolean;
  isActive: boolean;
}

export interface CompanyLeaveRules {
  companyId: string;
  monthlyAccrualEnabled: boolean;
  newJoinerProbationMonths: number;
  newJoinerEligibilityUnit?: 'MONTHS' | 'DAYS';
  newJoinerMaxPerMonth: number | null;
  newJoinerAccrualFrequency?: 'MONTHLY' | 'YEARLY';
  newJoinerJoiningMonthEligible?: boolean;
  newJoinerPartialMonthMode?: 'NONE' | 'PRO_RATA_DAYS' | 'CUTOFF_DAY';
  newJoinerCutoffDay?: number;
  newJoinerCreditDay?: number;
  newJoinerRoundingMode?: 'HALF_DAY' | 'EXACT_2DEC' | 'CEIL_HALF' | 'FLOOR_HALF';
  oldEmployeeCreditMethod?: 'MONTHLY' | 'YEARLY';
  oldEmployeeMonthlyAllocation?: number | null;
  oldEmployeeProrationMode?: 'NONE' | 'PRO_RATA_DAYS' | 'CUTOFF_DAY';
  oldEmployeeEffectiveDate?: string | null;
  compOffEnabled?: boolean;
  compOffMinHoursHalf?: number;
  compOffMinHoursFull?: number;
  compOffDefaultExpiryDays?: number | null;
  mixCompOffWithLeaveBalances?: boolean;
}

export interface CreateLeavePolicyPayload {
  companyId?: string;
  leaveType?: string;
  displayName: string;
  description?: string;
  annualQuotaDays?: number | null;
  newJoinerAnnualQuotaDays?: number | null;
  newJoinerMonthlyRate?: number | null;
  oldEmployeeAnnualQuotaDays?: number | null;
  oldEmployeeMonthlyRate?: number | null;
  allowHalfDay?: boolean;
  minAdvanceNoticeDays?: number;
  minApplicationDays?: number | null;
  maxConsecutiveDays?: number | null;
  maxAccumulationDays?: number | null;
  allowNegativeBalance?: boolean;
  isPaid?: boolean;
  requiresDocument?: boolean;
  documentRequiredAfterDays?: number | null;
  excludeWeekends?: boolean;
  excludeHolidays?: boolean;
  compOffExpiryDays?: number | null;
  allowYearEndReset?: boolean;
  allowCarryForward?: boolean;
  allowEncashment?: boolean;
  maxCarryForwardDays?: number | null;
  maxEncashmentDays?: number | null;
  monthlyAccrualEnabled?: boolean;
  newJoinerProbationMonths?: number;
  newJoinerMaxPerMonth?: number | null;
  effectiveFrom?: string;
  changeReason?: string;
  isActive?: boolean;
}

export interface LeaveBalanceItem {
  leaveType: LeaveType;
  displayName: string;
  description?: string | null;
  year: number;
  openingBalance?: number;
  allocatedDays: number;
  creditedDays?: number;
  newlyAllocatedDays?: number;
  carriedForwardDays?: number;
  usedDays: number;
  pendingDays: number;
  expiredDays?: number;
  adjustmentDays?: number;
  reversedDays?: number;
  closingBalance?: number;
  availableDays: number | null;
  annualQuotaDays?: number | null;
  classification?: string;
  eligibilityDate?: string | null;
  allowHalfDay: boolean;
  minAdvanceNoticeDays: number;
  maxConsecutiveDays: number | null;
  excludeWeekends: boolean;
  excludeHolidays: boolean;
}

export interface CompOffSummary {
  totalEarned: number;
  usedDays?: number;
  expiredDays?: number;
  remainingCredits: number;
  pendingLeaveDays: number;
  availableDays: number;
}

export interface LeaveRequestItem {
  id: string;
  employeeId: string;
  leaveType: LeaveType;
  dayType: LeaveDayType;
  startDate: string;
  endDate: string;
  totalDays: number;
  reason: string;
  targetHrEmail?: string | null;
  status: ApprovalStatus;
  reviewedByUserId?: string | null;
  reviewedByName?: string | null;
  reviewedAt?: string | null;
  reviewComment?: string | null;
  metadata?: Record<string, any> | null;
  createdAt: string;
}

export interface CompOffGrantRequestItem {
  id: string;
  employeeId: string;
  workedDate: string;
  daysRequested: number;
  workedHours?: number | null;
  attendanceSessionId?: string | null;
  reason: string;
  targetHrEmail?: string | null;
  status: ApprovalStatus;
  reviewedByUserId?: string | null;
  reviewedByName?: string | null;
  reviewedAt?: string | null;
  reviewComment?: string | null;
  metadata?: Record<string, any> | null;
  credit?: {
    id: string;
    grantedDays: number;
    remainingDays: number;
    earnedDate: string;
    expiresAt?: string | null;
  } | null;
  createdAt: string;
}

export interface PublicHolidayItem {
  id: string;
  date: string;
  name: string;
  officeId?: string | null;
}

export interface ReviewDecisionPayload {
  status: 'APPROVED' | 'REJECTED';
  comment?: string;
  reviewerName?: string;
  reviewerEmail?: string;
}

export type FinancialYearType = 'APRIL_MARCH' | 'JANUARY_DECEMBER' | 'CUSTOM';
export type LeaveSettlementPolicyType = 'RESET_LAPSE' | 'CARRY_FORWARD' | 'ENCASHMENT';
export type EncashmentFormulaType = 'FIXED_DAILY_RATE' | 'SALARY_DIVISOR';
export type YearEndRunStatus = 'IN_PROGRESS' | 'COMPLETED' | 'PARTIAL' | 'FAILED';
export type YearEndTransactionType =
  | 'LAPSED'
  | 'CARRIED_FORWARD'
  | 'ENCASHED'
  | 'SKIPPED_INELIGIBLE'
  | 'FAILED';
export type EncashmentPaymentStatus = 'PENDING' | 'APPROVED' | 'PAID' | 'CANCELLED';

export interface LeaveYearConfigItem {
  id: string;
  companyId: string;
  companyName: string;
  financialYearType: FinancialYearType;
  startMonth: number;
  startDay: number;
  endMonth: number;
  endDay: number;
  customStartDate: string | null;
  customEndDate: string | null;
  timezone: string;
  currentLeaveYear: number;
  currentLeaveYearKey: string;
  currentLeaveYearLabel: string;
  leaveYearStartDate: string;
  leaveYearEndDate: string;
  yearEndProcessingDate: string;
  nextLeaveYear: number;
  nextLeaveYearKey: string;
  nextLeaveYearLabel: string;
  nextLeaveYearStartDate: string;
  nextLeaveYearEndDate: string;
  todayInCompanyTimezone: string;
  isCurrentPeriodEnded: boolean;
  settlementPolicy: LeaveSettlementPolicyType;
  encashmentFormulaType: EncashmentFormulaType | null;
  encashmentDailyRate: number | null;
  encashmentMonthlySalary: number | null;
  encashmentSalaryDivisor: number | null;
  encashmentMultiplier: number | null;
  encashmentCurrency: string;
  updatedByUserId: string | null;
  updatedByName: string | null;
  updatedAt: string;
}

export interface UpsertLeaveYearConfigPayload {
  companyId?: string;
  financialYearType?: FinancialYearType;
  startMonth?: number;
  startDay?: number;
  endMonth?: number;
  endDay?: number;
  customStartDate?: string | null;
  customEndDate?: string | null;
  referenceYear?: number;
  timezone?: string;
  settlementPolicy?: LeaveSettlementPolicyType;
  encashmentFormulaType?: EncashmentFormulaType | null;
  encashmentDailyRate?: number | null;
  encashmentMonthlySalary?: number | null;
  encashmentSalaryDivisor?: number | null;
  encashmentMultiplier?: number | null;
  encashmentCurrency?: string;
  changeReason?: string;
  updatedByName?: string;
}

export interface EmployeeEncashmentRateItem {
  id: string;
  companyId: string;
  employeeId: string;
  monthlySalary: number | null;
  dailyRateOverride: number | null;
  currency: string;
  updatedAt: string;
}

export interface SettlementPreviewItem {
  employeeId: string;
  employeeName: string;
  employmentStatus: string;
  leaveType: LeaveType;
  leaveTypeDisplayName: string;
  openingAllocatedDays: number;
  usedDays: number;
  pendingDays: number;
  remainingDays: number;
  eligible: boolean;
  eligibilityReason: string;
  projectedAction: YearEndTransactionType;
  newlyAllocatedDays: number;
  carriedForwardDays: number;
  lapsedDays: number;
  encashedDays: number;
  dailyRateUsed: number | null;
  encashmentAmount: number;
  currency: string;
}

export interface SettlementPreviewResponse {
  config: LeaveYearConfigItem;
  items: SettlementPreviewItem[];
  summary: {
    totalEmployees: number;
    eligibleEntries: number;
    ineligibleEntries: number;
    totalLapsedDays: number;
    totalCarriedForwardDays: number;
    totalEncashedDays: number;
    totalEncashmentAmount: number;
    currency: string;
  };
}

export interface LeaveYearEndRunItem {
  id: string;
  companyId: string;
  leaveYearKey: string;
  leaveYearLabel: string;
  periodStartDate: string;
  periodEndDate: string;
  nextLeaveYear: number;
  policyApplied: LeaveSettlementPolicyType;
  status: YearEndRunStatus;
  triggeredBy: string;
  triggeredByName?: string | null;
  totalEmployees: number;
  processedEntries: number;
  skippedEntries: number;
  failedEntries: number;
  totalLapsedDays: number;
  totalCarriedForwardDays: number;
  totalEncashedDays: number;
  totalEncashmentAmount: number;
  errorSummary?: string | null;
  startedAt: string;
  completedAt?: string | null;
}

export interface LeaveYearEndTransactionItem {
  id: string;
  runId: string;
  companyId: string;
  leaveYearKey: string;
  leaveYear: number;
  nextLeaveYear: number;
  employeeId: string;
  employeeName?: string | null;
  leaveType: LeaveType;
  policyApplied: LeaveSettlementPolicyType;
  transactionType: YearEndTransactionType;
  openingAllocatedDays: number;
  usedDays: number;
  pendingDays: number;
  remainingDays: number;
  eligibleDays: number;
  newlyAllocatedDays: number;
  carriedForwardDays: number;
  lapsedDays: number;
  encashedDays: number;
  dailyRateUsed?: number | null;
  encashmentAmount: number;
  currency?: string | null;
  paymentStatus?: EncashmentPaymentStatus | null;
  paymentReference?: string | null;
  paidAt?: string | null;
  calculationDetails?: Record<string, unknown> | null;
  notes?: string | null;
  processedAt: string;
}

export interface LeaveYearConfigAuditItem {
  id: string;
  companyId: string;
  action: string;
  previousValue?: Record<string, unknown> | null;
  newValue: Record<string, unknown>;
  changedByUserId?: string | null;
  changedByName?: string | null;
  reason?: string | null;
  createdAt: string;
}


