import {
  AccrualFrequencyType,
  ApprovalStatus,
  FinancialYearType,
  LeaveDayType,
  LeaveEligibilityUnit,
  LeaveLedgerTransactionType,
  LeaveRoundingMode,
  LeaveSettlementPolicyType,
  PartialMonthProrationMode,
  YearEndRunStatus,
} from '@prisma/client';
import { LeaveController } from '../controllers/leave.controller';
import { CompOffService } from './comp-off.service';
import { LeaveCalculationEngineService } from './leave-calculation-engine.service';
import { LeaveMonthlyAccrualService } from './leave-monthly-accrual.service';
import { LeavePolicyService, SYSTEM_LEAVE_TYPES } from './leave-policy.service';
import { LeaveSettlementService } from './leave-settlement.service';
import { LeaveService } from './leave.service';

function createFullInMemoryPrisma() {
  const policies = new Map<string, any>();
  const policyVersions: any[] = [];
  const policyAudits: any[] = [];
  const balances = new Map<string, any>();
  const ledger: any[] = [];
  const accrualRuns = new Map<string, any>();
  const leaves = new Map<string, any>();
  const holidays = new Map<string, any>();
  const configs = new Map<string, any>();
  const compOffRequests = new Map<string, any>();
  const compOffCredits = new Map<string, any>();
  const attendanceSessions = new Map<string, any>();
  const audits: any[] = [];
  const empRates = new Map<string, any>();
  const yearEndRuns = new Map<string, any>();
  const yearEndTxs = new Map<string, any>();

  let seq = 1;
  const nextId = (p: string) => `${p}-${seq++}`;
  const matchesIn = (val: any, filter: any) => {
    if (filter === undefined) return true;
    if (filter && typeof filter === 'object' && Array.isArray(filter.in)) {
      return filter.in.includes(val);
    }
    return val === filter;
  };

  let failTxOnEmployee: string | null = null;
  let txChain: Promise<any> = Promise.resolve();

  const prisma: any = {
    setFailOnEmployee: (empCode: string | null) => {
      failTxOnEmployee = empCode;
    },
    $transaction: async (fn: (tx: any) => Promise<any>) => {
      const runTx = async () => {
        const snapPolicies = new Map(Array.from(policies.entries()).map(([k, v]) => [k, { ...v }]));
        const snapBalances = new Map(Array.from(balances.entries()).map(([k, v]) => [k, { ...v }]));
        const snapLeaves = new Map(Array.from(leaves.entries()).map(([k, v]) => [k, { ...v }]));
        const snapLedgerLen = ledger.length;
        const snapCredits = new Map(Array.from(compOffCredits.entries()).map(([k, v]) => [k, { ...v }]));
        try {
          return await fn(prisma);
        } catch (err) {
          policies.clear();
          snapPolicies.forEach((v, k) => policies.set(k, v));
          balances.clear();
          snapBalances.forEach((v, k) => balances.set(k, v));
          leaves.clear();
          snapLeaves.forEach((v, k) => leaves.set(k, v));
          ledger.length = snapLedgerLen;
          compOffCredits.clear();
          snapCredits.forEach((v, k) => compOffCredits.set(k, v));
          throw err;
        }
      };
      const next = txChain.then(runTx, runTx);
      txChain = next.catch(() => {});
      return next;
    },
    leaveYearConfig: {
      findUnique: async ({ where }: any) => configs.get(where.companyId) ?? null,
      findMany: async () => Array.from(configs.values()),
      upsert: async ({ where, create, update }: any) => {
        const cur = configs.get(where.companyId);
        const row = cur
          ? { ...cur, ...update, updatedAt: new Date() }
          : { id: nextId('cfg'), createdAt: new Date(), updatedAt: new Date(), ...create };
        configs.set(where.companyId, row);
        return row;
      },
      update: async ({ where, data }: any) => {
        const cur = configs.get(where.companyId);
        const row = { ...cur, ...data, updatedAt: new Date() };
        configs.set(where.companyId, row);
        return row;
      },
    },
    leaveYearConfigAudit: {
      create: async ({ data }: any) => {
        const row = { id: nextId('cfga'), createdAt: new Date(), ...data };
        audits.push(row);
        return row;
      },
      findMany: async ({ where }: any = {}) =>
        audits.filter((a) => !where?.companyId || a.companyId === where.companyId),
    },
    leavePolicy: {
      upsert: async ({ where, create }: any) => {
        const compId = where.companyId_leaveType?.companyId ?? create.companyId ?? 'DEFAULT';
        const lt = where.companyId_leaveType?.leaveType ?? where.leaveType;
        const k = `${compId}:${lt}`;
        if (!policies.has(k)) {
          policies.set(k, {
            id: nextId('pol'),
            companyId: compId,
            currentVersion: 1,
            effectiveFrom: new Date(),
            effectiveTo: null,
            isActive: true,
            ...create,
          });
        }
        return policies.get(k);
      },
      findMany: async ({ where }: any = {}) =>
        Array.from(policies.values()).filter((p) => {
          if (where?.companyId && p.companyId !== where.companyId) return false;
          if (where?.isActive !== undefined && p.isActive !== where.isActive) return false;
          return true;
        }),
      findUnique: async ({ where }: any) => {
        const compId = where.companyId_leaveType?.companyId ?? 'DEFAULT';
        const lt = where.companyId_leaveType?.leaveType ?? where.leaveType;
        return policies.get(`${compId}:${lt}`) ?? null;
      },
      create: async ({ data }: any) => {
        const row = { id: nextId('pol'), createdAt: new Date(), updatedAt: new Date(), ...data };
        policies.set(`${row.companyId}:${row.leaveType}`, row);
        return row;
      },
      update: async ({ where, data }: any) => {
        const compId = where.companyId_leaveType?.companyId ?? 'DEFAULT';
        const lt = where.companyId_leaveType?.leaveType ?? where.leaveType;
        const k = `${compId}:${lt}`;
        const cur = policies.get(k);
        const upd = { ...cur, ...data, updatedAt: new Date() };
        policies.set(k, upd);
        return upd;
      },
      delete: async ({ where }: any) => {
        const compId = where.companyId_leaveType?.companyId ?? 'DEFAULT';
        const lt = where.companyId_leaveType?.leaveType ?? where.leaveType;
        const k = `${compId}:${lt}`;
        const cur = policies.get(k);
        policies.delete(k);
        return cur;
      },
    },
    leavePolicyVersion: {
      findMany: async ({ where }: any = {}) =>
        policyVersions.filter(
          (v) =>
            (!where?.companyId || v.companyId === where.companyId) &&
            (!where?.leaveType || v.leaveType === where.leaveType),
        ),
      create: async ({ data }: any) => {
        const row = { id: nextId('pv'), createdAt: new Date(), ...data };
        policyVersions.push(row);
        return row;
      },
      updateMany: async ({ where, data }: any) => {
        let count = 0;
        for (const v of policyVersions) {
          if (v.policyId === where.policyId && v.effectiveTo === null) {
            Object.assign(v, data);
            count += 1;
          }
        }
        return { count };
      },
    },
    leavePolicyAuditLog: {
      findMany: async ({ where }: any = {}) =>
        policyAudits
          .filter(
            (a) =>
              (!where?.companyId || a.companyId === where.companyId) &&
              (!where?.leaveType || a.leaveType === where.leaveType),
          )
          .slice()
          .reverse(),
      create: async ({ data }: any) => {
        const row = { id: nextId('pa'), createdAt: new Date(), ...data };
        policyAudits.push(row);
        return row;
      },
    },
    leaveBalance: {
      upsert: async ({ where, create, update }: any) => {
        const ref = where.companyId_employeeId_year_leaveType ?? where.employeeId_year_leaveType;
        const compId = ref.companyId ?? create.companyId ?? 'DEFAULT';
        const key = `${compId}:${ref.employeeId}:${ref.year}:${ref.leaveType}`;
        const existing = balances.get(key);
        if (existing) {
          const next = { ...existing };
          if (update?.allocatedDays?.increment !== undefined) next.allocatedDays += update.allocatedDays.increment;
          else if (update?.allocatedDays !== undefined) next.allocatedDays = update.allocatedDays;
          if (update?.creditedDays?.increment !== undefined) next.creditedDays += update.creditedDays.increment;
          else if (update?.creditedDays !== undefined) next.creditedDays = update.creditedDays;
          if (update?.carriedForwardDays !== undefined) next.carriedForwardDays = update.carriedForwardDays;
          if (update?.newlyAllocatedDays !== undefined) next.newlyAllocatedDays = update.newlyAllocatedDays;
          if (update?.adjustmentDays !== undefined) next.adjustmentDays = update.adjustmentDays;
          balances.set(key, next);
          return next;
        }
        const created = {
          id: nextId('bal'),
          companyId: compId,
          openingBalance: 0,
          creditedDays: 0,
          carriedForwardDays: 0,
          adjustmentDays: 0,
          reversedDays: 0,
          expiredDays: 0,
          usedDays: 0,
          pendingDays: 0,
          ...create,
        };
        balances.set(key, created);
        return created;
      },
      create: async ({ data }: any) => {
        if (failTxOnEmployee && data.employeeId === failTxOnEmployee) {
          throw new Error(`Simulated DB write error for ${failTxOnEmployee}`);
        }
        const compId = data.companyId ?? 'DEFAULT';
        const key = `${compId}:${data.employeeId}:${data.year}:${data.leaveType}`;
        const created = {
          id: nextId('bal'),
          openingBalance: 0,
          creditedDays: 0,
          carriedForwardDays: 0,
          adjustmentDays: 0,
          reversedDays: 0,
          expiredDays: 0,
          usedDays: 0,
          pendingDays: 0,
          ...data,
        };
        balances.set(key, created);
        return created;
      },
      findMany: async ({ where }: any = {}) =>
        Array.from(balances.values()).filter((b) => {
          if (where?.companyId && b.companyId !== where.companyId) return false;
          if (where?.employeeId && !matchesIn(b.employeeId, where.employeeId)) return false;
          if (where?.year !== undefined && b.year !== where.year) return false;
          return true;
        }),
      findUnique: async ({ where }: any) => {
        const ref = where.companyId_employeeId_year_leaveType ?? where.employeeId_year_leaveType;
        const compId = ref.companyId ?? 'DEFAULT';
        return balances.get(`${compId}:${ref.employeeId}:${ref.year}:${ref.leaveType}`) ?? null;
      },
      update: async ({ where, data }: any) => {
        const ref = where.companyId_employeeId_year_leaveType ?? where.employeeId_year_leaveType;
        const entry = Array.from(balances.entries()).find(
          ([, v]) =>
            v.id === where.id ||
            (ref &&
              v.companyId === (ref.companyId ?? 'DEFAULT') &&
              v.employeeId === ref.employeeId &&
              v.year === ref.year &&
              v.leaveType === ref.leaveType),
        );
        if (!entry) throw new Error('Balance not found');
        const [key, cur] = entry;
        if (failTxOnEmployee && cur.employeeId === failTxOnEmployee) {
          throw new Error(`Simulated balance update failure for ${cur.employeeId}`);
        }
        const next = { ...cur };
        if (data.pendingDays?.increment !== undefined) next.pendingDays += data.pendingDays.increment;
        else if (data.pendingDays !== undefined) next.pendingDays = data.pendingDays;
        if (data.usedDays !== undefined) next.usedDays = data.usedDays;
        if (data.reversedDays !== undefined) next.reversedDays = data.reversedDays;
        if (data.allocatedDays !== undefined) next.allocatedDays = data.allocatedDays;
        if (data.creditedDays !== undefined) next.creditedDays = data.creditedDays;
        if (data.adjustmentDays !== undefined) next.adjustmentDays = data.adjustmentDays;
        if (data.expiredDays?.increment !== undefined) next.expiredDays += data.expiredDays.increment;
        if (data.leaveYearKey !== undefined) next.leaveYearKey = data.leaveYearKey;
        balances.set(key, next);
        return next;
      },
      deleteMany: async () => ({ count: 0 }),
    },
    leaveLedgerTransaction: {
      findMany: async ({ where }: any = {}) =>
        ledger
          .filter((t) => {
            if (where?.companyId && t.companyId !== where.companyId) return false;
            if (where?.employeeId && !matchesIn(t.employeeId, where.employeeId)) return false;
            if (where?.leaveYearKey && t.leaveYearKey !== where.leaveYearKey) return false;
            if (where?.leaveYear !== undefined && t.leaveYear !== where.leaveYear) return false;
            if (where?.leaveType && t.leaveType !== where.leaveType) return false;
            if (where?.transactionType && !matchesIn(t.transactionType, where.transactionType)) return false;
            return true;
          })
          .slice()
          .reverse(),
      create: async ({ data }: any) => {
        if (data.idempotencyKey && ledger.some((t) => t.idempotencyKey === data.idempotencyKey)) {
          const err: any = new Error('Unique constraint failed');
          err.code = 'P2002';
          throw err;
        }
        const row = { id: nextId('ltx'), createdAt: new Date(), ...data };
        ledger.push(row);
        return row;
      },
    },
    monthlyAccrualJobRun: {
      upsert: async ({ where, create, update }: any) => {
        const ref = where.companyId_leaveYearKey_periodMonth;
        const k = `${ref.companyId}:${ref.leaveYearKey}:${ref.periodMonth}`;
        const cur = accrualRuns.get(k);
        const row = cur
          ? { ...cur, ...update, updatedAt: new Date() }
          : { id: nextId('mrun'), creditedCount: 0, skippedCount: 0, failedCount: 0, ...create };
        accrualRuns.set(k, row);
        return row;
      },
      update: async ({ where, data }: any) => {
        for (const [k, v] of accrualRuns.entries()) {
          if (v.id === where.id) {
            const next = { ...v, ...data, updatedAt: new Date() };
            accrualRuns.set(k, next);
            return next;
          }
        }
        throw new Error('JobRun not found');
      },
      findMany: async ({ where }: any = {}) =>
        Array.from(accrualRuns.values()).filter((r) => !where?.companyId || r.companyId === where.companyId),
    },
    publicHoliday: {
      findMany: async ({ where }: any = {}) =>
        Array.from(holidays.values()).filter(
          (h) =>
            (!where?.companyId || h.companyId === where.companyId) &&
            (!where?.date?.gte || h.date >= where.date.gte) &&
            (!where?.date?.lte || h.date <= where.date.lte),
        ),
      upsert: async ({ where, create, update }: any) => {
        const compId = where.companyId_date?.companyId ?? create.companyId ?? 'DEFAULT';
        const d = where.companyId_date?.date ?? where.date;
        const k = `${compId}:${d.toISOString().split('T')[0]}`;
        const row = holidays.get(k) ? { ...holidays.get(k), ...update } : { id: nextId('hol'), ...create };
        holidays.set(k, row);
        return row;
      },
      findFirst: async () => null,
      delete: async () => {},
    },
    leaveRequest: {
      count: async () => leaves.size,
      create: async ({ data }: any) => {
        const row = { createdAt: new Date(), updatedAt: new Date(), ...data };
        leaves.set(row.id, row);
        return row;
      },
      findUnique: async ({ where }: any) => leaves.get(where.id) ?? null,
      findFirst: async () => null,
      findMany: async ({ where }: any = {}) =>
        Array.from(leaves.values()).filter((l) => {
          if (where?.companyId && l.companyId !== where.companyId) return false;
          if (where?.employeeId && !matchesIn(l.employeeId, where.employeeId)) return false;
          if (where?.leaveType && l.leaveType !== where.leaveType) return false;
          if (where?.status && !matchesIn(l.status, where.status)) return false;
          if (where?.startDate?.lte && l.startDate > where.startDate.lte) return false;
          if (where?.endDate?.gte && l.endDate < where.endDate.gte) return false;
          return true;
        }),
      updateMany: async ({ where, data }: any) => {
        const cur = leaves.get(where.id);
        if (!cur || (where.status && cur.status !== where.status)) return { count: 0 };
        leaves.set(where.id, { ...cur, ...data, updatedAt: new Date() });
        return { count: 1 };
      },
      update: async ({ where, data }: any) => {
        const cur = leaves.get(where.id);
        const next = { ...cur, ...data, updatedAt: new Date() };
        leaves.set(where.id, next);
        return next;
      },
    },
    compOffGrantRequest: {
      count: async () => compOffRequests.size,
      create: async ({ data }: any) => {
        const row = { createdAt: new Date(), updatedAt: new Date(), ...data };
        compOffRequests.set(row.id, row);
        return row;
      },
      findUnique: async ({ where }: any) => compOffRequests.get(where.id) ?? null,
      findFirst: async ({ where }: any = {}) =>
        Array.from(compOffRequests.values()).find(
          (r) =>
            (!where.companyId || r.companyId === where.companyId) &&
            matchesIn(r.employeeId, where.employeeId) &&
            matchesIn(r.status, where.status) &&
            (!where.workedDate || r.workedDate.getTime() === where.workedDate.getTime()),
        ) ?? null,
      findMany: async ({ where }: any = {}) =>
        Array.from(compOffRequests.values()).filter(
          (r) => !where?.employeeId || matchesIn(r.employeeId, where.employeeId),
        ),
      updateMany: async ({ where, data }: any) => {
        const cur = compOffRequests.get(where.id);
        if (!cur || cur.status !== where.status) return { count: 0 };
        compOffRequests.set(where.id, { ...cur, ...data });
        return { count: 1 };
      },
      update: async ({ where, data }: any) => {
        const cur = compOffRequests.get(where.id);
        const next = { ...cur, ...data };
        compOffRequests.set(where.id, next);
        return next;
      },
    },
    compOffCredit: {
      create: async ({ data }: any) => {
        const row = { id: nextId('coc'), createdAt: new Date(), ...data };
        compOffCredits.set(row.id, row);
        return row;
      },
      findMany: async ({ where }: any = {}) =>
        Array.from(compOffCredits.values()).filter((c) => {
          if (where?.companyId && c.companyId !== where.companyId) return false;
          if (where?.employeeId && !matchesIn(c.employeeId, where.employeeId)) return false;
          if (where?.isExpired !== undefined && Boolean(c.isExpired) !== where.isExpired) return false;
          if (where?.remainingDays?.gt !== undefined && !(c.remainingDays > where.remainingDays.gt)) return false;
          if (where?.expiresAt?.lt && (!c.expiresAt || !(c.expiresAt < where.expiresAt.lt))) return false;
          return true;
        }),
      updateMany: async ({ where, data }: any) => {
        const cur = compOffCredits.get(where.id);
        if (!cur || Boolean(cur.isExpired) !== where.isExpired) return { count: 0 };
        compOffCredits.set(where.id, { ...cur, ...data });
        return { count: 1 };
      },
      update: async ({ where, data }: any) => {
        const cur = compOffCredits.get(where.id);
        const next = { ...cur, ...data };
        compOffCredits.set(where.id, next);
        return next;
      },
    },
    attendanceSession: {
      findMany: async ({ where }: any = {}) =>
        Array.from(attendanceSessions.values()).filter(
          (s) => !where?.employeeId || matchesIn(s.employeeId, where.employeeId),
        ),
    },
    employeeEncashmentRate: {
      findMany: async () => Array.from(empRates.values()),
    },
    leaveYearEndRun: {
      findUnique: async () => null,
      findMany: async () => Array.from(yearEndRuns.values()),
    },
    leaveYearEndTransaction: {
      findMany: async () => Array.from(yearEndTxs.values()),
    },
  };

  return { prisma, ledger, policies, balances, compOffCredits, leaves };
}

describe('Complete DOJ-Based Company-Wise Dynamic Leave Engine (Part 10 Edge-Case Matrix)', () => {
  let store: ReturnType<typeof createFullInMemoryPrisma>;
  let engine: LeaveCalculationEngineService;
  let policyService: LeavePolicyService;
  let settlementService: LeaveSettlementService;
  let accrualService: LeaveMonthlyAccrualService;
  let compOffService: CompOffService;
  let leaveService: LeaveService;
  let controller: LeaveController;

  const employeesRegistry = new Map<string, any>();

  const provider: any = {
    resolveEmployeeIdentifiers: async (id: string) => [id],
    getEmployeeContactInfo: async (id: string) => employeesRegistry.get(id) ?? null,
    getHierarchyApprovers: async () => null,
    setEmployeeLeaveStatus: async () => true,
    listEmployeesForSettlement: async (companyId?: string) =>
      Array.from(employeesRegistry.values()).filter(
        (e) => !companyId || (e.companyId || 'DEFAULT') === companyId,
      ),
  };

  beforeEach(async () => {
    store = createFullInMemoryPrisma();
    employeesRegistry.clear();
    engine = new LeaveCalculationEngineService();
    policyService = new LeavePolicyService(store.prisma, engine);
    settlementService = new LeaveSettlementService(store.prisma, policyService, provider);
    compOffService = new CompOffService(
      store.prisma,
      policyService,
      provider,
      { sendNotification: async () => {} } as any,
      settlementService,
    );
    accrualService = new LeaveMonthlyAccrualService(
      store.prisma,
      policyService,
      engine,
      provider,
      settlementService,
    );
    leaveService = new LeaveService(
      store.prisma,
      policyService,
      compOffService,
      provider,
      { sendNotification: async () => {} } as any,
      settlementService,
      engine,
      accrualService,
    );
    controller = new LeaveController(leaveService, policyService, settlementService, accrualService);
  });

  it('TC-A1..A11: handles exact calendar DOJ edge cases (today, yesterday, Feb 29, month-end, completion boundary, future DOJ, missing DOJ, terminated/reactivated)', () => {
    // TC-A1: Joined today
    const eToday = engine.evaluateEligibility({
      dateOfJoining: '2026-12-11',
      asOfDate: '2026-12-11',
      durationValue: 6,
      unit: LeaveEligibilityUnit.MONTHS,
    });
    expect(eToday.classification).toBe('NEW_JOINER');
    expect(eToday.eligibilityDate).toBe('2027-06-11');

    // TC-A2: Joined Feb 29 leap day + 12 months => completes Feb 28 2025
    const eLeap = engine.evaluateEligibility({
      dateOfJoining: '2024-02-29',
      asOfDate: '2025-02-27',
      durationValue: 12,
      unit: LeaveEligibilityUnit.MONTHS,
    });
    expect(eLeap.eligibilityDate).toBe('2025-02-28');
    expect(eLeap.classification).toBe('NEW_JOINER');
    expect(
      engine.evaluateEligibility({
        dateOfJoining: '2024-02-29',
        asOfDate: '2025-02-28',
        durationValue: 12,
        unit: LeaveEligibilityUnit.MONTHS,
      }).classification,
    ).toBe('OLD_EMPLOYEE');

    // TC-A3: Joined Aug 31 + 6 months => Feb 28 (exact calendar clamping, NOT 180 days)
    expect(
      engine.evaluateEligibility({
        dateOfJoining: '2026-08-31',
        asOfDate: '2027-02-27',
        durationValue: 6,
        unit: LeaveEligibilityUnit.MONTHS,
      }),
    ).toMatchObject({ isNewJoiner: true, eligibilityDate: '2027-02-28' });
    expect(
      engine.evaluateEligibility({
        dateOfJoining: '2026-08-31',
        asOfDate: '2027-02-28',
        durationValue: 6,
        unit: LeaveEligibilityUnit.MONTHS,
      }),
    ).toMatchObject({ isNewJoiner: false, classification: 'OLD_EMPLOYEE' });

    // TC-A4: Future DOJ -> 0 credits
    const eFuture = engine.evaluateEligibility({
      dateOfJoining: '2027-01-15',
      asOfDate: '2026-12-11',
      durationValue: 6,
      unit: LeaveEligibilityUnit.MONTHS,
    });
    expect(eFuture.classification).toBe('FUTURE_JOINER');

    // TC-A5: Missing DOJ -> safe fallback to OLD_EMPLOYEE
    expect(
      engine.evaluateEligibility({
        dateOfJoining: null,
        asOfDate: '2026-12-11',
        durationValue: 6,
        unit: LeaveEligibilityUnit.MONTHS,
      }),
    ).toMatchObject({ hasMissingDoj: true, classification: 'OLD_EMPLOYEE' });

    // TC-A6: Terminated employee -> INACTIVE
    expect(
      engine.evaluateEligibility({
        dateOfJoining: '2026-09-01',
        asOfDate: '2026-12-11',
        durationValue: 6,
        unit: LeaveEligibilityUnit.MONTHS,
        employmentStatus: 'TERMINATED',
      }).classification,
    ).toBe('INACTIVE');
  });

  it('TC-B1..B5: does NOT reset 6-month probation at Financial Year boundary and splits accrual across New Joiner -> Old Employee mid-FY', async () => {
    await store.prisma.leaveYearConfig.upsert({
      where: { companyId: 'CORP_APR' },
      update: {},
      create: {
        companyId: 'CORP_APR',
        companyName: 'Corp Apr',
        financialYearType: FinancialYearType.APRIL_MARCH,
        startMonth: 4,
        startDay: 1,
        endMonth: 3,
        endDay: 31,
        activePeriodStart: new Date('2026-04-01T00:00:00Z'),
        activePeriodEnd: new Date('2027-03-31T00:00:00Z'),
        activeLeaveYear: 2026,
        timezone: 'UTC',
        settlementPolicy: LeaveSettlementPolicyType.RESET_LAPSE,
      },
    });
    const compCfg = await settlementService.upsertConfig(
      {
        companyId: 'CORP_APR',
        financialYearType: FinancialYearType.APRIL_MARCH,
        startMonth: 4,
        startDay: 1,
        endMonth: 3,
        endDay: 31,
        referenceYear: 2026,
        timezone: 'UTC',
      },
      { userId: 'ADM', name: 'Admin' },
    );

    await settlementService.updateCompanyLeaveRules(
      {
        newJoinerProbationMonths: 6,
        newJoinerMaxPerMonth: 1,
        newJoinerPartialMonthMode: PartialMonthProrationMode.CUTOFF_DAY,
        newJoinerCutoffDay: 15,
        oldEmployeeCreditMethod: AccrualFrequencyType.MONTHLY,
        oldEmployeeMonthlyAllocation: 1.5,
      },
      { userId: 'ADM' },
      'CORP_APR',
    );

    const policy = await policyService.createPolicy(
      {
        companyId: 'CORP_APR',
        leaveType: 'PRIVILEGE',
        displayName: 'Privilege Leave',
        annualQuotaDays: 18,
      },
      { userId: 'ADM' },
      'CORP_APR',
    );

    // Joined Feb 1, 2026 (2m before Apr-Mar FY 2026-27 started). On Apr 1, only 2 months elapsed -> still NEW_JOINER through Jul 31!
    // Transition happens Aug 1, 2026 (6m from Feb 1): Apr..Jul = 4m * 1d = 4d, Aug..Dec = 5m * 1.5d = 7.5d => total 11.5d by Dec 15!
    const refreshedCfg = await settlementService.getCompanyConfig('CORP_APR', new Date('2026-12-15T00:00:00Z'));
    const calc = engine.calculatePeriodCreditSchedule({
      company: accrualService.toCompanyRuleParameters(refreshedCfg),
      livePolicy: policy,
      policyVersions: [],
      dateOfJoining: '2026-02-01',
      employmentStatus: 'ACTIVE',
      asOfDate: '2026-12-15',
    });

    expect(calc.asOfEligibility.classification).toBe('OLD_EMPLOYEE');
    expect(calc.asOfEligibility.eligibilityDate).toBe('2026-08-01');
    const apr = calc.schedule.find((s) => s.periodMonth === '2026-04')!;
    const aug = calc.schedule.find((s) => s.periodMonth === '2026-08')!;
    expect(apr.classification).toBe('NEW_JOINER');
    expect(apr.creditDays).toBe(1);
    expect(aug.classification).toBe('OLD_EMPLOYEE');
    expect(aug.creditDays).toBe(1.5);
    expect(calc.totalEarnedToDate).toBe(11.5);
    expect(compCfg.currentLeaveYearLabel).toBe('2026–2027');
  });

  it('TC-C1..C4 & G1..G2: maintains company isolation, policy versioning audit history, duplicate-safe accrual job runs, and partial failure retry', async () => {
    for (const cid of ['ACME', 'BETA']) {
      await store.prisma.leaveYearConfig.upsert({
        where: { companyId: cid },
        update: {},
        create: {
          companyId: cid,
          companyName: cid,
          financialYearType: FinancialYearType.JANUARY_DECEMBER,
          startMonth: 1,
          startDay: 1,
          endMonth: 12,
          endDay: 31,
          activePeriodStart: new Date('2026-01-01T00:00:00Z'),
          activePeriodEnd: new Date('2026-12-31T00:00:00Z'),
          activeLeaveYear: 2026,
          timezone: 'UTC',
          settlementPolicy: LeaveSettlementPolicyType.RESET_LAPSE,
        },
      });
    }
    await settlementService.upsertConfig(
      { companyId: 'ACME', financialYearType: FinancialYearType.JANUARY_DECEMBER, referenceYear: 2026 },
      { userId: 'ADM' },
    );
    await settlementService.upsertConfig(
      { companyId: 'BETA', financialYearType: FinancialYearType.JANUARY_DECEMBER, referenceYear: 2026 },
      { userId: 'ADM' },
    );

    await settlementService.updateCompanyLeaveRules(
      { newJoinerProbationMonths: 6, newJoinerMaxPerMonth: 1 },
      { userId: 'ADM' },
      'ACME',
    );
    await settlementService.updateCompanyLeaveRules(
      { newJoinerProbationMonths: 3, newJoinerMaxPerMonth: 2 },
      { userId: 'ADM' },
      'BETA',
    );

    const acmePol = await policyService.createPolicy(
      { companyId: 'ACME', leaveType: 'WELLNESS', displayName: 'Wellness', annualQuotaDays: 12, effectiveFrom: '2026-01-01' },
      { userId: 'ADM', name: 'Admin' },
      'ACME',
    );
    expect(acmePol.currentVersion).toBe(1);

    // Update policy to v2: versions and audit logs recorded; BETA remains isolated
    const updatedPol = await policyService.updatePolicy(
      'WELLNESS',
      { annualQuotaDays: 24, effectiveFrom: '2026-07-01', changeReason: 'Mid-year increase' },
      { userId: 'ADM', name: 'Admin' },
      'ACME',
    );
    expect(updatedPol.currentVersion).toBe(2);
    expect((await policyService.getPolicyVersions('WELLNESS', 'ACME')).length).toBe(2);
    expect((await policyService.getPolicyAuditLogs('ACME', 'WELLNESS')).length).toBe(2);
    await expect(policyService.getPolicyByType('WELLNESS', 'BETA')).rejects.toThrow(/not found/i);

    // Consistency validation blocks contradictory rules
    await expect(
      policyService.updatePolicy(
        'WELLNESS',
        { minApplicationDays: 5, maxConsecutiveDays: 2 },
        { userId: 'ADM' },
        'ACME',
      ),
    ).rejects.toThrow(/minApplicationDays/i);

    employeesRegistry.set('ACME-1', {
      employeeCode: 'ACME-1',
      companyId: 'ACME',
      dateOfJoining: '2026-10-01',
      employmentStatus: 'ACTIVE',
      email: 'acme1@acme.com',
    });
    employeesRegistry.set('ACME-2', {
      employeeCode: 'ACME-2',
      companyId: 'ACME',
      dateOfJoining: '2026-10-01',
      employmentStatus: 'ACTIVE',
      email: 'acme2@acme.com',
    });

    // Simulate ACME-2 failing inside accrual job, then retrying
    store.prisma.setFailOnEmployee('ACME-2');
    const partialRun = await accrualService.runAccrualForCompany({
      companyId: 'ACME',
      triggeredBy: 'CRON',
      now: new Date('2026-12-10T00:00:00Z'),
    });
    expect(partialRun.status).toBe(YearEndRunStatus.PARTIAL);
    expect(partialRun.creditedCount).toBeGreaterThan(0);
    expect(partialRun.failedCount).toBe(1);

    // Retry with DB healthy: ACME-1 skipped cleanly (idempotency!), ACME-2 credited!
    store.prisma.setFailOnEmployee(null);
    const retryRun = await accrualService.runAccrualForCompany({
      companyId: 'ACME',
      triggeredBy: 'RETRY',
      now: new Date('2026-12-10T00:00:00Z'),
    });
    expect(retryRun.status).toBe(YearEndRunStatus.COMPLETED);
    expect(retryRun.failedCount).toBe(0);

    // Running cron a third time produces 0 new credits (idempotent!)
    const thirdRun = await accrualService.runAccrualForCompany({
      companyId: 'ACME',
      triggeredBy: 'CRON',
      now: new Date('2026-12-10T00:00:00Z'),
    });
    expect(thirdRun.creditedCount).toBe(0);
  });

  it('TC-D1..D7, E1..E4, G3..G6: enforces partial cancel, supporting document, Comp-Off expiry, concurrent review guard & employee isolation', async () => {
    await settlementService.updateCompanyLeaveRules(
      {
        newJoinerProbationMonths: 6,
        newJoinerMaxPerMonth: 1,
        compOffEnabled: true,
        compOffDefaultExpiryDays: 30,
      },
      { userId: 'ADM' },
      'DEFAULT',
    );
    await policyService.updatePolicy(
      SYSTEM_LEAVE_TYPES.CASUAL,
      { excludeWeekends: false, excludeHolidays: false },
      { userId: 'ADM' },
      'DEFAULT',
    );
    await policyService.createPolicy(
      {
        companyId: 'DEFAULT',
        leaveType: 'MEDICAL',
        displayName: 'Medical Leave',
        annualQuotaDays: 12,
        requiresDocument: true,
        documentRequiredAfterDays: 2,
        excludeWeekends: false,
        excludeHolidays: false,
      },
      { userId: 'ADM' },
      'DEFAULT',
    );

    employeesRegistry.set('EMP-2Y', {
      employeeCode: 'EMP-2Y',
      companyId: 'DEFAULT',
      dateOfJoining: '2024-01-01',
      employmentStatus: 'ACTIVE',
      email: 'emp2y@company.com',
    });

    // Supporting document validation on MEDICAL > 2d
    await expect(
      leaveService.applyLeave('EMP-2Y', {
        leaveType: 'MEDICAL',
        dayType: LeaveDayType.FULL_DAY,
        startDate: '2026-06-01',
        endDate: '2026-06-03',
        reason: 'Hospitalization recovery days',
      }),
    ).rejects.toThrow(/Supporting document is required/i);

    const medReq = await leaveService.applyLeave('EMP-2Y', {
      leaveType: 'MEDICAL',
      dayType: LeaveDayType.FULL_DAY,
      startDate: '2026-06-01',
      endDate: '2026-06-03',
      reason: 'Hospitalization recovery days',
      attachmentUrl: 'https://docs.company.com/med-cert.pdf',
    });

    const adminAuth = { userId: 'ADM-1', employeeId: 'ADM-1', roles: ['ADMIN'] };
    // Concurrent review race: Promise.all settles 1 APPROVED and rejects 1 CONFLICT!
    const results = await Promise.allSettled([
      leaveService.reviewLeave(medReq.id, 'ADM-1', { status: 'APPROVED' }, adminAuth),
      leaveService.reviewLeave(medReq.id, 'ADM-1', { status: 'APPROVED' }, adminAuth),
    ]);
    expect(results.filter((r) => r.status === 'fulfilled').length).toBe(1);
    expect(results.filter((r) => r.status === 'rejected').length).toBe(1);

    // Partial cancellation of 1d on approved 3d leave restores 1d (used: 3, reversed: 1, avail: 10)
    const partialRes = await leaveService.cancelLeave(medReq.id, 'EMP-2Y', {
      cancelDays: 1,
      reason: 'Recovered a day early',
    });
    expect(partialRes.totalDays).toBe(2);
    expect(partialRes.status).toBe(ApprovalStatus.APPROVED);

    const summary = await leaveService.getYearlySummary('EMP-2Y');
    const medSum = summary.summaries[0].items.find((i) => i.leaveType === 'MEDICAL')!;
    expect(medSum.usedLeaves).toBe(3);
    expect(medSum.reversals).toBe(1);
    expect(medSum.availableBalance).toBe(10);

    // Comp-Off earn & automatic expiry
    const coReq = await compOffService.requestCompOff('EMP-2Y', {
      workedDate: '2026-01-10',
      daysRequested: 1,
      reason: 'Weekend production hotfix deployment',
    });
    await compOffService.reviewCompOff(coReq.id, 'ADM-1', { status: 'APPROVED' }, adminAuth);
    const expRes = await accrualService.expireCompOffCredits('DEFAULT', '2026-05-01');
    expect(expRes.expiredCount).toBe(1);
    expect(expRes.expiredDaysTotal).toBe(1);

    // Unauthorized employee cannot access another employee's balances or cross-company scope
    // When caller's userId maps to their own employeeCode via resolveEmployeeIdentifiers, own queries succeed.
    employeesRegistry.set('USER-2Y-UUID', {
      employeeCode: 'EMP-2Y',
      companyId: 'DEFAULT',
      employmentStatus: 'ACTIVE',
      dateOfJoining: '2023-01-01',
    });
    const origResolve = provider.resolveEmployeeIdentifiers;
    provider.resolveEmployeeIdentifiers = async (raw: string) =>
      raw === 'USER-2Y-UUID' || raw === 'EMP-2Y' ? ['USER-2Y-UUID', 'EMP-2Y'] : [raw];
    try {
      const ownUuidAuth: any = {
        userId: 'USER-2Y-UUID',
        employeeId: 'USER-2Y-UUID',
        roles: ['EMPLOYEE'],
        isDevAuth: false,
      };
      const ownBal = await controller.getBalances(ownUuidAuth, 'EMP-2Y');
      expect(ownBal.balances.length).toBeGreaterThan(0);

      const empAuth: any = { userId: 'U-1', employeeId: 'EMP-2Y', roles: ['EMPLOYEE'], isDevAuth: false };
      await expect(controller.getBalances(empAuth, 'OTHER-EMP')).rejects.toThrow(/own leave/i);
      await expect(controller.getBalances(empAuth, undefined, undefined, 'OTHER_CO')).rejects.toThrow(/Administrators/i);
    } finally {
      provider.resolveEmployeeIdentifiers = origResolve;
    }
  });

  it('TC-WHOLE1..4: grants full monthly credit for joining & completion months without daily proration while preserving cutoff, no-duplicate, and quota caps', async () => {
    const baseCfg = await settlementService.getCompanyConfig('DEFAULT', new Date('2026-12-15T00:00:00Z'));
    await settlementService.updateCompanyLeaveRules(
      {
        newJoinerProbationMonths: 6,
        newJoinerEligibilityUnit: LeaveEligibilityUnit.MONTHS,
        newJoinerMaxPerMonth: 1,
        newJoinerPartialMonthMode: PartialMonthProrationMode.NONE,
        newJoinerJoiningMonthEligible: true,
        oldEmployeeCreditMethod: AccrualFrequencyType.MONTHLY,
        oldEmployeeMonthlyAllocation: 1.5,
      },
      { userId: 'ADM' },
      'DEFAULT',
    );
    const policy = await policyService.createPolicy(
      {
        companyId: 'DEFAULT',
        leaveType: 'WHOLE_M',
        displayName: 'Whole Month Leave',
        annualQuotaDays: 18,
        maxAccumulationDays: 10,
      },
      { userId: 'ADM' },
      'DEFAULT',
    );
    const updatedCfg = await settlementService.getCompanyConfig('DEFAULT', new Date('2026-12-31T00:00:00Z'));
    const compParams = accrualService.toCompanyRuleParameters(updatedCfg);

    // 1. DOJ on 1st, 10th, 15th, 20th, and 27th under PartialMonthProrationMode.NONE (and even if PRO_RATA_DAYS passed):
    // joining month receives 100% full monthly rate (1.0d), zero daily proration!
    for (const day of ['01', '10', '15', '20', '27']) {
      for (const mode of [PartialMonthProrationMode.NONE, PartialMonthProrationMode.PRO_RATA_DAYS]) {
        const res = engine.calculatePeriodCreditSchedule({
          company: { ...compParams, newJoinerPartialMonthMode: mode },
          livePolicy: policy,
          policyVersions: [],
          dateOfJoining: `2026-09-${day}`,
          employmentStatus: 'ACTIVE',
          asOfDate: '2026-09-30',
        });
        expect(res.schedule).toHaveLength(1);
        expect(res.schedule[0].periodMonth).toBe('2026-09');
        expect(res.schedule[0].creditDays).toBe(1);
      }
    }

    // Explicit CUTOFF_DAY (15) rule must still be respected (1st/10th/15th get 1d, 20th/27th get 0d)
    for (const [day, expected] of [
      ['01', 1],
      ['10', 1],
      ['15', 1],
      ['20', 0],
      ['27', 0],
    ] as const) {
      const res = engine.calculatePeriodCreditSchedule({
        company: {
          ...compParams,
          newJoinerPartialMonthMode: PartialMonthProrationMode.CUTOFF_DAY,
          newJoinerCutoffDay: 15,
        },
        livePolicy: policy,
        policyVersions: [],
        dateOfJoining: `2026-09-${day}`,
        employmentStatus: 'ACTIVE',
        asOfDate: '2026-09-30',
      });
      expect(res.schedule[0].creditDays).toBe(expected);
    }

    // 2. Probation completion on 1st (2026-08-01), 10th (2026-08-10), 20th (2026-08-20), and last day (2026-08-31):
    // entire completion month (2026-08) is classified OLD_EMPLOYEE and receives full 1.5d (NO daily split!)
    const completionDates = ['2026-02-01', '2026-02-10', '2026-02-20', '2026-02-28'];
    for (const doj of completionDates) {
      const calcEarlyInMonth = engine.calculatePeriodCreditSchedule({
        company: compParams,
        livePolicy: policy,
        policyVersions: [],
        dateOfJoining: doj,
        employmentStatus: 'ACTIVE',
        asOfDate: '2026-08-31',
      });
      const augEntry = calcEarlyInMonth.schedule.find((s) => s.periodMonth === '2026-08')!;
      expect(augEntry.classification).toBe('OLD_EMPLOYEE');
      expect(augEntry.creditDays).toBe(1.5);
      // Verify 6 NJ months (Feb..Jul = 6d) + 1 full OLD month (Aug = 1.5d) = 7.5d
      expect(calcEarlyInMonth.totalEarnedToDate).toBe(7.5);
    }

    // 3. No duplicate monthly credits when syncEmployeeAccrualForPeriod runs on 1st of completion month and again at end of month
    employeesRegistry.set('EMP-COMP', {
      employeeCode: 'EMP-COMP',
      companyId: 'DEFAULT',
      employmentStatus: 'ACTIVE',
      dateOfJoining: '2026-02-10',
    });
    const firstSync = await accrualService.syncEmployeeAccrualForPeriod({
      companyId: 'DEFAULT',
      config: updatedCfg,
      employee: { employeeCode: 'EMP-COMP', dateOfJoining: '2026-02-10', employmentStatus: 'ACTIVE' },
      policies: [policy],
      asOfDate: '2026-08-01',
    });
    expect(firstSync.creditedEntries).toBe(7); // Feb..Aug
    const repeatSync = await accrualService.syncEmployeeAccrualForPeriod({
      companyId: 'DEFAULT',
      config: updatedCfg,
      employee: { employeeCode: 'EMP-COMP', dateOfJoining: '2026-02-10', employmentStatus: 'ACTIVE' },
      policies: [policy],
      asOfDate: '2026-08-31',
    });
    expect(repeatSync.creditedEntries).toBe(0);
    const augLedger = store.ledger.filter(
      (l: any) => l.employeeId === 'EMP-COMP' && l.leaveType === 'WHOLE_M' && l.periodMonth === '2026-08',
    );
    expect(augLedger).toHaveLength(1);
    expect(augLedger[0].days).toBe(1.5);

    // 4. Max accumulation cap (10d) & annual quota cap remain enforced even with full monthly credits
    const fullYearCapCalc = engine.calculatePeriodCreditSchedule({
      company: compParams,
      livePolicy: policy,
      policyVersions: [],
      dateOfJoining: '2025-01-01',
      employmentStatus: 'ACTIVE',
      asOfDate: '2026-12-31',
    });
    expect(fullYearCapCalc.totalEarnedToDate).toBe(10); // Capped at maxAccumulationDays = 10

    const annualOnlyPolicy = { ...policy, maxAccumulationDays: null, annualQuotaDays: 12 };
    const annualCapCalc = engine.calculatePeriodCreditSchedule({
      company: compParams,
      livePolicy: annualOnlyPolicy,
      policyVersions: [],
      dateOfJoining: '2025-01-01',
      employmentStatus: 'ACTIVE',
      asOfDate: '2026-12-31',
    });
    expect(annualCapCalc.totalEarnedToDate).toBe(12); // Capped at annualQuotaDays = 12 even at 1.5/mo * 12 = 18

    // 5. Toggling 6-month New Joiner rule OFF -> ON restores both getBalances & DB LeaveBalance to original state
    const toggleCfgBase = await settlementService.getCompanyConfig('DEFAULT', new Date('2026-12-15T00:00:00Z'));
    await settlementService.updateCompanyLeaveRules(
      {
        newJoinerProbationMonths: 6,
        newJoinerMaxPerMonth: 1,
        newJoinerPartialMonthMode: PartialMonthProrationMode.CUTOFF_DAY,
        newJoinerCutoffDay: 15,
        oldEmployeeCreditMethod: AccrualFrequencyType.YEARLY,
        oldEmployeeMonthlyAllocation: null,
        oldEmployeeProrationMode: PartialMonthProrationMode.CUTOFF_DAY,
      },
      { userId: 'ADM' },
      'DEFAULT',
    );
    const privPol = await policyService.createPolicy(
      {
        companyId: 'DEFAULT',
        leaveType: 'NJ_TOGGLE',
        displayName: 'Toggle Test Leave',
        annualQuotaDays: 18,
      },
      { userId: 'ADM' },
      'DEFAULT',
    );
    employeesRegistry.set('EMP-TOG', {
      employeeCode: 'EMP-TOG',
      companyId: 'DEFAULT',
      employmentStatus: 'ACTIVE',
      dateOfJoining: '2026-10-14',
    });

    // Rule ON: Oct..Dec = 3m * 1d = 3d credited (18d/yr -> NJ capped at 1d/mo)
    const onBal1 = await leaveService.getBalances('EMP-TOG');
    const onItem1 = onBal1.balances.find((b) => b.leaveType === privPol.leaveType)!;
    expect(onItem1.creditedDays).toBe(3);

    // Turn rule OFF -> employee shifts to normal Old Employee prorated quota
    await settlementService.updateCompanyLeaveRules({ newJoinerProbationMonths: 0 }, { userId: 'ADM' }, 'DEFAULT');
    const offBal = await leaveService.getBalances('EMP-TOG');
    const offItem = offBal.balances.find((b) => b.leaveType === privPol.leaveType)!;
    expect(offItem.creditedDays).toBe(4.5); // Oct..Dec 3m * 1.5d (yearly lump-sum)

    // Turn rule BACK ON -> DB row & balances shift cleanly back to original 3d credited!
    await settlementService.updateCompanyLeaveRules({ newJoinerProbationMonths: 6 }, { userId: 'ADM' }, 'DEFAULT');
    const onBal2 = await leaveService.getBalances('EMP-TOG');
    const onItem2 = onBal2.balances.find((b) => b.leaveType === privPol.leaveType)!;
    expect(onItem2.creditedDays).toBe(3);
    const dbRow = await store.prisma.leaveBalance.findUnique({
      where: {
        companyId_employeeId_year_leaveType: {
          companyId: 'DEFAULT',
          employeeId: 'EMP-TOG',
          year: toggleCfgBase.currentLeaveYear,
          leaveType: privPol.leaveType,
        },
      },
    });
    expect(dbRow.creditedDays).toBe(3);
    expect(dbRow.allocatedDays).toBe(3);

    // 6. Fixed monthly rate = 2d/month during 6-month probation on a 12d/yr policy grants 2d/mo (6d over 3m, capped at annualQuotaDays)
    await settlementService.updateCompanyLeaveRules(
      { newJoinerProbationMonths: 6, newJoinerMaxPerMonth: 2 },
      { userId: 'ADM' },
      'DEFAULT',
    );
    const fixed2Pol = await policyService.createPolicy(
      { companyId: 'DEFAULT', leaveType: 'FIXED_2_TEST', displayName: 'Fixed 2 Test', annualQuotaDays: 12 },
      { userId: 'ADM' },
      'DEFAULT',
    );
    const fixed2Bal = await leaveService.getBalances('EMP-TOG');
    const fixed2Item = fixed2Bal.balances.find((b) => b.leaveType === fixed2Pol.leaveType)!;
    expect(fixed2Item.creditedDays).toBe(6); // Oct, Nov, Dec = 3m * 2d/month = 6d!
    expect(fixed2Item.allocatedDays).toBe(6); // Jan-Dec FY remaining Oct..Dec = 3m * 2d/month = 6d!

    employeesRegistry.set('EMP-JUL-6M', {
      employeeCode: 'EMP-JUL-6M',
      companyId: 'DEFAULT',
      employmentStatus: 'ACTIVE',
      dateOfJoining: '2026-07-02',
    });
    const jul6Bal = await leaveService.getBalances('EMP-JUL-6M');
    const jul6Item = jul6Bal.balances.find((b) => b.leaveType === fixed2Pol.leaveType)!;
    expect(jul6Item.creditedDays).toBe(12); // Jul..Dec = 6m * 2d/month = 12d!
    expect(jul6Item.allocatedDays).toBe(12);

    // 7. Option B verification across all DOJ scenarios in Apr-Mar FY (24d/yr, NJ 6m @ 1d/mo, Old YEARLY)
    await store.prisma.leaveYearConfig.upsert({
      where: { companyId: 'CORP_APR' },
      update: {},
      create: {
        companyId: 'CORP_APR',
        companyName: 'CORP_APR',
        financialYearType: FinancialYearType.APRIL_MARCH,
        startMonth: 4,
        startDay: 1,
        endMonth: 3,
        endDay: 31,
        activePeriodStart: new Date('2026-04-01T00:00:00Z'),
        activePeriodEnd: new Date('2027-03-31T00:00:00Z'),
        activeLeaveYear: 2026,
        timezone: 'UTC',
        settlementPolicy: LeaveSettlementPolicyType.RESET_LAPSE,
      },
    });
    await settlementService.updateCompanyLeaveRules(
      {
        newJoinerProbationMonths: 6,
        newJoinerMaxPerMonth: 1,
        newJoinerPartialMonthMode: PartialMonthProrationMode.CUTOFF_DAY,
        newJoinerCutoffDay: 15,
        oldEmployeeCreditMethod: AccrualFrequencyType.YEARLY,
        oldEmployeeProrationMode: PartialMonthProrationMode.CUTOFF_DAY,
      },
      { userId: 'ADM' },
      'CORP_APR',
    );
    const refreshedAprCfg = await settlementService.getCompanyConfig('CORP_APR', new Date('2027-03-31T00:00:00Z'));
    const aprParams = accrualService.toCompanyRuleParameters(refreshedAprCfg);
    const cas24 = await policyService.createPolicy(
      { companyId: 'CORP_APR', leaveType: 'CAS24', displayName: 'Casual 24', annualQuotaDays: 24 },
      { userId: 'ADM' },
      'CORP_APR',
    );

    // 7a. Senior employee (DOJ 2024-01-01): full 24d upfront in Apr
    const seniorCalc = engine.calculatePeriodCreditSchedule({
      company: aprParams,
      livePolicy: cas24,
      policyVersions: [],
      dateOfJoining: '2024-01-01',
      employmentStatus: 'ACTIVE',
      asOfDate: '2026-12-14',
    });
    expect(seniorCalc.totalEarnedToDate).toBe(24);

    // 7b. DOJ 2026-03-02 (completes 6m on 2026-09-02): Apr..Aug (5m*1d=5d) + Sep..Mar (7m*2d=14d) = 19d total
    const mar2Calc = engine.calculatePeriodCreditSchedule({
      company: aprParams,
      livePolicy: cas24,
      policyVersions: [],
      dateOfJoining: '2026-03-02',
      employmentStatus: 'ACTIVE',
      asOfDate: '2027-03-31',
    });
    expect(mar2Calc.totalEarnedToDate).toBe(19);

    // 7c. DOJ 2026-07-02 (completes 6m on 2027-01-02): Jul..Dec (6m*1d=6d) + Jan..Mar (3m*2d=6d) = 12d total
    const jul2Calc = engine.calculatePeriodCreditSchedule({
      company: aprParams,
      livePolicy: cas24,
      policyVersions: [],
      dateOfJoining: '2026-07-02',
      employmentStatus: 'ACTIVE',
      asOfDate: '2027-03-31',
    });
    expect(jul2Calc.totalEarnedToDate).toBe(12);

    // 7d. Mid-FY joiner with probation=0 and cutoff=15: Oct 14 -> 6m = 12d; Oct 20 -> Nov..Mar (5m) = 10d
    const oct14NoProb = engine.calculatePeriodCreditSchedule({
      company: { ...aprParams, newJoinerProbationMonths: 0 },
      livePolicy: { ...cas24, newJoinerProbationMonths: 0 },
      policyVersions: [],
      dateOfJoining: '2026-10-14',
      employmentStatus: 'ACTIVE',
      asOfDate: '2027-03-31',
    });
    expect(oct14NoProb.totalEarnedToDate).toBe(12);

    const oct20NoProb = engine.calculatePeriodCreditSchedule({
      company: { ...aprParams, newJoinerProbationMonths: 0 },
      livePolicy: { ...cas24, newJoinerProbationMonths: 0 },
      policyVersions: [],
      dateOfJoining: '2026-10-20',
      employmentStatus: 'ACTIVE',
      asOfDate: '2027-03-31',
    });
    expect(oct20NoProb.totalEarnedToDate).toBe(10);

    // 7e. When oldEmployeeProrationMode === NONE, DOJ 2026-03-02 still tops up to full 24d
    const mar2NoProration = engine.calculatePeriodCreditSchedule({
      company: { ...aprParams, oldEmployeeProrationMode: PartialMonthProrationMode.NONE },
      livePolicy: cas24,
      policyVersions: [],
      dateOfJoining: '2026-03-02',
      employmentStatus: 'ACTIVE',
      asOfDate: '2027-03-31',
    });
    expect(mar2NoProration.totalEarnedToDate).toBe(24);
  });
});
