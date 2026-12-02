import React, { useState, useCallback, useRef } from 'react';
import { View, Text, ScrollView, Pressable, StyleSheet, StatusBar, RefreshControl, Modal, TextInput, ActivityIndicator, Animated } from 'react-native';
import QRCode from 'react-native-qrcode-svg';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import { useFonts, PlusJakartaSans_500Medium, PlusJakartaSans_700Bold, PlusJakartaSans_800ExtraBold } from '@expo-google-fonts/plus-jakarta-sans';

import { getDashboard, getHistory, requestBookRenewal } from '../api/client';
import { getStudentId } from '../api/auth';
import { BorrowedSkeleton, ErrorState, withMinimumDelay } from '../components/Skeleton';
import HeaderAvatarButton from '../components/HeaderAvatarButton';
import { useTheme, ThemeColors } from '../context/ThemeContext';
import { useStudentProfile } from '../context/StudentProfileContext';

const C = {
  primary: '#C81E27', tertiary: '#E0533C', navy: '#0B2C4D', navyDeep: '#071B31',
  neutral: '#111827', surface: '#EEF1FB', pale: '#E6EAF8', muted: '#4B5563',
  mint: '#D9F5E8', mintText: '#0F7A4B', green: '#10B981', redTint: '#FDE7E4',
};

const Stat = ({ label, value, unit, color, bg, unitColor }: any) => (
  <View style={[s.stat, { backgroundColor: bg }]}>
    <Text style={[s.statLabel, color && { color }]} numberOfLines={1} adjustsFontSizeToFit>{label}</Text>
    <View style={s.statRow}>
      <Text style={[s.statNum, color && { color }]}>{value}</Text>
      <Text style={[s.statUnit, unitColor && { color: unitColor }]} numberOfLines={1}> {unit}</Text>
    </View>
  </View>
);

const DateBox = ({ issued, due, dueRed, colors, isDark }: { issued: string; due: string; dueRed?: boolean; colors: ThemeColors; isDark: boolean }) => (
  <View style={[s.dateBox, { backgroundColor: colors.fieldBg }]}>
    <View>
      <Text style={[s.dLabel, { color: colors.muted }]}>Issued date</Text>
      <Text style={[s.dVal, { color: colors.text }]}>{issued}</Text>
    </View>
    <View>
      <Text style={[s.dLabel, { color: colors.muted }]}>Due date</Text>
      <Text style={[s.dVal, { color: colors.text }, dueRed && { color: isDark ? colors.softRedText : C.primary }]}>{due}</Text>
    </View>
  </View>
);

const Pill = ({ children, bg, color, dot }: any) => (
  <View style={[s.pill, { backgroundColor: bg }]}>
    {dot && <View style={[s.pillDot, { backgroundColor: color }]} />}
    <Text style={[s.pillText, { color }]}>{children}</Text>
  </View>
);

export default function BorrowedScreen({ navigation: propNav }: any) {
  const navigation = propNav || useNavigation<any>();
  const insets = useSafeAreaInsets();
  const { colors, isDark } = useTheme();
  const { syncFromPayload } = useStudentProfile();
  const [loaded] = useFonts({ PlusJakartaSans_500Medium, PlusJakartaSans_700Bold, PlusJakartaSans_800ExtraBold });

  const [loading, setLoading] = useState(true);
  const [activeIssues, setActiveIssues] = useState<any[]>([]);
  const [history, setHistory] = useState<any[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [showAllHistory, setShowAllHistory] = useState(false);

  // Return QR modal state
  const [qrModalVisible, setQrModalVisible] = useState(false);
  const [qrData, setQrData] = useState('');

  // Loan Renewal Modal state
  const [renewalModalVisible, setRenewalModalVisible] = useState(false);
  const [selectedLoan, setSelectedLoan] = useState<any>(null);
  const [durationMode, setDurationMode] = useState<'7' | '14' | 'custom'>('14');
  const [customDaysInput, setCustomDaysInput] = useState('30');
  const [submittingRenewal, setSubmittingRenewal] = useState(false);

  // Auto-Dismiss Toast state
  const [toast, setToast] = useState<{ type: 'success' | 'error'; message: string } | null>(null);
  const toastOpacity = useRef(new Animated.Value(0)).current;
  const toastTranslateY = useRef(new Animated.Value(-16)).current;
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const hideToast = useCallback(() => {
    if (toastTimerRef.current) {
      clearTimeout(toastTimerRef.current);
      toastTimerRef.current = null;
    }
    Animated.parallel([
      Animated.timing(toastOpacity, { toValue: 0, duration: 180, useNativeDriver: true }),
      Animated.timing(toastTranslateY, { toValue: -16, duration: 180, useNativeDriver: true }),
    ]).start(() => setToast(null));
  }, [toastOpacity, toastTranslateY]);

  const showToast = useCallback((type: 'success' | 'error', message: string) => {
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    setToast({ type, message });
    Animated.parallel([
      Animated.timing(toastOpacity, { toValue: 1, duration: 200, useNativeDriver: true }),
      Animated.timing(toastTranslateY, { toValue: 0, duration: 200, useNativeDriver: true }),
    ]).start();
    toastTimerRef.current = setTimeout(() => hideToast(), 3000);
  }, [hideToast, toastOpacity, toastTranslateY]);

  const fetchData = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);
      const studentId = await getStudentId();
      if (!studentId) {
        setError('No student identity found. Please log in.');
        return;
      }
      const [dashboardRes, historyRes] = await withMinimumDelay(
        Promise.all([getDashboard(studentId), getHistory(studentId)]),
        2000
      );
      if (dashboardRes) {
        syncFromPayload(dashboardRes).catch(() => {});
      }
      setActiveIssues(dashboardRes?.active_issues || []);
      setHistory(historyRes?.history || []);
    } catch (err: any) {
      console.warn('Borrowed fetchData warning:', err);
      setError(err?.response?.data?.message || err?.message || 'Unable to load loan records. Please check your network.');
    } finally {
      setLoading(false);
    }
  }, [syncFromPayload]);

  useFocusEffect(
    useCallback(() => {
      fetchData();
    }, [fetchData])
  );

  const openRenewalModal = (loan: any) => {
    setSelectedLoan(loan);
    setDurationMode('14');
    setCustomDaysInput('30');
    setRenewalModalVisible(true);
  };

  const getActiveDays = () => {
    if (durationMode === '7') return 7;
    if (durationMode === '14') return 14;
    const parsed = parseInt(customDaysInput, 10);
    return isNaN(parsed) ? 0 : parsed;
  };

  const activeDays = getActiveDays();
  const isValidDays = activeDays >= 1 && activeDays <= 180;

  const calculateProposedDueDate = (dueDateStr?: string, daysToAdd: number = 14) => {
    if (!dueDateStr) return 'N/A';
    try {
      const parts = dueDateStr.split('-');
      const d = parts.length === 3 
        ? new Date(parseInt(parts[0], 10), parseInt(parts[1], 10) - 1, parseInt(parts[2], 10))
        : new Date(dueDateStr);
      d.setDate(d.getDate() + daysToAdd);
      const m = String(d.getMonth() + 1).padStart(2, '0');
      const day = String(d.getDate()).padStart(2, '0');
      return `${d.getFullYear()}-${m}-${day}`;
    } catch {
      return 'N/A';
    }
  };

  const handleRenewalSubmit = async () => {
    if (!selectedLoan || !isValidDays) return;
    try {
      setSubmittingRenewal(true);
      const studentId = await getStudentId();
      if (!studentId) {
        showToast('error', 'Student identity not found. Please log in.');
        return;
      }
      const res = await requestBookRenewal(studentId, selectedLoan.issue_id || selectedLoan.book_id, activeDays);
      setRenewalModalVisible(false);
      showToast('success', res?.message || `Extension request for +${activeDays} days submitted for librarian review.`);
      fetchData();
    } catch (err: any) {
      const errorMsg = err?.response?.data?.message || err?.message || 'Failed to submit renewal request.';
      showToast('error', errorMsg);
    } finally {
      setSubmittingRenewal(false);
    }
  };

  const handleQR = (qrString: string) => {
    setQrData(qrString || '');
    setQrModalVisible(true);
  };

  // 1. Initial skeleton loading state
  if (!loaded || (loading && activeIssues.length === 0 && history.length === 0 && !error)) {
    return <BorrowedSkeleton />;
  }

  // 2. Error state with retry
  if (error && activeIssues.length === 0 && history.length === 0) {
    return (
      <View style={{ flex: 1, backgroundColor: colors.surface, justifyContent: 'center' }}>
        <StatusBar barStyle="light-content" />
        <ErrorState title="Issued Books Offline" message={error} onRetry={fetchData} />
      </View>
    );
  }

  const activeLoans = activeIssues.filter((item) => !item.is_overdue);
  const overdueLoans = activeIssues.filter((item) => item.is_overdue);
  const displayedHistory = showAllHistory ? history : history.slice(0, 3);

  const calculateDaysLate = (dueDateStr: string) => {
    if (!dueDateStr) return 1;
    const diff = new Date().getTime() - new Date(dueDateStr).getTime();
    return Math.max(1, Math.ceil(diff / (1000 * 60 * 60 * 24)));
  };

  const calculateDaysLeft = (dueDateStr: string) => {
    if (!dueDateStr) return 0;
    const diff = new Date(dueDateStr).getTime() - new Date().getTime();
    return Math.max(0, Math.ceil(diff / (1000 * 60 * 60 * 24)));
  };

  const calculateProgress = (issueDateStr: string, dueDateStr: string) => {
    if (!issueDateStr || !dueDateStr) return 50;
    const issue = new Date(issueDateStr).getTime();
    const due = new Date(dueDateStr).getTime();
    const now = new Date().getTime();
    if (now >= due) return 100;
    if (now <= issue) return 0;
    return ((now - issue) / (due - issue)) * 100;
  };

  return (
    <View style={{ flex: 1, backgroundColor: colors.surface }}>
      <StatusBar barStyle="light-content" />

      {/* Auto-Dismiss Toast Notification */}
      {toast && (
        <Animated.View style={[s.toastContainer, { top: Math.max(insets.top + 8, 48), opacity: toastOpacity, transform: [{ translateY: toastTranslateY }] }]}>
          <Pressable style={s.toastBody} onPress={hideToast}>
            <View style={[s.toastIconWrap, { backgroundColor: toast.type === 'success' ? 'rgba(16, 185, 129, 0.2)' : 'rgba(239, 68, 68, 0.2)' }]}>
              <Ionicons name={toast.type === 'success' ? 'checkmark-circle' : 'alert-circle'} size={18} color={toast.type === 'success' ? '#10B981' : '#EF4444'} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={s.toastTitle}>{toast.type === 'success' ? 'Renewal Request' : 'Notice'}</Text>
              <Text style={s.toastSub} numberOfLines={2}>{toast.message}</Text>
            </View>
            <Ionicons name="close" size={16} color="rgba(255,255,255,0.7)" />
          </Pressable>
        </Animated.View>
      )}

      <ScrollView contentContainerStyle={{ paddingBottom: 130 }} showsVerticalScrollIndicator={false} refreshControl={<RefreshControl refreshing={loading} onRefresh={fetchData} tintColor="#fff" />}>
        {/* Colourful header */}
        <LinearGradient colors={colors.heroGradient} style={[s.header, { paddingTop: insets.top + 12 }]}>
          <View style={[s.blob, { width: 220, height: 220, top: -70, right: -60, backgroundColor: C.primary, opacity: 0.35 }]} />
          <View style={[s.blob, { width: 140, height: 140, bottom: 10, left: -50, backgroundColor: C.tertiary, opacity: 0.22 }]} />

          <View style={s.topRow}>
            <View>
              <Text style={s.brand}>TCEA Library</Text>
              <Text style={s.brandSub}>Issued Books</Text>
            </View>
            <View style={{ flexDirection: 'row', gap: 10 }}>
              <Pressable onPress={() => navigation.navigate('Notifications')} style={({ pressed }) => [s.roundBtn, pressed && { opacity: 0.8 }]} accessibilityRole="button" accessibilityLabel="Notifications">
                <Ionicons name="notifications-outline" size={20} color="#fff" />
                <View style={s.dot} />
              </Pressable>
              <HeaderAvatarButton onPress={() => navigation.navigate('Profile')} />
            </View>
          </View>

          <View style={s.titleRow}>
            <Text style={s.title}>Issued Books</Text>
            <View style={s.titleIcon}><Ionicons name="book-outline" size={22} color="#fff" /></View>
          </View>

          <View style={s.statsRow}>
            <Stat label="Active" value={activeLoans.length.toString()} unit={activeLoans.length === 1 ? 'book' : 'books'} color={colors.textNavy} unitColor={colors.muted} bg={colors.card} />
            <Stat label="Overdue" value={overdueLoans.length.toString()} unit={overdueLoans.length === 1 ? 'book' : 'books'} color={isDark ? colors.softRedText : C.primary} unitColor={colors.muted} bg={isDark ? '#2B141D' : '#FFE9E6'} />
            <Stat label="Returned" value={history.length.toString()} unit={history.length === 1 ? 'book' : 'books'} color={colors.mintText} unitColor={colors.muted} bg={isDark ? '#102A24' : '#E3F8EE'} />
          </View>
        </LinearGradient>

        <View style={s.sectionRow}>
          <View style={[s.sectionIcon, { backgroundColor: C.primary }]}><Ionicons name="book-outline" size={16} color="#fff" /></View>
          <Text style={[s.sectionTitle, { color: colors.text }]}>Currently Issued</Text>
        </View>

        {activeLoans.map((item, index) => {
          const daysLeft = calculateDaysLeft(item.due_date);
          const progress = calculateProgress(item.issue_date, item.due_date);

          const hasPending = item.latest_renewal?.status === 'pending';
          const isRenewed = item.renewal_count >= 1 || item.latest_renewal?.status === 'approved';
          const isRejected = item.latest_renewal?.status === 'rejected';

          return (
            <View key={item.issue_id || item.book_id || index} style={[s.card, { backgroundColor: colors.card, shadowColor: colors.shadowColor, borderWidth: isDark ? 1 : 0, borderColor: colors.cardBorder }]}>
              <View style={{ flexDirection: 'row', width: '100%' }}>
                <View style={[s.spine, { backgroundColor: hasPending ? '#F59E0B' : isRenewed ? '#6366F1' : C.green }]} />
                <View style={[s.cardBody, { flex: 1, width: undefined }]}>
                  <View style={s.cardTop}>
                    {hasPending ? (
                      <Pill bg={colors.amberBg} color={colors.amberText} dot>Renewal Pending</Pill>
                    ) : isRenewed ? (
                      <Pill bg={colors.indigoBg} color={colors.indigoText} dot>Renewed (1/1)</Pill>
                    ) : isRejected ? (
                      <Pill bg={colors.softRed} color={isDark ? colors.softRedText : '#B91C1C'} dot>Renewal Declined</Pill>
                    ) : (
                      <Pill bg={colors.mint} color={colors.mintText} dot>Active Loan</Pill>
                    )}
                  </View>

                  <Text style={[s.bookTitle, { color: colors.text }]}>{item.book_name || item.title || 'Unknown Title'}</Text>
                  <Text style={[s.author, { color: colors.muted }]}>{item.author || 'Unknown Author'}</Text>
                  <DateBox issued={item.issue_date || 'Unknown'} due={item.due_date || 'Unknown'} colors={colors} isDark={isDark} />

                  {/* Pending Renewal Notice */}
                  {hasPending && (
                    <View style={[s.noticeBox, { backgroundColor: colors.amberBg, borderColor: isDark ? 'rgba(251,191,36,0.3)' : '#FDE68A' }]}>
                      <Ionicons name="hourglass-outline" size={16} color={colors.amberText} />
                      <Text style={[s.noticeText, { color: colors.amberText }]}>
                        Requested +{item.latest_renewal?.requested_days} days extension • Pending librarian review
                      </Text>
                    </View>
                  )}

                  {/* Renewed Limit Notice */}
                  {isRenewed && (
                    <View style={[s.noticeBox, { backgroundColor: colors.indigoBg, borderColor: isDark ? 'rgba(165,180,252,0.3)' : '#C7D2FE' }]}>
                      <Ionicons name="checkmark-circle-outline" size={16} color={colors.indigoText} />
                      <Text style={[s.noticeText, { color: colors.indigoText }]}>
                        Renewal limit reached (1/1 renewal used for this loan)
                      </Text>
                    </View>
                  )}

                  {/* Declined Notice with Reason */}
                  {isRejected && (
                    <View style={[s.noticeBox, { backgroundColor: colors.softRed, borderColor: isDark ? 'rgba(252,165,165,0.3)' : '#FECACA', alignItems: 'flex-start' }]}>
                      <Ionicons name="close-circle-outline" size={16} color={isDark ? colors.softRedText : '#B91C1C'} />
                      <View style={{ flex: 1 }}>
                        <Text style={[s.noticeText, { color: isDark ? colors.softRedText : '#B91C1C' }]}>Extension request was declined</Text>
                        {item.latest_renewal?.librarian_note ? (
                          <Text style={[s.rejectedSub, isDark && { color: colors.softRedText }]}>Reason: "{item.latest_renewal.librarian_note}"</Text>
                        ) : null}
                      </View>
                    </View>
                  )}

                  <View style={s.progressHead}>
                    <Text style={[s.progressText, { color: colors.textNavy }]}>Return due in {daysLeft} {daysLeft === 1 ? 'day' : 'days'}</Text>
                    <Text style={[s.progressText, { color: colors.mintText }]}>{daysLeft <= 3 ? 'Due Soon' : 'On Schedule'}</Text>
                  </View>
                  <View style={[s.track, { backgroundColor: colors.divider }]}>
                    <LinearGradient colors={['#34D399', '#10B981']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={[s.fill, { width: `${progress}%` }]} />
                  </View>

                  <View style={s.btnRow}>
                    {hasPending ? (
                      <View style={[s.renew, { backgroundColor: colors.fieldBg, borderColor: colors.fieldBorder }]}>
                        <Ionicons name="hourglass-outline" size={18} color={colors.amberText} />
                        <Text style={[s.renewText, { color: colors.amberText }]}>Request Pending</Text>
                      </View>
                    ) : isRenewed ? (
                      <View style={[s.renew, { backgroundColor: colors.fieldBg, borderColor: colors.fieldBorder }]}>
                        <Ionicons name="checkmark-done" size={18} color={colors.mutedSoft} />
                        <Text style={[s.renewText, { color: colors.mutedSoft }]}>Renewed (1/1)</Text>
                      </View>
                    ) : (
                      <Pressable style={({ pressed }) => [s.renew, { borderColor: isDark ? colors.cardBorder : C.neutral }, pressed && { backgroundColor: colors.paleBlue }]} onPress={() => openRenewalModal(item)} accessibilityRole="button" accessibilityLabel="Request Book Renewal">
                        <Ionicons name="refresh" size={18} color={colors.text} />
                        <Text style={[s.renewText, { color: colors.text }]}>{isRejected ? 'Re-request Renewal' : 'Renew Loan'}</Text>
                      </Pressable>
                    )}

                    <Pressable style={({ pressed }) => [s.qrBtn, pressed && { transform: [{ scale: 0.94 }] }]} onPress={() => handleQR(item.qr_code_string)} accessibilityRole="button" accessibilityLabel="Show QR code for return">
                      <Ionicons name="qr-code-outline" size={22} color="#fff" />
                    </Pressable>
                  </View>
                </View>
              </View>
            </View>
          );
        })}

        {/* Overdue loans: In-person librarian desk notice */}
        {overdueLoans.map((item, index) => {
          const daysLate = calculateDaysLate(item.due_date);
          const fineAmount = daysLate * 5;

          return (
            <View key={item.issue_id || item.book_id || index} style={[s.card, { backgroundColor: colors.card, shadowColor: colors.shadowColor, borderWidth: 1.5, borderColor: isDark ? 'rgba(252,165,165,0.35)' : '#F6C4BF' }]}>
              <LinearGradient colors={[C.primary, C.tertiary]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={s.banner}>
                <Ionicons name="warning-outline" size={18} color="#fff" />
                <Text style={s.bannerText}>OVERDUE BY {daysLate} {daysLate === 1 ? 'DAY' : 'DAYS'}</Text>
                <View style={s.late}><Text style={s.lateText}>{daysLate}d overdue</Text></View>
              </LinearGradient>
              <View style={s.cardBody}>
                <View style={s.cardTop}>
                  <Pill bg={colors.softRed} color={isDark ? colors.softRedText : C.primary}>Overdue</Pill>
                </View>
                <Text style={[s.bookTitle, { color: colors.text }]}>{item.book_name || item.title || 'Unknown Title'}</Text>
                <Text style={[s.author, { color: colors.muted }]}>{item.author || 'Unknown Author'}</Text>
                <DateBox issued={item.issue_date || 'Unknown'} due={item.due_date || 'Unknown'} dueRed colors={colors} isDark={isDark} />

                <View style={[s.fineBox, { backgroundColor: colors.softRed }]}>
                  <View style={[s.fineIcon, { backgroundColor: isDark ? colors.card : '#fff', shadowColor: colors.shadowColor }]}><Ionicons name="cash-outline" size={22} color={isDark ? colors.softRedText : C.primary} /></View>
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Text style={[s.fineTitle, { color: colors.text }]} numberOfLines={1}>Overdue Fine</Text>
                    <Text style={[s.fineSub, { color: colors.muted }]} numberOfLines={1}>₹5 per day fine rate</Text>
                  </View>
                  <View style={{ alignItems: 'flex-end', flexShrink: 0 }}>
                    <Text style={[s.fineAmt, isDark && { color: colors.softRedText }]}>₹{fineAmount}</Text>
                    <Text style={[s.finePending, isDark && { color: colors.softRedText }]}>PENDING</Text>
                  </View>
                </View>

                {/* In-Person Librarian Desk Notice with QR Code Action */}
                <View style={s.btnRow}>
                  <View style={[s.deskNotice, { backgroundColor: colors.softRed, borderColor: isDark ? 'rgba(252,165,165,0.3)' : '#FCA5A5' }]}>
                    <Ionicons name="storefront-outline" size={18} color={isDark ? colors.softRedText : C.primary} />
                    <Text style={[s.deskNoticeText, { color: isDark ? colors.softRedText : C.primary }]} numberOfLines={2}>Settle fine & return book at the library counter</Text>
                  </View>
                  <Pressable style={({ pressed }) => [s.qrBtn, { backgroundColor: C.primary }, pressed && { transform: [{ scale: 0.94 }] }]} onPress={() => handleQR(item.qr_code_string)} accessibilityRole="button" accessibilityLabel="Show QR code for librarian">
                    <Ionicons name="qr-code-outline" size={22} color="#fff" />
                  </Pressable>
                </View>
              </View>
            </View>
          );
        })}

        {activeIssues.length === 0 && (
          <Text style={{ textAlign: 'center', fontFamily: 'PlusJakartaSans_500Medium', color: colors.muted, marginTop: 10 }}>
            No books currently issued.
          </Text>
        )}

        {/* Past loans section with Wired-Up "View all" toggle */}
        <View style={[s.sectionRow, { justifyContent: 'space-between', marginTop: 30 }]}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            <View style={[s.sectionIcon, { backgroundColor: C.navy }]}><Ionicons name="time-outline" size={17} color="#fff" /></View>
            <Text style={[s.sectionTitle, { color: colors.text }]}>Borrowing History</Text>
          </View>
          {history.length > 0 && (
            <Pressable onPress={() => setShowAllHistory((prev) => !prev)} style={({ pressed }) => [pressed && { opacity: 0.7 }]} hitSlop={8} accessibilityRole="button" accessibilityLabel={showAllHistory ? 'Show fewer historical loans' : 'View all historical loans'}>
              <Text style={[s.viewAll, isDark && { color: colors.tertiary }]}>{showAllHistory ? 'Show less' : `View all (${history.length})`}</Text>
            </Pressable>
          )}
        </View>

        <View style={[s.card, { paddingHorizontal: 16, backgroundColor: colors.card, shadowColor: colors.shadowColor, borderWidth: isDark ? 1 : 0, borderColor: colors.cardBorder }]}>
          {displayedHistory.length > 0 ? (
            displayedHistory.map((item, index) => (
              <View key={item.issue_id || item.book_id || index} style={[s.hRow, index !== displayedHistory.length - 1 && { borderBottomWidth: 1, borderBottomColor: colors.divider }]}>
                <View style={[s.hIcon, { backgroundColor: colors.paleBlue }]}><Ionicons name="book-outline" size={22} color={colors.textNavy} /></View>
                <View style={{ flex: 1 }}>
                  <View style={s.hTop}>
                    <Text style={[s.hTitle, { color: colors.text }]} numberOfLines={1}>{item.book_name || item.title || 'Unknown Title'}</Text>
                    <Pill bg={colors.mint} color={colors.mintText}>Returned</Pill>
                  </View>
                  <Text style={[s.author, { color: colors.muted }]}>{item.author || 'Unknown Author'}</Text>
                  <Text style={[s.hDates, { color: colors.muted }]} numberOfLines={1}>
                    Issued: <Text style={[s.hDate, { color: colors.textNavy }]}>{item.issue_date || 'Unknown'}</Text> • Returned: <Text style={[s.hDate, { color: colors.textNavy }]}>{item.return_date || 'Unknown'}</Text>
                  </Text>
                </View>
              </View>
            ))
          ) : (
            <Text style={{ textAlign: 'center', fontFamily: 'PlusJakartaSans_500Medium', color: colors.muted, padding: 20 }}>
              No borrowing history found.
            </Text>
          )}
        </View>
      </ScrollView>

      {/* Return QR Code Modal */}
      <Modal visible={qrModalVisible} transparent animationType="fade" onRequestClose={() => setQrModalVisible(false)}>
        <View style={[s.modalOverlay, { backgroundColor: colors.modalBackdrop }]}>
          <View style={[s.modalContent, { backgroundColor: colors.card, shadowColor: colors.shadowColor, borderWidth: isDark ? 1 : 0, borderColor: colors.cardBorder }]}>
            <Text style={[s.modalTitle, { color: colors.text }]}>Book Return QR</Text>
            <Text style={[s.modalSub, { color: colors.muted }]}>Present this QR code to the librarian at the desk</Text>
            <View style={[s.qrFrame, { borderColor: colors.cardBorder }]}>
              {qrData ? (
                <QRCode value={qrData} size={200} color={C.navyDeep} backgroundColor="#fff" />
              ) : (
                <Text style={{ color: C.primary, textAlign: 'center', fontFamily: 'PlusJakartaSans_700Bold', width: 200 }}>
                  Error: Secure QR token not found from server
                </Text>
              )}
            </View>
            <Pressable style={[s.modalClose, { backgroundColor: colors.fieldBg }]} onPress={() => setQrModalVisible(false)}>
              <Text style={[s.modalCloseText, { color: colors.textNavy }]}>Close</Text>
            </Pressable>
          </View>
        </View>
      </Modal>

      {/* Interactive Book Loan Renewal Modal */}
      <Modal
        visible={renewalModalVisible}
        transparent
        animationType="fade"
        onRequestClose={() => { if (!submittingRenewal) setRenewalModalVisible(false); }}
      >
        <View style={[s.modalOverlay, { backgroundColor: colors.modalBackdrop }]}>
          <Pressable style={StyleSheet.absoluteFill} onPress={() => { if (!submittingRenewal) setRenewalModalVisible(false); }} />
          <View style={[s.renewalModalCard, { backgroundColor: colors.card, shadowColor: colors.shadowColor, borderWidth: isDark ? 1 : 0, borderColor: colors.cardBorder }]}>
            <View style={s.renewalModalHeader}>
              <View style={s.renewalModalIconWrap}><Ionicons name="refresh" size={20} color="#fff" /></View>
              <View style={{ flex: 1 }}>
                <Text style={[s.renewalModalTitle, { color: colors.text }]}>Request Book Renewal</Text>
                <Text style={[s.renewalModalSub, { color: colors.muted }]} numberOfLines={1}>{selectedLoan?.book_name || selectedLoan?.title || 'Selected Book'}</Text>
              </View>
              <Pressable onPress={() => { if (!submittingRenewal) setRenewalModalVisible(false); }} style={({ pressed }) => [s.renewalCloseBtn, { backgroundColor: colors.fieldBg }, pressed && { opacity: 0.7 }]} hitSlop={10}>
                <Ionicons name="close" size={20} color={colors.text} />
              </Pressable>
            </View>

            {/* Current Due Date Box */}
            <View style={[s.renewalCurrentDueBox, { backgroundColor: colors.fieldBg, borderColor: colors.fieldBorder }]}>
              <View>
                <Text style={[s.renewalDueLabel, { color: colors.muted }]}>Current Due Date</Text>
                <Text style={[s.renewalDueVal, { color: colors.textNavy }]}>{selectedLoan?.due_date || 'N/A'}</Text>
              </View>
              <View style={[s.renewalPolicyBadge, { backgroundColor: colors.paleBlue }]}>
                <Text style={[s.renewalPolicyText, { color: colors.textSecondary }]}>1 Max Renewal</Text>
              </View>
            </View>

            {/* Duration Selector */}
            <Text style={[s.renewalSectionLabel, { color: colors.muted }]}>SELECT EXTENSION DURATION</Text>
            <View style={s.durationChipsRow}>
              {(['7', '14', 'custom'] as const).map((mode) => {
                const isActive = durationMode === mode;
                const label = mode === '7' ? '7 Days' : mode === '14' ? '14 Days (Standard)' : 'Custom';
                return (
                  <Pressable
                    key={mode}
                    style={[
                      s.durationChip,
                      { backgroundColor: colors.cardElevated, borderColor: colors.fieldBorder },
                      isActive && s.durationChipActive,
                    ]}
                    onPress={() => setDurationMode(mode)}
                  >
                    <Text style={[s.durationChipText, { color: colors.textSecondary }, isActive && s.durationChipTextActive]}>{label}</Text>
                  </Pressable>
                );
              })}
            </View>

            {/* Custom Days Input */}
            {durationMode === 'custom' && (
              <View style={s.customInputContainer}>
                <View style={[s.customInputRow, { backgroundColor: colors.fieldBg, borderColor: colors.fieldBorder }]}>
                  <TextInput
                    style={[s.customInput, { color: colors.text }]}
                    keyboardType="number-pad"
                    value={customDaysInput}
                    onChangeText={setCustomDaysInput}
                    placeholder="Days (1–180)"
                    placeholderTextColor={colors.mutedSoft}
                    maxLength={3}
                  />
                  <Text style={[s.customInputUnit, { color: colors.muted }]}>days (semester extension up to 180)</Text>
                </View>
                {!isValidDays && <Text style={s.customInputError}>Please enter a duration between 1 and 180 days.</Text>}
              </View>
            )}

            {/* Proposed Due Date Preview Card */}
            <View style={[s.previewCard, { backgroundColor: colors.fieldBg }]}>
              <View style={s.previewRow}>
                <View style={{ flex: 1 }}>
                  <Text style={[s.previewLabel, { color: colors.muted }]}>Current Due</Text>
                  <Text style={[s.previewDate, { color: colors.text }]}>{selectedLoan?.due_date || 'N/A'}</Text>
                </View>
                <Ionicons name="arrow-forward" size={18} color={C.primary} style={{ marginHorizontal: 8 }} />
                <View style={{ flex: 1, alignItems: 'flex-end' }}>
                  <Text style={[s.previewLabel, { color: colors.muted }]}>Proposed Due</Text>
                  <Text style={[s.previewDate, { color: C.green }]}>{calculateProposedDueDate(selectedLoan?.due_date, activeDays)}</Text>
                </View>
              </View>
              <View style={[s.previewExtensionBadge, { backgroundColor: colors.paleBlue }]}>
                <Text style={[s.previewExtensionText, { color: colors.textNavy }]}>+{isValidDays ? activeDays : 0} days extension requested</Text>
              </View>
            </View>

            <Text style={[s.renewalHint, { color: colors.muted }]}>Extensions are subject to librarian desk review based on campus catalog demand.</Text>

            {/* Action Buttons */}
            <View style={s.renewalActionsRow}>
              <Pressable style={({ pressed }) => [s.renewalCancelBtn, { backgroundColor: colors.fieldBg }, pressed && { opacity: 0.8 }]} onPress={() => setRenewalModalVisible(false)} disabled={submittingRenewal}>
                <Text style={[s.renewalCancelText, { color: colors.textSecondary }]}>Cancel</Text>
              </Pressable>
              <Pressable
                style={({ pressed }) => [s.renewalSubmitBtn, !isValidDays && s.renewalSubmitBtnDisabled, pressed && { opacity: 0.9 }]}
                onPress={handleRenewalSubmit}
                disabled={!isValidDays || submittingRenewal}
              >
                {submittingRenewal ? (
                  <ActivityIndicator size="small" color="#fff" />
                ) : (
                  <>
                    <Ionicons name="send" size={16} color="#fff" />
                    <Text style={s.renewalSubmitText}>Submit Request</Text>
                  </>
                )}
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>
    </View>
  );
}

const shadow = { shadowColor: '#0B2C4D', shadowOpacity: 0.08, shadowRadius: 16, shadowOffset: { width: 0, height: 6 }, elevation: 4 };

const s = StyleSheet.create({
  header: { paddingHorizontal: 20, paddingBottom: 32, borderBottomLeftRadius: 36, borderBottomRightRadius: 36, overflow: 'hidden' },
  blob: { position: 'absolute', borderRadius: 999 },
  topRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 26 },
  brand: { fontFamily: 'PlusJakartaSans_800ExtraBold', fontSize: 18, color: '#fff' },
  brandSub: { fontFamily: 'PlusJakartaSans_700Bold', fontSize: 13, color: '#FFB3A8' },
  roundBtn: { width: 42, height: 42, borderRadius: 21, backgroundColor: 'rgba(255,255,255,0.14)', alignItems: 'center', justifyContent: 'center' },
  dot: { position: 'absolute', top: 10, right: 11, width: 8, height: 8, borderRadius: 4, backgroundColor: C.tertiary, borderWidth: 1.5, borderColor: C.navy },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 24 },
  title: { fontFamily: 'PlusJakartaSans_800ExtraBold', fontSize: 28, color: '#fff', letterSpacing: -0.5 },
  titleIcon: { width: 40, height: 40, borderRadius: 12, backgroundColor: 'rgba(255,255,255,0.14)', alignItems: 'center', justifyContent: 'center' },
  statsRow: { flexDirection: 'row', gap: 10 },
  stat: { flex: 1, paddingVertical: 12, paddingHorizontal: 10, borderRadius: 18, ...shadow },
  statLabel: { fontFamily: 'PlusJakartaSans_700Bold', fontSize: 12.5, color: C.navy, marginBottom: 4 },
  statRow: { flexDirection: 'row', alignItems: 'baseline' },
  statNum: { fontFamily: 'PlusJakartaSans_800ExtraBold', fontSize: 22, color: C.navyDeep, letterSpacing: -0.5 },
  statUnit: { fontFamily: 'PlusJakartaSans_500Medium', fontSize: 11.5, color: '#4B5563' },
  sectionRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 20, marginTop: 28, marginBottom: 16 },
  sectionIcon: { width: 28, height: 28, borderRadius: 8, alignItems: 'center', justifyContent: 'center' },
  sectionTitle: { fontFamily: 'PlusJakartaSans_800ExtraBold', fontSize: 18, color: C.neutral },
  viewAll: { fontFamily: 'PlusJakartaSans_700Bold', fontSize: 14, color: C.primary },
  card: { marginHorizontal: 20, marginBottom: 16, backgroundColor: '#fff', borderRadius: 24, overflow: 'hidden', ...shadow, flexDirection: 'column' },
  spine: { width: 6 },
  cardBody: { width: '100%', flexDirection: 'column', padding: 18 },
  cardTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 },
  bookTitle: { fontFamily: 'PlusJakartaSans_800ExtraBold', fontSize: 17, color: C.neutral, marginBottom: 4 },
  author: { fontFamily: 'PlusJakartaSans_500Medium', fontSize: 13.5, color: '#4B5563', marginBottom: 14 },
  dateBox: { flexDirection: 'row', justifyContent: 'space-between', backgroundColor: '#F3F5FD', borderRadius: 16, padding: 12, marginBottom: 14 },
  dLabel: { fontFamily: 'PlusJakartaSans_500Medium', fontSize: 11.5, color: '#4B5563', marginBottom: 3 },
  dVal: { fontFamily: 'PlusJakartaSans_700Bold', fontSize: 13.5, color: C.neutral },
  progressHead: { flexDirection: 'row', justifyContent: 'space-between', marginBottom: 8 },
  progressText: { fontFamily: 'PlusJakartaSans_700Bold', fontSize: 12, color: C.navy },
  track: { height: 6, backgroundColor: '#E5E7EB', borderRadius: 3, overflow: 'hidden', marginBottom: 18 },
  fill: { height: '100%', borderRadius: 3 },
  btnRow: { flexDirection: 'row', gap: 10, alignItems: 'center' },
  renew: { flex: 1, height: 48, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, borderRadius: 16, borderWidth: 1.5, borderColor: C.neutral },
  renewDisabled: { backgroundColor: '#F3F4F6', borderColor: '#E5E7EB' },
  renewText: { fontFamily: 'PlusJakartaSans_700Bold', fontSize: 14, color: C.neutral },
  qrBtn: { width: 48, height: 48, borderRadius: 16, backgroundColor: C.navy, alignItems: 'center', justifyContent: 'center' },
  banner: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 16, paddingVertical: 10, width: '100%' },
  bannerText: { fontFamily: 'PlusJakartaSans_800ExtraBold', fontSize: 12.5, color: '#fff', flex: 1, letterSpacing: 0.5 },
  late: { backgroundColor: 'rgba(255,255,255,0.25)', paddingHorizontal: 9, paddingVertical: 3, borderRadius: 999 },
  lateText: { fontFamily: 'PlusJakartaSans_700Bold', fontSize: 11.5, color: '#fff' },
  fineBox: { flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: C.redTint, borderRadius: 16, padding: 12, marginTop: 12, marginBottom: 12, width: '100%' },
  fineIcon: { width: 42, height: 42, borderRadius: 12, backgroundColor: '#fff', alignItems: 'center', justifyContent: 'center', ...shadow, shadowOpacity: 0.05 },
  fineTitle: { fontFamily: 'PlusJakartaSans_700Bold', fontSize: 13.5, color: C.neutral, marginBottom: 1 },
  fineSub: { fontFamily: 'PlusJakartaSans_500Medium', fontSize: 11.5, color: '#4B5563' },
  fineAmt: { fontFamily: 'PlusJakartaSans_800ExtraBold', fontSize: 19, color: C.primary, letterSpacing: -0.5 },
  finePending: { fontFamily: 'PlusJakartaSans_800ExtraBold', fontSize: 10, color: C.primary, letterSpacing: 0.5, marginTop: 1 },
  deskNotice: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 12, paddingVertical: 10, backgroundColor: '#FEE2E2', borderRadius: 14, borderWidth: 1, borderColor: '#FCA5A5' },
  deskNoticeText: { fontFamily: 'PlusJakartaSans_700Bold', fontSize: 11.5, color: C.primary, flex: 1, lineHeight: 15 },
  noticeBox: { flexDirection: 'row', alignItems: 'center', gap: 8, borderRadius: 14, borderWidth: 1, paddingHorizontal: 12, paddingVertical: 10, marginBottom: 14 },
  noticeText: { fontFamily: 'PlusJakartaSans_700Bold', fontSize: 12, flex: 1, lineHeight: 16 },
  rejectedSub: { fontFamily: 'PlusJakartaSans_500Medium', fontSize: 11.5, color: '#7F1D1D', marginTop: 2, fontStyle: 'italic' },
  hRow: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingVertical: 16 },
  hIcon: { width: 46, height: 46, borderRadius: 14, backgroundColor: C.pale, alignItems: 'center', justifyContent: 'center' },
  hTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 },
  hTitle: { fontFamily: 'PlusJakartaSans_700Bold', fontSize: 14.5, color: C.neutral, flex: 1, paddingRight: 10 },
  hDates: { fontFamily: 'PlusJakartaSans_500Medium', fontSize: 12, color: '#4B5563', marginTop: 4 },
  hDate: { color: C.navy, fontFamily: 'PlusJakartaSans_700Bold' },
  pill: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999, flexDirection: 'row', alignItems: 'center', gap: 4 },
  pillDot: { width: 6, height: 6, borderRadius: 3 },
  pillText: { fontFamily: 'PlusJakartaSans_700Bold', fontSize: 11 },
  modalOverlay: { flex: 1, backgroundColor: 'rgba(7, 27, 49, 0.72)', justifyContent: 'center', alignItems: 'center', padding: 20 },
  modalContent: { backgroundColor: '#fff', borderRadius: 32, padding: 28, alignItems: 'center', width: '100%', ...shadow, shadowRadius: 30 },
  modalTitle: { fontFamily: 'PlusJakartaSans_800ExtraBold', fontSize: 22, color: C.neutral, marginBottom: 6 },
  modalSub: { fontFamily: 'PlusJakartaSans_500Medium', fontSize: 13.5, color: '#4B5563', marginBottom: 20, textAlign: 'center' },
  qrFrame: { padding: 16, backgroundColor: '#fff', borderRadius: 24, borderWidth: 2, borderColor: '#F3F4F6', marginBottom: 24 },
  modalClose: { backgroundColor: '#F3F4F6', paddingVertical: 14, paddingHorizontal: 32, borderRadius: 999, width: '100%', alignItems: 'center' },
  modalCloseText: { fontFamily: 'PlusJakartaSans_700Bold', fontSize: 16, color: C.navy },
  toastContainer: { position: 'absolute', left: 20, right: 20, zIndex: 9999, shadowColor: '#071B31', shadowOpacity: 0.25, shadowRadius: 16, shadowOffset: { width: 0, height: 6 }, elevation: 10 },
  toastBody: { flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: '#071B31', borderWidth: 1, borderColor: 'rgba(255, 255, 255, 0.15)', borderRadius: 20, paddingVertical: 12, paddingHorizontal: 16, width: '100%' },
  toastIconWrap: { width: 30, height: 30, borderRadius: 15, alignItems: 'center', justifyContent: 'center' },
  toastTitle: { fontFamily: 'PlusJakartaSans_700Bold', fontSize: 13.5, color: '#FFFFFF' },
  toastSub: { fontFamily: 'PlusJakartaSans_500Medium', fontSize: 12, color: '#C9D6E8', marginTop: 1 },
  renewalModalCard: { backgroundColor: '#FFFFFF', borderRadius: 28, padding: 24, width: '100%', maxWidth: 380, ...shadow, shadowRadius: 32 },
  renewalModalHeader: { flexDirection: 'row', alignItems: 'center', gap: 12, marginBottom: 18 },
  renewalModalIconWrap: { width: 38, height: 38, borderRadius: 12, backgroundColor: C.primary, alignItems: 'center', justifyContent: 'center' },
  renewalModalTitle: { fontFamily: 'PlusJakartaSans_800ExtraBold', fontSize: 16.5, color: C.neutral },
  renewalModalSub: { fontFamily: 'PlusJakartaSans_500Medium', fontSize: 12.5, color: '#4B5563', marginTop: 2 },
  renewalCloseBtn: { width: 34, height: 34, borderRadius: 17, backgroundColor: '#F3F4F6', alignItems: 'center', justifyContent: 'center' },
  renewalCurrentDueBox: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', backgroundColor: '#F8FAFC', borderWidth: 1, borderColor: '#E2E8F0', borderRadius: 16, padding: 12, marginBottom: 18 },
  renewalDueLabel: { fontFamily: 'PlusJakartaSans_500Medium', fontSize: 11, color: '#64748B', marginBottom: 2 },
  renewalDueVal: { fontFamily: 'PlusJakartaSans_700Bold', fontSize: 14, color: C.navy },
  renewalPolicyBadge: { backgroundColor: '#E2E8F0', paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999 },
  renewalPolicyText: { fontFamily: 'PlusJakartaSans_700Bold', fontSize: 11, color: '#475569' },
  renewalSectionLabel: { fontFamily: 'PlusJakartaSans_700Bold', fontSize: 11.5, letterSpacing: 0.8, color: '#64748B', marginBottom: 10 },
  durationChipsRow: { flexDirection: 'row', gap: 8, marginBottom: 14 },
  durationChip: { flex: 1, paddingVertical: 10, borderRadius: 14, borderWidth: 1.5, borderColor: '#CBD5E1', backgroundColor: '#fff', alignItems: 'center', justifyContent: 'center' },
  durationChipActive: { borderColor: C.navy, backgroundColor: C.navy },
  durationChipText: { fontFamily: 'PlusJakartaSans_700Bold', fontSize: 12.5, color: '#475569' },
  durationChipTextActive: { color: '#fff' },
  customInputContainer: { marginBottom: 14 },
  customInputRow: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#F8FAFC', borderWidth: 1.5, borderColor: '#CBD5E1', borderRadius: 14, paddingHorizontal: 14, height: 46 },
  customInput: { fontFamily: 'PlusJakartaSans_700Bold', fontSize: 15, color: C.neutral, width: 60, padding: 0 },
  customInputUnit: { fontFamily: 'PlusJakartaSans_500Medium', fontSize: 12, color: '#64748B', flex: 1 },
  customInputError: { fontFamily: 'PlusJakartaSans_500Medium', fontSize: 11.5, color: C.primary, marginTop: 4, marginLeft: 4 },
  previewCard: { backgroundColor: '#F1F5F9', borderRadius: 16, padding: 14, marginBottom: 12 },
  previewRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 },
  previewLabel: { fontFamily: 'PlusJakartaSans_500Medium', fontSize: 11, color: '#64748B', marginBottom: 2 },
  previewDate: { fontFamily: 'PlusJakartaSans_700Bold', fontSize: 13.5, color: C.neutral },
  previewExtensionBadge: { backgroundColor: '#E2E8F0', borderRadius: 8, paddingVertical: 4, alignItems: 'center' },
  previewExtensionText: { fontFamily: 'PlusJakartaSans_700Bold', fontSize: 11.5, color: C.navy },
  renewalHint: { fontFamily: 'PlusJakartaSans_500Medium', fontSize: 11, color: '#64748B', marginBottom: 18, lineHeight: 15 },
  renewalActionsRow: { flexDirection: 'row', gap: 10 },
  renewalCancelBtn: { flex: 1, height: 46, borderRadius: 14, backgroundColor: '#F1F5F9', alignItems: 'center', justifyContent: 'center' },
  renewalCancelText: { fontFamily: 'PlusJakartaSans_700Bold', fontSize: 14, color: '#475569' },
  renewalSubmitBtn: { flex: 2, height: 46, borderRadius: 14, backgroundColor: C.primary, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
  renewalSubmitBtnDisabled: { opacity: 0.5 },
  renewalSubmitText: { fontFamily: 'PlusJakartaSans_700Bold', fontSize: 14, color: '#fff' },
});
