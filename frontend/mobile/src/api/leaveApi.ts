import { attendanceClient } from './client';

export type LeaveType = string;
export type LeaveDayType = 'FULL_DAY' | 'FIRST_HALF' | 'SECOND_HALF';
export type ApprovalStatus = 'PENDING' | 'APPROVED' | 'REJECTED' | 'CANCELLED';

export interface LeaveBalanceItem {
  leaveType: LeaveType;
  displayName: string;
  description?: string | null;
  year: number;
  leaveYearKey?: string;
  leaveYearLabel?: string;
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
  minApplicationDays?: number | null;
  maxConsecutiveDays: number | null;
  excludeWeekends: boolean;
  excludeHolidays: boolean;
  requiresDocument?: boolean;
  documentRequiredAfterDays?: number | null;
  allowNegativeBalance?: boolean;
  isPaid?: boolean;
  eligible?: boolean;
  ineligibleReason?: string | null;
  policyVersion?: number;
}

export interface CompOffSummary {
  totalEarned: number;
  usedDays?: number;
  expiredDays?: number;
  remainingCredits: number;
  pendingLeaveDays: number;
  availableDays: number;
}

export interface LeaveDaysBreakdown {
  totalDays: number;
  calendarDays: number;
  excludedWeekends: number;
  excludedHolidays: number;
  holidayNames: string[];
}

export interface LeaveRequestItem {
  id: string;
  companyId?: string;
  employeeId: string;
  leaveType: LeaveType;
  leaveYearKey?: string | null;
  dayType: LeaveDayType;
  startDate: string;
  endDate: string;
  totalDays: number;
  reason: string;
  attachmentUrl?: string | null;
  targetHrEmail?: string | null;
  status: ApprovalStatus;
  reviewedByName?: string | null;
  reviewedAt?: string | null;
  reviewComment?: string | null;
  metadata?: Record<string, any> | null;
  createdAt: string;
}

export interface CompOffGrantRequestItem {
  id: string;
  companyId?: string;
  employeeId: string;
  workedDate: string;
  daysRequested: number;
  workedHours?: number | null;
  attendanceSessionId?: string | null;
  reason: string;
  targetHrEmail?: string | null;
  status: ApprovalStatus;
  reviewedByName?: string | null;
  reviewedAt?: string | null;
  reviewComment?: string | null;
  metadata?: Record<string, any> | null;
  createdAt: string;
}

export interface LeaveLedgerTransactionItem {
  id: string;
  companyId: string;
  employeeId: string;
  leaveType: string;
  leaveYearKey: string;
  leaveYear: number;
  periodMonth?: string | null;
  transactionType: string;
  days: number;
  balanceAfter?: number | null;
  policyVersionNumber?: number | null;
  classificationAtEvent?: string | null;
  referenceId?: string | null;
  description?: string | null;
  createdAt: string;
}

export interface YearlySummaryItem {
  financialYear: string;
  leaveYearKey: string;
  leaveType: string;
  displayName: string;
  openingBalance: number;
  monthlyCredits: number;
  annualAllocation: number | null;
  totalEarned: number;
  usedLeaves: number;
  pendingLeaves: number;
  carryForward: number;
  expiredLeaves: number;
  adjustments: number;
  reversals: number;
  closingBalance: number;
  availableBalance: number | null;
}

export interface EligibleCompOffDate {
  workedDate: string;
  attendanceSessionId: string;
  workedHours: number;
  suggestedDays: 0.5 | 1;
  dayLabel: string;
}

function unwrap<T>(resData: any): T {
  if (resData && typeof resData === 'object' && 'data' in resData) {
    return resData.data as T;
  }
  return resData as T;
}

export async function getLeaveBalances(
  employeeId?: string,
  year?: number,
): Promise<{
  employeeId: string;
  companyId?: string;
  year: number;
  leaveYearKey?: string;
  leaveYearLabel?: string;
  leaveYearStartDate?: string;
  leaveYearEndDate?: string;
  availableYears?: number[];
  classification?: string;
  eligibilityDate?: string | null;
  balances: LeaveBalanceItem[];
  compOffSummary: CompOffSummary;
}> {
  const params: Record<string, any> = {};
  if (employeeId) params.employeeId = employeeId;
  if (year) params.year = year;
  const { data } = await attendanceClient.get('/leaves/balances', {
    params: Object.keys(params).length > 0 ? params : undefined,
  });
  return unwrap(data);
}

export async function getYearlyLeaveSummary(
  employeeId?: string,
  year?: number,
): Promise<{
  employeeId: string;
  availableYears: number[];
  summaries: Array<{
    year: number;
    leaveYearKey: string;
    leaveYearLabel: string;
    leaveYearStartDate: string;
    leaveYearEndDate: string;
    classification: string;
    eligibilityDate?: string | null;
    items: YearlySummaryItem[];
  }>;
}> {
  const params: Record<string, any> = {};
  if (employeeId) params.employeeId = employeeId;
  if (year) params.year = year;
  const { data } = await attendanceClient.get('/leaves/summary/yearly', {
    params: Object.keys(params).length > 0 ? params : undefined,
  });
  return unwrap(data);
}

export async function getLeaveHistory(params?: {
  employeeId?: string;
  year?: number;
  leaveYearKey?: string;
  leaveType?: string;
  transactionType?: string;
  status?: string;
}): Promise<{
  employeeId: string;
  transactions: LeaveLedgerTransactionItem[];
  leaveRequests: LeaveRequestItem[];
  compOffRequests: CompOffGrantRequestItem[];
}> {
  const { data } = await attendanceClient.get('/leaves/history', { params });
  return unwrap(data);
}

export async function previewLeaveDays(params: {
  startDate: string;
  endDate: string;
  leaveType: LeaveType;
  dayType: LeaveDayType;
}): Promise<LeaveDaysBreakdown> {
  const { data } = await attendanceClient.get('/leaves/preview', { params });
  return unwrap(data);
}

export async function getMyLeaves(employeeId?: string): Promise<LeaveRequestItem[]> {
  const { data } = await attendanceClient.get('/leaves/my', {
    params: employeeId ? { employeeId } : undefined,
  });
  return unwrap<LeaveRequestItem[]>(data) ?? [];
}

export async function applyLeave(payload: {
  leaveType: LeaveType;
  dayType: LeaveDayType;
  startDate: string;
  endDate: string;
  reason: string;
  attachmentUrl?: string;
  targetHrEmail?: string;
  employeeId?: string;
  metadata?: Record<string, any>;
}): Promise<LeaveRequestItem> {
  const { data } = await attendanceClient.post('/leaves/apply', payload);
  return unwrap(data);
}

export async function cancelLeave(
  id: string,
  payload?: { reason?: string; cancelDays?: number },
): Promise<LeaveRequestItem> {
  const { data } = await attendanceClient.post(
    `/leaves/${encodeURIComponent(id)}/cancel`,
    payload ?? {},
  );
  return unwrap(data);
}

export async function getMyCompOffs(employeeId?: string): Promise<{
  summary: CompOffSummary;
  requests: CompOffGrantRequestItem[];
}> {
  const { data } = await attendanceClient.get('/comp-offs/my', {
    params: employeeId ? { employeeId } : undefined,
  });
  return unwrap(data);
}

export async function getEligibleCompOffDates(employeeId?: string): Promise<EligibleCompOffDate[]> {
  try {
    const { data } = await attendanceClient.get('/comp-offs/eligible', {
      params: employeeId ? { employeeId } : undefined,
    });
    return unwrap<EligibleCompOffDate[]>(data) ?? [];
  } catch {
    return [];
  }
}

export async function requestCompOffGrant(payload: {
  workedDate: string;
  daysRequested: 0.5 | 1;
  attendanceSessionId?: string;
  workedHours?: number;
  reason: string;
  targetHrEmail?: string;
  employeeId?: string;
  metadata?: Record<string, any>;
}): Promise<CompOffGrantRequestItem> {
  const { data } = await attendanceClient.post('/comp-offs/request', payload);
  return unwrap(data);
}

export async function cancelCompOffGrant(id: string): Promise<CompOffGrantRequestItem> {
  const { data } = await attendanceClient.post(`/comp-offs/${encodeURIComponent(id)}/cancel`);
  return unwrap(data);
}

// HR Mobile Approval APIs
export async function listLeavesForHr(params?: { status?: ApprovalStatus; hrEmail?: string }): Promise<LeaveRequestItem[]> {
  const { data } = await attendanceClient.get('/leaves', { params });
  return unwrap<LeaveRequestItem[]>(data) ?? [];
}

export async function reviewLeaveAsHr(
  id: string,
  payload: { status: 'APPROVED' | 'REJECTED'; comment?: string; reviewerName?: string; reviewerEmail?: string },
): Promise<LeaveRequestItem> {
  const { data } = await attendanceClient.post(`/leaves/${encodeURIComponent(id)}/review`, payload);
  return unwrap(data);
}

export async function listCompOffsForHr(params?: { status?: ApprovalStatus; hrEmail?: string }): Promise<CompOffGrantRequestItem[]> {
  const { data } = await attendanceClient.get('/comp-offs', { params });
  return unwrap<CompOffGrantRequestItem[]>(data) ?? [];
}

export async function reviewCompOffAsHr(
  id: string,
  payload: { status: 'APPROVED' | 'REJECTED'; comment?: string; reviewerName?: string; reviewerEmail?: string },
): Promise<CompOffGrantRequestItem> {
  const { data } = await attendanceClient.post(`/comp-offs/${encodeURIComponent(id)}/review`, payload);
  return unwrap(data);
}
