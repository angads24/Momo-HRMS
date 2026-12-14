import { ApprovalStatus, LeaveDayType } from '@prisma/client';
import { LeavePolicyService, SYSTEM_LEAVE_TYPES as LeaveType } from './leave-policy.service';
import { CompOffService } from './comp-off.service';
import { LeaveService } from './leave.service';
import { LeaveStatusSyncScheduler } from '../jobs/leave-status-sync.scheduler';
import { LeaveController } from '../controllers/leave.controller';
import { resolveApproverRecipient } from '../../notifications/notification-client.service';

function createInMemoryLeavePrisma() {
  const policies = new Map<string, any>();
  const balances = new Map<string, any>();
  const leaves = new Map<string, any>();
  const compOffRequests = new Map<string, any>();
  const compOffCredits = new Map<string, any>();
  const holidays = new Map<string, any>();
  const attendanceSessions = new Map<string, any>();

  let seq = 1;
  const nextId = (prefix: string) => `${prefix}-${seq++}`;

  const matchesIn = (val: any, filter: any) => {
    if (filter === undefined) return true;
    if (filter && typeof filter === 'object' && Array.isArray(filter.in)) {
      return filter.in.includes(val);
    }
    return val === filter;
  };

  const prisma: any = {
    $transaction: async (fn: (tx: any) => Promise<any>) => fn(prisma),
    leavePolicy: {
      upsert: async ({ where, create }: any) => {
        const compId = where.companyId_leaveType?.companyId ?? create.companyId ?? 'DEFAULT';
        const lt = where.companyId_leaveType?.leaveType ?? where.leaveType;
        const k = `${compId}:${lt}`;
        if (!policies.has(k)) {
          policies.set(k, { id: nextId('pol'), companyId: compId, currentVersion: 1, effectiveFrom: new Date(), isActive: true, ...create });
        }
        return policies.get(k);
      },
      findMany: async ({ where }: any = {}) => {
        return Array.from(policies.values()).filter((p) => {
          if (where?.companyId && (p.companyId || 'DEFAULT') !== where.companyId) return false;
          if (where?.isActive !== undefined && p.isActive !== where.isActive) return false;
          return true;
        });
      },
      findUnique: async ({ where }: any) => {
        const compId = where.companyId_leaveType?.companyId ?? 'DEFAULT';
        const lt = where.companyId_leaveType?.leaveType ?? where.leaveType;
        return policies.get(`${compId}:${lt}`) ?? null;
      },
      create: async ({ data }: any) => {
        const compId = data.companyId || 'DEFAULT';
        const created = { id: nextId('pol'), companyId: compId, currentVersion: 1, effectiveFrom: new Date(), isActive: true, isSystem: false, ...data };
        policies.set(`${compId}:${created.leaveType}`, created);
        return created;
      },
      update: async ({ where, data }: any) => {
        const compId = where.companyId_leaveType?.companyId ?? 'DEFAULT';
        const lt = where.companyId_leaveType?.leaveType ?? where.leaveType;
        const k = `${compId}:${lt}`;
        const cur = policies.get(k);
        const updated = { ...cur, ...data };
        policies.set(k, updated);
        return updated;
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
      findMany: async () => [],
      create: async ({ data }: any) => ({ id: nextId('pv'), ...data }),
      updateMany: async () => ({ count: 0 }),
    },
    leavePolicyAuditLog: {
      findMany: async () => [],
      create: async ({ data }: any) => ({ id: nextId('pa'), ...data }),
    },
    leaveLedgerTransaction: {
      findMany: async () => [],
      create: async ({ data }: any) => ({ id: nextId('ltx'), createdAt: new Date(), ...data }),
    },
    publicHoliday: {
      findMany: async ({ where }: any = {}) => {
        return Array.from(holidays.values()).filter((h) => {
          if (where?.companyId && (h.companyId || 'DEFAULT') !== where.companyId) return false;
          if (where?.date?.gte && h.date < where.date.gte) return false;
          if (where?.date?.lte && h.date > where.date.lte) return false;
          return true;
        });
      },
      upsert: async ({ where, create, update }: any) => {
        const compId = where.companyId_date?.companyId ?? create.companyId ?? 'DEFAULT';
        const dateObj = where.companyId_date?.date ?? where.date;
        const key = `${compId}:${dateObj.toISOString().split('T')[0]}`;
        const existing = holidays.get(key);
        const val = existing ? { ...existing, ...update } : { id: nextId('hol'), companyId: compId, ...create };
        holidays.set(key, val);
        return val;
      },
      findUnique: async ({ where }: any) =>
        Array.from(holidays.values()).find((h) => h.id === where.id) ?? null,
      findFirst: async ({ where }: any) =>
        Array.from(holidays.values()).find(
          (h) => h.id === where.id && (!where.companyId || (h.companyId || 'DEFAULT') === where.companyId),
        ) ?? null,
      delete: async ({ where }: any) => {
        for (const [k, v] of holidays.entries()) {
          if (v.id === where.id) holidays.delete(k);
        }
      },
    },
    leaveBalance: {
      upsert: async ({ where, create, update }: any) => {
        const ref = where.companyId_employeeId_year_leaveType ?? where.employeeId_year_leaveType;
        const compId = ref.companyId ?? create.companyId ?? 'DEFAULT';
        const { employeeId, year, leaveType } = ref;
        const key = `${compId}:${employeeId}:${year}:${leaveType}`;
        const existing = balances.get(key);
        if (existing) {
          const next = { ...existing };
          if (update?.allocatedDays?.increment !== undefined) {
            next.allocatedDays += update.allocatedDays.increment;
          } else if (update?.allocatedDays !== undefined) {
            next.allocatedDays = update.allocatedDays;
          }
          if (update?.creditedDays?.increment !== undefined) {
            next.creditedDays = (next.creditedDays ?? 0) + update.creditedDays.increment;
          } else if (update?.creditedDays !== undefined) {
            next.creditedDays = update.creditedDays;
          }
          if (update?.carriedForwardDays !== undefined) next.carriedForwardDays = update.carriedForwardDays;
          if (update?.newlyAllocatedDays !== undefined) next.newlyAllocatedDays = update.newlyAllocatedDays;
          if (update?.adjustmentDays !== undefined) next.adjustmentDays = update.adjustmentDays;
          balances.set(key, next);
          return next;
        }
        const created = { id: nextId('bal'), companyId: compId, openingBalance: 0, creditedDays: 0, carriedForwardDays: 0, adjustmentDays: 0, reversedDays: 0, expiredDays: 0, ...create };
        balances.set(key, created);
        return created;
      },
      findMany: async ({ where }: any) => {
        return Array.from(balances.values()).filter(
          (b) =>
            (!where?.companyId || (b.companyId || 'DEFAULT') === where.companyId) &&
            matchesIn(b.employeeId, where.employeeId) &&
            (where?.year === undefined || b.year === where.year),
        );
      },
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
              (ref.companyId === undefined || (v.companyId || 'DEFAULT') === ref.companyId) &&
              v.employeeId === ref.employeeId &&
              v.year === ref.year &&
              v.leaveType === ref.leaveType),
        );
        if (!entry) throw new Error('Balance not found');
        const [key, cur] = entry;
        const next = { ...cur };
        if (data.pendingDays?.increment !== undefined) {
          next.pendingDays += data.pendingDays.increment;
        } else if (data.pendingDays !== undefined) {
          next.pendingDays = data.pendingDays;
        }
        if (data.usedDays !== undefined) next.usedDays = data.usedDays;
        if (data.reversedDays !== undefined) next.reversedDays = data.reversedDays;
        if (data.allocatedDays !== undefined) next.allocatedDays = data.allocatedDays;
        if (data.creditedDays !== undefined) next.creditedDays = data.creditedDays;
        balances.set(key, next);
        return next;
      },
      deleteMany: async ({ where }: any = {}) => {
        let count = 0;
        for (const [k, v] of balances.entries()) {
          if (
            (where?.companyId === undefined || (v.companyId || 'DEFAULT') === where.companyId) &&
            (where?.leaveType === undefined || v.leaveType === where.leaveType) &&
            (where?.usedDays === undefined || v.usedDays === where.usedDays) &&
            (where?.pendingDays === undefined || v.pendingDays === where.pendingDays)
          ) {
            balances.delete(k);
            count += 1;
          }
        }
        return { count };
      },
    },
    leaveRequest: {
      count: async ({ where }: any = {}) => {
        if (!where) return leaves.size;
        return Array.from(leaves.values()).filter((l) => {
          if (where.leaveType && l.leaveType !== where.leaveType) return false;
          if (where.employeeId?.notIn && where.employeeId.notIn.includes(l.employeeId)) return false;
          if (where.status && l.status !== where.status) return false;
          if (where.startDate?.lte && l.startDate > where.startDate.lte) return false;
          if (where.endDate?.gte && l.endDate < where.endDate.gte) return false;
          return true;
        }).length;
      },
      create: async ({ data }: any) => {
        const row = { createdAt: new Date(), updatedAt: new Date(), ...data };
        leaves.set(row.id, row);
        return row;
      },
      findUnique: async ({ where }: any) => leaves.get(where.id) ?? null,
      findFirst: async ({ where }: any) => {
        const all = await prisma.leaveRequest.findMany({ where });
        return all[0] ?? null;
      },
      findMany: async ({ where }: any = {}) => {
        return Array.from(leaves.values()).filter((l) => {
          if (where?.employeeId && !matchesIn(l.employeeId, where.employeeId)) return false;
          if (where?.leaveType && l.leaveType !== where.leaveType) return false;
          if (where?.status && !matchesIn(l.status, where.status)) return false;
          if (where?.dayType && l.dayType !== where.dayType) return false;
          if (where?.startDate?.lte && l.startDate > where.startDate.lte) return false;
          if (where?.endDate?.gte && l.endDate < where.endDate.gte) return false;
          if (where?.endDate instanceof Date && l.endDate.getTime() !== where.endDate.getTime()) {
            return false;
          }
          return true;
        });
      },
      update: async ({ where, data }: any) => {
        const cur = leaves.get(where.id);
        const next = { ...cur, ...data };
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
      findFirst: async ({ where }: any) => {
        const all = await prisma.compOffGrantRequest.findMany({ where });
        return all[0] ?? null;
      },
      findMany: async ({ where }: any = {}) => {
        return Array.from(compOffRequests.values()).filter((r) => {
          if (where?.employeeId && !matchesIn(r.employeeId, where.employeeId)) return false;
          if (where?.status && !matchesIn(r.status, where.status)) return false;
          if (where?.workedDate instanceof Date && r.workedDate.getTime() !== where.workedDate.getTime()) {
            return false;
          }
          return true;
        });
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
        const row = { id: nextId('cred'), createdAt: new Date(), ...data };
        compOffCredits.set(row.id, row);
        return row;
      },
      findMany: async ({ where }: any = {}) => {
        return Array.from(compOffCredits.values()).filter((c) => {
          if (where?.employeeId && !matchesIn(c.employeeId, where.employeeId)) return false;
          if (where?.remainingDays?.gt !== undefined && !(c.remainingDays > where.remainingDays.gt)) {
            return false;
          }
          return true;
        });
      },
      update: async ({ where, data }: any) => {
        const cur = compOffCredits.get(where.id);
        const next = { ...cur, ...data };
        compOffCredits.set(where.id, next);
        return next;
      },
    },
    attendanceSession: {
      findMany: async ({ where }: any = {}) => {
        return Array.from(attendanceSessions.values()).filter((s) => {
          if (where?.employeeId && !matchesIn(s.employeeId, where.employeeId)) return false;
          return true;
        });
      },
      findUnique: async ({ where }: any) => attendanceSessions.get(where.id) ?? null,
    },
  };

  return { prisma, attendanceSessions };
}

describe('Leave & CompOff Services', () => {
  let policyService: LeavePolicyService;
  let compOffService: CompOffService;
  let leaveService: LeaveService;
  let statusTransitions: Array<{ id: string; status: string }>;
  let notifications: any[];
  let store: ReturnType<typeof createInMemoryLeavePrisma>;

  beforeEach(async () => {
    store = createInMemoryLeavePrisma();
    statusTransitions = [];
    notifications = [];

    const employeeProvider: any = {
      isAssignedToOffice: async () => true,
      resolveEmployeeIdentifiers: async (id: string) => [id],
      getEmployeeContactInfo: async (id: string) => ({
        id,
        employeeCode: id,
        email: `${id.toLowerCase()}@company.com`,
        fullName: `Test ${id}`,
      }),
      setEmployeeLeaveStatus: async (id: string, status: string) => {
        statusTransitions.push({ id, status });
        return true;
      },
    };

    const notificationClient: any = {
      sendNotification: async (payload: any) => {
        notifications.push(payload);
      },
    };

    policyService = new LeavePolicyService(store.prisma);
    await policyService.ensureDefaultPolicies();

    compOffService = new CompOffService(
      store.prisma,
      policyService,
      employeeProvider,
      notificationClient,
    );

    leaveService = new LeaveService(
      store.prisma,
      policyService,
      compOffService,
      employeeProvider,
      notificationClient,
    );
  });

  it('excludes weekends and public holidays when calculating leave days', async () => {
    await policyService.createHoliday({ date: '2026-12-11', name: 'Founder Day' });
    // Fri 2026-12-11 (Holiday), Sat 12 (Weekend), Sun 13 (Weekend), Mon 14 (Working)
    const preview = await leaveService.previewLeave(
      '2026-12-11',
      '2026-12-14',
      LeaveType.CASUAL,
      LeaveDayType.FULL_DAY,
    );
    expect(preview.calendarDays).toBe(4);
    expect(preview.excludedWeekends).toBe(2);
    expect(preview.excludedHolidays).toBe(1);
    expect(preview.totalDays).toBe(1);
  });

  it('approves normal leave, deducts quota, marks employee ON_LEAVE if covering today, and notifies employee', async () => {
    const todayStr = new Date().toISOString().split('T')[0];
    // Find a weekday for testing if today happens to be Sat/Sun
    const todayDate = new Date(`${todayStr}T00:00:00.000Z`);
    const day = todayDate.getUTCDay();
    if (day === 0 || day === 6) {
      // Allow weekends for this test policy so today works regardless of calendar day
      await policyService.updatePolicy(LeaveType.CASUAL, { excludeWeekends: false });
    }

    const req = await leaveService.applyLeave('EMP-001', {
      leaveType: LeaveType.CASUAL,
      dayType: LeaveDayType.FULL_DAY,
      startDate: todayStr,
      endDate: todayStr,
      reason: 'Urgent personal travel',
    });

    expect(req.status).toBe(ApprovalStatus.PENDING);
    expect(req.totalDays).toBe(1);

    const midBalances = await leaveService.getBalances('EMP-001');
    const casualMid = midBalances.balances.find((b) => b.leaveType === LeaveType.CASUAL)!;
    expect(casualMid.pendingDays).toBe(1);
    expect(casualMid.availableDays).toBe(11);

    const approved = await leaveService.reviewLeave(req.id, 'HR-01', {
      status: 'APPROVED',
      reviewerName: 'Priya HR',
    });

    expect(approved.status).toBe(ApprovalStatus.APPROVED);
    expect(statusTransitions).toContainEqual({ id: 'EMP-001', status: 'ON_LEAVE' });

    const afterBalances = await leaveService.getBalances('EMP-001');
    const casualAfter = afterBalances.balances.find((b) => b.leaveType === LeaveType.CASUAL)!;
    expect(casualAfter.usedDays).toBe(1);
    expect(casualAfter.pendingDays).toBe(0);
    expect(casualAfter.availableDays).toBe(11);
  });

  it('grants Comp-Off (0.5 and 1.0) on HR approval with no expiry and deducts FIFO on COMP_OFF leave', async () => {
    // 1. Employee requests 1.0 day Comp-Off for worked Sunday
    const grant = await compOffService.requestCompOff('EMP-002', {
      workedDate: '2026-12-06',
      daysRequested: 1,
      reason: 'Worked Sunday production deployment',
    });
    expect(grant.status).toBe(ApprovalStatus.PENDING);

    // 2. HR approves grant
    const approvedGrant = await compOffService.reviewCompOff(grant.id, 'HR-01', {
      status: 'APPROVED',
      reviewerName: 'Priya HR',
    });
    expect(approvedGrant.status).toBe(ApprovalStatus.APPROVED);

    const myCompOffs = await compOffService.getMyCompOffs('EMP-002');
    expect(myCompOffs.summary.availableDays).toBe(1);
    expect(myCompOffs.credits[0].expiresAt).toBeNull();

    // 3. Employee applies for 0.5 day COMP_OFF leave on a Wednesday
    const leaveReq = await leaveService.applyLeave('EMP-002', {
      leaveType: LeaveType.COMP_OFF,
      dayType: LeaveDayType.FIRST_HALF,
      startDate: '2026-12-09',
      endDate: '2026-12-09',
      reason: 'Morning doctor visit using Comp-Off',
    });
    expect(leaveReq.totalDays).toBe(0.5);

    // Pending comp-off reservation reduces availableDays to 0.5
    const pendingCompOffs = await compOffService.getMyCompOffs('EMP-002');
    expect(pendingCompOffs.summary.availableDays).toBe(0.5);

    // 4. HR approves COMP_OFF leave -> FIFO deducts credit to 0.5
    await leaveService.reviewLeave(leaveReq.id, 'HR-01', {
      status: 'APPROVED',
      reviewerName: 'Priya HR',
    });

    const finalCompOffs = await compOffService.getMyCompOffs('EMP-002');
    expect(finalCompOffs.summary.remainingCredits).toBe(0.5);
    expect(finalCompOffs.summary.availableDays).toBe(0.5);
  });

  it('rejects COMP_OFF leave when employee has insufficient Comp-Off credits', async () => {
    await expect(
      leaveService.applyLeave('EMP-003', {
        leaveType: LeaveType.COMP_OFF,
        dayType: LeaveDayType.FULL_DAY,
        startDate: '2026-12-09',
        endDate: '2026-12-09',
        reason: 'Want to use Comp-Off without balance',
      }),
    ).rejects.toThrow(/Insufficient Comp-Off balance/i);
  });

  it('LeaveStatusSyncScheduler marks today leaves ON_LEAVE and restores ended leaves to ACTIVE', async () => {
    await policyService.updatePolicy(LeaveType.SICK, { excludeWeekends: false });

    const today = new Date('2026-12-10T10:00:00.000Z');
    await store.prisma.leaveRequest.create({
      data: {
        id: 'LV-OLD',
        employeeId: 'EMP-010',
        leaveType: LeaveType.SICK,
        dayType: LeaveDayType.FULL_DAY,
        startDate: new Date('2026-12-09T00:00:00.000Z'),
        endDate: new Date('2026-12-09T00:00:00.000Z'),
        totalDays: 1,
        reason: 'Sick yesterday',
        status: ApprovalStatus.APPROVED,
      },
    });
    await store.prisma.leaveRequest.create({
      data: {
        id: 'LV-NEW',
        employeeId: 'EMP-011',
        leaveType: LeaveType.SICK,
        dayType: LeaveDayType.FULL_DAY,
        startDate: new Date('2026-12-10T00:00:00.000Z'),
        endDate: new Date('2026-12-11T00:00:00.000Z'),
        totalDays: 2,
        reason: 'Sick today',
        status: ApprovalStatus.APPROVED,
      },
    });

    let registeredJob: any = null;
    const mockRegistry: any = {
      addCronJob: jest.fn((_name: string, job: any) => {
        registeredJob = job;
      }),
    };
    const employeeProvider: any = {
      setEmployeeLeaveStatus: async (id: string, status: string) => {
        statusTransitions.push({ id, status });
        return true;
      },
    };
    const scheduler = new LeaveStatusSyncScheduler(
      store.prisma,
      policyService,
      employeeProvider,
      mockRegistry,
    );

    try {
      const res = await scheduler.syncDailyLeaveStatuses(today);
      expect(res).toEqual({ markedOnLeave: 1, restoredActive: 1 });
      expect(statusTransitions).toContainEqual({ id: 'EMP-011', status: 'ON_LEAVE' });
      expect(statusTransitions).toContainEqual({ id: 'EMP-010', status: 'ACTIVE' });
    } finally {
      registeredJob?.stop?.();
    }
  });

  it('LeaveController rejects HR_ADMIN and EMPLOYEE for quota, policy, and holiday mutations', async () => {
    const controller = new LeaveController(leaveService, policyService);
    const hrAuth = { employeeId: 'HR-1', userId: 'u-hr', roles: ['HR_ADMIN'], isDevAuth: false };
    const empAuth = { employeeId: 'EMP-1', userId: 'u-emp', roles: ['EMPLOYEE'], isDevAuth: false };
    const adminAuth = { employeeId: 'ADM-1', userId: 'u-adm', roles: ['SUPER_ADMIN'], isDevAuth: false };

    await expect(
      controller.updatePolicy(hrAuth, LeaveType.CASUAL, { annualQuotaDays: 15 }),
    ).rejects.toThrow(/Only Administrators/);

    await expect(
      controller.adjustBalance(hrAuth, {
        employeeId: 'EMP-1',
        leaveType: LeaveType.CASUAL,
        year: 2026,
        allocatedDays: 15,
      }),
    ).rejects.toThrow(/Only Administrators/);

    await expect(
      controller.createHoliday(hrAuth, {
        date: '2026-12-25',
        name: 'Christmas',
      }),
    ).rejects.toThrow(/Only Administrators/);

    await expect(controller.deleteHoliday(empAuth, 'hol-1')).rejects.toThrow(/Only Administrators/);

    const updatedPolicy = await controller.updatePolicy(adminAuth, LeaveType.CASUAL, {
      annualQuotaDays: 14,
    });
    expect(updatedPolicy.annualQuotaDays).toBe(14);

    const adjusted = await controller.adjustBalance(adminAuth, {
      employeeId: 'EMP-1',
      leaveType: LeaveType.CASUAL,
      year: 2026,
      allocatedDays: 14,
    });
    expect(adjusted.allocatedDays).toBe(14);
  });

  it('allows past and future leave dates while rejecting future Comp-Off dates', async () => {
    const pastLeave = await leaveService.applyLeave('EMP-001', {
      leaveType: LeaveType.EARNED,
      dayType: LeaveDayType.FULL_DAY,
      startDate: '2026-11-10',
      endDate: '2026-11-11',
      reason: 'Retroactive leave regularization',
    });
    expect(pastLeave.status).toBe(ApprovalStatus.PENDING);

    await expect(
      compOffService.requestCompOff('EMP-001', {
        workedDate: '2099-01-10',
        daysRequested: 1,
        reason: 'Future weekend claim should fail',
      }),
    ).rejects.toThrow(/today or earlier/i);
  });

  it('enforces approval hierarchy (EMPLOYEE -> Manager+Admin, MANAGER -> HR+Admin, HR -> Admin) and blocks self-approval', async () => {
    const notifications: any[] = [];
    const empApprovers: Record<string, any> = {
      'EMP-10': {
        employeeId: 'EMP-10',
        role: 'EMPLOYEE',
        officeIds: ['OFF-1'],
        manager: { id: 'MGR-1', employeeCode: 'MGR-1', name: 'Lead Mgr', email: 'mgr1@company.com' },
        locationHrs: [{ id: 'HR-1', name: 'Pune HR', email: 'pune.hr@company.com' }],
        admins: [{ id: 'ADM-1', name: 'Admin', email: 'admin@company.com' }],
      },
      'MGR-1': {
        employeeId: 'MGR-1',
        role: 'MANAGER',
        officeIds: ['OFF-1'],
        manager: null,
        locationHrs: [{ id: 'HR-1', name: 'Pune HR', email: 'pune.hr@company.com' }],
        admins: [{ id: 'ADM-1', name: 'Admin', email: 'admin@company.com' }],
      },
      'HR-1': {
        employeeId: 'HR-1',
        role: 'HR_ADMIN',
        officeIds: ['OFF-1'],
        manager: null,
        locationHrs: [],
        admins: [{ id: 'ADM-1', name: 'Admin', email: 'admin@company.com' }],
      },
    };

    const provider: any = {
      resolveEmployeeIdentifiers: async (id: string) => [id],
      getEmployeeContactInfo: async (id: string) => ({
        employeeCode: id,
        fullName: id,
        email: `${id.toLowerCase()}@company.com`,
        roleName: empApprovers[id]?.role || 'EMPLOYEE',
      }),
      getHierarchyApprovers: async (id: string) => empApprovers[id] || null,
      setEmployeeLeaveStatus: async () => true,
    };

    const notifStub: any = {
      sendNotification: async (p: any) => notifications.push(p),
    };

    const hLeave = new LeaveService(store.prisma, policyService, compOffService, provider, notifStub);

    // 1. Employee leave -> Respective Manager + ADMIN only (NOT HR)
    const empLeave = await hLeave.applyLeave('EMP-10', {
      leaveType: LeaveType.CASUAL,
      startDate: '2026-12-15',
      endDate: '2026-12-15',
      reason: 'Family event',
    });
    expect(notifications.map((n) => n.recipientId)).toEqual(['mgr1@company.com', 'ADMIN']);
    expect(notifications[0].metadata.targetRole).toBe('MANAGER');
    expect(notifications[0].metadata.targetManagerEmail).toBe('mgr1@company.com');
    expect(notifications[1].recipientType).toBe('ADMIN');
    expect(notifications[1].metadata.targetRole).toBe('ADMIN');
    expect(notifications[1].metadata.targetManagerEmail).toBeUndefined();

    // HR cannot approve an Employee request routed only to Manager + Admin
    await expect(
      hLeave.reviewLeave(empLeave.id, 'HR-1', { status: 'APPROVED' }, { employeeId: 'HR-1', roles: ['HR_ADMIN'] }),
    ).rejects.toThrow(/assigned Manager or an Administrator/i);

    notifications.length = 0;

    // 1b. Employee leave with no assigned Manager -> ADMIN only (NOT HR)
    await hLeave.applyLeave('EMP-UNASSIGNED', {
      leaveType: LeaveType.CASUAL,
      startDate: '2026-12-17',
      endDate: '2026-12-17',
      reason: 'Errand',
    });
    expect(notifications.map((n) => `${n.recipientType}:${n.recipientId}`)).toEqual(['ADMIN:ADMIN']);

    notifications.length = 0;

    // 2. Manager leave -> Location HR + ADMIN (NOT other Managers)
    const mgrLeave = await hLeave.applyLeave('MGR-1', {
      leaveType: LeaveType.CASUAL,
      startDate: '2026-12-16',
      endDate: '2026-12-16',
      reason: 'Doctor appointment',
    });
    expect(notifications.map((n) => n.recipientId)).toEqual(['pune.hr@company.com', 'ADMIN']);

    // Manager cannot approve their own or another Manager's request
    await expect(
      hLeave.reviewLeave(mgrLeave.id, 'MGR-1', { status: 'APPROVED' }, { employeeId: 'MGR-1', roles: ['MANAGER'] }),
    ).rejects.toThrow(/cannot approve or reject your own/i);
    await expect(
      hLeave.reviewLeave(mgrLeave.id, 'MGR-2', { status: 'APPROVED' }, { employeeId: 'MGR-2', roles: ['MANAGER'] }),
    ).rejects.toThrow(/Location HR or an Administrator/i);

    notifications.length = 0;

    // 3. HR leave -> ADMIN only (HR cannot approve HR leave)
    const hrLeave = await hLeave.applyLeave('HR-1', {
      leaveType: LeaveType.CASUAL,
      startDate: '2026-12-18',
      endDate: '2026-12-18',
      reason: 'Personal errand',
    });
    expect(notifications.map((n) => `${n.recipientType}:${n.recipientId}`)).toEqual(['ADMIN:ADMIN']);

    await expect(
      hLeave.reviewLeave(hrLeave.id, 'HR-2', { status: 'APPROVED' }, { employeeId: 'HR-2', roles: ['HR_ADMIN'] }),
    ).rejects.toThrow(/Requests submitted by HR can only be approved or rejected by an Administrator/i);

    const approvedByAdmin = await hLeave.reviewLeave(
      hrLeave.id,
      'ADM-1',
      { status: 'APPROVED' },
      { employeeId: 'ADM-1', roles: ['SUPER_ADMIN'] },
    );
    expect(approvedByAdmin.status).toBe(ApprovalStatus.APPROVED);
  });

  it('resolveApproverRecipient isolates Admin, specific HR, and generic HR targets', () => {
    expect(resolveApproverRecipient('admin@company.com')).toEqual({
      recipientId: 'ADMIN',
      recipientType: 'ADMIN',
      normalizedEmail: 'admin@company.com',
    });
    expect(resolveApproverRecipient('ADMIN')).toEqual({
      recipientId: 'ADMIN',
      recipientType: 'ADMIN',
      normalizedEmail: 'admin',
    });
    expect(resolveApproverRecipient('pune.hr@company.com')).toEqual({
      recipientId: 'pune.hr@company.com',
      recipientType: 'INDIVIDUAL',
      normalizedEmail: 'pune.hr@company.com',
    });
    expect(resolveApproverRecipient(undefined)).toEqual({
      recipientId: 'HR',
      recipientType: 'HR',
      normalizedEmail: 'hr@company.com',
    });
  });

  it('allows Admin to create, apply, and delete custom dynamic leave policies while protecting system/in-use policies', async () => {
    const controller = new LeaveController(leaveService, policyService);
    const empAuth = { employeeId: 'EMP-1', userId: 'u-emp', roles: ['EMPLOYEE'], isDevAuth: false };
    const adminAuth = { employeeId: 'ADM-1', userId: 'u-adm', roles: ['SUPER_ADMIN'], isDevAuth: false };

    await expect(
      controller.createPolicy(empAuth, { displayName: 'Maternity Leave', annualQuotaDays: 90 }),
    ).rejects.toThrow(/Only Administrators/);

    const maternity = await controller.createPolicy(adminAuth, {
      displayName: 'Maternity Leave',
      annualQuotaDays: 90,
      allowHalfDay: false,
      excludeWeekends: false,
      excludeHolidays: false,
    });
    expect(maternity.leaveType).toBe('MATERNITY_LEAVE');
    expect(maternity.annualQuotaDays).toBe(90);

    await expect(
      controller.createPolicy(adminAuth, { leaveType: 'MATERNITY_LEAVE', displayName: 'Duplicate' }),
    ).rejects.toThrow(/already exists/i);

    const bereavement = await controller.createPolicy(adminAuth, {
      leaveType: 'BEREAVEMENT',
      displayName: 'Bereavement Leave',
      annualQuotaDays: null,
    });
    expect(bereavement.annualQuotaDays).toBeNull();

    // Employee sees both dynamic policies in balances and can apply for both
    const bal = await leaveService.getBalances('EMP-50');
    const matBal = bal.balances.find((b) => b.leaveType === 'MATERNITY_LEAVE')!;
    const berBal = bal.balances.find((b) => b.leaveType === 'BEREAVEMENT')!;
    expect(matBal.availableDays).toBe(90);
    expect(berBal.availableDays).toBeNull();

    const matReq = await leaveService.applyLeave('EMP-50', {
      leaveType: 'MATERNITY_LEAVE',
      dayType: LeaveDayType.FULL_DAY,
      startDate: '2026-12-15',
      endDate: '2026-12-17',
      reason: 'Maternity leave test',
    });
    expect(matReq.totalDays).toBe(3);

    const berReq = await leaveService.applyLeave('EMP-50', {
      leaveType: 'BEREAVEMENT',
      dayType: LeaveDayType.FULL_DAY,
      startDate: '2026-12-21',
      endDate: '2026-12-22',
      reason: 'Family bereavement',
    });
    expect(berReq.totalDays).toBe(2);

    // Cannot delete policy with existing requests or system policy
    await expect(controller.deletePolicy(adminAuth, 'MATERNITY_LEAVE')).rejects.toThrow(
      /existing leave request/i,
    );
    await expect(controller.deletePolicy(adminAuth, 'UNPAID')).rejects.toThrow(/system policy/i);

    // Unused custom policy can be deleted cleanly
    const study = await controller.createPolicy(adminAuth, {
      leaveType: 'STUDY',
      displayName: 'Study Leave',
      annualQuotaDays: 5,
    });
    expect(study.leaveType).toBe('STUDY');
    const delRes = await controller.deletePolicy(adminAuth, 'STUDY');
    expect(delRes).toEqual({ success: true });
    const afterPolicies = await policyService.getPolicies(true);
    expect(afterPolicies.some((p) => p.leaveType === 'STUDY')).toBe(false);
  });

  it('classifies DOJ <= 6m as new joiner (fixed 1/mo or system policy rate with carryover) and > 6m as old employee normal system while showing yearly UI balances', async () => {
    let mockToday = '2026-09-15';
    let mockMonthlyAccrual = true;
    let mockProbationMonths = 6;
    let mockMaxPerMonth: number | null = null;
    const joinDates: Record<string, string> = {
      'EMP-SEP': '2026-09-05',
      'EMP-LATE': '2026-09-20',
      'EMP-JAN': '2026-01-10',
      'EMP-OLD': '2025-03-01',
    };

    const provider: any = {
      resolveEmployeeIdentifiers: async (id: string) => [id],
      getEmployeeContactInfo: async (id: string) => ({
        employeeCode: id,
        fullName: id,
        email: `${id.toLowerCase()}@company.com`,
        dateOfJoining: joinDates[id] ?? null,
      }),
      setEmployeeLeaveStatus: async () => true,
    };

    const settlementStub: any = {
      getCurrentActiveLeaveYear: async () => 2026,
      resolveLeaveYearForDate: async (d: Date) => d.getUTCFullYear(),
      getCompanyConfig: async () => ({
        companyId: 'DEFAULT',
        currentLeaveYear: 2026,
        currentLeaveYearLabel: '2026',
        nextLeaveYear: 2027,
        nextLeaveYearLabel: '2027',
        startMonth: 1,
        startDay: 1,
        endMonth: 12,
        endDay: 31,
        leaveYearStartDate: '2026-01-01',
        leaveYearEndDate: '2026-12-31',
        nextLeaveYearStartDate: '2027-01-01',
        nextLeaveYearEndDate: '2027-12-31',
        todayInCompanyTimezone: mockToday,
        monthlyAccrualEnabled: mockMonthlyAccrual,
        newJoinerProbationMonths: mockProbationMonths,
        newJoinerMaxPerMonth: mockMaxPerMonth,
      }),
    };

    const notifStub: any = { sendNotification: async () => {} };
    const mLeave = new LeaveService(
      store.prisma,
      policyService,
      compOffService,
      provider,
      notifStub,
      settlementStub,
    );

    // 0. Exact 6-month tenure boundary check (DOJ to today)
    expect(policyService.evaluateNewJoinerStatus('2026-06-10', '2026-12-11', 6).isNewJoiner).toBe(false);
    expect(policyService.evaluateNewJoinerStatus('2026-06-11', '2026-12-11', 6).isNewJoiner).toBe(false);
    expect(policyService.evaluateNewJoinerStatus('2026-07-01', '2026-12-11', 6).isNewJoiner).toBe(true);

    // 1. New Joiner (EMP-SEP joined Sep 5) sees DOJ-to-FY-End yearly total (Sep..Dec = 4d) + FY label,
    // while backend creditedDays tracks actual earned-to-date (1d in Sep)
    const sepBal = await mLeave.getBalances('EMP-SEP');
    expect(sepBal.leaveYearLabel).toBe('2026');
    const sepCasual = sepBal.balances.find((b) => b.leaveType === LeaveType.CASUAL)!;
    expect(sepCasual.allocatedDays).toBe(4);
    expect(sepCasual.availableDays).toBe(4);
    expect(sepCasual.creditedDays).toBe(1);

    // Joined after 15th (Sep 20) -> annual DOJ-to-FY-End is 3d (Oct..Dec), but earned on Sep 21 is 0d
    mockToday = '2026-09-21';
    const lateBal = await mLeave.getBalances('EMP-LATE');
    const lateCasual = lateBal.balances.find((b) => b.leaveType === LeaveType.CASUAL)!;
    expect(lateCasual.allocatedDays).toBe(3);
    expect(lateCasual.creditedDays).toBe(0);
    await expect(
      mLeave.applyLeave('EMP-LATE', {
        leaveType: LeaveType.CASUAL,
        dayType: LeaveDayType.FULL_DAY,
        startDate: '2026-09-21',
        endDate: '2026-09-21',
        reason: 'Joined after 15th in Sep',
      }),
    ).rejects.toThrow(/Insufficient Casual Leave balance \(NEW_JOINER\)/i);

    mockToday = '2026-09-15';

    // EMP-SEP (New Joiner, System Leave mode: maxPerMonth = null) cannot take 2d in Sep (1 accrued)
    await expect(
      mLeave.applyLeave('EMP-SEP', {
        leaveType: LeaveType.CASUAL,
        dayType: LeaveDayType.FULL_DAY,
        startDate: '2026-09-16',
        endDate: '2026-09-17',
        reason: 'Two days in Sep',
      }),
    ).rejects.toThrow(/Insufficient Casual Leave balance \(NEW_JOINER\)/i);

    // Skips Sep -> in Oct unused Sep 1 + Oct 1 = 2 accrued leaves can be applied
    mockToday = '2026-10-10';
    const octReq = await mLeave.applyLeave('EMP-SEP', {
      leaveType: LeaveType.CASUAL,
      dayType: LeaveDayType.FULL_DAY,
      startDate: '2026-10-12',
      endDate: '2026-10-13',
      reason: 'Two days in Oct using carried Sep + Oct',
    });
    expect(octReq.totalDays).toBe(2);

    // DOJ-to-FY-End total 4d minus 2d pending = 2d remaining on yearly card (while 2d earned is used up)
    const octBal = await mLeave.getBalances('EMP-SEP');
    const octCasual = octBal.balances.find((b) => b.leaveType === LeaveType.CASUAL)!;
    expect(octCasual.availableDays).toBe(2);
    expect(octCasual.creditedDays).toBe(2);

    // 2. Fixed 1/month new-joiner mode on a 24d/year custom policy (normal policy rate 2/month capped to 1/month)
    await policyService.createPolicy({
      leaveType: 'SPECIAL_24',
      displayName: 'Special 24 Leave',
      annualQuotaDays: 24,
      excludeWeekends: false,
      excludeHolidays: false,
    });
    mockProbationMonths = 6;
    mockMaxPerMonth = 1;

    // EMP-JAN joined 2026-01-10: on 2026-02-10 shows DOJ-to-FY-End total (18d: 6*1 + 6*2) & creditedDays 2d (1/mo * 2m)
    mockToday = '2026-02-10';
    const febBal = await mLeave.getBalances('EMP-JAN');
    const febSpecial = febBal.balances.find((b) => b.leaveType === 'SPECIAL_24')!;
    expect(febSpecial.allocatedDays).toBe(18);
    expect(febSpecial.availableDays).toBe(18);
    expect(febSpecial.creditedDays).toBe(2);
    expect(febSpecial.annualQuotaDays).toBe(24);

    // Asking 3 days in Feb fails (capped at 1/mo * 2 elapsed months = 2d accrued, NOT 4d)
    await expect(
      mLeave.applyLeave('EMP-JAN', {
        leaveType: 'SPECIAL_24',
        dayType: LeaveDayType.FULL_DAY,
        startDate: '2026-02-11',
        endDate: '2026-02-13',
        reason: 'Three days exceeds fixed 1/month accrual',
      }),
    ).rejects.toThrow(/Insufficient Special 24 Leave balance \(NEW_JOINER\).*Available: 2 day/i);

    // Asking 2 days in Feb using Jan carryover + Feb succeeds
    const febCarryReq = await mLeave.applyLeave('EMP-JAN', {
      leaveType: 'SPECIAL_24',
      dayType: LeaveDayType.FULL_DAY,
      startDate: '2026-02-11',
      endDate: '2026-02-12',
      reason: 'Two days using Jan carryover + Feb',
    });
    expect(febCarryReq.totalDays).toBe(2);

    // System Leave Policy mode (mockMaxPerMonth = null) accrues 2/month on SPECIAL_24 -> 4d accrued by Feb
    mockMaxPerMonth = null;
    const febSysReq = await mLeave.applyLeave('EMP-JAN', {
      leaveType: 'SPECIAL_24',
      dayType: LeaveDayType.FULL_DAY,
      startDate: '2026-02-15',
      endDate: '2026-02-16',
      reason: 'Remaining 2d under system 2/month rate',
    });
    expect(febSysReq.totalDays).toBe(2);

    // 3. Old Employee (> 6 months tenure): normal system — can immediately take multi-day leave in Feb
    mockMaxPerMonth = 1;
    mockToday = '2026-02-10';
    const oldReq = await mLeave.applyLeave('EMP-OLD', {
      leaveType: LeaveType.CASUAL,
      dayType: LeaveDayType.FULL_DAY,
      startDate: '2026-02-09',
      endDate: '2026-02-13',
      reason: 'Old employee uses 5 days in Feb under normal system',
    });
    expect(oldReq.totalDays).toBe(5);

    // 4. EMP-JAN crosses 6 months (today = 2026-07-10) -> transitions to Old Employee (normal system)
    mockToday = '2026-07-10';
    const postProbationReq = await mLeave.applyLeave('EMP-JAN', {
      leaveType: LeaveType.CASUAL,
      dayType: LeaveDayType.FULL_DAY,
      startDate: '2026-07-13',
      endDate: '2026-07-17',
      reason: 'Old employee after 6 months uses 5 days immediately',
    });
    expect(postProbationReq.totalDays).toBe(5);

    // 5. April-March FY: Dec joiner sees 4d (Dec..Mar) on balance card while backend apply is capped to 1d in Dec
    const aprSettlementStub: any = {
      ...settlementStub,
      resolveLeaveYearForDate: async (d: Date) =>
        d.getUTCMonth() + 1 >= 4 ? d.getUTCFullYear() : d.getUTCFullYear() - 1,
      getCompanyConfig: async () => ({
        ...(await settlementStub.getCompanyConfig()),
        financialYearType: 'APRIL_MARCH',
        startMonth: 4,
        startDay: 1,
        endMonth: 3,
        endDay: 31,
        currentLeaveYear: 2026,
        currentLeaveYearKey: '2026_2026-04-01_2027-03-31',
        leaveYearStartDate: '2026-04-01',
        leaveYearEndDate: '2027-03-31',
        nextLeaveYearStartDate: '2027-04-01',
        nextLeaveYearEndDate: '2028-03-31',
        currentLeaveYearLabel: '2026–2027',
        todayInCompanyTimezone: '2026-12-14',
        monthlyAccrualEnabled: true,
        newJoinerProbationMonths: 6,
        newJoinerMaxPerMonth: 1,
      }),
    };
    joinDates['EMP-DEC'] = '2026-12-10';
    const aprLeave = new LeaveService(
      store.prisma,
      policyService,
      compOffService,
      provider,
      notifStub,
      aprSettlementStub,
    );
    const decAprBal = await aprLeave.getBalances('EMP-DEC');
    const decAprCasual = decAprBal.balances.find((b) => b.leaveType === LeaveType.CASUAL)!;
    expect(decAprBal.leaveYearLabel).toBe('2026–2027');
    expect(decAprCasual.allocatedDays).toBe(4);
    expect(decAprCasual.availableDays).toBe(4);
    expect(decAprCasual.creditedDays).toBe(1);
    await expect(
      aprLeave.applyLeave('EMP-DEC', {
        leaveType: LeaveType.CASUAL,
        dayType: LeaveDayType.FULL_DAY,
        startDate: '2026-12-15',
        endDate: '2026-12-16',
        reason: 'Cannot use future Jan-Mar accrual in Dec',
      }),
    ).rejects.toThrow(/Insufficient Casual Leave balance \(NEW_JOINER\).*Available: 1 day/i);
  });
});
