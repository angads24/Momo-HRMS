import { useCallback, useEffect, useMemo, useState } from 'react';
import Alert from '@mui/material/Alert';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Card from '@mui/material/Card';
import CardContent from '@mui/material/CardContent';
import Chip from '@mui/material/Chip';
import CircularProgress from '@mui/material/CircularProgress';
import Dialog from '@mui/material/Dialog';
import DialogActions from '@mui/material/DialogActions';
import DialogContent from '@mui/material/DialogContent';
import DialogTitle from '@mui/material/DialogTitle';
import FormControl from '@mui/material/FormControl';
import FormControlLabel from '@mui/material/FormControlLabel';
import IconButton from '@mui/material/IconButton';
import InputLabel from '@mui/material/InputLabel';
import MenuItem from '@mui/material/MenuItem';
import Paper from '@mui/material/Paper';
import Select from '@mui/material/Select';
import Stack from '@mui/material/Stack';
import Switch from '@mui/material/Switch';
import Tab from '@mui/material/Tab';
import Tabs from '@mui/material/Tabs';
import Table from '@mui/material/Table';
import TableBody from '@mui/material/TableBody';
import TableCell from '@mui/material/TableCell';
import TableContainer from '@mui/material/TableContainer';
import TableHead from '@mui/material/TableHead';
import TableRow from '@mui/material/TableRow';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import useMediaQuery from '@mui/material/useMediaQuery';
import { useTheme } from '@mui/material/styles';
import AddIcon from '@mui/icons-material/Add';
import DeleteIcon from '@mui/icons-material/Delete';
import EditIcon from '@mui/icons-material/Edit';
import { DashboardLayout } from '../../../components/DashboardLayout';
import { useAuth } from '../../../context/AuthContext';
import { fetchEmployees } from '../../../services/employeeService';
import { fetchOffices } from '../../geofence/services/geofenceService';
import { filterEmployeesForViewerScope, resolveHrAssignedOffices } from '../../../utils/officeJurisdiction';
import type { Employee } from '../../../types/employee';
import {
  adjustLeaveBalance,
  createLeavePolicy,
  deleteHoliday,
  deleteLeavePolicy,
  fetchCompanyLeaveRules,
  fetchHolidays,
  fetchLeaveBalances,
  fetchLeavePolicies,
  fetchTeamLeaveCalendar,
  runMonthlyAccrual,
  saveHoliday,
  updateCompanyLeaveRules,
  updateLeavePolicy,
} from '../services/leaveService';
import type {
  CompanyLeaveRules,
  CompOffSummary,
  LeaveBalanceItem,
  LeavePolicy,
  LeaveRequestItem,
  PublicHolidayItem,
} from '../types/leave';
import { LeaveYearSettlementSection } from '../components/LeaveYearSettlementSection';

function toPolicyCode(raw: string): string {
  return raw
    .trim()
    .toUpperCase()
    .replace(/[\s-]+/g, '_')
    .replace(/[^A-Z0-9_]/g, '')
    .slice(0, 64);
}

interface PolicyFormState {
  isNew: boolean;
  leaveType: string;
  codeEditedManually: boolean;
  displayName: string;
  description: string;
  isUnlimited: boolean;
  annualQuotaDays: string;
  newJoinerAnnualQuotaDays: string;
  newJoinerMonthlyRate: string;
  oldEmployeeAnnualQuotaDays: string;
  oldEmployeeMonthlyRate: string;
  minApplicationDays: string;
  maxConsecutiveDays: string;
  maxAccumulationDays: string;
  allowNegativeBalance: boolean;
  isPaid: boolean;
  requiresDocument: boolean;
  documentRequiredAfterDays: string;
  effectiveFrom: string;
  changeReason: string;
  allowHalfDay: boolean;
  minAdvanceNoticeDays: string;
  excludeWeekends: boolean;
  excludeHolidays: boolean;
  isActive: boolean;
  isSystem: boolean;
}

function emptyPolicyForm(): PolicyFormState {
  return {
    isNew: true,
    leaveType: '',
    codeEditedManually: false,
    displayName: '',
    description: '',
    isUnlimited: false,
    annualQuotaDays: '12',
    newJoinerAnnualQuotaDays: '',
    newJoinerMonthlyRate: '',
    oldEmployeeAnnualQuotaDays: '',
    oldEmployeeMonthlyRate: '',
    minApplicationDays: '',
    maxConsecutiveDays: '',
    maxAccumulationDays: '',
    allowNegativeBalance: false,
    isPaid: true,
    requiresDocument: false,
    documentRequiredAfterDays: '',
    effectiveFrom: new Date().toISOString().split('T')[0],
    changeReason: '',
    allowHalfDay: true,
    minAdvanceNoticeDays: '0',
    excludeWeekends: true,
    excludeHolidays: true,
    isActive: true,
    isSystem: false,
  };
}

function policyToForm(p: LeavePolicy): PolicyFormState {
  return {
    isNew: false,
    leaveType: p.leaveType,
    codeEditedManually: true,
    displayName: p.displayName,
    description: p.description || '',
    isUnlimited: p.annualQuotaDays === null,
    annualQuotaDays: p.annualQuotaDays === null ? '0' : String(p.annualQuotaDays),
    newJoinerAnnualQuotaDays:
      p.newJoinerAnnualQuotaDays !== null && p.newJoinerAnnualQuotaDays !== undefined
        ? String(p.newJoinerAnnualQuotaDays)
        : '',
    newJoinerMonthlyRate:
      p.newJoinerMonthlyRate !== null && p.newJoinerMonthlyRate !== undefined
        ? String(p.newJoinerMonthlyRate)
        : '',
    oldEmployeeAnnualQuotaDays:
      p.oldEmployeeAnnualQuotaDays !== null && p.oldEmployeeAnnualQuotaDays !== undefined
        ? String(p.oldEmployeeAnnualQuotaDays)
        : '',
    oldEmployeeMonthlyRate:
      p.oldEmployeeMonthlyRate !== null && p.oldEmployeeMonthlyRate !== undefined
        ? String(p.oldEmployeeMonthlyRate)
        : '',
    minApplicationDays:
      p.minApplicationDays !== null && p.minApplicationDays !== undefined
        ? String(p.minApplicationDays)
        : '',
    maxConsecutiveDays:
      p.maxConsecutiveDays !== null && p.maxConsecutiveDays !== undefined
        ? String(p.maxConsecutiveDays)
        : '',
    maxAccumulationDays:
      p.maxAccumulationDays !== null && p.maxAccumulationDays !== undefined
        ? String(p.maxAccumulationDays)
        : '',
    allowNegativeBalance: p.allowNegativeBalance ?? false,
    isPaid: p.isPaid ?? true,
    requiresDocument: p.requiresDocument ?? false,
    documentRequiredAfterDays:
      p.documentRequiredAfterDays !== null && p.documentRequiredAfterDays !== undefined
        ? String(p.documentRequiredAfterDays)
        : '',
    effectiveFrom: p.effectiveFrom ? String(p.effectiveFrom).slice(0, 10) : new Date().toISOString().split('T')[0],
    changeReason: '',
    allowHalfDay: p.allowHalfDay,
    minAdvanceNoticeDays: String(p.minAdvanceNoticeDays ?? 0),
    excludeWeekends: p.excludeWeekends,
    excludeHolidays: p.excludeHolidays,
    isActive: p.isActive,
    isSystem: Boolean(p.isSystem || p.leaveType === 'COMP_OFF' || p.leaveType === 'UNPAID'),
  };
}

export default function LeaveManagementPage() {
  const theme = useTheme();
  const isMobile = useMediaQuery(theme.breakpoints.down('sm'));
  const { user } = useAuth();
  const isAdmin = user?.appRole === 'ADMIN';
  const [tab, setTab] = useState<'calendar' | 'balances' | 'policies' | 'settlement'>('calendar');
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isHrScoped, setIsHrScoped] = useState(false);
  const [jurisdictionLabel, setJurisdictionLabel] = useState('');

  // Calendar state
  const [monthStr, setMonthStr] = useState(() => new Date().toISOString().slice(0, 7));
  const [calendarLeaves, setCalendarLeaves] = useState<LeaveRequestItem[]>([]);
  const [calendarHolidays, setCalendarHolidays] = useState<PublicHolidayItem[]>([]);
  const [loadingCal, setLoadingCal] = useState(false);

  // Balances state
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [selectedEmpCode, setSelectedEmpCode] = useState('');
  const [balances, setBalances] = useState<LeaveBalanceItem[]>([]);
  const [balanceYear, setBalanceYear] = useState<string | null>(null);
  const [compOffSummary, setCompOffSummary] = useState<CompOffSummary | null>(null);
  const [loadingBal, setLoadingBal] = useState(false);
  const [adjusting, setAdjusting] = useState<LeaveBalanceItem | null>(null);
  const [adjustQuota, setAdjustQuota] = useState('');

  // Policies & Holidays state
  const [policies, setPolicies] = useState<LeavePolicy[]>([]);
  const [holidays, setHolidays] = useState<PublicHolidayItem[]>([]);
  const [companyRules, setCompanyRules] = useState<CompanyLeaveRules>({
    companyId: 'DEFAULT',
    monthlyAccrualEnabled: true,
    newJoinerProbationMonths: 6,
    newJoinerMaxPerMonth: 1,
  });
  const [editingNewJoinerRule, setEditingNewJoinerRule] = useState<{
    enabled: boolean;
    months: string;
    eligibilityUnit: 'MONTHS' | 'DAYS';
    maxPerMonth: string;
    accrualFrequency: 'MONTHLY' | 'YEARLY';
    joiningMonthEligible: boolean;
    partialMonthMode: 'NONE' | 'PRO_RATA_DAYS' | 'CUTOFF_DAY';
    cutoffDay: string;
    creditDay: string;
    roundingMode: 'HALF_DAY' | 'EXACT_2DEC' | 'CEIL_HALF' | 'FLOOR_HALF';
    oldEmployeeCreditMethod: 'MONTHLY' | 'YEARLY';
    oldEmployeeMonthlyAllocation: string;
    oldEmployeeProrationMode: 'NONE' | 'PRO_RATA_DAYS' | 'CUTOFF_DAY';
    compOffEnabled: boolean;
    compOffMinHoursHalf: string;
    compOffMinHoursFull: string;
    compOffDefaultExpiryDays: string;
  } | null>(null);
  const [savingCompanyRule, setSavingCompanyRule] = useState(false);
  const [policyForm, setPolicyForm] = useState<PolicyFormState | null>(null);
  const [savingPolicy, setSavingPolicy] = useState(false);
  const [deletingPolicy, setDeletingPolicy] = useState<LeavePolicy | null>(null);
  const [holidayDate, setHolidayDate] = useState('');
  const [holidayName, setHolidayName] = useState('');

  const loadCalendar = useCallback(async () => {
    setLoadingCal(true);
    try {
      const [y, m] = monthStr.split('-').map(Number);
      const start = `${monthStr}-01`;
      const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
      const end = `${monthStr}-${String(lastDay).padStart(2, '0')}`;
      const res = await fetchTeamLeaveCalendar(start, end);
      setCalendarLeaves(res.leaves || []);
      setCalendarHolidays(res.holidays || []);
    } catch {
      setError('Could not load team leave calendar.');
    } finally {
      setLoadingCal(false);
    }
  }, [monthStr]);

  const loadPoliciesAndHolidays = useCallback(async () => {
    try {
      const [pols, hols, rules] = await Promise.all([
        fetchLeavePolicies(true),
        fetchHolidays(),
        fetchCompanyLeaveRules().catch(() => null),
      ]);
      setPolicies(pols);
      setHolidays(hols);
      if (rules) {
        setCompanyRules(rules);
      }
    } catch {
      setError('Could not load leave policies.');
    }
  }, []);

  useEffect(() => {
    void loadCalendar();
  }, [loadCalendar]);

  useEffect(() => {
    void loadPoliciesAndHolidays();
    let mounted = true;
    Promise.all([fetchEmployees({ all: true }), fetchOffices({ summary: true })])
      .then(async ([res, offices]) => {
        if (!mounted) return;
        const rawList = res.data || [];
        const scope = await resolveHrAssignedOffices(user, offices as any);
        if (!mounted) return;

        const scoped = (user?.appRole === 'HR' || user?.appRole === 'MANAGER') && scope.isScoped;
        setIsHrScoped(scoped);
        setJurisdictionLabel(scoped ? scope.jurisdictionLabel : '');

        const list = scoped
          ? filterEmployeesForViewerScope(rawList, scope)
          : rawList;
        setEmployees(list);
        if (list.length > 0 && (!selectedEmpCode || !list.some((e) => e.employeeCode === selectedEmpCode))) {
          setSelectedEmpCode(list[0].employeeCode);
        }
      })
      .catch(() => {});
    return () => {
      mounted = false;
    };
  }, [loadPoliciesAndHolidays, selectedEmpCode, user]);

  const scopedEmployeeIds = useMemo(
    () => new Set(employees.flatMap((e) => [e.employeeCode, e.id].filter(Boolean))),
    [employees],
  );

  const visibleCalendarLeaves = useMemo(
    () =>
      isHrScoped
        ? calendarLeaves.filter((lv) => scopedEmployeeIds.has(lv.employeeId))
        : calendarLeaves,
    [calendarLeaves, isHrScoped, scopedEmployeeIds],
  );

  const loadEmployeeBalances = useCallback(async (empCode: string) => {
    if (!empCode) return;
    setLoadingBal(true);
    try {
      const res = await fetchLeaveBalances(empCode);
      setBalances(res.balances || []);
      const yrLabel = res.leaveYearLabel || (res.year ?? res.balances?.[0]?.year);
      setBalanceYear(yrLabel ? String(yrLabel) : null);
      setCompOffSummary(res.compOffSummary || null);
    } catch {
      setError('Could not load employee leave balances.');
    } finally {
      setLoadingBal(false);
    }
  }, []);

  useEffect(() => {
    if (tab === 'balances' && selectedEmpCode) {
      void loadEmployeeBalances(selectedEmpCode);
    }
  }, [tab, selectedEmpCode, loadEmployeeBalances]);

  const effectiveTab = !isAdmin && tab === 'settlement' ? 'calendar' : tab;

  const handleSavePolicy = async () => {
    if (!policyForm) return;
    const displayName = policyForm.displayName.trim();
    if (!displayName) {
      setError('Display name is required.');
      return;
    }

    const code = toPolicyCode(policyForm.leaveType || displayName);
    if (policyForm.isNew && code.length < 2) {
      setError('Policy code must have at least 2 alphanumeric characters.');
      return;
    }

    const quota = policyForm.isUnlimited ? null : Number(policyForm.annualQuotaDays);
    if (!policyForm.isUnlimited && (isNaN(quota as number) || (quota as number) < 0 || (quota as number) > 365)) {
      setError('Annual quota must be between 0 and 365 days.');
      return;
    }

    const notice = Number(policyForm.minAdvanceNoticeDays);
    if (isNaN(notice) || notice < 0 || notice > 90) {
      setError('Min advance notice must be between 0 and 90 days.');
      return;
    }

    const optNum = (raw: string): number | null =>
      raw.trim() === '' ? null : isNaN(Number(raw)) ? null : Number(raw);

    setSavingPolicy(true);
    try {
      const commonExtra = {
        newJoinerAnnualQuotaDays: optNum(policyForm.newJoinerAnnualQuotaDays),
        newJoinerMonthlyRate: optNum(policyForm.newJoinerMonthlyRate),
        oldEmployeeAnnualQuotaDays: optNum(policyForm.oldEmployeeAnnualQuotaDays),
        oldEmployeeMonthlyRate: optNum(policyForm.oldEmployeeMonthlyRate),
        minApplicationDays: optNum(policyForm.minApplicationDays),
        maxConsecutiveDays: optNum(policyForm.maxConsecutiveDays),
        maxAccumulationDays: optNum(policyForm.maxAccumulationDays),
        allowNegativeBalance: policyForm.allowNegativeBalance,
        isPaid: policyForm.isPaid,
        requiresDocument: policyForm.requiresDocument,
        documentRequiredAfterDays: optNum(policyForm.documentRequiredAfterDays),
        effectiveFrom: policyForm.effectiveFrom || undefined,
        changeReason: policyForm.changeReason.trim() || undefined,
      };
      if (policyForm.isNew) {
        const created = await createLeavePolicy({
          leaveType: code,
          displayName,
          description: policyForm.description.trim() || undefined,
          annualQuotaDays: quota,
          allowHalfDay: policyForm.allowHalfDay,
          minAdvanceNoticeDays: Math.trunc(notice),
          excludeWeekends: policyForm.excludeWeekends,
          excludeHolidays: policyForm.excludeHolidays,
          isActive: policyForm.isActive,
          ...commonExtra,
        });
        setFeedback(`Created leave policy "${created.displayName}" (${created.leaveType}).`);
      } else {
        await updateLeavePolicy(policyForm.leaveType, {
          displayName,
          description: policyForm.description.trim() || null,
          ...(policyForm.leaveType !== 'COMP_OFF' ? { annualQuotaDays: quota } : {}),
          allowHalfDay: policyForm.allowHalfDay,
          minAdvanceNoticeDays: Math.trunc(notice),
          excludeWeekends: policyForm.excludeWeekends,
          excludeHolidays: policyForm.excludeHolidays,
          isActive: policyForm.isActive,
          ...commonExtra,
        });
        setFeedback(`Updated policy for ${displayName}.`);
      }
      setPolicyForm(null);
      await loadPoliciesAndHolidays();
      if (tab === 'balances' && selectedEmpCode) {
        await loadEmployeeBalances(selectedEmpCode);
      }
    } catch (err: any) {
      setError(
        err?.response?.data?.message ||
          (policyForm.isNew ? 'Failed to create leave policy.' : 'Failed to update leave policy.'),
      );
    } finally {
      setSavingPolicy(false);
    }
  };

  const handleToggleNewJoinerRule = async (enabled: boolean) => {
    setSavingCompanyRule(true);
    try {
      const updated = await updateCompanyLeaveRules({
        newJoinerProbationMonths: enabled
          ? companyRules.newJoinerProbationMonths > 0
            ? companyRules.newJoinerProbationMonths
            : 6
          : 0,
        newJoinerMaxPerMonth:
          companyRules.newJoinerMaxPerMonth !== undefined
            ? companyRules.newJoinerMaxPerMonth
            : 1,
      });
      setCompanyRules(updated);
      if (selectedEmpCode) {
        await loadEmployeeBalances(selectedEmpCode);
      }
      setFeedback(
        enabled
          ? updated.newJoinerMaxPerMonth !== null
            ? `New joiner rule enabled (DOJ within ${updated.newJoinerProbationMonths} months: ${updated.newJoinerMaxPerMonth}d/month with carryover; after ${updated.newJoinerProbationMonths}m: normal system).`
            : `New joiner rule enabled (DOJ within ${updated.newJoinerProbationMonths} months: follows system leave policy monthly rate with carryover).`
          : 'New joiner rule disabled — all employees follow the normal yearly leave system.',
      );
    } catch (err: any) {
      setError(err?.response?.data?.message || 'Failed to update new joiner rule.');
    } finally {
      setSavingCompanyRule(false);
    }
  };

  const handleSaveNewJoinerRule = async () => {
    if (!editingNewJoinerRule) return;
    const months = editingNewJoinerRule.enabled ? Number(editingNewJoinerRule.months) : 0;
    const maxPerMonth = editingNewJoinerRule.enabled
      ? Number(editingNewJoinerRule.maxPerMonth)
      : null;

    if (editingNewJoinerRule.enabled && (isNaN(months) || months < 1 || months > 60)) {
      setError('New joiner duration must be between 1 and 60 months.');
      return;
    }
    if (
      editingNewJoinerRule.enabled &&
      (isNaN(maxPerMonth as number) || (maxPerMonth as number) < 0 || (maxPerMonth as number) > 31)
    ) {
      setError('Leaves accrued per month must be between 0 and 31.');
      return;
    }

    setSavingCompanyRule(true);
    try {
      const updated = await updateCompanyLeaveRules({
        newJoinerProbationMonths: Math.trunc(months),
        newJoinerEligibilityUnit: editingNewJoinerRule.eligibilityUnit,
        newJoinerMaxPerMonth: maxPerMonth,
        newJoinerAccrualFrequency: editingNewJoinerRule.accrualFrequency,
        newJoinerJoiningMonthEligible: editingNewJoinerRule.joiningMonthEligible,
        newJoinerPartialMonthMode: editingNewJoinerRule.partialMonthMode,
        newJoinerCutoffDay: Math.min(31, Math.max(1, Number(editingNewJoinerRule.cutoffDay) || 15)),
        newJoinerCreditDay: Math.min(31, Math.max(1, Number(editingNewJoinerRule.creditDay) || 1)),
        newJoinerRoundingMode: editingNewJoinerRule.roundingMode,
        oldEmployeeCreditMethod: editingNewJoinerRule.oldEmployeeCreditMethod,
        oldEmployeeMonthlyAllocation:
          editingNewJoinerRule.oldEmployeeMonthlyAllocation.trim() === ''
            ? null
            : Number(editingNewJoinerRule.oldEmployeeMonthlyAllocation),
        oldEmployeeProrationMode: editingNewJoinerRule.oldEmployeeProrationMode,
        compOffEnabled: editingNewJoinerRule.compOffEnabled,
        compOffMinHoursHalf: Number(editingNewJoinerRule.compOffMinHoursHalf) || 4,
        compOffMinHoursFull: Number(editingNewJoinerRule.compOffMinHoursFull) || 8,
        compOffDefaultExpiryDays:
          editingNewJoinerRule.compOffDefaultExpiryDays.trim() === ''
            ? null
            : Number(editingNewJoinerRule.compOffDefaultExpiryDays),
      });
      setCompanyRules(updated);
      setEditingNewJoinerRule(null);
      if (selectedEmpCode) {
        await loadEmployeeBalances(selectedEmpCode);
      }
      setFeedback(
        updated.newJoinerProbationMonths > 0
          ? updated.newJoinerMaxPerMonth !== null
            ? `Updated new joiner rule: DOJ within ${updated.newJoinerProbationMonths} month(s) -> max ${updated.newJoinerMaxPerMonth} day(s)/month with carryover.`
            : `Updated new joiner rule: DOJ within ${updated.newJoinerProbationMonths} month(s) -> follows system leave policy monthly rate.`
          : 'New joiner rule disabled — all employees follow the normal yearly leave system.',
      );
    } catch (err: any) {
      setError(err?.response?.data?.message || 'Failed to save new joiner rule.');
    } finally {
      setSavingCompanyRule(false);
    }
  };

  const handleConfirmDeletePolicy = async () => {
    if (!deletingPolicy) return;
    try {
      await deleteLeavePolicy(deletingPolicy.leaveType);
      setDeletingPolicy(null);
      await loadPoliciesAndHolidays();
      if (tab === 'balances' && selectedEmpCode) {
        await loadEmployeeBalances(selectedEmpCode);
      }
    } catch (err: any) {
      setError(err?.response?.data?.message || 'Failed to delete leave policy.');
      setDeletingPolicy(null);
    }
  };

  const handleAddHoliday = async () => {
    if (!holidayDate || !holidayName.trim()) return;
    try {
      await saveHoliday({ date: holidayDate, name: holidayName.trim() });
      setHolidayDate('');
      setHolidayName('');
      setFeedback('Public holiday saved.');
      await Promise.all([loadPoliciesAndHolidays(), loadCalendar()]);
    } catch (err: any) {
      setError(err?.response?.data?.message || 'Failed to save holiday.');
    }
  };

  const handleSaveQuota = async () => {
    if (!adjusting || !selectedEmpCode) return;
    const num = parseFloat(adjustQuota);
    if (isNaN(num) || num < 0) return;
    try {
      await adjustLeaveBalance({
        employeeId: selectedEmpCode,
        year: adjusting.year,
        leaveType: adjusting.leaveType,
        allocatedDays: num,
      });
      setFeedback(`Updated ${adjusting.displayName} quota for ${selectedEmpCode} to ${num} days.`);
      setAdjusting(null);
      await loadEmployeeBalances(selectedEmpCode);
    } catch {
      setError('Failed to adjust employee quota.');
    }
  };

  return (
    <DashboardLayout
      title="Leave & Comp-Off Management"
      subtitle="Team leave calendar, employee leave & Comp-Off balances, leave policies, and public holidays"
    >
      <Tabs
        value={effectiveTab}
        onChange={(_, val) => setTab(val)}
        variant="scrollable"
        scrollButtons="auto"
        allowScrollButtonsMobile
        sx={{ mb: 3, borderBottom: 1, borderColor: 'divider', maxWidth: '100%' }}
      >
        <Tab value="calendar" label="Team Leave Calendar" sx={{ textTransform: 'none', fontWeight: 700 }} />
        <Tab value="balances" label="Employee Balances & Wallet" sx={{ textTransform: 'none', fontWeight: 700 }} />
        <Tab value="policies" label="Leave Policies & Holidays" sx={{ textTransform: 'none', fontWeight: 700 }} />
        {isAdmin && (
          <Tab
            value="settlement"
            label="Leave Year & Settlement Policy"
            sx={{ textTransform: 'none', fontWeight: 700 }}
          />
        )}
      </Tabs>

      {isHrScoped && jurisdictionLabel && (
        <Alert severity="info" sx={{ mb: 2.5 }}>
          Scoped to: <strong>{jurisdictionLabel}</strong>. Leave policies & public holidays are read-only.
        </Alert>
      )}
      {error && (
        <Alert severity="error" sx={{ mb: 2.5 }} onClose={() => setError(null)}>
          {error}
        </Alert>
      )}
      {feedback && (
        <Alert severity="success" sx={{ mb: 2.5 }} onClose={() => setFeedback(null)}>
          {feedback}
        </Alert>
      )}

      {/* TAB 1: TEAM LEAVE CALENDAR */}
      {effectiveTab === 'calendar' && (
        <Card variant="outlined" sx={{ borderRadius: 3 }}>
          <CardContent sx={{ p: 3 }}>
            <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 2, mb: 2.5 }}>
              <Box>
                <Typography variant="h6" sx={{ fontWeight: 700 }}>
                  Monthly Leave & Holiday Schedule
                </Typography>
                <Typography variant="body2" color="text.secondary">
                  Approved and pending leaves overlapping the selected month
                </Typography>
              </Box>
              <TextField
                type="month"
                size="small"
                value={monthStr}
                onChange={(e) => setMonthStr(e.target.value)}
              />
            </Box>

            {calendarHolidays.length > 0 && (
              <Stack direction="row" spacing={1} sx={{ flexWrap: 'wrap', mb: 2 }}>
                {calendarHolidays.map((h) => (
                  <Chip
                    key={h.id}
                    size="small"
                    color="secondary"
                    variant="outlined"
                    label={`Holiday: ${String(h.date).slice(0, 10)} — ${h.name}`}
                  />
                ))}
              </Stack>
            )}

            {loadingCal ? (
              <Box sx={{ py: 5, display: 'flex', justifyContent: 'center' }}>
                <CircularProgress />
              </Box>
            ) : visibleCalendarLeaves.length === 0 ? (
              <Paper variant="outlined" sx={{ p: 4, textAlign: 'center', borderRadius: 2 }}>
                <Typography variant="body2" color="text.secondary">
                  No scheduled leaves for {monthStr}.
                </Typography>
              </Paper>
            ) : isMobile ? (
              <Stack spacing={1.5}>
                {visibleCalendarLeaves.map((lv) => (
                  <Paper key={lv.id} variant="outlined" sx={{ p: 2, borderRadius: 2 }}>
                    <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 1, mb: 0.75 }}>
                      <Box>
                        <Typography variant="subtitle2" sx={{ fontWeight: 800 }}>
                          {String(lv.metadata?.employeeName || lv.employeeId)}
                        </Typography>
                        <Typography variant="caption" color="text.secondary" sx={{ fontFamily: 'monospace' }}>
                          {lv.employeeId}
                        </Typography>
                      </Box>
                      <Chip
                        size="small"
                        label={lv.status}
                        color={lv.status === 'APPROVED' ? 'success' : 'warning'}
                      />
                    </Box>
                    <Stack direction="row" spacing={1} sx={{ flexWrap: 'wrap', mb: 0.75 }}>
                      <Chip
                        size="small"
                        label={lv.leaveType === 'COMP_OFF' ? 'Comp-Off' : lv.leaveType}
                        color={lv.leaveType === 'COMP_OFF' ? 'info' : 'default'}
                      />
                      <Chip size="small" variant="outlined" label={`${lv.totalDays} day(s)`} />
                    </Stack>
                    <Typography variant="caption" sx={{ display: 'block', fontWeight: 600 }}>
                      {String(lv.startDate).slice(0, 10)} → {String(lv.endDate).slice(0, 10)}
                    </Typography>
                    {lv.reason && (
                      <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.5 }}>
                        {lv.reason}
                      </Typography>
                    )}
                  </Paper>
                ))}
              </Stack>
            ) : (
              <TableContainer>
                <Table size="small">
                  <TableHead>
                    <TableRow>
                      <TableCell sx={{ fontWeight: 700 }}>Employee</TableCell>
                      <TableCell sx={{ fontWeight: 700 }}>Leave Type</TableCell>
                      <TableCell sx={{ fontWeight: 700 }}>Dates</TableCell>
                      <TableCell align="right" sx={{ fontWeight: 700 }}>Days</TableCell>
                      <TableCell sx={{ fontWeight: 700 }}>Status</TableCell>
                      <TableCell sx={{ fontWeight: 700 }}>Reason</TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {visibleCalendarLeaves.map((lv) => (
                      <TableRow key={lv.id} hover>
                        <TableCell>
                          <Typography variant="body2" sx={{ fontWeight: 700 }}>
                            {String(lv.metadata?.employeeName || lv.employeeId)}
                          </Typography>
                          <Typography variant="caption" color="text.secondary" sx={{ fontFamily: 'monospace' }}>
                            {lv.employeeId}
                          </Typography>
                        </TableCell>
                        <TableCell>
                          <Chip
                            size="small"
                            label={lv.leaveType === 'COMP_OFF' ? 'Comp-Off' : lv.leaveType}
                            color={lv.leaveType === 'COMP_OFF' ? 'info' : 'default'}
                          />
                        </TableCell>
                        <TableCell>
                          {String(lv.startDate).slice(0, 10)} → {String(lv.endDate).slice(0, 10)}
                        </TableCell>
                        <TableCell align="right" sx={{ fontWeight: 700 }}>
                          {lv.totalDays}
                        </TableCell>
                        <TableCell>
                          <Chip
                            size="small"
                            label={lv.status}
                            color={lv.status === 'APPROVED' ? 'success' : 'warning'}
                          />
                        </TableCell>
                        <TableCell sx={{ maxWidth: 260 }}>
                          <Typography variant="caption" noWrap sx={{ display: 'block' }}>
                            {lv.reason}
                          </Typography>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </TableContainer>
            )}
          </CardContent>
        </Card>
      )}

      {/* TAB 2: EMPLOYEE BALANCES & COMP-OFF WALLET */}
      {effectiveTab === 'balances' && (
        <Box>
          <Card variant="outlined" sx={{ p: 2.5, mb: 3, borderRadius: 2.5 }}>
            <Box sx={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 2 }}>
              <FormControl size="small" sx={{ minWidth: { xs: '100%', sm: 340 } }}>
                <InputLabel>Select Employee</InputLabel>
                <Select
                  label="Select Employee"
                  value={selectedEmpCode}
                  onChange={(e) => setSelectedEmpCode(e.target.value)}
                >
                  {employees.map((e) => (
                    <MenuItem key={e.id} value={e.employeeCode}>
                      {e.firstName} {e.lastName} ({e.employeeCode})
                    </MenuItem>
                  ))}
                </Select>
              </FormControl>
              {balanceYear !== null && (
                <Chip
                  size="small"
                  color="primary"
                  variant="outlined"
                  label={`FY ${balanceYear}`}
                  sx={{ fontWeight: 700 }}
                />
              )}
            </Box>
          </Card>

          {loadingBal ? (
            <Box sx={{ py: 5, display: 'flex', justifyContent: 'center' }}>
              <CircularProgress />
            </Box>
          ) : (
            <Box
              sx={{
                display: 'grid',
                gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr', lg: 'repeat(3, 1fr)' },
                gap: 2.5,
              }}
            >
              {balances.map((b) => (
                <Card key={b.leaveType} variant="outlined" sx={{ borderRadius: 2.5 }}>
                  <CardContent>
                    <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 1 }}>
                      <Typography variant="subtitle1" sx={{ fontWeight: 800 }}>
                        {b.displayName}
                      </Typography>
                      {isAdmin && b.leaveType !== 'COMP_OFF' && b.leaveType !== 'UNPAID' && (
                        <IconButton
                          size="small"
                          onClick={() => {
                            setAdjusting(b);
                            setAdjustQuota(String(b.allocatedDays));
                          }}
                          title="Adjust annual quota"
                        >
                          <EditIcon fontSize="small" />
                        </IconButton>
                      )}
                    </Box>

                    <Typography variant="h4" color="primary.main" sx={{ fontWeight: 800, mb: 0.5 }}>
                      {b.availableDays === null ? 'Unlimited' : `${b.availableDays}d`}
                    </Typography>
                    <Typography variant="caption" color="text.secondary">
                      {b.leaveType === 'COMP_OFF' && compOffSummary
                        ? `Earned: ${compOffSummary.totalEarned}d • Remaining Credits: ${compOffSummary.remainingCredits}d • Pending: ${compOffSummary.pendingLeaveDays}d`
                        : b.carriedForwardDays && b.carriedForwardDays > 0
                        ? `Allocated: ${b.allocatedDays}d (New: ${b.newlyAllocatedDays ?? 0}d + Carried: ${b.carriedForwardDays}d) • Used: ${b.usedDays}d • Pending: ${b.pendingDays}d`
                        : `Allocated: ${b.allocatedDays}d • Used: ${b.usedDays}d • Pending: ${b.pendingDays}d`}
                    </Typography>
                  </CardContent>
                </Card>
              ))}
            </Box>
          )}
        </Box>
      )}

      {/* TAB 3: LEAVE POLICIES & PUBLIC HOLIDAYS */}
      {effectiveTab === 'policies' && (
        <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', lg: '2fr 1fr' }, gap: 3 }}>
          <Card variant="outlined" sx={{ borderRadius: 3 }}>
            <CardContent sx={{ p: 3 }}>
              <Box
                sx={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  flexWrap: 'wrap',
                  gap: 1.5,
                  mb: 2,
                }}
              >
                <Typography variant="h6" sx={{ fontWeight: 700 }}>
                  Leave Policy Rules
                </Typography>
                {isAdmin && (
                  <Stack direction="row" spacing={1}>
                    <Button
                      variant="outlined"
                      size="small"
                      disabled={savingCompanyRule}
                      onClick={async () => {
                        setSavingCompanyRule(true);
                        try {
                          const run: any = await runMonthlyAccrual(companyRules.companyId);
                          setFeedback(
                            `Monthly accrual run (${run.periodMonth || 'current'}): credited ${run.creditedCount ?? 0}, skipped ${run.skippedCount ?? 0}.`,
                          );
                        } catch (err: any) {
                          setError(err?.response?.data?.message || 'Failed to execute monthly accrual.');
                        } finally {
                          setSavingCompanyRule(false);
                        }
                      }}
                      sx={{ textTransform: 'none', fontWeight: 700 }}
                    >
                      Run Accrual Now
                    </Button>
                    <Button
                      variant="contained"
                      size="small"
                      startIcon={<AddIcon />}
                      onClick={() => setPolicyForm(emptyPolicyForm())}
                      sx={{ textTransform: 'none', fontWeight: 700 }}
                    >
                      Create Policy
                    </Button>
                  </Stack>
                )}
              </Box>
              <TableContainer>
                <Table size="small">
                  <TableHead>
                    <TableRow>
                      <TableCell sx={{ fontWeight: 700 }}>Leave Type</TableCell>
                      <TableCell align="right" sx={{ fontWeight: 700 }}>Annual Quota</TableCell>
                      <TableCell sx={{ fontWeight: 700 }}>Half-Day</TableCell>
                      <TableCell sx={{ fontWeight: 700 }}>Skip Weekends/Holidays</TableCell>
                      <TableCell sx={{ fontWeight: 700 }}>Status</TableCell>
                      {isAdmin && <TableCell align="right" sx={{ fontWeight: 700 }}>Actions</TableCell>}
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {policies.length === 0 ? (
                      <TableRow>
                        <TableCell colSpan={isAdmin ? 6 : 5} align="center" sx={{ py: 4 }}>
                          <Typography variant="body2" color="text.secondary">
                            No leave policies defined yet. Click &ldquo;Create Policy&rdquo; to add one.
                          </Typography>
                        </TableCell>
                      </TableRow>
                    ) : (
                      policies.map((p) => {
                        const isSystemPolicy = Boolean(
                          p.isSystem || p.leaveType === 'COMP_OFF' || p.leaveType === 'UNPAID',
                        );
                        return (
                          <TableRow key={p.id} hover>
                            <TableCell>
                              <Typography variant="body2" sx={{ fontWeight: 700 }}>{p.displayName}</Typography>
                              <Typography variant="caption" color="text.secondary">{p.leaveType}</Typography>
                            </TableCell>
                            <TableCell align="right">
                              {p.leaveType === 'COMP_OFF'
                                ? 'Earned Credits'
                                : p.annualQuotaDays === null
                                ? 'Unlimited'
                                : `${p.annualQuotaDays}d`}
                            </TableCell>
                            <TableCell>{p.allowHalfDay ? 'Allowed' : 'Full-day only'}</TableCell>
                            <TableCell>
                              {p.excludeWeekends ? 'Weekends ' : ''}
                              {p.excludeHolidays ? '• Holidays' : ''}
                            </TableCell>
                            <TableCell>
                              <Chip size="small" label={p.isActive ? 'Active' : 'Disabled'} color={p.isActive ? 'success' : 'default'} />
                            </TableCell>
                            {isAdmin && (
                              <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>
                                <IconButton
                                  size="small"
                                  title="Edit policy"
                                  onClick={() => setPolicyForm(policyToForm(p))}
                                >
                                  <EditIcon fontSize="small" />
                                </IconButton>
                                {!isSystemPolicy && (
                                  <IconButton
                                    size="small"
                                    color="error"
                                    title="Delete policy"
                                    onClick={() => setDeletingPolicy(p)}
                                  >
                                    <DeleteIcon fontSize="small" />
                                  </IconButton>
                                )}
                              </TableCell>
                            )}
                          </TableRow>
                        );
                      })
                    )}
                  </TableBody>
                </Table>
              </TableContainer>

              {/* Company-wide New Joiner Monthly Rule inside Leave Policy Rules */}
              <Box sx={{ mt: 3, pt: 2.5, borderTop: 1, borderColor: 'divider' }}>
                <Paper
                  variant="outlined"
                  sx={{
                    p: 1.5,
                    borderRadius: 2,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    flexWrap: 'wrap',
                    gap: 1.5,
                  }}
                >
                  <Box sx={{ flex: '1 1 240px' }}>
                    <Typography variant="body2" sx={{ fontWeight: 700 }}>
                      New Joiner Leave Rule (DOJ Probation)
                    </Typography>
                    <Typography variant="caption" color="text.secondary">
                      {companyRules.newJoinerProbationMonths > 0
                        ? companyRules.newJoinerMaxPerMonth !== null
                          ? `DOJ within ${companyRules.newJoinerProbationMonths} month(s): accrues monthly up to ${companyRules.newJoinerMaxPerMonth} day(s)/month (with carryover). After ${companyRules.newJoinerProbationMonths} month(s) → normal yearly system.`
                          : `DOJ within ${companyRules.newJoinerProbationMonths} month(s): accrues monthly per system leave policy rate (with carryover). After ${companyRules.newJoinerProbationMonths} month(s) → normal yearly system.`
                        : 'Disabled — all employees follow the normal yearly leave system.'}
                    </Typography>
                  </Box>
                  <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
                    <Chip
                      size="small"
                      label={companyRules.newJoinerProbationMonths > 0 ? 'Active' : 'Disabled'}
                      color={companyRules.newJoinerProbationMonths > 0 ? 'success' : 'default'}
                    />
                    {isAdmin && (
                      <>
                        <Switch
                          size="small"
                          disabled={savingCompanyRule}
                          checked={companyRules.newJoinerProbationMonths > 0}
                          onChange={(e) => void handleToggleNewJoinerRule(e.target.checked)}
                        />
                        <IconButton
                          size="small"
                          title="Edit new joiner rule"
                          onClick={() =>
                            setEditingNewJoinerRule({
                              enabled: companyRules.newJoinerProbationMonths > 0,
                              months: String(
                                companyRules.newJoinerProbationMonths > 0
                                  ? companyRules.newJoinerProbationMonths
                                  : 6,
                              ),
                              eligibilityUnit: companyRules.newJoinerEligibilityUnit || 'MONTHS',
                              maxPerMonth: String(
                                companyRules.newJoinerMaxPerMonth !== null &&
                                  companyRules.newJoinerMaxPerMonth !== undefined
                                  ? companyRules.newJoinerMaxPerMonth
                                  : 1,
                              ),
                              accrualFrequency: companyRules.newJoinerAccrualFrequency || 'MONTHLY',
                              joiningMonthEligible: companyRules.newJoinerJoiningMonthEligible ?? true,
                              partialMonthMode: companyRules.newJoinerPartialMonthMode || 'CUTOFF_DAY',
                              cutoffDay: String(companyRules.newJoinerCutoffDay ?? 15),
                              creditDay: String(companyRules.newJoinerCreditDay ?? 1),
                              roundingMode: companyRules.newJoinerRoundingMode || 'HALF_DAY',
                              oldEmployeeCreditMethod: companyRules.oldEmployeeCreditMethod || 'YEARLY',
                              oldEmployeeMonthlyAllocation:
                                companyRules.oldEmployeeMonthlyAllocation !== null &&
                                companyRules.oldEmployeeMonthlyAllocation !== undefined
                                  ? String(companyRules.oldEmployeeMonthlyAllocation)
                                  : '',
                              oldEmployeeProrationMode: companyRules.oldEmployeeProrationMode || 'CUTOFF_DAY',
                              compOffEnabled: companyRules.compOffEnabled ?? true,
                              compOffMinHoursHalf: String(companyRules.compOffMinHoursHalf ?? 4),
                              compOffMinHoursFull: String(companyRules.compOffMinHoursFull ?? 8),
                              compOffDefaultExpiryDays:
                                companyRules.compOffDefaultExpiryDays !== null &&
                                companyRules.compOffDefaultExpiryDays !== undefined
                                  ? String(companyRules.compOffDefaultExpiryDays)
                                  : '',
                            })
                          }
                        >
                          <EditIcon fontSize="small" />
                        </IconButton>
                      </>
                    )}
                  </Stack>
                </Paper>
              </Box>
            </CardContent>
          </Card>

          <Card variant="outlined" sx={{ borderRadius: 3 }}>
            <CardContent sx={{ p: 3 }}>
              <Typography variant="h6" sx={{ fontWeight: 700, mb: 2 }}>
                Public Holidays
              </Typography>

              {isAdmin && (
                <Stack spacing={1.5} sx={{ mb: 2.5 }}>
                  <TextField
                    type="date"
                    size="small"
                    label="Holiday Date"
                    value={holidayDate}
                    onChange={(e) => setHolidayDate(e.target.value)}
                    slotProps={{ inputLabel: { shrink: true } }}
                  />
                  <TextField
                    size="small"
                    label="Holiday Name"
                    placeholder="e.g. Republic Day"
                    value={holidayName}
                    onChange={(e) => setHolidayName(e.target.value)}
                  />
                  <Button
                    variant="contained"
                    startIcon={<AddIcon />}
                    onClick={() => void handleAddHoliday()}
                    disabled={!holidayDate || !holidayName.trim()}
                  >
                    Add Public Holiday
                  </Button>
                </Stack>
              )}

              <Stack spacing={1}>
                {holidays.length === 0 ? (
                  <Typography variant="body2" color="text.secondary">
                    No public holidays configured yet.
                  </Typography>
                ) : (
                  holidays.map((h) => (
                    <Paper
                      key={h.id}
                      variant="outlined"
                      sx={{ p: 1.25, borderRadius: 2, display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}
                    >
                      <Box>
                        <Typography variant="body2" sx={{ fontWeight: 700 }}>{h.name}</Typography>
                        <Typography variant="caption" color="text.secondary">{String(h.date).slice(0, 10)}</Typography>
                      </Box>
                      {isAdmin && (
                        <IconButton
                          size="small"
                          color="error"
                          onClick={async () => {
                            await deleteHoliday(h.id);
                            await Promise.all([loadPoliciesAndHolidays(), loadCalendar()]);
                          }}
                        >
                          <DeleteIcon fontSize="small" />
                        </IconButton>
                      )}
                    </Paper>
                  ))
                )}
              </Stack>
            </CardContent>
          </Card>
        </Box>
      )}

      {/* TAB 4: LEAVE YEAR & SETTLEMENT POLICY (ADMIN ONLY) */}
      {isAdmin && effectiveTab === 'settlement' && (
        <LeaveYearSettlementSection
          employees={employees}
          adminName={user?.fullName || user?.username || 'Administrator'}
          onFeedback={(msg) => setFeedback(msg)}
          onError={(msg) => setError(msg)}
        />
      )}

      {/* Create / Edit Leave Policy Dialog */}
      <Dialog
        open={Boolean(policyForm)}
        onClose={() => setPolicyForm(null)}
        maxWidth="xs"
        fullWidth
        fullScreen={isMobile}
      >
        <DialogTitle sx={{ fontWeight: 800 }}>
          {policyForm?.isNew ? 'Create Leave Policy' : `Edit ${policyForm?.displayName}`}
        </DialogTitle>
        <DialogContent>
          {policyForm && (
            <Stack spacing={2} sx={{ mt: 1 }}>
              <TextField
                label="Display Name"
                placeholder="e.g. Maternity Leave"
                size="small"
                required
                value={policyForm.displayName}
                onChange={(e) => {
                  const nextName = e.target.value;
                  setPolicyForm({
                    ...policyForm,
                    displayName: nextName,
                    leaveType:
                      policyForm.isNew && !policyForm.codeEditedManually
                        ? toPolicyCode(nextName)
                        : policyForm.leaveType,
                  });
                }}
              />
              <TextField
                label="Policy Code"
                placeholder="e.g. MATERNITY_LEAVE"
                size="small"
                required
                disabled={!policyForm.isNew}
                value={policyForm.leaveType}
                helperText={
                  policyForm.isNew
                    ? 'Unique uppercase identifier (auto-generated from name, editable)'
                    : 'Policy code cannot be changed after creation'
                }
                onChange={(e) =>
                  setPolicyForm({
                    ...policyForm,
                    leaveType: toPolicyCode(e.target.value),
                    codeEditedManually: true,
                  })
                }
              />
              <TextField
                label="Description (Optional)"
                size="small"
                multiline
                minRows={2}
                value={policyForm.description}
                onChange={(e) => setPolicyForm({ ...policyForm, description: e.target.value })}
              />
              {policyForm.leaveType !== 'COMP_OFF' && (
                <>
                  {policyForm.leaveType !== 'UNPAID' && (
                    <FormControlLabel
                      control={
                        <Switch
                          checked={policyForm.isUnlimited}
                          onChange={(e) =>
                            setPolicyForm({ ...policyForm, isUnlimited: e.target.checked })
                          }
                        />
                      }
                      label="Unlimited Annual Quota"
                    />
                  )}
                  {!policyForm.isUnlimited && policyForm.leaveType !== 'UNPAID' && (
                    <TextField
                      label="Annual Quota (Days)"
                      type="number"
                      size="small"
                      value={policyForm.annualQuotaDays}
                      onChange={(e) =>
                        setPolicyForm({ ...policyForm, annualQuotaDays: e.target.value })
                      }
                    />
                  )}
                </>
              )}
              <TextField
                label="Min Advance Notice (Days)"
                type="number"
                size="small"
                value={policyForm.minAdvanceNoticeDays}
                onChange={(e) =>
                  setPolicyForm({ ...policyForm, minAdvanceNoticeDays: e.target.value })
                }
              />
              <FormControlLabel
                control={
                  <Switch
                    checked={policyForm.allowHalfDay}
                    onChange={(e) => setPolicyForm({ ...policyForm, allowHalfDay: e.target.checked })}
                  />
                }
                label="Allow Half-Day Leave"
              />
              <FormControlLabel
                control={
                  <Switch
                    checked={policyForm.excludeWeekends}
                    onChange={(e) =>
                      setPolicyForm({ ...policyForm, excludeWeekends: e.target.checked })
                    }
                  />
                }
                label="Exclude Weekends from Deduction"
              />
              <FormControlLabel
                control={
                  <Switch
                    checked={policyForm.excludeHolidays}
                    onChange={(e) =>
                      setPolicyForm({ ...policyForm, excludeHolidays: e.target.checked })
                    }
                  />
                }
                label="Exclude Public Holidays"
              />
              <FormControlLabel
                control={
                  <Switch
                    checked={policyForm.allowNegativeBalance}
                    onChange={(e) =>
                      setPolicyForm({ ...policyForm, allowNegativeBalance: e.target.checked })
                    }
                  />
                }
                label="Allow Negative Balance"
              />
              <FormControlLabel
                control={
                  <Switch
                    checked={policyForm.isPaid}
                    onChange={(e) => setPolicyForm({ ...policyForm, isPaid: e.target.checked })}
                  />
                }
                label="Paid Leave"
              />
              <FormControlLabel
                control={
                  <Switch
                    checked={policyForm.requiresDocument}
                    onChange={(e) =>
                      setPolicyForm({ ...policyForm, requiresDocument: e.target.checked })
                    }
                  />
                }
                label="Require Supporting Document"
              />
              <TextField
                label="New Joiner Monthly Rate Override (Optional)"
                type="number"
                size="small"
                value={policyForm.newJoinerMonthlyRate}
                onChange={(e) =>
                  setPolicyForm({ ...policyForm, newJoinerMonthlyRate: e.target.value })
                }
              />
              <TextField
                label="Old Employee Monthly Rate Override (Optional)"
                type="number"
                size="small"
                value={policyForm.oldEmployeeMonthlyRate}
                onChange={(e) =>
                  setPolicyForm({ ...policyForm, oldEmployeeMonthlyRate: e.target.value })
                }
              />
              <TextField
                label="Max Accumulation Limit (Days, Optional)"
                type="number"
                size="small"
                value={policyForm.maxAccumulationDays}
                onChange={(e) =>
                  setPolicyForm({ ...policyForm, maxAccumulationDays: e.target.value })
                }
              />
              <TextField
                label="Min Days Per Request (Optional)"
                type="number"
                size="small"
                value={policyForm.minApplicationDays}
                onChange={(e) =>
                  setPolicyForm({ ...policyForm, minApplicationDays: e.target.value })
                }
              />
              <TextField
                label="Effective From Date"
                type="date"
                size="small"
                value={policyForm.effectiveFrom}
                slotProps={{ inputLabel: { shrink: true } }}
                onChange={(e) =>
                  setPolicyForm({ ...policyForm, effectiveFrom: e.target.value })
                }
              />
              <TextField
                label="Policy Change Reason (Audit Log)"
                size="small"
                value={policyForm.changeReason}
                onChange={(e) =>
                  setPolicyForm({ ...policyForm, changeReason: e.target.value })
                }
              />
              <FormControlLabel
                control={
                  <Switch
                    checked={policyForm.isActive}
                    onChange={(e) => setPolicyForm({ ...policyForm, isActive: e.target.checked })}
                  />
                }
                label="Policy Active"
              />
            </Stack>
          )}
        </DialogContent>
        <DialogActions sx={{ p: 2 }}>
          <Button onClick={() => setPolicyForm(null)} disabled={savingPolicy}>
            Cancel
          </Button>
          <Button
            variant="contained"
            disabled={savingPolicy || !policyForm?.displayName.trim()}
            onClick={() => void handleSavePolicy()}
          >
            {savingPolicy ? 'Saving...' : policyForm?.isNew ? 'Create Policy' : 'Save'}
          </Button>
        </DialogActions>
      </Dialog>

      {/* Edit New Joiner Monthly Limit Dialog */}
      <Dialog
        open={Boolean(editingNewJoinerRule)}
        onClose={() => setEditingNewJoinerRule(null)}
        maxWidth="xs"
        fullWidth
      >
        <DialogTitle sx={{ fontWeight: 800 }}>New Joiner Leave Rule</DialogTitle>
        <DialogContent>
          {editingNewJoinerRule && (
            <Stack spacing={2} sx={{ mt: 1 }}>
              <FormControlLabel
                control={
                  <Switch
                    checked={editingNewJoinerRule.enabled}
                    onChange={(e) =>
                      setEditingNewJoinerRule({
                        ...editingNewJoinerRule,
                        enabled: e.target.checked,
                      })
                    }
                  />
                }
                label="Enable 6-Month New Joiner Check"
              />
              {editingNewJoinerRule.enabled && (
                <>
                  <TextField
                    label="New Joiner Duration from DOJ (Months)"
                    type="number"
                    size="small"
                    value={editingNewJoinerRule.months}
                    helperText="Employees with DOJ within this period follow monthly accrual; older employees use the normal yearly system."
                    onChange={(e) =>
                      setEditingNewJoinerRule({
                        ...editingNewJoinerRule,
                        months: e.target.value,
                      })
                    }
                  />
                  <TextField
                    label="Leaves Accrued per Month"
                    type="number"
                    size="small"
                    value={editingNewJoinerRule.maxPerMonth}
                    helperText="Monthly accrual rate during the new-joiner window (unused days roll forward)."
                    onChange={(e) =>
                      setEditingNewJoinerRule({
                        ...editingNewJoinerRule,
                        maxPerMonth: e.target.value,
                      })
                    }
                  />
                  <FormControlLabel
                    control={
                      <Switch
                        checked={editingNewJoinerRule.joiningMonthEligible}
                        onChange={(e) =>
                          setEditingNewJoinerRule({
                            ...editingNewJoinerRule,
                            joiningMonthEligible: e.target.checked,
                          })
                        }
                      />
                    }
                    label="Joining Month Eligible"
                  />
                </>
              )}
            </Stack>
          )}
        </DialogContent>
        <DialogActions sx={{ p: 2 }}>
          <Button onClick={() => setEditingNewJoinerRule(null)} disabled={savingCompanyRule}>
            Cancel
          </Button>
          <Button
            variant="contained"
            disabled={savingCompanyRule}
            onClick={() => void handleSaveNewJoinerRule()}
          >
            {savingCompanyRule ? 'Saving...' : 'Save'}
          </Button>
        </DialogActions>
      </Dialog>

      {/* Delete Policy Confirmation Dialog */}
      <Dialog
        open={Boolean(deletingPolicy)}
        onClose={() => setDeletingPolicy(null)}
        maxWidth="xs"
        fullWidth
      >
        <DialogTitle sx={{ fontWeight: 800 }}>Delete Leave Policy</DialogTitle>
        <DialogContent>
          <Typography variant="body2">
            Are you sure you want to delete <strong>{deletingPolicy?.displayName}</strong> (
            <code>{deletingPolicy?.leaveType}</code>)? Policies that already have leave requests
            cannot be deleted and should be disabled instead.
          </Typography>
        </DialogContent>
        <DialogActions sx={{ p: 2 }}>
          <Button onClick={() => setDeletingPolicy(null)}>Cancel</Button>
          <Button color="error" variant="contained" onClick={() => void handleConfirmDeletePolicy()}>
            Delete
          </Button>
        </DialogActions>
      </Dialog>

      {/* Quota Adjustment Dialog */}
      <Dialog
        open={Boolean(adjusting)}
        onClose={() => setAdjusting(null)}
        maxWidth="xs"
        fullWidth
        fullScreen={isMobile}
      >
        <DialogTitle sx={{ fontWeight: 800 }}>Adjust Annual Quota</DialogTitle>
        <DialogContent>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
            {selectedEmpCode} — {adjusting?.displayName} ({adjusting?.year})
          </Typography>
          <TextField
            fullWidth
            type="number"
            label="Allocated Days"
            value={adjustQuota}
            onChange={(e) => setAdjustQuota(e.target.value)}
          />
        </DialogContent>
        <DialogActions sx={{ p: 2 }}>
          <Button onClick={() => setAdjusting(null)}>Cancel</Button>
          <Button variant="contained" onClick={() => void handleSaveQuota()}>Save Quota</Button>
        </DialogActions>
      </Dialog>
    </DashboardLayout>
  );
}

