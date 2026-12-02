import React, { useState, useCallback, useRef } from 'react';
import {
  View,
  Text,
  TextInput,
  ScrollView,
  Pressable,
  StyleSheet,
  StatusBar,
  KeyboardAvoidingView,
  Platform,
  ActivityIndicator,
  Alert,
  Image,
  RefreshControl,
  Animated,
} from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import * as ImagePicker from 'expo-image-picker';
import {
  useFonts,
  PlusJakartaSans_500Medium,
  PlusJakartaSans_700Bold,
  PlusJakartaSans_800ExtraBold,
} from '@expo-google-fonts/plus-jakarta-sans';
import { JetBrainsMono_700Bold } from '@expo-google-fonts/jetbrains-mono';

import {
  getDashboard,
  changePassword,
  getFullImageUrl,
  uploadAvatar,
  updateStudentProfile,
} from '../api/client';
import { getStudentId, clearTokens } from '../api/auth';
import { unregisterPushNotificationsAsync } from '../utils/pushNotifications';
import { ProfileSkeleton, ErrorState, withMinimumDelay } from '../components/Skeleton';
import HeaderAvatarButton from '../components/HeaderAvatarButton';
import DarkModeSwitch from '../components/DarkModeSwitch';
import { useTheme } from '../context/ThemeContext';
import { useStudentProfile } from '../context/StudentProfileContext';

const C = {
  primary: '#C81E27',
  primaryDark: '#A5141C',
  tertiary: '#E0533C',
  navy: '#0B2C4D',
  navyDeep: '#071B31',
  neutral: '#111827',
  surface: '#EEF1FB',
  pale: '#E6EAF8',
  fieldGrey: '#F3F5FD',
  fieldBorder: '#DDE3F3',
  mint: '#D9F5E8',
  mintText: '#0F7A4B',
  duesTint: '#E3F8EE',
  checkGreen: '#10B981',
  onlineGreen: '#34D399',
  softRed: '#FDE7E4',
  muted: '#4B5563',
  labelGrey: '#374151',
  placeholder: '#5A6578',
  peach: '#FFB3A8',
};

const formatSemesterFull = (sem: any) => {
  if (!sem) return '5th Semester';
  const str = String(sem).trim();
  const match = str.match(/\d+/);
  if (match) {
    const num = parseInt(match[0], 10);
    const suffix = num === 1 ? 'st' : num === 2 ? 'nd' : num === 3 ? 'rd' : 'th';
    return `${num}${suffix} Semester`;
  }
  return str;
};

interface ProfileProps {
  navigation?: any;
  onLogout?: () => void;
}

export default function Profile({ navigation, onLogout }: ProfileProps) {
  const nav = navigation || useNavigation<any>();
  const insets = useSafeAreaInsets();
  const { isDark, colors, toggleTheme } = useTheme();
  const { syncFromPayload, clearProfile } = useStudentProfile();

  const [fontsLoaded] = useFonts({
    PlusJakartaSans_500Medium,
    PlusJakartaSans_700Bold,
    PlusJakartaSans_800ExtraBold,
    JetBrainsMono_700Bold,
  });

  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [avatarUri, setAvatarUri] = useState<string | null>(null);
  const [uploadingAvatar, setUploadingAvatar] = useState(false);

  // Editable contact fields
  const [emailInput, setEmailInput] = useState('');
  const [phoneInput, setPhoneInput] = useState('');
  const [savingContact, setSavingContact] = useState(false);

  // Password fields
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showCurrent, setShowCurrent] = useState(false);
  const [showNew, setShowNew] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [focusedField, setFocusedField] = useState<string | null>(null);
  const [submittingPassword, setSubmittingPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Toast feedback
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
    toastTimerRef.current = setTimeout(() => hideToast(), 2800);
  }, [hideToast, toastOpacity, toastTranslateY]);

  const fetchProfile = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);
      const sid = await getStudentId();
      if (!sid) {
        setError('No student identity found. Please log in.');
        return;
      }
      const res = await withMinimumDelay(getDashboard(sid), 2000);
      setData(res);
      setEmailInput(res?.email || '');
      setPhoneInput(res?.phone || '');
      if (res) {
        const synced = await syncFromPayload(res);
        setAvatarUri(synced.avatar_url || null);
      } else if (res?.avatar_url || res?.profile_pic_url) {
        const full = getFullImageUrl(res.avatar_url || res.profile_pic_url);
        setAvatarUri(full);
      }
    } catch (err: any) {
      console.warn('Profile fetch error:', err);
      setError(err?.response?.data?.message || err?.message || 'Unable to connect to profile services. Please check your connection.');
    } finally {
      setLoading(false);
    }
  }, [syncFromPayload]);

  useFocusEffect(
    useCallback(() => {
      fetchProfile();
    }, [fetchProfile])
  );

  // Dynamic values with safe fallbacks
  const studentId = data?.student_id || '24305141004';
  const fullName = data?.name || data?.student_name || 'Arnab Datta';
  const course = data?.course || 'Diploma in Engineering';
  const department = data?.department || 'Computer Science & Technology (CST)';
  const semester = formatSemesterFull(data?.semester || '5th Semester');
  const email = data?.email || 'student@tcea.edu.in';
  const phone = (data?.phone || '').trim();
  const activeLoans = data?.active_loans_count ?? (data?.active_issues ? data.active_issues.length : 3);
  const totalDues = data?.total_dues ?? data?.total_fine ?? 0;

  // Helper to extract student initials
  const getInitials = (name: string) => {
    if (!name) return 'AD';
    const parts = name.trim().split(/\s+/);
    if (parts.length === 1) return parts[0].substring(0, 2).toUpperCase();
    return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
  };

  // Image picker handler with multi-layer frontend security
  const handlePickImage = async () => {
    try {
      const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!permission.granted) {
        Alert.alert(
          'Permission Required',
          'Permission to access your photo gallery is required to choose a profile image.'
        );
        return;
      }
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        allowsEditing: true,
        aspect: [1, 1],
        quality: 0.8,
      });

      if (result.canceled || !result.assets || result.assets.length === 0) {
        return;
      }

      const asset = result.assets[0];

      // LAYER 1: STRICT CLIENT-SIDE VALIDATION
      // a) Extension Whitelist: .jpg, .jpeg, .png, .webp
      const uri = asset.uri || '';
      const filename = asset.fileName || uri.split('/').pop() || '';
      const ext = (filename.includes('.') ? filename.split('.').pop() : uri.split('.').pop())?.toLowerCase() || '';
      const validExtensions = ['jpg', 'jpeg', 'png', 'webp'];

      if (!validExtensions.includes(ext)) {
        Alert.alert(
          'Security Blocked',
          'Invalid file format or size. Only genuine JPG, PNG, or WEBP images under 2 MB are allowed.'
        );
        return;
      }

      // b) MIME Type Whitelist: image/jpeg, image/png, image/webp
      const validMimes = ['image/jpeg', 'image/png', 'image/webp'];
      if (asset.mimeType && !validMimes.includes(asset.mimeType.toLowerCase())) {
        Alert.alert(
          'Security Blocked',
          'Invalid file format or size. Only genuine JPG, PNG, or WEBP images under 2 MB are allowed.'
        );
        return;
      }

      // c) File Size Cap: <= 2 MB (2 * 1024 * 1024 bytes)
      const MAX_SIZE = 2 * 1024 * 1024;
      if (asset.fileSize && asset.fileSize > MAX_SIZE) {
        Alert.alert(
          'Security Blocked',
          'Invalid file format or size. Only genuine JPG, PNG, or WEBP images under 2 MB are allowed.'
        );
        return;
      }

      // Client validation passed -> upload to backend
      try {
        setUploadingAvatar(true);
        const uploadRes = await uploadAvatar(studentId, asset.uri, asset.mimeType, filename);
        if (uploadRes.status === 'success' && uploadRes.avatar_url) {
          const fullAvatarUrl = getFullImageUrl(uploadRes.avatar_url);
          setAvatarUri(fullAvatarUrl);
          await syncFromPayload({
            avatar_url: fullAvatarUrl,
            profile_pic_url: fullAvatarUrl,
            profile_pic: fullAvatarUrl,
          });
          showToast('success', 'Profile photo updated across all screens.');
        } else {
          setAvatarUri(asset.uri);
        }
      } catch (uploadErr: any) {
        const errorMsg =
          uploadErr.response?.data?.message ||
          uploadErr.message ||
          'Failed to upload avatar to server.';
        Alert.alert('Upload Failed', errorMsg);
      } finally {
        setUploadingAvatar(false);
      }
    } catch (e) {
      console.warn('Image picker error:', e);
      Alert.alert('Notice', 'Unable to open photo gallery on this device.');
    }
  };

  // Editable Contact Profile submission
  const emailTrimmed = emailInput.trim();
  const isEmailValid = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(emailTrimmed);
  const phoneNormalized = phoneInput.replace(/[\s\-().]/g, '').trim();
  const isPhoneValid = phoneNormalized === '' || /^\+?[0-9]{10,15}$/.test(phoneNormalized);

  const handleSaveContactProfile = async () => {
    if (!isEmailValid) {
      Alert.alert('Invalid Email', 'Please enter a valid institutional or personal email address.');
      return;
    }
    if (!isPhoneValid) {
      Alert.alert(
        'Invalid Phone Number',
        'Please enter a valid 10–15 digit phone number or clear the field to remove it.'
      );
      return;
    }

    try {
      setSavingContact(true);
      const res = await updateStudentProfile(studentId, {
        email: emailTrimmed,
        phone: phoneNormalized,
      });

      const nextEmail = res?.email || emailTrimmed;
      const nextPhone = res?.phone ?? phoneNormalized;

      setData((prev: any) =>
        prev ? { ...prev, email: nextEmail, phone: nextPhone } : prev
      );
      setEmailInput(nextEmail);
      setPhoneInput(nextPhone);

      await syncFromPayload(
        res?.student || {
          email: nextEmail,
          phone: nextPhone,
        }
      );

      showToast('success', res?.message || 'Contact details updated successfully.');
    } catch (err: any) {
      const errMsg =
        err?.response?.data?.message ||
        err?.message ||
        'Unable to update profile contact details right now.';
      showToast('error', errMsg);
      Alert.alert('Update Failed', errMsg);
    } finally {
      setSavingContact(false);
    }
  };

  // Change password submission
  const handleChangePassword = async () => {
    if (!currentPassword.trim()) {
      Alert.alert('Validation Error', 'Please enter your current password.');
      return;
    }
    if (newPassword.length < 8) {
      Alert.alert('Validation Error', 'New password must be at least 8 characters long.');
      return;
    }
    if (newPassword !== confirmPassword) {
      Alert.alert('Validation Error', 'New password and confirmation do not match.');
      return;
    }

    try {
      setSubmittingPassword(true);
      const res = await changePassword(studentId, currentPassword, newPassword);
      if (res.status === 'success' || res.message) {
        Alert.alert('Success', res.message || 'Password updated successfully!');
        setCurrentPassword('');
        setNewPassword('');
        setConfirmPassword('');
      } else {
        Alert.alert('Error', res.message || 'Failed to update password.');
      }
    } catch (err: any) {
      const errMsg =
        err.response?.data?.message ||
        err.message ||
        'An error occurred while changing your password.';
      Alert.alert('Password Change Failed', errMsg);
    } finally {
      setSubmittingPassword(false);
    }
  };

  // Safe Logout Confirmation
  const handleLogoutConfirm = () => {
    Alert.alert(
      'Log Out',
      'Are you sure you want to log out of your TCEA Library account?',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Log Out',
          style: 'destructive',
          onPress: async () => {
            try {
              await unregisterPushNotificationsAsync();
            } catch (e) {
              console.warn('Unregister push on logout error:', e);
            }
            try {
              await clearTokens();
              await clearProfile();
            } catch (e) {
              console.warn('Logout error:', e);
            }
            if (onLogout) {
              onLogout();
            } else if (navigation) {
              navigation.reset({
                index: 0,
                routes: [{ name: 'Login' }],
              });
            }
          },
        },
      ]
    );
  };

  // 1. Initial skeleton loader state
  if (!fontsLoaded || (loading && !data && !error)) {
    return <ProfileSkeleton />;
  }

  // 2. Error state with retry
  if (error && !data) {
    return (
      <View style={[s.loadingContainer, { backgroundColor: colors.surface, justifyContent: 'center' }]}>
        <StatusBar barStyle="light-content" />
        <ErrorState
          title="Profile Offline"
          message={error}
          onRetry={fetchProfile}
        />
      </View>
    );
  }

  return (
    <View style={[s.container, { backgroundColor: colors.surface }]}>
      <StatusBar barStyle="light-content" />

      {toast && (
        <Animated.View
          style={[
            s.toastContainer,
            {
              top: Math.max(insets.top + 8, 48),
              opacity: toastOpacity,
              transform: [{ translateY: toastTranslateY }],
            },
          ]}
        >
          <Pressable style={s.toastBody} onPress={hideToast}>
            <View
              style={[
                s.toastIconWrap,
                {
                  backgroundColor:
                    toast.type === 'success'
                      ? 'rgba(16, 185, 129, 0.2)'
                      : 'rgba(239, 68, 68, 0.2)',
                },
              ]}
            >
              <Ionicons
                name={toast.type === 'success' ? 'checkmark-circle' : 'alert-circle'}
                size={18}
                color={toast.type === 'success' ? '#10B981' : '#EF4444'}
              />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={s.toastTitle}>
                {toast.type === 'success' ? 'Profile Updated' : 'Update Notice'}
              </Text>
              <Text style={s.toastSub} numberOfLines={2}>
                {toast.message}
              </Text>
            </View>
            <Ionicons name="close" size={16} color="rgba(255,255,255,0.7)" />
          </Pressable>
        </Animated.View>
      )}

      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <ScrollView
          contentContainerStyle={s.scrollContent}
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          refreshControl={
            <RefreshControl refreshing={loading} onRefresh={fetchProfile} tintColor="#fff" />
          }
        >
          {/* HEADER WITH GRADIENT & GLOW BLOBS */}
          <LinearGradient
            colors={colors.heroGradient}
            style={[s.header, { paddingTop: Math.max(insets.top + 14, 52) }]}
          >
            {/* Glow Circles */}
            <View style={s.glowCircleTop} />
            <View style={s.glowCircleBottom} />

            {/* Top Bar Row */}
            <View style={s.topRow}>
              <View>
                <Text style={s.brandTitle}>TCEA Library</Text>
                <Text style={s.brandSub}>Profile</Text>
              </View>

              <View style={s.topActions}>
                {/* Notification Bell */}
                <Pressable
                  onPress={() => nav.navigate('Notifications')}
                  style={({ pressed }) => [s.bellBtn, pressed && { opacity: 0.8 }]}
                  accessibilityRole="button"
                  accessibilityLabel="Notifications"
                >
                  <Ionicons name="notifications-outline" size={20} color="#FFFFFF" />
                  <View style={s.notificationDot} />
                </Pressable>

                {/* Real Profile Avatar in Header */}
                <HeaderAvatarButton active overrideUri={avatarUri} />
              </View>
            </View>

            {/* Centered Avatar */}
            <View style={s.avatarContainer}>
              <LinearGradient
                colors={['#E0533C', '#C81E27', '#FFFFFF']}
                style={s.avatarRing}
              >
                <View style={[s.avatarInner, { backgroundColor: colors.card }]}>
                  {uploadingAvatar ? (
                    <ActivityIndicator size="small" color={C.primary} />
                  ) : avatarUri ? (
                    <Image source={{ uri: avatarUri }} style={s.avatarImage} resizeMode="cover" />
                  ) : (
                    <Text style={[s.avatarInitials, { color: colors.textNavy }]}>{getInitials(fullName)}</Text>
                  )}
                </View>
              </LinearGradient>

              {/* Status Dot (Top-Right) */}
              <View style={s.statusDot} />

              {/* Camera Button (Bottom-Right) */}
              <Pressable
                onPress={handlePickImage}
                style={({ pressed }) => [
                  s.cameraBtn,
                  pressed && { transform: [{ scale: 0.92 }] },
                ]}
                accessibilityRole="button"
                accessibilityLabel="Change profile photo"
              >
                <LinearGradient
                  colors={[C.tertiary, C.primary]}
                  style={s.cameraBtnInner}
                >
                  <Ionicons name="camera" size={17} color="#FFFFFF" />
                </LinearGradient>
              </Pressable>
            </View>

            {/* Student Name */}
            <Text style={s.studentName} numberOfLines={1} adjustsFontSizeToFit>
              {fullName}
            </Text>

            {/* Registered Badge Pill */}
            <View style={s.badgePill}>
              <Ionicons name="school-outline" size={14} color="#FFFFFF" />
              <Text style={s.badgeText}>TCEA ENROLLED STUDENT</Text>
            </View>

            {/* Two Stat Cards */}
            <View style={s.statsRow}>
              {/* Active Loans Card */}
              <View style={[s.statCard, { backgroundColor: colors.card, shadowColor: colors.shadowColor, borderWidth: isDark ? 1 : 0, borderColor: colors.cardBorder }]}>
                <Text style={[s.statValuePrimary, isDark && { color: colors.tertiary }]}>
                  {String(activeLoans).padStart(2, '0')}
                </Text>
                <Text style={[s.statLabel, { color: colors.textSecondary }]}>Active Loans</Text>
              </View>

              {/* Dues Card */}
              <View
                style={[
                  s.statCard,
                  {
                    backgroundColor: totalDues > 0 ? colors.softRed : colors.mint,
                    shadowColor: colors.shadowColor,
                    borderWidth: isDark ? 1 : 0,
                    borderColor: totalDues > 0 ? 'rgba(252,165,165,0.28)' : 'rgba(52,211,153,0.28)',
                  },
                ]}
              >
                <Text
                  style={[
                    s.statValueDynamic,
                    {
                      color: totalDues > 0 ? (isDark ? colors.softRedText : C.primary) : colors.mintText,
                    },
                  ]}
                >
                  {totalDues}
                </Text>
                <Text style={[s.statLabel, { color: colors.textSecondary }]}>Dues (₹)</Text>
              </View>
            </View>
          </LinearGradient>

          {/* CARD 1: REGISTRATION RECORD (ACADEMIC IDENTITY LOCKED) */}
          <View style={[s.card, { backgroundColor: colors.card, shadowColor: colors.shadowColor, borderWidth: isDark ? 1 : 0, borderColor: colors.cardBorder }]}>
            {/* Sec Head */}
            <View style={s.secHead}>
              <LinearGradient
                colors={['#0B2C4D', '#1B4A7A']}
                style={s.iconTile}
              >
                <Ionicons name="id-card-outline" size={22} color="#FFFFFF" />
              </LinearGradient>
              <View style={{ flex: 1 }}>
                <Text style={[s.cardTitle, { color: colors.textNavy }]}>Academic & Library Record</Text>
              </View>
              <Pressable
                onPress={() =>
                  Alert.alert(
                    'Academic Record Locked',
                    'Student ID, Full Name, Course, Department, and Semester are locked as verified TCEA academic records.'
                  )
                }
                style={({ pressed }) => [
                  s.editPill,
                  { backgroundColor: colors.mint },
                  pressed && { opacity: 0.75 },
                ]}
              >
                <Ionicons name="lock-closed-outline" size={13} color={colors.mintText} />
                <Text style={[s.editPillText, { color: colors.mintText }]}>Verified</Text>
              </Pressable>
            </View>

            {/* Data Rows */}
            <View style={s.recordRows}>
              {/* Row 1: Student ID */}
              <View style={s.dataRow}>
                <Text style={[s.rowLabel, { color: colors.textSecondary }]}>Student ID</Text>
                <View style={[s.shadedIdBox, { backgroundColor: colors.fieldBg, borderColor: colors.fieldBorder }]}>
                  <Text style={[s.idValueText, { color: colors.textNavy }]}>{studentId}</Text>
                </View>
              </View>

              <View style={[s.divider, { backgroundColor: colors.divider }]} />

              {/* Row 2: Full Name */}
              <View style={s.dataRow}>
                <Text style={[s.rowLabel, { color: colors.textSecondary }]}>Full Name</Text>
                <Text style={[s.rowValueText, { color: colors.textNavy }]}>{fullName}</Text>
              </View>

              <View style={[s.divider, { backgroundColor: colors.divider }]} />

              {/* Row 3: Course */}
              <View style={s.dataRow}>
                <Text style={[s.rowLabel, { color: colors.textSecondary }]}>Course</Text>
                <Text style={[s.rowValueText, { color: colors.textNavy }]}>{course}</Text>
              </View>

              <View style={[s.divider, { backgroundColor: colors.divider }]} />

              {/* Row 4: Department */}
              <View style={s.dataRow}>
                <Text style={[s.rowLabel, { color: colors.textSecondary }]}>Department</Text>
                <Text
                  style={[s.rowValueText, { color: colors.textNavy, textAlign: 'right', maxWidth: '64%' }]}
                >
                  {department}
                </Text>
              </View>

              <View style={[s.divider, { backgroundColor: colors.divider }]} />

              {/* Row 5: Semester */}
              <View style={s.dataRow}>
                <Text style={[s.rowLabel, { color: colors.textSecondary }]}>Semester</Text>
                <View style={[s.semesterPill, { backgroundColor: colors.paleBlue }]}>
                  <Text style={[s.semesterText, { color: colors.textNavy }]}>{semester}</Text>
                </View>
              </View>

              <View style={[s.divider, { backgroundColor: colors.divider }]} />

              {/* Row 6: Student Email */}
              <View style={s.dataRow}>
                <Text style={[s.rowLabel, { color: colors.textSecondary }]}>Email Address</Text>
                <Text style={[s.emailValueText, { color: isDark ? colors.softRedText : C.primary, maxWidth: '62%' }]} numberOfLines={1}>
                  {email}
                </Text>
              </View>

              <View style={[s.divider, { backgroundColor: colors.divider }]} />

              {/* Row 7: Phone Number */}
              <View style={s.dataRow}>
                <Text style={[s.rowLabel, { color: colors.textSecondary }]}>Phone Number</Text>
                <Text style={[s.rowValueText, { color: phone ? colors.textNavy : colors.mutedSoft }]}>
                  {phone || 'Not set'}
                </Text>
              </View>
            </View>

            {/* Authenticated by Registrar Box */}
            <View style={[s.registrarBox, { backgroundColor: colors.fieldBg, borderColor: colors.fieldBorder }]}>
              <View style={[s.shieldTile, { backgroundColor: colors.card, shadowColor: colors.shadowColor }]}>
                <Ionicons
                  name="shield-checkmark-outline"
                  size={20}
                  color={colors.textNavy}
                />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={[s.registrarTitle, { color: colors.textNavy }]}>Authenticated by Registrar</Text>
                <Text style={[s.registrarSub, { color: colors.muted }]}>Techno College of Engineering Agartala</Text>
              </View>
              <View style={s.checkCircle}>
                <Ionicons name="checkmark" size={15} color="#FFFFFF" />
              </View>
            </View>
          </View>

          {/* CARD 2: EDITABLE CONTACT DETAILS */}
          <View style={[s.card, { backgroundColor: colors.card, shadowColor: colors.shadowColor, borderWidth: isDark ? 1 : 0, borderColor: colors.cardBorder }]}>
            <View style={s.secHead}>
              <View style={[s.iconTile, { backgroundColor: colors.indigoBg }]}>
                <Ionicons name="mail-outline" size={22} color={colors.indigoText} />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={[s.cardTitle, { color: colors.textNavy }]}>Contact Information</Text>
                <Text style={[s.cardSub, { color: colors.muted }]}>
                  Update your email address & optional mobile number
                </Text>
              </View>
            </View>

            <View style={s.passwordForm}>
              <View style={s.inputGroup}>
                <Text style={[s.inputLabel, { color: colors.textSecondary }]}>Email Address</Text>
                <View
                  style={[
                    s.inputField,
                    { backgroundColor: colors.fieldBg, borderColor: colors.fieldBorder },
                    focusedField === 'email' && { backgroundColor: colors.fieldFocusedBg, borderColor: C.primary },
                  ]}
                >
                  <Ionicons
                    name="at-outline"
                    size={18}
                    color={focusedField === 'email' ? C.primary : colors.mutedSoft}
                    style={{ marginRight: 10 }}
                  />
                  <TextInput
                    style={[s.textInput, { color: colors.text }]}
                    placeholder="student@tcea.edu.in"
                    placeholderTextColor={colors.mutedSoft}
                    keyboardType="email-address"
                    autoCapitalize="none"
                    autoCorrect={false}
                    value={emailInput}
                    onChangeText={setEmailInput}
                    onFocus={() => setFocusedField('email')}
                    onBlur={() => setFocusedField(null)}
                  />
                </View>
                {emailInput.trim().length > 0 && !isEmailValid && (
                  <Text style={s.validationHint}>Enter a valid email address (e.g. name@domain.com).</Text>
                )}
              </View>

              <View style={s.inputGroup}>
                <Text style={[s.inputLabel, { color: colors.textSecondary }]}>
                  Phone Number <Text style={{ color: colors.mutedSoft, fontSize: 12 }}>(Optional)</Text>
                </Text>
                <View
                  style={[
                    s.inputField,
                    { backgroundColor: colors.fieldBg, borderColor: colors.fieldBorder },
                    focusedField === 'phone' && { backgroundColor: colors.fieldFocusedBg, borderColor: C.primary },
                  ]}
                >
                  <Ionicons
                    name="call-outline"
                    size={18}
                    color={focusedField === 'phone' ? C.primary : colors.mutedSoft}
                    style={{ marginRight: 10 }}
                  />
                  <TextInput
                    style={[s.textInput, { color: colors.text }]}
                    placeholder="Enter 10-digit mobile number (optional)"
                    placeholderTextColor={colors.mutedSoft}
                    keyboardType="phone-pad"
                    maxLength={16}
                    value={phoneInput}
                    onChangeText={setPhoneInput}
                    onFocus={() => setFocusedField('phone')}
                    onBlur={() => setFocusedField(null)}
                  />
                  {phoneInput.length > 0 && (
                    <Pressable
                      onPress={() => setPhoneInput('')}
                      style={s.eyeButton}
                      accessibilityRole="button"
                      accessibilityLabel="Clear phone number"
                    >
                      <Ionicons name="close-circle" size={19} color={colors.mutedSoft} />
                    </Pressable>
                  )}
                </View>
                {!isPhoneValid && (
                  <Text style={s.validationHint}>Enter 10–15 digits or leave empty to clear.</Text>
                )}
              </View>

              <Pressable
                onPress={handleSaveContactProfile}
                disabled={savingContact}
                style={({ pressed }) => [
                  s.saveProfileBtn,
                  pressed && { transform: [{ scale: 0.98 }] },
                  savingContact && { opacity: 0.8 },
                ]}
                accessibilityRole="button"
                accessibilityLabel="Save Profile"
              >
                <LinearGradient
                  colors={['#0B2C4D', '#1B4A7A']}
                  start={{ x: 0, y: 0 }}
                  end={{ x: 1, y: 1 }}
                  style={s.changePasswordGradient}
                >
                  {savingContact ? (
                    <ActivityIndicator size="small" color="#FFFFFF" />
                  ) : (
                    <>
                      <Ionicons name="save-outline" size={20} color="#FFFFFF" />
                      <Text style={s.changePasswordText}>Save Profile</Text>
                    </>
                  )}
                </LinearGradient>
              </Pressable>
            </View>
          </View>

          {/* CARD 3: ACCOUNT SECURITY */}
          <View style={[s.card, { backgroundColor: colors.card, shadowColor: colors.shadowColor, borderWidth: isDark ? 1 : 0, borderColor: colors.cardBorder }]}>
            <View style={s.secHead}>
              <View style={[s.iconTile, { backgroundColor: colors.softRed }]}>
                <Ionicons name="lock-closed" size={22} color={isDark ? colors.softRedText : C.primary} />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={[s.cardTitle, { color: colors.textNavy }]}>Change Portal Password</Text>
                <Text style={[s.cardSub, { color: colors.muted }]}>
                  Update your student library portal password
                </Text>
              </View>
            </View>

            {/* 3 Password Fields */}
            <View style={s.passwordForm}>
              {/* Field 1: Current Password */}
              <View style={s.inputGroup}>
                <Text style={[s.inputLabel, { color: colors.textSecondary }]}>Current Password</Text>
                <View
                  style={[
                    s.inputField,
                    { backgroundColor: colors.fieldBg, borderColor: colors.fieldBorder },
                    focusedField === 'current' && { backgroundColor: colors.fieldFocusedBg, borderColor: C.primary },
                  ]}
                >
                  <TextInput
                    style={[s.textInput, { color: colors.text }]}
                    placeholder="Enter current password"
                    placeholderTextColor={colors.mutedSoft}
                    secureTextEntry={!showCurrent}
                    value={currentPassword}
                    onChangeText={setCurrentPassword}
                    onFocus={() => setFocusedField('current')}
                    onBlur={() => setFocusedField(null)}
                    autoCapitalize="none"
                  />
                  <Pressable
                    onPress={() => setShowCurrent(prev => !prev)}
                    style={s.eyeButton}
                  >
                    <Ionicons
                      name={showCurrent ? 'eye-off-outline' : 'eye-outline'}
                      size={20}
                      color={focusedField === 'current' ? C.primary : colors.mutedSoft}
                    />
                  </Pressable>
                </View>
              </View>

              {/* Field 2: New Password */}
              <View style={s.inputGroup}>
                <Text style={[s.inputLabel, { color: colors.textSecondary }]}>
                  New Password <Text style={{ color: isDark ? colors.softRedText : C.primary, fontSize: 12 }}>(min. 8 characters)</Text>
                </Text>
                <View
                  style={[
                    s.inputField,
                    { backgroundColor: colors.fieldBg, borderColor: colors.fieldBorder },
                    focusedField === 'new' && { backgroundColor: colors.fieldFocusedBg, borderColor: C.primary },
                  ]}
                >
                  <TextInput
                    style={[s.textInput, { color: colors.text }]}
                    placeholder="Enter new password"
                    placeholderTextColor={colors.mutedSoft}
                    secureTextEntry={!showNew}
                    value={newPassword}
                    onChangeText={setNewPassword}
                    onFocus={() => setFocusedField('new')}
                    onBlur={() => setFocusedField(null)}
                    autoCapitalize="none"
                  />
                  <Pressable
                    onPress={() => setShowNew(prev => !prev)}
                    style={s.eyeButton}
                  >
                    <Ionicons
                      name={showNew ? 'eye-off-outline' : 'eye-outline'}
                      size={20}
                      color={focusedField === 'new' ? C.primary : colors.mutedSoft}
                    />
                  </Pressable>
                </View>
              </View>

              {/* Field 3: Confirm New Password */}
              <View style={s.inputGroup}>
                <Text style={[s.inputLabel, { color: colors.textSecondary }]}>Confirm New Password</Text>
                <View
                  style={[
                    s.inputField,
                    { backgroundColor: colors.fieldBg, borderColor: colors.fieldBorder },
                    focusedField === 'confirm' && { backgroundColor: colors.fieldFocusedBg, borderColor: C.primary },
                  ]}
                >
                  <TextInput
                    style={[s.textInput, { color: colors.text }]}
                    placeholder="Re-enter new password"
                    placeholderTextColor={colors.mutedSoft}
                    secureTextEntry={!showConfirm}
                    value={confirmPassword}
                    onChangeText={setConfirmPassword}
                    onFocus={() => setFocusedField('confirm')}
                    onBlur={() => setFocusedField(null)}
                    autoCapitalize="none"
                  />
                  <Pressable
                    onPress={() => setShowConfirm(prev => !prev)}
                    style={s.eyeButton}
                  >
                    <Ionicons
                      name={showConfirm ? 'eye-off-outline' : 'eye-outline'}
                      size={20}
                      color={focusedField === 'confirm' ? C.primary : colors.mutedSoft}
                    />
                  </Pressable>
                </View>
              </View>

              {/* Change Password Button */}
              <Pressable
                onPress={handleChangePassword}
                disabled={submittingPassword}
                style={({ pressed }) => [
                  s.changePasswordBtn,
                  pressed && { transform: [{ scale: 0.98 }] },
                  submittingPassword && { opacity: 0.8 },
                ]}
              >
                <LinearGradient
                  colors={[C.tertiary, C.primary, C.primaryDark]}
                  start={{ x: 0, y: 0 }}
                  end={{ x: 1, y: 1 }}
                  style={s.changePasswordGradient}
                >
                  {submittingPassword ? (
                    <ActivityIndicator size="small" color="#FFFFFF" />
                  ) : (
                    <>
                      <Ionicons name="key-outline" size={20} color="#FFFFFF" />
                      <Text style={s.changePasswordText}>Change Password</Text>
                    </>
                  )}
                </LinearGradient>
              </Pressable>
            </View>
          </View>

          {/* CARD 4: SESSION & SIGN OUT */}
          <View style={[s.card, { backgroundColor: colors.card, shadowColor: colors.shadowColor, borderWidth: isDark ? 1 : 0, borderColor: colors.cardBorder }]}>
            <View style={s.secHead}>
              <View style={[s.iconTile, { backgroundColor: colors.softRed }]}>
                <Ionicons name="log-out-outline" size={22} color={isDark ? colors.softRedText : C.primary} />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={[s.cardTitle, { color: colors.textNavy }]}>Sign Out</Text>
                <Text style={[s.cardSub, { color: colors.muted }]}>
                  Log out of your library account on this device
                </Text>
              </View>
            </View>

            <Pressable
              onPress={handleLogoutConfirm}
              style={({ pressed }) => [
                s.logoutBtn,
                { backgroundColor: isDark ? colors.softRed : '#FFF8F7', borderColor: isDark ? 'rgba(252,165,165,0.45)' : C.primary },
                pressed && { transform: [{ scale: 0.97 }] },
              ]}
              accessibilityRole="button"
              accessibilityLabel="Log out of account"
            >
              <Ionicons name="log-out-outline" size={20} color={isDark ? colors.softRedText : C.primary} />
              <Text style={[s.logoutBtnText, { color: isDark ? colors.softRedText : C.primary }]}>Log Out of Account</Text>
            </Pressable>
          </View>

          {/* CARD 5: SETTINGS (DIRECTLY BELOW SIGN OUT) */}
          <View style={[s.card, { backgroundColor: colors.card, shadowColor: colors.shadowColor, borderWidth: isDark ? 1 : 0, borderColor: colors.cardBorder }]}>
            <View style={s.secHead}>
              <View style={[s.iconTile, { backgroundColor: colors.paleBlue }]}>
                <Ionicons name="settings-outline" size={22} color={colors.textNavy} />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={[s.cardTitle, { color: colors.textNavy }]}>Settings</Text>
                <Text style={[s.cardSub, { color: colors.muted }]}>
                  Customize appearance and portal preferences
                </Text>
              </View>
            </View>

            <Pressable
              onPress={toggleTheme}
              style={[s.settingRow, { backgroundColor: colors.fieldBg, borderColor: colors.fieldBorder }]}
              accessibilityRole="switch"
              accessibilityLabel="Dark Mode setting"
              accessibilityState={{ checked: isDark }}
            >
              <View style={[s.settingIconWrap, { backgroundColor: isDark ? 'rgba(99, 102, 241, 0.22)' : '#FFFFFF' }]}>
                <Ionicons
                  name={isDark ? 'moon' : 'sunny-outline'}
                  size={20}
                  color={isDark ? colors.indigoText : '#E2261D'}
                />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={[s.settingTitle, { color: colors.textNavy }]}>Dark Mode</Text>
                <Text style={[s.settingSub, { color: colors.muted }]}>
                  {isDark ? 'Dark theme active' : 'Light theme active'}
                </Text>
              </View>
              <DarkModeSwitch value={isDark} onToggle={toggleTheme} />
            </Pressable>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </View>
  );
}

const s = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: C.surface,
  },
  loadingContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  scrollContent: {
    paddingBottom: 130,
  },

  // HEADER
  header: {
    borderBottomLeftRadius: 36,
    borderBottomRightRadius: 36,
    paddingBottom: 24,
    paddingHorizontal: 20,
    alignItems: 'center',
    position: 'relative',
    overflow: 'hidden',
  },
  glowCircleTop: {
    position: 'absolute',
    width: 230,
    height: 230,
    borderRadius: 115,
    backgroundColor: C.primary,
    opacity: 0.36,
    top: -80,
    right: -70,
  },
  glowCircleBottom: {
    position: 'absolute',
    width: 150,
    height: 150,
    borderRadius: 75,
    backgroundColor: C.tertiary,
    opacity: 0.22,
    bottom: 30,
    left: -60,
  },
  topRow: {
    width: '100%',
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  brandTitle: {
    fontSize: 20,
    fontFamily: 'PlusJakartaSans_800ExtraBold',
    color: '#FFFFFF',
    letterSpacing: -0.3,
  },
  brandSub: {
    fontSize: 12,
    fontFamily: 'PlusJakartaSans_700Bold',
    color: C.peach,
    marginTop: 2,
  },
  topActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  bellBtn: {
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: 'rgba(255,255,255,0.12)',
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
  },
  notificationDot: {
    position: 'absolute',
    top: 9,
    right: 10,
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: C.tertiary,
  },
  profileCircleBtn: {
    width: 42,
    height: 42,
    borderRadius: 21,
    borderWidth: 2,
    borderColor: 'rgba(255,255,255,0.65)',
    alignItems: 'center',
    justifyContent: 'center',
  },

  // AVATAR
  avatarContainer: {
    width: 118,
    height: 118,
    marginTop: 22,
    position: 'relative',
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarRing: {
    width: 118,
    height: 118,
    borderRadius: 59,
    padding: 4,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarInner: {
    width: 110,
    height: 110,
    borderRadius: 55,
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  avatarImage: {
    width: 110,
    height: 110,
    borderRadius: 55,
  },
  avatarInitials: {
    fontSize: 34,
    fontFamily: 'PlusJakartaSans_800ExtraBold',
    color: C.navy,
  },
  statusDot: {
    position: 'absolute',
    top: 2,
    right: 2,
    width: 20,
    height: 20,
    borderRadius: 10,
    backgroundColor: C.onlineGreen,
    borderWidth: 3,
    borderColor: C.navy,
  },
  cameraBtn: {
    position: 'absolute',
    bottom: 0,
    right: 0,
    width: 38,
    height: 38,
    borderRadius: 19,
    borderWidth: 3,
    borderColor: '#FFFFFF',
    overflow: 'hidden',
    shadowColor: '#000',
    shadowOpacity: 0.2,
    shadowRadius: 4,
    shadowOffset: { width: 0, height: 2 },
    elevation: 3,
  },
  cameraBtnInner: {
    width: '100%',
    height: '100%',
    alignItems: 'center',
    justifyContent: 'center',
  },

  // NAME & BADGE
  studentName: {
    fontSize: 28,
    fontFamily: 'PlusJakartaSans_800ExtraBold',
    color: '#FFFFFF',
    marginTop: 14,
    textAlign: 'center',
  },
  badgePill: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(255,255,255,0.14)',
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderRadius: 999,
    marginTop: 8,
    gap: 6,
  },
  badgeText: {
    fontSize: 11.5,
    fontFamily: 'PlusJakartaSans_800ExtraBold',
    color: '#FFFFFF',
    letterSpacing: 0.6,
  },

  // STAT CARDS
  statsRow: {
    flexDirection: 'row',
    marginTop: 20,
    gap: 12,
    width: '100%',
  },
  statCard: {
    flex: 1,
    backgroundColor: '#FFFFFF',
    borderRadius: 20,
    paddingVertical: 14,
    paddingHorizontal: 16,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#0B2C4D',
    shadowOpacity: 0.08,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 3 },
    elevation: 3,
  },
  statValuePrimary: {
    fontSize: 26,
    fontFamily: 'PlusJakartaSans_800ExtraBold',
    color: C.primary,
  },
  statValueDynamic: {
    fontSize: 26,
    fontFamily: 'PlusJakartaSans_800ExtraBold',
  },
  statLabel: {
    fontSize: 12,
    fontFamily: 'PlusJakartaSans_700Bold',
    color: C.labelGrey,
    marginTop: 2,
  },

  // CARD CONTAINERS
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 28,
    padding: 20,
    marginHorizontal: 20,
    marginTop: 18,
    shadowColor: '#0B2C4D',
    shadowOpacity: 0.06,
    shadowRadius: 14,
    shadowOffset: { width: 0, height: 4 },
    elevation: 4,
  },
  secHead: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  iconTile: {
    width: 46,
    height: 46,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cardTitle: {
    fontSize: 19,
    fontFamily: 'PlusJakartaSans_800ExtraBold',
    color: C.navy,
    letterSpacing: -0.2,
  },
  cardSub: {
    fontSize: 12,
    fontFamily: 'PlusJakartaSans_500Medium',
    color: C.muted,
    marginTop: 2,
  },
  editPill: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: C.mint,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    gap: 4,
  },
  editPillText: {
    fontSize: 12,
    fontFamily: 'PlusJakartaSans_700Bold',
    color: C.mintText,
  },

  // REGISTRATION ROWS
  recordRows: {
    marginTop: 16,
  },
  dataRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 9,
  },
  rowLabel: {
    fontSize: 13,
    fontFamily: 'PlusJakartaSans_700Bold',
    color: C.labelGrey,
  },
  shadedIdBox: {
    backgroundColor: C.fieldGrey,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: C.fieldBorder,
  },
  idValueText: {
    fontSize: 13,
    fontFamily: 'JetBrainsMono_700Bold',
    color: C.navy,
  },
  rowValueText: {
    fontSize: 13.5,
    fontFamily: 'PlusJakartaSans_700Bold',
    color: C.navy,
  },
  semesterPill: {
    backgroundColor: C.pale,
    paddingHorizontal: 12,
    paddingVertical: 4,
    borderRadius: 999,
  },
  semesterText: {
    fontSize: 12.5,
    fontFamily: 'PlusJakartaSans_700Bold',
    color: C.navy,
  },
  emailValueText: {
    fontSize: 12.5,
    fontFamily: 'JetBrainsMono_700Bold',
    color: C.primary,
  },
  divider: {
    height: 1,
    backgroundColor: '#F1F4FA',
    marginVertical: 1,
  },

  // REGISTRAR VALIDATION BOX
  registrarBox: {
    backgroundColor: C.fieldGrey,
    borderWidth: 1,
    borderColor: C.fieldBorder,
    borderRadius: 16,
    padding: 12,
    marginTop: 16,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  shieldTile: {
    width: 38,
    height: 38,
    borderRadius: 10,
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#0B2C4D',
    shadowOpacity: 0.05,
    shadowRadius: 4,
    shadowOffset: { width: 0, height: 1 },
    elevation: 2,
  },
  registrarTitle: {
    fontSize: 13.5,
    fontFamily: 'PlusJakartaSans_700Bold',
    color: C.navy,
  },
  registrarSub: {
    fontSize: 11.5,
    fontFamily: 'PlusJakartaSans_500Medium',
    color: C.muted,
    marginTop: 2,
  },
  checkCircle: {
    width: 26,
    height: 26,
    borderRadius: 13,
    backgroundColor: C.checkGreen,
    alignItems: 'center',
    justifyContent: 'center',
  },

  // PASSWORD FORM
  passwordForm: {
    marginTop: 16,
  },
  inputGroup: {
    marginBottom: 14,
  },
  inputLabel: {
    fontSize: 13,
    fontFamily: 'PlusJakartaSans_700Bold',
    color: C.labelGrey,
    marginBottom: 6,
  },
  inputField: {
    height: 54,
    borderRadius: 18,
    backgroundColor: C.fieldGrey,
    borderWidth: 1.5,
    borderColor: C.fieldBorder,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
  },
  inputFieldFocused: {
    backgroundColor: '#FFF8F7',
    borderColor: C.primary,
  },
  textInput: {
    flex: 1,
    fontSize: 14,
    fontFamily: 'PlusJakartaSans_500Medium',
    color: C.neutral,
    height: '100%',
  },
  eyeButton: {
    padding: 8,
  },
  changePasswordBtn: {
    height: 56,
    borderRadius: 999,
    marginTop: 8,
    overflow: 'hidden',
    shadowColor: C.primary,
    shadowOpacity: 0.28,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 4 },
    elevation: 4,
  },
  changePasswordGradient: {
    width: '100%',
    height: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  changePasswordText: {
    fontSize: 16,
    fontFamily: 'PlusJakartaSans_700Bold',
    color: '#FFFFFF',
  },

  // LOGOUT BUTTON
  logoutBtn: {
    height: 54,
    borderRadius: 999,
    backgroundColor: '#FFF8F7',
    borderWidth: 1.5,
    borderColor: C.primary,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    marginTop: 16,
  },
  logoutBtnText: {
    fontSize: 15.5,
    fontFamily: 'PlusJakartaSans_700Bold',
    color: C.primary,
  },
  saveProfileBtn: {
    height: 54,
    borderRadius: 999,
    marginTop: 6,
    overflow: 'hidden',
    shadowColor: '#0B2C4D',
    shadowOpacity: 0.24,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 4 },
    elevation: 4,
  },
  validationHint: {
    fontSize: 11.5,
    fontFamily: 'PlusJakartaSans_500Medium',
    color: C.primary,
    marginTop: 5,
    marginLeft: 6,
  },
  settingRow: {
    marginTop: 16,
    borderRadius: 18,
    borderWidth: 1,
    paddingHorizontal: 14,
    paddingVertical: 14,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  settingIconWrap: {
    width: 40,
    height: 40,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  settingTitle: {
    fontSize: 15,
    fontFamily: 'PlusJakartaSans_700Bold',
  },
  settingSub: {
    fontSize: 12,
    fontFamily: 'PlusJakartaSans_500Medium',
    marginTop: 2,
  },
  toastContainer: {
    position: 'absolute',
    left: 20,
    right: 20,
    zIndex: 9999,
    shadowColor: '#071B31',
    shadowOpacity: 0.3,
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
  toastIconWrap: {
    width: 30,
    height: 30,
    borderRadius: 15,
    alignItems: 'center',
    justifyContent: 'center',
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
