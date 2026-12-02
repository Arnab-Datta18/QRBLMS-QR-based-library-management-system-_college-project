import React, { useEffect, useRef, useState } from 'react';
import {
  Animated,
  Easing,
  Image,
  StatusBar,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { checkInternetConnectivity } from '../utils/connectivity';
import { useTheme } from '../context/ThemeContext';

const C = {
  primary: '#C81E27',
  brandRed: '#E2261D',
  tertiary: '#E0533C',
  navy: '#0B2C4D',
  navyDeep: '#071B31',
  navyBright: '#1B4A7A',
  indigo: '#6366F1',
  violet: '#8B5CF6',
  indigoSoft: '#E0E7FF',
  surface: '#EEF1FB',
  border: '#DDE3F3',
  card: '#FFFFFF',
  text: '#0F172A',
  muted: '#4B5563',
  mutedLight: '#6B7280',
};

interface RadarRingSpec {
  id: string;
  delayMs: number;
  color: string;
  borderWidth: number;
}

const RADAR_RINGS: readonly RadarRingSpec[] = [
  { id: 'ring-red', delayMs: 0, color: C.brandRed, borderWidth: 2 },
  { id: 'ring-indigo', delayMs: 800, color: C.indigo, borderWidth: 1.75 },
  { id: 'ring-violet', delayMs: 1600, color: C.violet, borderWidth: 1.5 },
];

interface RadarRingProps {
  delayMs: number;
  color: string;
  borderWidth: number;
}

function RadarRing({ delayMs, color, borderWidth }: RadarRingProps) {
  const progress = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    let loop: Animated.CompositeAnimation | null = null;
    const timer = setTimeout(() => {
      loop = Animated.loop(
        Animated.timing(progress, {
          toValue: 1,
          duration: 2400,
          easing: Easing.out(Easing.cubic),
          useNativeDriver: true,
        }),
      );
      loop.start();
    }, delayMs);

    return () => {
      clearTimeout(timer);
      loop?.stop();
    };
  }, [delayMs, progress]);

  const scale = progress.interpolate({
    inputRange: [0, 1],
    outputRange: [0.92, 2.15],
  });

  const opacity = progress.interpolate({
    inputRange: [0, 0.15, 0.78, 1],
    outputRange: [0, 0.48, 0.14, 0],
  });

  return (
    <Animated.View
      pointerEvents="none"
      style={[
        styles.radarRing,
        {
          borderColor: color,
          borderWidth,
          opacity,
          transform: [{ scale }],
        },
      ]}
    />
  );
}

export interface OfflineScreenProps {
  fontsLoaded: boolean;
  onConnected: () => void;
}

export default function OfflineScreen({ fontsLoaded, onConnected }: OfflineScreenProps) {
  const insets = useSafeAreaInsets();
  const { colors, isDark } = useTheme();
  const [checking, setChecking] = useState(false);
  const [retryFailed, setRetryFailed] = useState(false);

  const entranceOpacity = useRef(new Animated.Value(0)).current;
  const entranceY = useRef(new Animated.Value(14)).current;
  const shakeX = useRef(new Animated.Value(0)).current;
  const buttonPulse = useRef(new Animated.Value(1)).current;

  const fontMedium = fontsLoaded ? { fontFamily: 'PlusJakartaSans_500Medium' } : undefined;
  const fontBold = fontsLoaded ? { fontFamily: 'PlusJakartaSans_700Bold' } : undefined;
  const fontExtraBold = fontsLoaded ? { fontFamily: 'PlusJakartaSans_800ExtraBold' } : undefined;

  useEffect(() => {
    Animated.parallel([
      Animated.timing(entranceOpacity, {
        toValue: 1,
        duration: 320,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
      Animated.timing(entranceY, {
        toValue: 0,
        duration: 320,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
    ]).start();
  }, [entranceOpacity, entranceY]);

  useEffect(() => {
    if (!checking) {
      buttonPulse.setValue(1);
      return;
    }

    const pulseLoop = Animated.loop(
      Animated.sequence([
        Animated.timing(buttonPulse, {
          toValue: 0.72,
          duration: 420,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: true,
        }),
        Animated.timing(buttonPulse, {
          toValue: 1,
          duration: 420,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: true,
        }),
      ]),
    );
    pulseLoop.start();

    return () => {
      pulseLoop.stop();
    };
  }, [buttonPulse, checking]);

  const triggerShake = () => {
    shakeX.setValue(0);
    Animated.sequence([
      Animated.timing(shakeX, { toValue: -10, duration: 55, useNativeDriver: true }),
      Animated.timing(shakeX, { toValue: 10, duration: 55, useNativeDriver: true }),
      Animated.timing(shakeX, { toValue: -8, duration: 55, useNativeDriver: true }),
      Animated.timing(shakeX, { toValue: 8, duration: 55, useNativeDriver: true }),
      Animated.timing(shakeX, { toValue: -4, duration: 50, useNativeDriver: true }),
      Animated.timing(shakeX, { toValue: 0, duration: 50, useNativeDriver: true }),
    ]).start();
  };

  const handleRetry = async () => {
    if (checking) return;
    setChecking(true);
    setRetryFailed(false);

    const startedAt = Date.now();
    const online = await checkInternetConnectivity(2200);

    if (online) {
      onConnected();
      return;
    }

    // Ensure the checking feedback pulse is clearly visible even on instant airplane-mode failures.
    const elapsed = Date.now() - startedAt;
    if (elapsed < 450) {
      await new Promise((resolve) => setTimeout(resolve, 450 - elapsed));
    }

    setChecking(false);
    setRetryFailed(true);
    triggerShake();
  };

  return (
    <View style={[styles.root, { backgroundColor: colors.surface }]}>
      <StatusBar barStyle="light-content" />

      <LinearGradient
        colors={colors.heroGradient}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        style={[styles.hero, { paddingTop: insets.top + 26 }]}
      >
        <View style={styles.heroAccentBlobPrimary} pointerEvents="none" />
        <View style={styles.heroAccentBlobSecondary} pointerEvents="none" />

        <View style={styles.heroBrandRow}>
          <View style={styles.crestBadge}>
            <Image
              source={require('../assets/splash_logo.png')}
              style={styles.crestImage}
              resizeMode="contain"
            />
          </View>
          <View style={styles.heroBrandText}>
            <Text style={[styles.heroEyebrow, fontBold]}>TCEA CENTRAL LIBRARY</Text>
            <Text style={[styles.heroTitle, fontExtraBold]}>QRBLMS Portal</Text>
          </View>
        </View>
      </LinearGradient>

      <Animated.View
        style={[
          styles.bodyWrapper,
          {
            paddingBottom: Math.max(insets.bottom + 18, 26),
            opacity: entranceOpacity,
            transform: [{ translateY: entranceY }],
          },
        ]}
      >
        <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.cardBorder, shadowColor: colors.shadowColor }]}>
          <View style={[styles.statusPill, { backgroundColor: colors.indigoBg }]}>
            <View style={styles.statusDot} />
            <Text style={[styles.statusPillText, { color: colors.indigoText }, fontBold]}>NETWORK CHECK</Text>
          </View>

          <View style={styles.radarStage}>
            {RADAR_RINGS.map((ring) => (
              <RadarRing
                key={ring.id}
                delayMs={ring.delayMs}
                color={ring.color}
                borderWidth={ring.borderWidth}
              />
            ))}

            <View style={[styles.iconHaloOuter, { backgroundColor: colors.fieldBg, borderColor: colors.fieldBorder }]}>
              <LinearGradient
                colors={[C.navy, C.navyDeep]}
                start={{ x: 0, y: 0 }}
                end={{ x: 1, y: 1 }}
                style={styles.iconBadge}
              >
                <Ionicons name="cloud-offline-outline" size={24} color="#FFFFFF" />
                <View style={styles.alertMiniDot}>
                  <Ionicons name="alert-outline" size={11} color="#FFFFFF" />
                </View>
              </LinearGradient>
            </View>
          </View>

          <Text style={[styles.heading, { color: colors.textNavy }, fontExtraBold]}>No Internet Connection</Text>
          <Text style={[styles.subtitle, { color: colors.muted }, fontMedium]}>
            Connect to Wi-Fi or mobile data to access the Techno College of Engineering Agartala library portal.
          </Text>

          <Animated.View
            style={[
              styles.buttonContainer,
              {
                opacity: buttonPulse,
                transform: [{ translateX: shakeX }],
              },
            ]}
          >
            <TouchableOpacity
              activeOpacity={0.86}
              disabled={checking}
              onPress={handleRetry}
              accessibilityRole="button"
              accessibilityLabel="Try Again"
            >
              <LinearGradient
                colors={[C.tertiary, C.brandRed, C.primary]}
                start={{ x: 0, y: 0 }}
                end={{ x: 1, y: 0 }}
                style={styles.retryButton}
              >
                <Ionicons
                  name={checking ? 'sync-outline' : 'refresh-outline'}
                  size={19}
                  color="#FFFFFF"
                />
                <Text style={[styles.retryButtonText, fontBold]}>
                  {checking ? 'Checking Connection...' : 'Try Again'}
                </Text>
              </LinearGradient>
            </TouchableOpacity>
          </Animated.View>

          {retryFailed ? (
            <View
              style={[
                styles.hintPill,
                isDark && { backgroundColor: colors.softRed, borderColor: 'rgba(252,165,165,0.3)' },
              ]}
            >
              <Ionicons name="warning-outline" size={15} color={isDark ? colors.softRedText : C.primary} />
              <Text style={[styles.hintText, { color: isDark ? colors.softRedText : C.primary }, fontMedium]}>
                Still offline — please check Wi-Fi or mobile data
              </Text>
            </View>
          ) : (
            <View style={styles.tipRow}>
              <Ionicons name="shield-checkmark-outline" size={15} color={isDark ? colors.indigoText : C.indigo} />
              <Text style={[styles.tipText, { color: colors.mutedSoft }, fontMedium]}>
                Saved sessions and push notifications sync automatically when online.
              </Text>
            </View>
          )}
        </View>

        <View style={styles.footer}>
          <Text style={[styles.footerSub, { color: colors.mutedSoft }, fontMedium]}>
            Techno India Group  •  Approved by AICTE
          </Text>
          <Text style={[styles.footerMain, { color: colors.textNavy }, fontBold]}>
            TECHNO COLLEGE OF ENGINEERING AGARTALA
          </Text>
        </View>
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: C.surface,
  },
  hero: {
    paddingHorizontal: 24,
    paddingBottom: 62,
    borderBottomLeftRadius: 32,
    borderBottomRightRadius: 32,
    overflow: 'hidden',
    position: 'relative',
  },
  heroAccentBlobPrimary: {
    position: 'absolute',
    width: 190,
    height: 190,
    borderRadius: 95,
    backgroundColor: 'rgba(226, 38, 29, 0.16)',
    top: -54,
    right: -46,
  },
  heroAccentBlobSecondary: {
    position: 'absolute',
    width: 150,
    height: 150,
    borderRadius: 75,
    backgroundColor: 'rgba(99, 102, 241, 0.22)',
    bottom: -48,
    left: -34,
  },
  heroBrandRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  crestBadge: {
    width: 54,
    height: 54,
    borderRadius: 16,
    backgroundColor: 'rgba(255, 255, 255, 0.96)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 6,
    shadowColor: '#000000',
    shadowOpacity: 0.18,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 4 },
    elevation: 5,
  },
  crestImage: {
    width: 42,
    height: 42,
  },
  heroBrandText: {
    marginLeft: 14,
    flex: 1,
  },
  heroEyebrow: {
    color: '#C7D2FE',
    fontSize: 11,
    letterSpacing: 1.2,
    fontWeight: '700',
  },
  heroTitle: {
    color: '#FFFFFF',
    fontSize: 22,
    marginTop: 2,
    fontWeight: '800',
  },
  bodyWrapper: {
    flex: 1,
    marginTop: -36,
    paddingHorizontal: 20,
    justifyContent: 'space-between',
  },
  card: {
    backgroundColor: C.card,
    borderRadius: 30,
    paddingHorizontal: 24,
    paddingTop: 26,
    paddingBottom: 28,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: C.border,
    shadowColor: C.navy,
    shadowOpacity: 0.1,
    shadowRadius: 22,
    shadowOffset: { width: 0, height: 10 },
    elevation: 6,
  },
  statusPill: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: C.indigoSoft,
    paddingHorizontal: 12,
    paddingVertical: 5,
    borderRadius: 999,
  },
  statusDot: {
    width: 7,
    height: 7,
    borderRadius: 3.5,
    backgroundColor: C.brandRed,
    marginRight: 7,
  },
  statusPillText: {
    color: '#3730A3',
    fontSize: 10.5,
    letterSpacing: 0.9,
    fontWeight: '700',
  },
  radarStage: {
    width: 176,
    height: 176,
    justifyContent: 'center',
    alignItems: 'center',
    marginTop: 12,
    marginBottom: 8,
  },
  radarRing: {
    position: 'absolute',
    width: 86,
    height: 86,
    borderRadius: 43,
  },
  iconHaloOuter: {
    width: 96,
    height: 96,
    borderRadius: 48,
    backgroundColor: C.surface,
    justifyContent: 'center',
    alignItems: 'center',
    borderWidth: 1.5,
    borderColor: C.border,
  },
  iconBadge: {
    width: 78,
    height: 78,
    borderRadius: 39,
    justifyContent: 'center',
    alignItems: 'center',
    position: 'relative',
    shadowColor: C.navy,
    shadowOpacity: 0.25,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 6 },
    elevation: 5,
  },
  alertMiniDot: {
    position: 'absolute',
    right: -2,
    bottom: 2,
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: C.brandRed,
    borderWidth: 2.5,
    borderColor: '#FFFFFF',
    justifyContent: 'center',
    alignItems: 'center',
  },
  heading: {
    fontSize: 22,
    color: C.navy,
    textAlign: 'center',
    marginTop: 6,
    fontWeight: '800',
  },
  subtitle: {
    fontSize: 13.5,
    lineHeight: 20.5,
    color: C.muted,
    textAlign: 'center',
    marginTop: 10,
    paddingHorizontal: 6,
  },
  buttonContainer: {
    width: '100%',
    marginTop: 24,
  },
  retryButton: {
    height: 52,
    borderRadius: 999,
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    gap: 8,
    shadowColor: C.primary,
    shadowOpacity: 0.28,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 6 },
    elevation: 4,
  },
  retryButtonText: {
    color: '#FFFFFF',
    fontSize: 15,
    letterSpacing: 0.4,
    fontWeight: '700',
  },
  hintPill: {
    marginTop: 14,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#FEF2F2',
    borderColor: '#FECACA',
    borderWidth: 1,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 14,
  },
  hintText: {
    fontSize: 12.5,
    color: C.primary,
    flexShrink: 1,
    textAlign: 'center',
  },
  tipRow: {
    marginTop: 16,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    paddingHorizontal: 10,
  },
  tipText: {
    fontSize: 12,
    lineHeight: 17,
    color: C.mutedLight,
    flexShrink: 1,
    textAlign: 'center',
  },
  footer: {
    alignItems: 'center',
    paddingTop: 14,
  },
  footerSub: {
    fontSize: 11,
    color: C.mutedLight,
  },
  footerMain: {
    marginTop: 3,
    fontSize: 11.5,
    color: C.navy,
    letterSpacing: 0.5,
    fontWeight: '700',
    textAlign: 'center',
  },
});
