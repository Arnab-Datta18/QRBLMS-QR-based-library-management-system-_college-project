import React, { useState, useCallback, useRef, useEffect } from 'react';
import { 
  View, 
  Text, 
  StyleSheet, 
  ScrollView, 
  RefreshControl, 
  Pressable,
  StatusBar,
  Modal,
  Animated,
  AppState,
  Platform
} from 'react-native';
import QRCode from 'react-native-qrcode-svg';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import { Ionicons } from '@expo/vector-icons';
import * as Clipboard from 'expo-clipboard';
import * as Brightness from 'expo-brightness';
import { LinearGradient } from 'expo-linear-gradient';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useFonts, PlusJakartaSans_500Medium, PlusJakartaSans_700Bold, PlusJakartaSans_800ExtraBold } from '@expo-google-fonts/plus-jakarta-sans';

import { getDashboard, getCatalog } from '../api/client';
import { getStudentId } from '../api/auth';
import { HomeSkeleton, ErrorState, withMinimumDelay } from '../components/Skeleton';
import HeaderAvatarButton from '../components/HeaderAvatarButton';
import { useTheme } from '../context/ThemeContext';
import { useStudentProfile } from '../context/StudentProfileContext';

const C = {
  primary: '#C81E27', tertiary: '#E0533C',
  navy: '#0B2C4D', navyDeep: '#071B31', neutral: '#111827',
  surface: '#EEF1FB', card: '#FFFFFF', mint: '#D9F5E8', mintText: '#0F7A4B',
};

// Normalized semester formatting helpers to eliminate duplicate "Semester" / "th Sem"
const formatSemester = (sem: any): string => {
  if (!sem && sem !== 0) return '';
  const str = String(sem).trim();
  const numMatch = str.match(/\d+/);
  if (numMatch) {
    const n = parseInt(numMatch[0], 10);
    const suffix = (n === 1) ? 'st' : (n === 2) ? 'nd' : (n === 3) ? 'rd' : 'th';
    return `${n}${suffix} Sem`;
  }
  return str.replace(/Semester/gi, 'Sem').trim();
};

const formatSemesterFull = (sem: any): string => {
  if (!sem && sem !== 0) return 'Semester';
  const str = String(sem).trim();
  const numMatch = str.match(/\d+/);
  if (numMatch) {
    const n = parseInt(numMatch[0], 10);
    const suffix = (n === 1) ? 'st' : (n === 2) ? 'nd' : (n === 3) ? 'rd' : 'th';
    return `${n}${suffix} Semester`;
  }
  if (/^semester/i.test(str)) return str;
  return `Semester ${str}`;
};

const Chip = ({ icon, label, filled, accent }: any) => (
  <View style={[s.chip, filled && { backgroundColor: 'rgba(255,255,255,0.16)' }, accent && { backgroundColor: C.tertiary }]}>
    <Ionicons name={icon as any} size={14} color="#fff" />
    <Text style={s.chipText}>{label}</Text>
  </View>
);

export default function Home({ navigation: propNav }: any) {
  const navigation = propNav || useNavigation<any>();
  const insets = useSafeAreaInsets();
  const { colors, isDark } = useTheme();
  const { syncFromPayload } = useStudentProfile();
  const [fontsLoaded] = useFonts({ PlusJakartaSans_500Medium, PlusJakartaSans_700Bold, PlusJakartaSans_800ExtraBold });
  
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const hasLoadedOnceRef = useRef(false);
  const [data, setData] = useState<any>(null);
  const [catalog, setCatalog] = useState<any[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [gatepassModalVisible, setGatepassModalVisible] = useState(false);

  // Auto-brightness refs for Gatepass QR modal
  const savedBrightnessRef = useRef<number | null>(null);
  const wasUsingSystemBrightnessRef = useRef<boolean | null>(null);
  const brightnessBoostedRef = useRef(false);
  const gatepassVisibleRef = useRef(false);

  const boostBrightnessForQr = useCallback(async () => {
    try {
      const available = await Brightness.isAvailableAsync();
      if (!available) return;

      if (!brightnessBoostedRef.current) {
        if (Platform.OS === 'android') {
          try {
            wasUsingSystemBrightnessRef.current = await Brightness.isUsingSystemBrightnessAsync();
          } catch {
            wasUsingSystemBrightnessRef.current = null;
          }
        }
        const currentBrightness = await Brightness.getBrightnessAsync();
        if (typeof currentBrightness === 'number' && Number.isFinite(currentBrightness) && currentBrightness >= 0 && currentBrightness <= 1) {
          savedBrightnessRef.current = currentBrightness;
        }
      }

      brightnessBoostedRef.current = true;
      await Brightness.setBrightnessAsync(1.0);
    } catch (err) {
      console.warn('Unable to boost brightness for Gatepass QR:', err);
    }
  }, []);

  const restoreBrightness = useCallback(async () => {
    if (!brightnessBoostedRef.current) return;
    brightnessBoostedRef.current = false;

    const prevBrightness = savedBrightnessRef.current;
    const wasUsingSystem = wasUsingSystemBrightnessRef.current;
    savedBrightnessRef.current = null;
    wasUsingSystemBrightnessRef.current = null;

    try {
      if (Platform.OS === 'android' && wasUsingSystem) {
        await Brightness.restoreSystemBrightnessAsync();
      } else if (typeof prevBrightness === 'number' && prevBrightness >= 0 && prevBrightness <= 1) {
        await Brightness.setBrightnessAsync(prevBrightness);
      } else if (Platform.OS === 'android') {
        await Brightness.restoreSystemBrightnessAsync();
      }
    } catch (err) {
      console.warn('Unable to restore brightness after Gatepass QR:', err);
    }
  }, []);

  useEffect(() => {
    gatepassVisibleRef.current = gatepassModalVisible;
    if (gatepassModalVisible) {
      boostBrightnessForQr();
    } else {
      restoreBrightness();
    }
  }, [gatepassModalVisible, boostBrightnessForQr, restoreBrightness]);

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (nextAppState) => {
      if (nextAppState !== 'active') {
        restoreBrightness();
      } else if (gatepassVisibleRef.current) {
        boostBrightnessForQr();
      }
    });

    return () => {
      subscription.remove();
      restoreBrightness();
    };
  }, [boostBrightnessForQr, restoreBrightness]);

  // Styled Auto-Dismiss Toast state
  const [toastMessage, setToastMessage] = useState<string | null>(null);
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
    ]).start(() => {
      setToastMessage(null);
    });
  }, [toastOpacity, toastTranslateY]);

  const showToast = useCallback((msg: string) => {
    if (toastTimerRef.current) {
      clearTimeout(toastTimerRef.current);
    }
    setToastMessage(msg);
    Animated.parallel([
      Animated.timing(toastOpacity, { toValue: 1, duration: 200, useNativeDriver: true }),
      Animated.timing(toastTranslateY, { toValue: 0, duration: 200, useNativeDriver: true }),
    ]).start();

    // Auto-dismiss after 2 seconds
    toastTimerRef.current = setTimeout(() => {
      hideToast();
    }, 2000);
  }, [hideToast, toastOpacity, toastTranslateY]);

  const fetchData = useCallback(async ({ silent = false }: { silent?: boolean } = {}) => {
    try {
      if (!silent) {
        setLoading(true);
        setError(null);
      }
      const studentId = await getStudentId();
      if (!studentId) {
        if (!hasLoadedOnceRef.current) {
          setError('No student identity found. Please log in.');
        }
        return;
      }

      const fetchPair = () =>
        Promise.all([getDashboard(studentId), getCatalog(studentId)]);

      const [dashboardRes, catalogRes] = silent
        ? await fetchPair()
        : await withMinimumDelay(fetchPair(), 2000);

      hasLoadedOnceRef.current = true;
      setError(null);
      setData(dashboardRes);
      if (dashboardRes) {
        syncFromPayload(dashboardRes).catch(() => {});
      }
      setCatalog(catalogRes?.books || []);
    } catch (err: any) {
      console.error('Home fetch error:', err);
      if (!hasLoadedOnceRef.current) {
        setError(err?.response?.data?.message || err?.message || 'Unable to connect to library servers. Please check your network.');
      }
    } finally {
      if (!silent) {
        setLoading(false);
      }
    }
  }, [syncFromPayload]);

  const handleRefresh = useCallback(async () => {
    setRefreshing(true);
    try {
      await fetchData({ silent: true });
    } finally {
      setRefreshing(false);
    }
  }, [fetchData]);

  useFocusEffect(
    useCallback(() => {
      fetchData({ silent: hasLoadedOnceRef.current });
    }, [fetchData])
  );

  // 1. Show skeleton while fonts are loading or during initial data load
  if (!fontsLoaded || (loading && !data)) {
    return <HomeSkeleton />;
  }

  // 2. Show error state with retry if data load failed
  if (error && !data) {
    return (
      <View style={{ flex: 1, backgroundColor: colors.surface, justifyContent: 'center' }}>
        <StatusBar barStyle="light-content" />
        <ErrorState
          title="Dashboard Offline"
          message={error}
          onRetry={() => fetchData({ silent: false })}
        />
      </View>
    );
  }

  if (!data) {
    return <HomeSkeleton />;
  }

  // Calculate next due date string
  let nextDueDateText = 'No Dues';
  if (data.active_issues && data.active_issues.length > 0) {
    const sorted = [...data.active_issues].sort((a, b) => {
      return new Date(a.due_date).getTime() - new Date(b.due_date).getTime();
    });
    
    const nextDue = sorted[0];
    const today = new Date();
    const dueDate = new Date(nextDue.due_date);
    const diffTime = dueDate.getTime() - today.getTime();
    const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));
    
    if (nextDue.is_overdue) {
      nextDueDateText = 'Overdue';
    } else if (diffDays === 0) {
      nextDueDateText = 'Today';
    } else if (diffDays === 1) {
      nextDueDateText = 'Tomorrow';
    } else {
      nextDueDateText = `${diffDays} Days`;
    }
  }

  const handleCopyId = async () => {
    if (data?.student_id) {
      await Clipboard.setStringAsync(data.student_id);
      showToast(`Student ID "${data.student_id}" copied to clipboard`);
    }
  };

  return (
    <View style={{ flex: 1, backgroundColor: colors.surface }}>
      <StatusBar barStyle="light-content" />

      {/* Styled Auto-Dismiss Toast Banner */}
      {toastMessage && (
        <Animated.View 
          style={[
            s.toastContainer, 
            { 
              top: Math.max(insets.top + 8, 48),
              opacity: toastOpacity, 
              transform: [{ translateY: toastTranslateY }] 
            }
          ]}
        >
          <Pressable style={s.toastBody} onPress={hideToast}>
            <Ionicons name="checkmark-circle-outline" size={18} color="#10B981" />
            <View style={{ flex: 1 }}>
              <Text style={s.toastTitle}>ID Copied to Clipboard</Text>
              <Text style={s.toastSub} numberOfLines={1}>{toastMessage}</Text>
            </View>
            <Ionicons name="close-outline" size={16} color="rgba(255,255,255,0.7)" />
          </Pressable>
        </Animated.View>
      )}

      <ScrollView 
        contentContainerStyle={{ paddingBottom: 130 }} 
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={handleRefresh} tintColor="#fff" />
        }
      >
        {/* Colourful header */}
        <LinearGradient colors={colors.heroGradient} style={[s.header, { paddingTop: Math.max(insets.top + 16, 56) }]}>
          <View style={[s.blob, { width: 220, height: 220, top: -70, right: -60, backgroundColor: C.primary, opacity: 0.35 }]} />
          <View style={[s.blob, { width: 140, height: 140, top: 150, left: -50, backgroundColor: C.tertiary, opacity: 0.22 }]} />

          <View style={s.topRow}>
            <View>
              <Text style={s.brand}>TCEA Library</Text>
              <Text style={s.brandSub}>Home</Text>
            </View>
            <View style={{ flexDirection: 'row', gap: 10 }}>
              <Pressable 
                onPress={() => navigation.navigate('Notifications')}
                style={({ pressed }) => [s.roundBtn, pressed && { opacity: 0.8 }]}
                accessibilityRole="button"
                accessibilityLabel="Notifications"
              >
                <Ionicons name="notifications-outline" size={20} color="#fff" />
                <View style={s.dot} />
              </Pressable>
              <HeaderAvatarButton onPress={() => navigation.navigate('Profile')} />
            </View>
          </View>

          <Text style={s.hello} adjustsFontSizeToFit numberOfLines={1}>
            Hello, {data.student_name || 'Student'}!
          </Text>
          
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginTop: 12, marginBottom: 20 }}>
            <View style={{ flexDirection: 'row', gap: 8, paddingRight: 20 }}>
              <Chip icon="school-outline" label={data.course || 'Course'} filled />
              <Chip icon="laptop-outline" label={data.department || 'Dept'} filled />
              <Chip icon="calendar-outline" label={formatSemesterFull(data.semester)} accent />
            </View>
          </ScrollView>

          {/* Pass card with expansion affordance */}
          <LinearGradient colors={colors.passGradient} style={[s.pass, { shadowColor: colors.shadowColor, borderWidth: isDark ? 1 : 0, borderColor: colors.cardBorder }]}>
            <Pressable 
              onPress={() => setGatepassModalVisible(true)}
              style={({ pressed }) => [{ width: '100%', alignItems: 'center' }, pressed && { opacity: 0.92 }]}
              accessibilityRole="button"
              accessibilityLabel="Tap to expand Library Gatepass"
            >
              <View style={s.passHead}>
                <Ionicons name="qr-code-outline" size={20} color={colors.textNavy} />
                <View style={{ flex: 1 }}>
                  <Text style={[s.passTitle, { color: colors.text }]}>TCEA Library Gatepass</Text>
                  <Text style={[s.passSub, { color: colors.muted }]}>Campus library entry & circulation pass</Text>
                </View>
                <View style={[s.active, { backgroundColor: colors.mint }]}><Text style={[s.activeText, { color: colors.mintText }]}>Active</Text></View>
              </View>

              <LinearGradient colors={[C.primary, C.tertiary, C.navy]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={s.qrFrame}>
                <View style={s.qrInner}>
                  <QRCode value={data.qr_payload || data.student_id || 'INVALID'} size={150} color={C.neutral} backgroundColor="#fff" />
                </View>
              </LinearGradient>
            </Pressable>

            {/* Independent one-tap Student ID copy button */}
            <Pressable 
              style={({ pressed }) => [s.idPill, { backgroundColor: colors.paleBlue }, pressed && { opacity: 0.7 }]} 
              onPress={handleCopyId}
              accessibilityRole="button"
              accessibilityLabel="Copy Student ID"
            >
              <Text style={[s.idText, { color: colors.textNavy }]}>{data.student_id}</Text>
              <Ionicons name="copy-outline" size={16} color={colors.textNavy} />
            </Pressable>

            <Pressable 
              onPress={() => setGatepassModalVisible(true)}
              style={({ pressed }) => [pressed && { opacity: 0.7 }]}
            >
              <Text style={[s.hint, { color: colors.muted }]}>Tap to expand for entrance or desk scan</Text>
            </Pressable>
          </LinearGradient>
        </LinearGradient>

        {/* Dynamic Stats Row */}
        <View style={s.statsRow}>
          <View style={[s.stat, { backgroundColor: colors.card, borderWidth: 1, borderColor: colors.cardBorder }]}>
            <Ionicons name="book-outline" size={19} color={colors.muted} />
            <View>
              <Text style={[s.statBig, { color: colors.text }]}>{(data.active_issues || []).length} / 4</Text>
              <Text style={[s.statSmall, { color: colors.muted }]}>Issued Books</Text>
            </View>
          </View>
          
          <View style={[s.stat, { backgroundColor: colors.card, borderWidth: 1, borderColor: colors.cardBorder }]}>
            <Ionicons
              name="time-outline"
              size={19}
              color={nextDueDateText === 'Overdue' ? (isDark ? colors.softRedText : C.primary) : colors.muted}
            />
            <View>
              <Text style={[s.statBig, { color: colors.text }, nextDueDateText === 'Overdue' && { color: isDark ? colors.softRedText : C.primary }]}>
                {nextDueDateText}
              </Text>
              <Text style={[s.statSmall, { color: colors.muted }]}>Return Due</Text>
            </View>
          </View>
        </View>

        {/* Dynamic Books Section */}
        <View style={s.sectionRow}>
          <Text style={[s.sectionTitle, { color: colors.text }]}>Available Books</Text>
          <View style={[s.count, isDark && { backgroundColor: colors.paleBlue }]}><Text style={s.countText}>{catalog.length}</Text></View>
          <View style={{ flex: 1 }} />
          <Pressable onPress={() => navigation.navigate('Borrowed')} style={({ pressed }) => [pressed && { opacity: 0.7 }]}>
            <Text style={[s.viewAll, isDark && { color: colors.tertiary }]}>View all</Text>
          </Pressable>
        </View>

        {catalog.length === 0 ? (
          <Text style={{ textAlign: 'center', fontFamily: 'PlusJakartaSans_500Medium', color: colors.muted, marginTop: 20 }}>
            No books available for your semester currently.
          </Text>
        ) : (
          catalog.slice(0, 5).map((book, index) => {
            const isAvailable = book.is_in_stock;
            const spineColors = [C.primary, '#3B82F6', '#10B981', '#F59E0B', '#8B5CF6'];
            const spineColor = spineColors[index % spineColors.length];
            
            return (
              <View
                key={book.book_id}
                style={[
                  s.book,
                  {
                    backgroundColor: colors.card,
                    shadowColor: colors.shadowColor,
                    borderWidth: isDark ? 1 : 0,
                    borderColor: colors.cardBorder,
                  },
                  !isAvailable && { opacity: 0.6 },
                ]}
              >
                <View style={[s.spine, { backgroundColor: spineColor }]} />
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text style={[s.bookTitle, { color: colors.text }]} numberOfLines={2}>{book.title}</Text>
                  <Text style={[s.author, { color: colors.muted }]} numberOfLines={1} ellipsizeMode="tail">{book.author}</Text>
                  
                  {/* Clean book footer */}
                  <View style={s.bookBottom}>
                    <Text style={[s.ref, { color: colors.textSecondary }]} numberOfLines={1}>Book ID: {book.book_id}</Text>
                    <View style={[s.avail, { backgroundColor: colors.mint }, !isAvailable && { backgroundColor: colors.fieldBg }]}>
                      <Text style={[s.availText, { color: colors.mintText }, !isAvailable && { color: colors.muted }]}>
                        {isAvailable ? 'Available' : 'Checked Out'}
                      </Text>
                    </View>
                  </View>
                </View>
              </View>
            );
          })
        )}
      </ScrollView>

      {/* Expanded High-Brightness Gatepass Modal */}
      <Modal
        visible={gatepassModalVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setGatepassModalVisible(false)}
        statusBarTranslucent
      >
        <View style={[s.gatepassOverlay, { backgroundColor: colors.modalBackdrop }]}>
          <Pressable style={StyleSheet.absoluteFill} onPress={() => setGatepassModalVisible(false)} />
          <View style={[s.gatepassCard, { backgroundColor: colors.card, shadowColor: colors.shadowColor, borderWidth: isDark ? 1 : 0, borderColor: colors.cardBorder }]}>
            <View style={s.gatepassTop}>
              <Ionicons name="qr-code-outline" size={20} color={colors.textNavy} />
              <View style={{ flex: 1 }}>
                <Text style={[s.gatepassTitle, { color: colors.text }]}>TCEA Library Gatepass</Text>
                <Text style={[s.gatepassSub, { color: colors.muted }]}>Techno College of Engineering Agartala</Text>
              </View>
              <Pressable 
                onPress={() => setGatepassModalVisible(false)} 
                style={({ pressed }) => [s.gatepassCloseBtn, { backgroundColor: colors.fieldBg }, pressed && { opacity: 0.7 }]}
                hitSlop={10}
              >
                <Ionicons name="close-outline" size={20} color={colors.text} />
              </Pressable>
            </View>

            <View style={s.gatepassStudentInfo}>
              <Text style={[s.gatepassName, { color: colors.text }]}>{data?.student_name || 'Student'}</Text>
              <Text style={[s.gatepassId, { color: colors.textNavy }]}>ID: {data?.student_id}</Text>
              <View style={s.gatepassBadges}>
                <View style={[s.gatepassBadge, { backgroundColor: colors.paleBlue }]}>
                  <Text style={[s.gatepassBadgeText, { color: colors.textNavy }]}>{data?.course || 'Course'}</Text>
                </View>
                <View style={[s.gatepassBadge, { backgroundColor: colors.paleBlue }]}>
                  <Text style={[s.gatepassBadgeText, { color: colors.textNavy }]}>{data?.department || 'Dept'}</Text>
                </View>
                <View style={[s.gatepassBadge, { backgroundColor: colors.mint }]}>
                  <Text style={[s.gatepassBadgeText, { color: colors.mintText }]}>{formatSemester(data?.semester)}</Text>
                </View>
              </View>
            </View>

            {/* High-Contrast Large QR Container (keep pure white inner pad for scanner readability) */}
            <View style={[s.gatepassQrContainer, { backgroundColor: isDark ? colors.cardElevated : '#FFFFFF', borderColor: colors.cardBorder }]}>
              <View style={s.gatepassQrInner}>
                <QRCode 
                  value={data?.qr_payload || data?.student_id || 'INVALID'} 
                  size={220} 
                  color="#000000" 
                  backgroundColor="#FFFFFF" 
                />
              </View>
              <View style={[s.highBrightnessPill, { backgroundColor: colors.amberBg }]}>
                <Ionicons name="sunny-outline" size={14} color={colors.amberText} />
                <Text style={[s.highBrightnessText, { color: colors.amberText }]}>High-Contrast Gatepass QR</Text>
              </View>
            </View>

            <Text style={[s.gatepassFooterHint, { color: colors.muted }]}>
              Present this high-brightness QR pass directly at the library entrance gate or circulation desk.
            </Text>

            <Pressable 
              style={({ pressed }) => [s.gatepassDoneBtn, pressed && { opacity: 0.9 }]}
              onPress={() => setGatepassModalVisible(false)}
            >
              <Text style={s.gatepassDoneText}>Done</Text>
            </Pressable>
          </View>
        </View>
      </Modal>
    </View>
  );
}

const shadow = { shadowColor: '#0B2C4D', shadowOpacity: 0.14, shadowRadius: 16, shadowOffset: { width: 0, height: 8 }, elevation: 6 };
const s = StyleSheet.create({
  header: { paddingTop: 56, paddingHorizontal: 20, paddingBottom: 28, borderBottomLeftRadius: 36, borderBottomRightRadius: 36, overflow: 'hidden' },
  blob: { position: 'absolute', borderRadius: 999 },
  topRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  brand: { fontFamily: 'PlusJakartaSans_800ExtraBold', fontSize: 20, color: '#fff' },
  brandSub: { fontFamily: 'PlusJakartaSans_700Bold', fontSize: 12, color: '#FFB3A8' },
  roundBtn: { width: 42, height: 42, borderRadius: 21, backgroundColor: 'rgba(255,255,255,0.14)', alignItems: 'center', justifyContent: 'center' },
  dot: { position: 'absolute', top: 10, right: 11, width: 8, height: 8, borderRadius: 4, backgroundColor: C.tertiary, borderWidth: 1.5, borderColor: C.navy },
  hello: { fontFamily: 'PlusJakartaSans_800ExtraBold', fontSize: 30, color: '#fff', marginTop: 22, letterSpacing: -0.5 },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 12, paddingVertical: 7, borderRadius: 999 },
  chipText: { fontFamily: 'PlusJakartaSans_700Bold', fontSize: 13, color: '#fff' },
  pass: { borderRadius: 28, padding: 18, alignItems: 'center', ...shadow },
  passHead: { flexDirection: 'row', alignItems: 'center', gap: 10, width: '100%' },
  passTitle: { fontFamily: 'PlusJakartaSans_800ExtraBold', fontSize: 14, color: C.neutral },
  passSub: { fontFamily: 'PlusJakartaSans_500Medium', fontSize: 11.5, color: '#4B5563' },
  active: { backgroundColor: C.mint, paddingHorizontal: 12, paddingVertical: 5, borderRadius: 999 },
  activeText: { fontFamily: 'PlusJakartaSans_700Bold', fontSize: 12, color: C.mintText },
  qrFrame: { marginTop: 16, padding: 5, borderRadius: 26 },
  qrInner: { backgroundColor: '#fff', padding: 16, borderRadius: 22 },
  idPill: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 14, backgroundColor: '#E6EAF8', paddingHorizontal: 16, paddingVertical: 8, borderRadius: 999 },
  idText: { fontFamily: 'PlusJakartaSans_700Bold', fontSize: 15, letterSpacing: 1.5, color: C.navy },
  hint: { fontFamily: 'PlusJakartaSans_500Medium', fontSize: 12.5, color: '#475569', marginTop: 8 },
  statsRow: { flexDirection: 'row', gap: 12, paddingHorizontal: 20, marginTop: 20 },
  stat: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 14, paddingVertical: 15, borderRadius: 20 },
  statBig: { fontFamily: 'PlusJakartaSans_800ExtraBold', fontSize: 19, color: C.neutral },
  statSmall: { fontFamily: 'PlusJakartaSans_500Medium', fontSize: 12, color: '#4B5563' },
  sectionRow: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 20, marginTop: 26, marginBottom: 12 },
  sectionTitle: { fontFamily: 'PlusJakartaSans_800ExtraBold', fontSize: 19, color: C.neutral },
  count: { backgroundColor: C.navy, borderRadius: 999, paddingHorizontal: 9, paddingVertical: 2 },
  countText: { fontFamily: 'PlusJakartaSans_700Bold', fontSize: 12, color: '#fff' },
  viewAll: { fontFamily: 'PlusJakartaSans_700Bold', fontSize: 14, color: C.primary },
  book: { flexDirection: 'row', marginHorizontal: 20, marginBottom: 14, backgroundColor: C.card, borderRadius: 22, overflow: 'hidden', ...shadow, shadowOpacity: 0.08 },
  spine: { width: 7 },
  avail: { flexShrink: 0, backgroundColor: C.mint, paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999 },
  availText: { fontFamily: 'PlusJakartaSans_700Bold', fontSize: 11, color: C.mintText },
  bookTitle: { fontFamily: 'PlusJakartaSans_800ExtraBold', fontSize: 16.5, lineHeight: 22, color: C.neutral, marginTop: 14, paddingHorizontal: 14 },
  author: { fontFamily: 'PlusJakartaSans_500Medium', fontSize: 13, color: '#4B5563', paddingHorizontal: 14, marginTop: 2 },
  bookBottom: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', padding: 14, paddingTop: 10, gap: 8 },
  ref: { fontFamily: 'PlusJakartaSans_700Bold', fontSize: 12, color: '#374151', flexShrink: 1 },
  gatepassOverlay: { flex: 1, backgroundColor: 'rgba(7, 27, 49, 0.78)', justifyContent: 'center', alignItems: 'center', padding: 20 },
  gatepassCard: { backgroundColor: '#FFFFFF', borderRadius: 32, padding: 24, width: '100%', maxWidth: 360, alignItems: 'center', ...shadow, shadowRadius: 30 },
  gatepassTop: { flexDirection: 'row', alignItems: 'center', gap: 12, width: '100%', marginBottom: 16 },
  gatepassTitle: { fontFamily: 'PlusJakartaSans_800ExtraBold', fontSize: 15, color: C.neutral },
  gatepassSub: { fontFamily: 'PlusJakartaSans_500Medium', fontSize: 11.5, color: '#4B5563' },
  gatepassCloseBtn: { width: 36, height: 36, borderRadius: 18, backgroundColor: '#F3F4F6', alignItems: 'center', justifyContent: 'center' },
  gatepassStudentInfo: { alignItems: 'center', width: '100%', marginBottom: 16 },
  gatepassName: { fontFamily: 'PlusJakartaSans_800ExtraBold', fontSize: 20, color: C.neutral, textAlign: 'center' },
  gatepassId: { fontFamily: 'PlusJakartaSans_700Bold', fontSize: 13, color: C.navy, letterSpacing: 1, marginTop: 2 },
  gatepassBadges: { flexDirection: 'row', gap: 6, marginTop: 10, flexWrap: 'wrap', justifyContent: 'center' },
  gatepassBadge: { backgroundColor: '#E6EAF8', paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999 },
  gatepassBadgeText: { fontFamily: 'PlusJakartaSans_700Bold', fontSize: 11, color: C.navy },
  gatepassQrContainer: { backgroundColor: '#FFFFFF', padding: 14, borderRadius: 24, borderWidth: 2, borderColor: '#EEF1FB', alignItems: 'center', ...shadow, shadowOpacity: 0.06 },
  gatepassQrInner: { padding: 12, backgroundColor: '#FFFFFF', borderRadius: 16 },
  highBrightnessPill: { flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: '#FFFBEB', paddingHorizontal: 12, paddingVertical: 5, borderRadius: 999, marginTop: 10 },
  highBrightnessText: { fontFamily: 'PlusJakartaSans_700Bold', fontSize: 11.5, color: '#D97706' },
  gatepassFooterHint: { fontFamily: 'PlusJakartaSans_500Medium', fontSize: 12, color: '#4B5563', textAlign: 'center', marginTop: 16, lineHeight: 18, paddingHorizontal: 10 },
  gatepassDoneBtn: { backgroundColor: C.navy, paddingVertical: 14, borderRadius: 999, width: '100%', alignItems: 'center', marginTop: 18 },
  gatepassDoneText: { fontFamily: 'PlusJakartaSans_700Bold', fontSize: 15, color: '#FFFFFF' },

  /* Toast Styles */
  toastContainer: {
    position: 'absolute',
    left: 20,
    right: 20,
    zIndex: 9999,
    alignItems: 'center',
    shadowColor: '#071B31',
    shadowOpacity: 0.35,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: 6 },
    elevation: 10,
  },
  toastBody: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: '#071B31',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.15)',
    borderRadius: 20,
    paddingVertical: 12,
    paddingHorizontal: 16,
    width: '100%',
  },
  toastTitle: {
    fontFamily: 'PlusJakartaSans_700Bold',
    fontSize: 13.5,
    color: '#FFFFFF',
  },
  toastSub: {
    fontFamily: 'PlusJakartaSans_500Medium',
    fontSize: 12,
    color: '#C9D6E8',
    marginTop: 1,
  },
});
