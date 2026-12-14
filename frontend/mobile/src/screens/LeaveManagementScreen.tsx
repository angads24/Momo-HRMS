import React, { useCallback, useEffect, useState } from 'react';
import {
  Alert,
  KeyboardAvoidingView,
  Platform,
  RefreshControl,
  ScrollView,
  StyleSheet,
  TextInput as RNTextInput,
  TouchableOpacity,
  useWindowDimensions,
  View,
} from 'react-native';
import { ActivityIndicator, Card, Text } from 'react-native-paper';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { useNavigation } from '@react-navigation/native';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { useAuth } from '../context/AuthContext';
import { getHierarchyApprovers, getHrStaff, HierarchyApprovers } from '../api/employeeApi';
import { DatePickerField } from '../components/DatePickerField';
import {
  applyLeave,
  cancelCompOffGrant,
  cancelLeave,
  CompOffGrantRequestItem,
  CompOffSummary,
  EligibleCompOffDate,
  getEligibleCompOffDates,
  getLeaveBalances,
  getMyCompOffs,
  getMyLeaves,
  getYearlyLeaveSummary,
  LeaveBalanceItem,
  LeaveDaysBreakdown,
  LeaveDayType,
  LeaveRequestItem,
  LeaveType,
  previewLeaveDays,
  requestCompOffGrant,
  YearlySummaryItem,
} from '../api/leaveApi';
import { ScreenHeader } from '../components/ScreenHeader';
import { palette } from '../theme/theme';
import { getErrorMessage } from '../utils/errors';

const DEFAULT_MAX_LEAVE_DAYS = 12;

function formatDateOffset(offsetDays: number): string {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function countCalendarDaysInclusive(startDateStr: string, endDateStr: string): number {
  const [sy, sm, sd] = startDateStr.split('-').map(Number);
  const [ey, em, ed] = endDateStr.split('-').map(Number);
  const startUtc = Date.UTC(sy, sm - 1, sd);
  const endUtc = Date.UTC(ey, em - 1, ed);
  return Math.max(0, Math.floor((endUtc - startUtc) / 86400000) + 1);
}

export default function LeaveManagementScreen() {
  const navigation = useNavigation();
  const { user, employeeProfile } = useAuth();
  const { width: windowWidth, fontScale } = useWindowDimensions();
  const insets = useSafeAreaInsets();

  const isVeryNarrow = windowWidth < 360;
  const isWide = windowWidth >= 600;
  const useScrollableTabs = isVeryNarrow || fontScale > 1.15;
  const horizontalPadding = isVeryNarrow ? 12 : isWide ? 24 : 16;
  const maxContentWidth = 720;
  const horizontalInsetSpace = insets.left + insets.right;
  const effectiveContentWidth =
    Math.min(windowWidth - horizontalInsetSpace, maxContentWidth) - horizontalPadding * 2;
  const balanceColumns =
    windowWidth < 340 || (isVeryNarrow && fontScale >= 1.25) ? 1 : windowWidth >= 640 ? 3 : 2;
  const gridGap = 10;
  const balanceCardWidth = Math.max(
    140,
    Math.floor((effectiveContentWidth - gridGap * (balanceColumns - 1)) / balanceColumns),
  );

  const [activeTab, setActiveTab] = useState<'overview' | 'apply' | 'compoff'>('overview');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  // Data state
  const [loadError, setLoadError] = useState<string | null>(null);
  const [balances, setBalances] = useState<LeaveBalanceItem[]>([]);
  const [compOffSummary, setCompOffSummary] = useState<CompOffSummary | null>(null);
  const [selectedYear, setSelectedYear] = useState<number | undefined>(undefined);
  const [availableYears, setAvailableYears] = useState<number[]>([]);
  const [leaveYearLabel, setLeaveYearLabel] = useState<string>('');
  const [yearlySummaryItems, setYearlySummaryItems] = useState<YearlySummaryItem[]>([]);
  const [showYearlyDetails, setShowYearlyDetails] = useState(false);
  const [leaveRequests, setLeaveRequests] = useState<LeaveRequestItem[]>([]);
  const [compOffRequests, setCompOffRequests] = useState<CompOffGrantRequestItem[]>([]);
  const [eligibleDates, setEligibleDates] = useState<EligibleCompOffDate[]>([]);
  const [approvers, setApprovers] = useState<HierarchyApprovers | null>(null);

  // Apply Leave form
  const [leaveType, setLeaveType] = useState<LeaveType>('CASUAL');
  const [dayType, setDayType] = useState<LeaveDayType>('FULL_DAY');
  const [startDate, setStartDate] = useState(() => formatDateOffset(1));
  const [endDate, setEndDate] = useState(() => formatDateOffset(1));
  const [leaveReason, setLeaveReason] = useState('');
  const [attachmentUrl, setAttachmentUrl] = useState('');
  const [targetHrEmail, setTargetHrEmail] = useState('');
  const [preview, setPreview] = useState<LeaveDaysBreakdown | null>(null);
  const [submittingLeave, setSubmittingLeave] = useState(false);

  // Request Comp-Off form
  const [workedDate, setWorkedDate] = useState(() => formatDateOffset(-1));
  const [daysRequested, setDaysRequested] = useState<0.5 | 1>(1);
  const [linkedSessionId, setLinkedSessionId] = useState<string | undefined>(undefined);
  const [workedHours, setWorkedHours] = useState<number | undefined>(undefined);
  const [compOffReason, setCompOffReason] = useState('');
  const [submittingCompOff, setSubmittingCompOff] = useState(false);

  const employeeId = employeeProfile?.employeeCode || employeeProfile?.id || user?.id || '';
  const employeeName = employeeProfile
    ? `${employeeProfile.firstName} ${employeeProfile.lastName}`.trim()
    : user?.fullName || 'Employee';
  const employeeEmail = employeeProfile?.email || user?.email || '';

  const loadAll = useCallback(async () => {
    if (!employeeId) {
      setLoading(false);
      setRefreshing(false);
      return;
    }
    try {
      const empOfficeIds = [
        ...(employeeProfile?.officeIds || []),
        ...(employeeProfile?.assignedOffices?.map((o) => o.id) || []),
        ...(employeeProfile?.officeLocationId ? [employeeProfile.officeLocationId] : []),
        ...(employeeProfile?.primaryOfficeId ? [employeeProfile.primaryOfficeId] : []),
      ].filter(Boolean) as string[];

      const [balRes, lvRes, coRes, elRes, hrRes, hierRes, sumRes] = await Promise.allSettled([
        getLeaveBalances(employeeId, selectedYear),
        getMyLeaves(employeeId),
        getMyCompOffs(employeeId),
        getEligibleCompOffDates(employeeId),
        getHrStaff(empOfficeIds),
        getHierarchyApprovers(employeeId),
        getYearlyLeaveSummary(employeeId, selectedYear),
      ]);

      if (balRes.status === 'fulfilled') {
        setLoadError(null);
        const nextBalances = balRes.value.balances || [];
        setBalances(nextBalances);
        setCompOffSummary(balRes.value.compOffSummary || null);
        setAvailableYears(balRes.value.availableYears || []);
        setLeaveYearLabel(
          balRes.value.leaveYearLabel || (balRes.value.year ? String(balRes.value.year) : ''),
        );
        if (nextBalances.length > 0) {
          setLeaveType((prev) =>
            nextBalances.some((b) => b.leaveType === prev) ? prev : nextBalances[0].leaveType,
          );
        }
      } else {
        setLoadError(getErrorMessage(balRes.reason, 'Unable to load leave policy balances.'));
      }
      if (sumRes.status === 'fulfilled') {
        const matchingSummary =
          (sumRes.value.summaries || []).find((s) => !selectedYear || s.year === selectedYear) ||
          sumRes.value.summaries?.[0];
        setYearlySummaryItems(matchingSummary?.items || []);
      }
      if (lvRes.status === 'fulfilled') setLeaveRequests(lvRes.value || []);
      if (coRes.status === 'fulfilled') setCompOffRequests(coRes.value.requests || []);
      if (elRes.status === 'fulfilled') setEligibleDates(elRes.value || []);
      if (hierRes.status === 'fulfilled' && hierRes.value) {
        setApprovers(hierRes.value);
      }
      const staff = hrRes.status === 'fulfilled' ? hrRes.value || [] : [];
      const h = hierRes.status === 'fulfilled' ? hierRes.value : null;
      const roleUpper = String(h?.role || user?.appRole || 'EMPLOYEE').toUpperCase();
      const autoTarget =
        roleUpper.includes('HR') || roleUpper.includes('ADMIN')
          ? 'admin@company.com'
          : roleUpper.includes('MANAGER')
          ? h?.locationHrs?.[0]?.email || staff[0]?.email || 'admin@company.com'
          : h?.manager?.email || 'admin@company.com';
      if (autoTarget) {
        setTargetHrEmail(autoTarget);
      }
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [employeeId, selectedYear]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const selectedBalance = balances.find((b) => b.leaveType === leaveType) ?? null;
  const availableLimit =
    selectedBalance &&
    selectedBalance.availableDays !== null &&
    !selectedBalance.allowNegativeBalance
      ? Math.max(0, selectedBalance.availableDays)
      : null;
  const maxApplicableDays =
    availableLimit !== null ? availableLimit : DEFAULT_MAX_LEAVE_DAYS;

  const getLimitExceededMessage = (requestedDays: number): string => {
    const leaveLabel = selectedBalance?.displayName || leaveType.replace('_', ' ');
    if (availableLimit !== null && requestedDays > availableLimit) {
      return `You requested ${requestedDays} day(s), which exceeds your available ${leaveLabel} balance of ${availableLimit} day(s).`;
    }
    return `Maximum leave you can apply per request is ${maxApplicableDays} day(s).`;
  };

  // Live day-count preview whenever dates or leaveType change
  useEffect(() => {
    const effectiveEnd = dayType !== 'FULL_DAY' ? startDate : endDate;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate) || !/^\d{4}-\d{2}-\d{2}$/.test(effectiveEnd)) {
      setPreview(null);
      return;
    }
    if (effectiveEnd < startDate) {
      setPreview(null);
      return;
    }
    setPreview(null);
    let active = true;
    previewLeaveDays({ startDate, endDate: effectiveEnd, leaveType, dayType })
      .then((res) => {
        if (active) setPreview(res);
      })
      .catch(() => {
        if (active) setPreview(null);
      });
    return () => {
      active = false;
    };
  }, [startDate, endDate, leaveType, dayType]);

  const handleApplyLeave = async () => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate) || !/^\d{4}-\d{2}-\d{2}$/.test(endDate)) {
      Alert.alert('Invalid Dates', 'Please select valid start and end dates.');
      return;
    }
    const effectiveEnd = dayType !== 'FULL_DAY' ? startDate : endDate;
    if (effectiveEnd < startDate) {
      Alert.alert('Invalid Range', 'End date cannot be earlier than start date.');
      return;
    }
    if (leaveReason.trim().length < 5) {
      Alert.alert('Reason Required', 'Please provide at least 5 characters explaining your leave.');
      return;
    }

    if (preview && preview.totalDays > maxApplicableDays) {
      Alert.alert('Leave Limit Exceeded', getLimitExceededMessage(preview.totalDays));
      return;
    }

    setSubmittingLeave(true);
    try {
      let requestedDays = preview?.totalDays;
      if (requestedDays === undefined) {
        try {
          const freshPreview = await previewLeaveDays({
            startDate,
            endDate: effectiveEnd,
            leaveType,
            dayType,
          });
          setPreview(freshPreview);
          requestedDays = freshPreview.totalDays;
        } catch {
          requestedDays =
            dayType !== 'FULL_DAY' ? 0.5 : countCalendarDaysInclusive(startDate, effectiveEnd);
        }
      }

      if (requestedDays > maxApplicableDays) {
        Alert.alert('Leave Limit Exceeded', getLimitExceededMessage(requestedDays));
        return;
      }

      await applyLeave({
        employeeId,
        leaveType,
        dayType,
        startDate,
        endDate: effectiveEnd,
        reason: leaveReason.trim(),
        ...(attachmentUrl.trim() ? { attachmentUrl: attachmentUrl.trim() } : {}),
        targetHrEmail,
        metadata: {
          employeeName,
          employeeEmail,
          hrEmail: targetHrEmail,
          requesterRole: user?.appRole || approvers?.role || 'EMPLOYEE',
        },
      });
      setLeaveReason('');
      setAttachmentUrl('');
      Alert.alert('Submitted', 'Your leave request has been submitted for approval.');
      setActiveTab('overview');
      await loadAll();
    } catch (err) {
      Alert.alert('Could Not Submit', getErrorMessage(err, 'Failed to submit leave request.'));
    } finally {
      setSubmittingLeave(false);
    }
  };

  const handleRequestCompOff = async () => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(workedDate)) {
      Alert.alert('Invalid Date', 'Please select a valid worked date.');
      return;
    }
    if (workedDate > formatDateOffset(0)) {
      Alert.alert(
        'Invalid Comp-Off Date',
        'Comp-Off can only be applied for today or a previous date.',
      );
      return;
    }
    if (compOffReason.trim().length < 5) {
      Alert.alert('Reason Required', 'Please explain the extra/weekend/holiday work (at least 5 characters).');
      return;
    }

    setSubmittingCompOff(true);
    try {
      await requestCompOffGrant({
        employeeId,
        workedDate,
        daysRequested,
        attendanceSessionId: linkedSessionId,
        workedHours,
        reason: compOffReason.trim(),
        targetHrEmail,
        metadata: {
          employeeName,
          employeeEmail,
          hrEmail: targetHrEmail,
        },
      });
      setCompOffReason('');
      setLinkedSessionId(undefined);
      setWorkedHours(undefined);
      Alert.alert('Submitted', 'Your Comp-Off grant request has been submitted for approval.');
      setActiveTab('overview');
      await loadAll();
    } catch (err) {
      Alert.alert('Could Not Submit', getErrorMessage(err, 'Failed to submit Comp-Off request.'));
    } finally {
      setSubmittingCompOff(false);
    }
  };

  const handleCancelLeave = (lv: LeaveRequestItem) => {
    const canPartial = lv.status === 'APPROVED' && Number(lv.totalDays) > 1;
    const buttons: Array<{ text: string; style?: 'cancel' | 'destructive' | 'default'; onPress?: () => void }> = [
      { text: 'No', style: 'cancel' },
    ];
    if (canPartial) {
      buttons.push({
        text: 'Cancel 1 Day Only',
        onPress: async () => {
          try {
            await cancelLeave(lv.id, { cancelDays: 1, reason: 'Partial leave cancellation' });
            await loadAll();
          } catch (err) {
            Alert.alert('Error', getErrorMessage(err, 'Could not partially cancel request.'));
          }
        },
      });
    }
    buttons.push({
      text: 'Yes, Cancel Full',
      style: 'destructive',
      onPress: async () => {
        try {
          await cancelLeave(lv.id, { reason: 'Cancelled by employee' });
          await loadAll();
        } catch (err) {
          Alert.alert('Error', getErrorMessage(err, 'Could not cancel request.'));
        }
      },
    });
    Alert.alert(
      'Cancel Leave Request',
      lv.status === 'APPROVED'
        ? 'Cancel this approved leave and restore balance?'
        : 'Cancel this pending leave request?',
      buttons,
    );
  };

  const handleCancelCompOff = (id: string) => {
    Alert.alert('Cancel Comp-Off Request', 'Cancel this pending Comp-Off grant request?', [
      { text: 'No', style: 'cancel' },
      {
        text: 'Yes, Cancel',
        style: 'destructive',
        onPress: async () => {
          try {
            await cancelCompOffGrant(id);
            await loadAll();
          } catch (err) {
            Alert.alert('Error', getErrorMessage(err, 'Could not cancel request.'));
          }
        },
      },
    ]);
  };

  const getStatusColors = (status: string) => {
    if (status === 'APPROVED') return { bg: '#DCFCE7', text: '#166534' };
    if (status === 'REJECTED') return { bg: '#FEE2E2', text: '#991B1B' };
    if (status === 'CANCELLED') return { bg: '#F1F5F9', text: '#475569' };
    return { bg: '#FEF3C7', text: '#92400E' };
  };

  const routingText = (() => {
    const roleUpper = (approvers?.role || user?.appRole || 'EMPLOYEE').toUpperCase();
    if (roleUpper.includes('HR') || roleUpper.includes('ADMIN')) {
      return 'Routes automatically to: All Administrators (Admin approval only)';
    }
    if (roleUpper.includes('MANAGER')) {
      const hrNames = (approvers?.locationHrs || []).map((h) => h.name).join(', ');
      return `Routes automatically to: ${hrNames ? `${hrNames} (Location HR)` : 'Location HR'} & Administrators`;
    }
    const mgrLabel = approvers?.manager ? `Manager ${approvers.manager.name}` : 'Assigned Manager';
    return `Routes automatically to: ${mgrLabel} & Administrators`;
  })();

  const tabItems = [
    { id: 'overview' as const, label: 'Balances & History' },
    { id: 'apply' as const, label: 'Apply Leave' },
    { id: 'compoff' as const, label: 'Request Comp-Off' },
  ];

  return (
    <SafeAreaView style={styles.safeArea} edges={['top', 'left', 'right']}>
      <ScreenHeader title="Leave & Comp-Off" onBack={() => navigation.goBack()} />

      {/* Segmented Navigation Bar */}
      <View style={styles.tabBarOuter}>
        {useScrollableTabs ? (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={[
              styles.tabBarScrollContent,
              { paddingHorizontal: horizontalPadding },
            ]}
          >
            {tabItems.map((t) => {
              const active = activeTab === t.id;
              return (
                <TouchableOpacity
                  key={t.id}
                  onPress={() => setActiveTab(t.id)}
                  style={[styles.tabPill, styles.tabPillScroll, active && styles.tabPillActive]}
                >
                  <Text
                    style={[styles.tabText, active && styles.tabTextActive]}
                    numberOfLines={1}
                  >
                    {t.label}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </ScrollView>
        ) : (
          <View
            style={[
              styles.tabBar,
              { maxWidth: maxContentWidth, paddingHorizontal: horizontalPadding },
            ]}
          >
            {tabItems.map((t) => {
              const active = activeTab === t.id;
              return (
                <TouchableOpacity
                  key={t.id}
                  onPress={() => setActiveTab(t.id)}
                  style={[styles.tabPill, active && styles.tabPillActive]}
                >
                  <Text
                    style={[styles.tabText, active && styles.tabTextActive]}
                    numberOfLines={2}
                  >
                    {t.label}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>
        )}
      </View>

      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        keyboardVerticalOffset={Platform.OS === 'ios' ? insets.top + 56 : 0}
      >
        <ScrollView
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          contentContainerStyle={[
            styles.scrollContent,
            {
              paddingHorizontal: horizontalPadding,
              paddingBottom: Math.max(insets.bottom, 20) + 16,
            },
          ]}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => {
                setRefreshing(true);
                void loadAll();
              }}
            />
          }
        >
          <View style={{ width: '100%', maxWidth: maxContentWidth, alignSelf: 'center' }}>
          {loading ? (
            <ActivityIndicator size="large" color={palette.primary} style={{ marginTop: 40 }} />
          ) : activeTab === 'overview' ? (
            <>
              {/* Leave Policy Balances Grid (Comp-Off placed last so it sits as the 4th card) */}
              <View style={styles.sectionHeaderRow}>
                <Text style={[styles.sectionTitle, { marginBottom: 0 }]}>Leave Policy Balances</Text>
                {leaveYearLabel ? (
                  <TouchableOpacity
                    style={styles.fyBadge}
                    onPress={() => {
                      if (availableYears.length > 1) {
                        Alert.alert(
                          'Select Financial Year',
                          'View balances and yearly summary for:',
                          availableYears.map((yr) => ({
                            text: String(yr),
                            onPress: () => setSelectedYear(yr),
                          })),
                        );
                      } else {
                        setShowYearlyDetails((prev) => !prev);
                      }
                    }}
                  >
                    <Text style={styles.fyBadgeText}>
                      FY {leaveYearLabel}
                      {availableYears.length > 1 ? ' ▾' : ''}
                    </Text>
                  </TouchableOpacity>
                ) : null}
              </View>
              {loadError && balances.length === 0 ? (
                <Card style={[styles.itemCard, { marginBottom: 14 }]} mode="outlined">
                  <Card.Content>
                    <Text style={styles.itemTitle}>Could not load leave balances</Text>
                    <Text style={[styles.balanceSub, { marginTop: 4 }]}>{loadError}</Text>
                    <TouchableOpacity
                      style={[styles.cancelBtn, { backgroundColor: palette.primaryLight }]}
                      onPress={() => {
                        setLoading(true);
                        void loadAll();
                      }}
                    >
                      <Text style={[styles.cancelBtnText, { color: palette.primaryDark }]}>Retry</Text>
                    </TouchableOpacity>
                  </Card.Content>
                </Card>
              ) : balances.length === 0 ? (
                <Text style={styles.emptyText}>No active leave policies configured.</Text>
              ) : (
                <View style={styles.balanceGrid}>
                  {[
                    ...balances.filter((b) => b.leaveType !== 'COMP_OFF'),
                    ...balances.filter((b) => b.leaveType === 'COMP_OFF'),
                  ].map((b) => {
                    const netUsed = Math.max(
                      0,
                      Number(((b.usedDays ?? 0) - (b.reversedDays ?? 0)).toFixed(2)),
                    );
                    const totalAllocated =
                      b.leaveType === 'COMP_OFF'
                        ? compOffSummary?.totalEarned ?? b.allocatedDays ?? 0
                        : b.allocatedDays ?? b.creditedDays ?? 0;
                    const extraTags =
                      b.availableDays !== null
                        ? [
                            b.pendingDays ? `Pend ${b.pendingDays}d` : null,
                            b.carriedForwardDays ? `CF ${b.carriedForwardDays}d` : null,
                            b.reversedDays ? `Rev ${b.reversedDays}d` : null,
                            b.expiredDays ? `Exp ${b.expiredDays}d` : null,
                            b.adjustmentDays ? `Adj ${b.adjustmentDays}d` : null,
                          ].filter(Boolean)
                        : [];

                    return (
                      <View
                        key={b.leaveType}
                        style={[styles.balanceCard, { width: balanceCardWidth }]}
                      >
                        <Text style={styles.balanceType}>{b.displayName}</Text>
                        <Text style={styles.balanceVal}>
                          {b.availableDays === null ? '∞' : `${b.availableDays}d`}
                        </Text>
                        <Text style={styles.balanceSub}>
                          {b.availableDays === null
                            ? `Used: ${netUsed}d`
                            : `Used ${netUsed} / ${totalAllocated}d`}
                        </Text>
                        {extraTags.length > 0 && (
                          <Text style={[styles.balanceSub, { marginTop: 2 }]}>
                            {extraTags.join(' • ')}
                          </Text>
                        )}
                      </View>
                    );
                  })}
                </View>
              )}

              {/* Collapsible Yearly Leave Summary (FY Details) using existing Card pattern */}
              {yearlySummaryItems.length > 0 && (
                <View style={{ marginBottom: 14 }}>
                  <TouchableOpacity
                    style={styles.sectionHeaderRow}
                    onPress={() => setShowYearlyDetails((p) => !p)}
                  >
                    <Text style={[styles.sectionTitle, { marginBottom: 0 }]}>
                      Yearly Summary (FY {leaveYearLabel})
                    </Text>
                    <Text style={styles.fyBadgeText}>
                      {showYearlyDetails ? 'Hide ▲' : 'Details ▼'}
                    </Text>
                  </TouchableOpacity>
                  {showYearlyDetails &&
                    yearlySummaryItems.map((item) => (
                      <Card key={item.leaveType} style={styles.itemCard} mode="outlined">
                        <Card.Content>
                          <View style={styles.itemHeader}>
                            <Text style={styles.itemTitle}>{item.displayName}</Text>
                            <Text style={styles.itemMeta}>
                              Avail: {item.availableBalance === null ? '∞' : `${item.availableBalance}d`}
                            </Text>
                          </View>
                          <Text style={styles.balanceSub}>
                            Open {item.openingBalance}d • Credits {item.monthlyCredits}d • Carry {item.carryForward}d • Used {item.usedLeaves}d • Exp {item.expiredLeaves}d • Closing {item.closingBalance}d
                          </Text>
                        </Card.Content>
                      </Card>
                    ))}
                </View>
              )}

              {/* My Leave Requests */}
              <Text style={styles.sectionTitle}>My Leave Requests</Text>
              {leaveRequests.length === 0 ? (
                <Text style={styles.emptyText}>No leave requests submitted yet.</Text>
              ) : (
                leaveRequests.map((lv) => {
                  const st = getStatusColors(lv.status);
                  const lvLabel =
                    balances.find((b) => b.leaveType === lv.leaveType)?.displayName ||
                    lv.leaveType.replace(/_/g, ' ');
                  return (
                    <Card key={lv.id} style={styles.itemCard} mode="outlined">
                      <Card.Content>
                        <View style={styles.itemHeader}>
                          <Text style={styles.itemTitle}>
                            {lvLabel} • {lv.totalDays} day(s)
                          </Text>
                          <View style={[styles.statusBadge, { backgroundColor: st.bg }]}>
                            <Text style={[styles.statusText, { color: st.text }]}>{lv.status}</Text>
                          </View>
                        </View>
                        <Text style={styles.itemMeta}>
                          {String(lv.startDate).slice(0, 10)} → {String(lv.endDate).slice(0, 10)} ({lv.dayType.replace('_', ' ')})
                        </Text>
                        <Text style={styles.itemReason}>{lv.reason}</Text>
                        {lv.reviewComment && (
                          <Text style={styles.itemNote}>HR Note: {lv.reviewComment}</Text>
                        )}
                        {(lv.status === 'PENDING' || lv.status === 'APPROVED') && (
                          <TouchableOpacity
                            style={styles.cancelBtn}
                            onPress={() => handleCancelLeave(lv)}
                          >
                            <Text style={styles.cancelBtnText}>
                              {lv.status === 'APPROVED' ? 'Cancel / Reverse Leave' : 'Cancel Request'}
                            </Text>
                          </TouchableOpacity>
                        )}
                      </Card.Content>
                    </Card>
                  );
                })
              )}

              {/* Comp-Off Grant Requests History */}
              <Text style={[styles.sectionTitle, { marginTop: 16 }]}>Comp-Off Grant Requests</Text>
              {compOffRequests.length === 0 ? (
                <Text style={styles.emptyText}>No Comp-Off grant requests submitted yet.</Text>
              ) : (
                compOffRequests.map((co) => {
                  const st = getStatusColors(co.status);
                  return (
                    <Card key={co.id} style={styles.itemCard} mode="outlined">
                      <Card.Content>
                        <View style={styles.itemHeader}>
                          <Text style={styles.itemTitle}>
                            +{co.daysRequested} Day Comp-Off • Worked {String(co.workedDate).slice(0, 10)}
                          </Text>
                          <View style={[styles.statusBadge, { backgroundColor: st.bg }]}>
                            <Text style={[styles.statusText, { color: st.text }]}>{co.status}</Text>
                          </View>
                        </View>
                        <Text style={styles.itemReason}>{co.reason}</Text>
                        {co.status === 'PENDING' && (
                          <TouchableOpacity
                            style={styles.cancelBtn}
                            onPress={() => handleCancelCompOff(co.id)}
                          >
                            <Text style={styles.cancelBtnText}>Cancel Request</Text>
                          </TouchableOpacity>
                        )}
                      </Card.Content>
                    </Card>
                  );
                })
              )}
            </>
          ) : activeTab === 'apply' ? (
            <Card style={styles.formCard} mode="outlined">
              <Card.Content>
                <Text style={styles.formTitle}>Apply for Leave</Text>

                <Text style={styles.fieldLabel}>Leave Policy Type</Text>
                <View style={styles.chipRow}>
                  {balances.map((b) => {
                    const selected = leaveType === b.leaveType;
                    return (
                      <TouchableOpacity
                        key={b.leaveType}
                        onPress={() => setLeaveType(b.leaveType)}
                        style={[styles.choiceChip, selected && styles.choiceChipActive]}
                      >
                        <Text style={[styles.choiceChipText, selected && styles.choiceChipTextActive]}>
                          {b.displayName}
                          {b.availableDays !== null ? ` (${b.availableDays}d)` : ''}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>
                <Text style={styles.limitHintText}>
                  {availableLimit !== null
                    ? `Max allowed per request: ${maxApplicableDays} working day(s) (Available balance: ${availableLimit}d)`
                    : `Max allowed per request: ${maxApplicableDays} working day(s)`}
                </Text>

                <Text style={styles.fieldLabel}>Day Duration</Text>
                <View style={styles.chipRow}>
                  {[
                    { id: 'FULL_DAY' as const, label: 'Full Day' },
                    { id: 'FIRST_HALF' as const, label: '1st Half (0.5d)' },
                    { id: 'SECOND_HALF' as const, label: '2nd Half (0.5d)' },
                  ].map((d) => {
                    const selected = dayType === d.id;
                    return (
                      <TouchableOpacity
                        key={d.id}
                        onPress={() => {
                          setDayType(d.id);
                          if (d.id !== 'FULL_DAY') setEndDate(startDate);
                        }}
                        style={[styles.choiceChip, selected && styles.choiceChipActive]}
                      >
                        <Text style={[styles.choiceChipText, selected && styles.choiceChipTextActive]}>
                          {d.label}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>

                <View style={isWide && dayType === 'FULL_DAY' ? styles.datePairRow : undefined}>
                  <View style={isWide && dayType === 'FULL_DAY' ? styles.datePairCol : undefined}>
                    <Text style={styles.fieldLabel}>Start Date (Past or Future Dates Allowed)</Text>
                    <View style={styles.chipRow}>
                      <TouchableOpacity
                        style={styles.presetChip}
                        onPress={() => {
                          const y = formatDateOffset(-1);
                          setStartDate(y);
                          if (dayType !== 'FULL_DAY' || endDate < y) setEndDate(y);
                        }}
                      >
                        <Text style={styles.presetText}>Yesterday</Text>
                      </TouchableOpacity>
                      <TouchableOpacity
                        style={styles.presetChip}
                        onPress={() => {
                          const t = formatDateOffset(0);
                          setStartDate(t);
                          if (dayType !== 'FULL_DAY' || endDate < t) setEndDate(t);
                        }}
                      >
                        <Text style={styles.presetText}>Today</Text>
                      </TouchableOpacity>
                      <TouchableOpacity
                        style={styles.presetChip}
                        onPress={() => {
                          const t = formatDateOffset(1);
                          setStartDate(t);
                          if (dayType !== 'FULL_DAY' || endDate < t) setEndDate(t);
                        }}
                      >
                        <Text style={styles.presetText}>Tomorrow</Text>
                      </TouchableOpacity>
                    </View>
                    <DatePickerField
                      value={startDate}
                      onChange={(txt) => {
                        setStartDate(txt);
                        if (dayType !== 'FULL_DAY' || endDate < txt) setEndDate(txt);
                      }}
                    />
                  </View>

                  {dayType === 'FULL_DAY' && (
                    <View style={isWide ? styles.datePairCol : undefined}>
                      <Text style={styles.fieldLabel}>End Date</Text>
                      <DatePickerField
                        value={endDate}
                        onChange={setEndDate}
                      />
                    </View>
                  )}
                </View>

                {preview && (
                  <View
                    style={[
                      styles.previewBox,
                      preview.totalDays > maxApplicableDays && styles.previewBoxError,
                    ]}
                  >
                    <MaterialCommunityIcons
                      name={preview.totalDays > maxApplicableDays ? 'alert-circle-outline' : 'calendar-check'}
                      size={18}
                      color={preview.totalDays > maxApplicableDays ? palette.error : palette.primary}
                    />
                    <Text
                      style={[
                        styles.previewText,
                        preview.totalDays > maxApplicableDays && styles.previewTextError,
                      ]}
                    >
                      Deducts {preview.totalDays} working day(s)
                      {preview.excludedWeekends > 0 ? ` • ${preview.excludedWeekends} weekend day(s) skipped` : ''}
                      {preview.excludedHolidays > 0 ? ` • ${preview.excludedHolidays} holiday(s) skipped` : ''}
                      {preview.totalDays > maxApplicableDays
                        ? ` — Exceeds max limit of ${maxApplicableDays} day(s)`
                        : ''}
                    </Text>
                  </View>
                )}

                <View style={styles.routingBox}>
                  <MaterialCommunityIcons name="account-check-outline" size={18} color={palette.primaryDark} />
                  <Text style={styles.routingText}>{routingText}</Text>
                </View>

                {selectedBalance?.requiresDocument && (
                  <>
                    <Text style={styles.fieldLabel}>Supporting Document Link / Reference</Text>
                    <RNTextInput
                      style={styles.input}
                      value={attachmentUrl}
                      onChangeText={setAttachmentUrl}
                      placeholder="Paste document URL or medical/supporting note reference..."
                      placeholderTextColor={palette.subtle}
                    />
                  </>
                )}

                <Text style={styles.fieldLabel}>Reason</Text>
                <RNTextInput
                  style={[styles.input, styles.textArea]}
                  multiline
                  value={leaveReason}
                  onChangeText={setLeaveReason}
                  placeholder="Explain the reason for your leave..."
                  placeholderTextColor={palette.subtle}
                />

                <TouchableOpacity
                  style={[styles.submitBtn, submittingLeave && { opacity: 0.6 }]}
                  disabled={submittingLeave}
                  onPress={() => void handleApplyLeave()}
                >
                  <Text style={styles.submitBtnText}>
                    {submittingLeave ? 'Submitting...' : 'Submit Leave Request'}
                  </Text>
                </TouchableOpacity>
              </Card.Content>
            </Card>
          ) : (
            <Card style={styles.formCard} mode="outlined">
              <Card.Content>
                <Text style={styles.formTitle}>Request Comp-Off Grant</Text>
                <Text style={styles.formDesc}>
                  Worked on a weekend, public holiday, or extra shift? Request HR approval to add 0.5 or 1.0 Comp-Off day to your wallet.
                </Text>

                {eligibleDates.length > 0 && (
                  <View style={styles.eligibleBox}>
                    <Text style={styles.eligibleTitle}>Detected Eligible Extra Shifts (Tap to Pre-fill)</Text>
                    {eligibleDates.map((ed) => (
                      <TouchableOpacity
                        key={ed.workedDate}
                        style={styles.eligibleRow}
                        onPress={() => {
                          setWorkedDate(ed.workedDate);
                          setDaysRequested(ed.suggestedDays);
                          setLinkedSessionId(ed.attendanceSessionId);
                          setWorkedHours(ed.workedHours);
                          setCompOffReason(`Worked ${ed.workedHours}h on ${ed.dayLabel} (${ed.workedDate})`);
                        }}
                      >
                        <View style={{ flex: 1, minWidth: 0 }}>
                          <Text style={styles.eligibleDate}>
                            {ed.workedDate} • {ed.dayLabel}
                          </Text>
                          <Text style={styles.eligibleHours}>
                            {ed.workedHours}h logged • Suggested +{ed.suggestedDays}d
                          </Text>
                        </View>
                        <View style={styles.eligibleActionPill}>
                          <Text style={styles.eligibleAction}>Select</Text>
                        </View>
                      </TouchableOpacity>
                    ))}
                  </View>
                )}

                <Text style={styles.fieldLabel}>Worked Date (Today or Previous Days Only)</Text>
                <View style={styles.chipRow}>
                  <TouchableOpacity
                    style={styles.presetChip}
                    onPress={() => {
                      setWorkedDate(formatDateOffset(0));
                      setLinkedSessionId(undefined);
                    }}
                  >
                    <Text style={styles.presetText}>Today</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={styles.presetChip}
                    onPress={() => {
                      setWorkedDate(formatDateOffset(-1));
                      setLinkedSessionId(undefined);
                    }}
                  >
                    <Text style={styles.presetText}>Yesterday</Text>
                  </TouchableOpacity>
                </View>
                <DatePickerField
                  value={workedDate}
                  maximumDate={new Date()}
                  onChange={(txt) => {
                    setWorkedDate(txt);
                    setLinkedSessionId(undefined);
                  }}
                />

                <Text style={styles.fieldLabel}>Comp-Off Credit Requested</Text>
                <View style={styles.chipRow}>
                  {[
                    { val: 0.5 as const, label: '0.5 Day (Half Day)' },
                    { val: 1 as const, label: '1.0 Day (Full Day)' },
                  ].map((opt) => {
                    const selected = daysRequested === opt.val;
                    return (
                      <TouchableOpacity
                        key={opt.val}
                        onPress={() => setDaysRequested(opt.val)}
                        style={[styles.choiceChip, selected && styles.choiceChipActive]}
                      >
                        <Text style={[styles.choiceChipText, selected && styles.choiceChipTextActive]}>
                          {opt.label}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>

                <View style={styles.routingBox}>
                  <MaterialCommunityIcons name="account-check-outline" size={18} color={palette.primaryDark} />
                  <Text style={styles.routingText}>{routingText}</Text>
                </View>

                <Text style={styles.fieldLabel}>Work Details / Reason</Text>
                <RNTextInput
                  style={[styles.input, styles.textArea]}
                  multiline
                  value={compOffReason}
                  onChangeText={setCompOffReason}
                  placeholder="Describe the project / shift you worked..."
                  placeholderTextColor={palette.subtle}
                />

                <TouchableOpacity
                  style={[styles.submitBtn, submittingCompOff && { opacity: 0.6 }]}
                  disabled={submittingCompOff}
                  onPress={() => void handleRequestCompOff()}
                >
                  <Text style={styles.submitBtnText}>
                    {submittingCompOff ? 'Submitting...' : 'Submit Comp-Off Request'}
                  </Text>
                </TouchableOpacity>
              </Card.Content>
            </Card>
          )}
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: palette.background },
  tabBarOuter: {
    backgroundColor: palette.surface,
    borderBottomWidth: 1,
    borderBottomColor: palette.border,
  },
  tabBar: {
    width: '100%',
    alignSelf: 'center',
    flexDirection: 'row',
    paddingVertical: 10,
    gap: 8,
  },
  tabBarScrollContent: {
    flexDirection: 'row',
    paddingVertical: 10,
    gap: 8,
  },
  tabPill: {
    flex: 1,
    minHeight: 42,
    paddingHorizontal: 8,
    paddingVertical: 8,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: palette.background,
  },
  tabPillScroll: {
    flex: 0,
    flexShrink: 0,
    paddingHorizontal: 14,
  },
  tabPillActive: { backgroundColor: palette.primary },
  tabText: { fontSize: 12, fontWeight: '700', color: palette.muted, textAlign: 'center' },
  tabTextActive: { color: '#FFFFFF' },
  scrollContent: { paddingTop: 16 },
  sectionTitle: { fontSize: 15, fontWeight: '800', color: palette.ink, marginBottom: 10 },
  sectionHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    marginBottom: 10,
  },
  fyBadge: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
    backgroundColor: palette.primaryLight,
    borderWidth: 1,
    borderColor: '#BFDBFE',
  },
  fyBadgeText: {
    fontSize: 11,
    fontWeight: '700',
    color: palette.primaryDark,
  },
  balanceGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
    marginBottom: 18,
  },
  balanceCard: {
    backgroundColor: palette.surface,
    borderRadius: 12,
    padding: 12,
    borderWidth: 1,
    borderColor: palette.border,
  },
  balanceType: { fontSize: 12, fontWeight: '700', color: palette.muted },
  balanceVal: { fontSize: 22, fontWeight: '800', color: palette.primary, marginVertical: 2 },
  balanceSub: { fontSize: 11, color: palette.muted },
  emptyText: { color: palette.muted, fontSize: 13, marginBottom: 12 },
  itemCard: { backgroundColor: palette.surface, borderRadius: 12, marginBottom: 10 },
  itemHeader: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    gap: 8,
    marginBottom: 4,
  },
  itemTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: palette.ink,
    flexShrink: 1,
    flexGrow: 1,
    minWidth: 160,
  },
  statusBadge: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 8, flexShrink: 0 },
  statusText: { fontSize: 11, fontWeight: '800' },
  itemMeta: { fontSize: 12, color: palette.primary, fontWeight: '600', marginBottom: 4 },
  itemReason: { fontSize: 13, color: palette.body },
  itemNote: { fontSize: 12, color: palette.muted, fontStyle: 'italic', marginTop: 4 },
  cancelBtn: {
    marginTop: 8,
    alignSelf: 'flex-start',
    minHeight: 36,
    justifyContent: 'center',
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 8,
    backgroundColor: '#FEE2E2',
  },
  cancelBtnText: { color: palette.error, fontSize: 12, fontWeight: '700' },
  formCard: { backgroundColor: palette.surface, borderRadius: 14 },
  formTitle: { fontSize: 18, fontWeight: '800', color: palette.ink, marginBottom: 4 },
  formDesc: { fontSize: 13, color: palette.muted, marginBottom: 12 },
  fieldLabel: { fontSize: 12, fontWeight: '700', color: palette.ink, marginTop: 12, marginBottom: 6 },
  datePairRow: { flexDirection: 'row', gap: 12, alignItems: 'flex-start' },
  datePairCol: { flex: 1, minWidth: 0 },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  choiceChip: {
    minHeight: 38,
    maxWidth: '100%',
    justifyContent: 'center',
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: palette.border,
    backgroundColor: palette.background,
  },
  choiceChipActive: { backgroundColor: palette.primaryLight, borderColor: palette.primary },
  choiceChipText: { fontSize: 12, fontWeight: '600', color: palette.body, flexShrink: 1 },
  choiceChipTextActive: { color: palette.primaryDark, fontWeight: '700' },
  presetChip: {
    minHeight: 36,
    justifyContent: 'center',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 8,
    backgroundColor: '#EFF6FF',
    marginBottom: 6,
  },
  presetText: { fontSize: 12, fontWeight: '700', color: palette.primary },
  input: {
    borderWidth: 1,
    borderColor: palette.border,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
    backgroundColor: '#FFFFFF',
    color: palette.ink,
  },
  textArea: { minHeight: 84, textAlignVertical: 'top' },
  previewBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 12,
    padding: 10,
    borderRadius: 10,
    backgroundColor: '#EFF6FF',
  },
  previewBoxError: {
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#FECACA',
  },
  previewText: { fontSize: 12, fontWeight: '700', color: palette.primaryDark, flex: 1 },
  previewTextError: { color: '#991B1B' },
  limitHintText: {
    fontSize: 12,
    fontWeight: '600',
    color: palette.muted,
    marginTop: 6,
  },
  routingBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 14,
    padding: 10,
    borderRadius: 10,
    backgroundColor: '#F0F9FF',
    borderWidth: 1,
    borderColor: '#BAE6FD',
  },
  routingText: { fontSize: 12, fontWeight: '700', color: palette.primaryDark, flex: 1 },
  eligibleBox: {
    backgroundColor: '#F0FDF4',
    borderWidth: 1,
    borderColor: '#BBF7D0',
    borderRadius: 10,
    padding: 10,
    marginBottom: 8,
  },
  eligibleTitle: { fontSize: 12, fontWeight: '800', color: '#166534', marginBottom: 6 },
  eligibleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    minHeight: 48,
    paddingVertical: 8,
    borderTopWidth: 1,
    borderTopColor: '#DCFCE7',
  },
  eligibleDate: { fontSize: 13, fontWeight: '700', color: '#14532D' },
  eligibleHours: { fontSize: 11, color: '#166534' },
  eligibleActionPill: {
    flexShrink: 0,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 8,
    backgroundColor: palette.primaryLight,
  },
  eligibleAction: { fontSize: 12, fontWeight: '800', color: palette.primary },
  submitBtn: {
    marginTop: 18,
    minHeight: 48,
    justifyContent: 'center',
    backgroundColor: palette.primary,
    paddingVertical: 13,
    borderRadius: 12,
    alignItems: 'center',
  },
  submitBtnText: { color: '#FFFFFF', fontSize: 15, fontWeight: '800' },
});
