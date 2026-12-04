import React from 'react';
import {
  View,
  Text,
  Image,
  StyleSheet,
  Pressable,
} from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import {
  useFonts,
  PlusJakartaSans_500Medium,
  PlusJakartaSans_700Bold,
  PlusJakartaSans_800ExtraBold,
} from '@expo-google-fonts/plus-jakarta-sans';
import { useTheme } from '../context/ThemeContext';
import { stripNotificationEmojis, getNotificationVectorIcon } from '../utils/notificationIcons';

// Exact TCEA college seal logo asset used in Login.tsx
const TCEA_LOGO = require('../assets/logo.png');

export interface NotificationItemData {
  id: string;
  type:
    | 'due'
    | 'overdue'
    | 'fine'
    | 'issued'
    | 'renewed'
    | 'returned'
    | 'reserve'
    | 'paper'
    | 'book'
    | 'security'
    | 'general'
    | 'broadcast'
    | 'notice'
    | string;
  title: string;
  desc: string;
  time: string;
  group?: string;
  unread?: boolean;
  [key: string]: any;
}

interface NotificationCategoryCardProps {
  notification: NotificationItemData;
  onClose?: () => void;
}

export default function NotificationCategoryCard({
  notification,
  onClose,
}: NotificationCategoryCardProps) {
  const { isDark, colors } = useTheme();
  const [fontsLoaded] = useFonts({
    PlusJakartaSans_500Medium,
    PlusJakartaSans_700Bold,
    PlusJakartaSans_800ExtraBold,
  });

  const { type, title, desc, time } = notification;
  const cleanTitle = stripNotificationEmojis(title) || title;
  const cleanDesc = stripNotificationEmojis(desc) || desc;
  const categoryIcon = getNotificationVectorIcon(type, title);
  const data = notification.data || notification.meta || {};

  // Determine theme category
  const isTheme1 = type === 'overdue' || type === 'due';
  const isTheme2 = type === 'fine' || type === 'security';
  const isTheme3 =
    type === 'issued' ||
    type === 'returned' ||
    type === 'renewed' ||
    type === 'reserve';
  const isTheme4 = type === 'paper' || type === 'book' || type === 'academic';
  const isTheme5 =
    type === 'general' ||
    type === 'notice' ||
    type === 'broadcast' ||
    (!isTheme1 && !isTheme2 && !isTheme3 && !isTheme4);

  // Logo ring border color per theme
  const logoBorderColor = isTheme1 || isTheme4
    ? 'rgba(255,255,255,0.35)'
    : isTheme5
    ? 'rgba(217,119,6,0.35)'
    : colors.cardBorder;

  // Header App label color & time color
  const headerLabelColor = isTheme1 || isTheme4
    ? '#FFFFFF'
    : isTheme5
    ? (isDark ? '#FDE68A' : '#7A4A0A')
    : colors.textSecondary;

  const headerTimeColor = isTheme1 || isTheme4
    ? 'rgba(255,255,255,0.85)'
    : isTheme5
    ? (isDark ? '#FDE68A' : '#7A4A0A')
    : colors.muted;

  const renderCardContent = () => {
    // ----------------------------------------------------
    // THEME 1: Overdue Alert & Due Reminder (Full Red Gradient)
    // ----------------------------------------------------
    if (isTheme1) {
      const isDue = type === 'due';
      const iconName = categoryIcon;
      const chipIcon: keyof typeof Ionicons.glyphMap = isDue ? 'time-outline' : 'cash-outline';
      const chipLabel = data.chipText || (isDue ? (data.dueDate ? `Due ${data.dueDate}` : 'Due Reminder') : (data.amount ? `Pending fine ₹${data.amount}` : 'Pending fine ₹50'));

      return (
        <LinearGradient
          colors={['#E0533C', '#C81E27', '#A5141C']}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          style={s.cardOuter}
        >
          {/* Header Row */}
          <View style={s.headerRow}>
            <View style={[s.logoCircle, { borderColor: logoBorderColor }]}>
              <Image
                source={TCEA_LOGO}
                style={s.logoImg}
                resizeMode="contain"
              />
            </View>
            <Text style={[s.appLabel, { color: headerLabelColor }]}>TCEA LIBRARY</Text>
            <Text style={[s.headerTime, { color: headerTimeColor }]}>{time}</Text>
          </View>

          {/* Content Row */}
          <View style={s.contentRow}>
            <View style={[s.iconTile, { backgroundColor: 'rgba(255,255,255,0.2)' }]}>
              <Ionicons name={iconName} size={20} color="#FFFFFF" />
            </View>
            <View style={s.textBlock}>
              <Text style={[s.titleText, { color: '#FFFFFF' }]}>{cleanTitle}</Text>
              <Text style={[s.bodyText, { color: 'rgba(255,255,255,0.92)' }]}>{cleanDesc}</Text>
              <View style={s.theme1Chip}>
                <Ionicons name={chipIcon} size={14} color="#FFFFFF" />
                <Text style={s.theme1ChipText}>{chipLabel}</Text>
              </View>
            </View>
          </View>
        </LinearGradient>
      );
    }

    // ----------------------------------------------------
    // THEME 2: Fine Added & Security (White Card + Red Tile + Right Chip)
    // ----------------------------------------------------
    if (isTheme2) {
      const isSecurity = type === 'security';
      const iconName = categoryIcon;
      const rightChipText = data.chipText || (isSecurity ? 'Security' : (data.amount ? `+ ₹${data.amount}` : '+ ₹10'));

      return (
        <View style={[s.cardOuter, { backgroundColor: colors.card, borderWidth: isDark ? 1 : 0, borderColor: colors.cardBorder }]}>
          {/* Header Row */}
          <View style={s.headerRow}>
            <View style={[s.logoCircle, { borderColor: logoBorderColor }]}>
              <Image
                source={TCEA_LOGO}
                style={s.logoImg}
                resizeMode="contain"
              />
            </View>
            <Text style={[s.appLabel, { color: headerLabelColor }]}>TCEA LIBRARY</Text>
            <Text style={[s.headerTime, { color: headerTimeColor }]}>{time}</Text>
          </View>

          {/* Content Row */}
          <View style={s.contentRow}>
            <View style={[s.iconTile, { backgroundColor: colors.softRed }]}>
              <Ionicons name={iconName} size={20} color={isDark ? colors.softRedText : '#C81E27'} />
            </View>
            <View style={s.textBlock}>
              <View style={s.theme2TitleRow}>
                <Text style={[s.titleText, { color: colors.text, flex: 1 }]}>{cleanTitle}</Text>
                <View style={[s.theme2RightChip, { backgroundColor: colors.softRed }]}>
                  <Text style={[s.theme2RightChipText, { color: isDark ? colors.softRedText : '#C81E27' }]}>{rightChipText}</Text>
                </View>
              </View>
              <Text style={[s.bodyText, { color: colors.muted }]}>{cleanDesc}</Text>
            </View>
          </View>
        </View>
      );
    }

    // ----------------------------------------------------
    // THEME 3: Digital Receipts: Issue, Return, Renewed & Reserve
    // ----------------------------------------------------
    if (isTheme3) {
      let iconName: keyof typeof Ionicons.glyphMap = 'receipt-outline';
      let stripLabel = 'Due date';
      let stripChip = data.chipText || data.dueDate || '01 Nov 2026';

      if (type === 'returned') {
        iconName = 'checkmark-circle-outline';
        stripLabel = 'Returned on';
        stripChip = data.chipText || 'No dues';
      } else if (type === 'renewed') {
        iconName = 'refresh-circle-outline';
        stripLabel = 'Due date';
        stripChip = data.chipText || data.dueDate || '02 Nov 2026';
      } else if (type === 'reserve') {
        iconName = 'bookmark-outline';
        stripLabel = 'Hold status';
        stripChip = data.chipText || 'Ready at Desk';
      }

      return (
        <View style={[s.cardOuter, { backgroundColor: colors.card, borderWidth: isDark ? 1 : 0, borderColor: colors.cardBorder }]}>
          {/* Header Row */}
          <View style={s.headerRow}>
            <View style={[s.logoCircle, { borderColor: logoBorderColor }]}>
              <Image
                source={TCEA_LOGO}
                style={s.logoImg}
                resizeMode="contain"
              />
            </View>
            <Text style={[s.appLabel, { color: headerLabelColor }]}>TCEA LIBRARY</Text>
            <Text style={[s.headerTime, { color: headerTimeColor }]}>{time}</Text>
          </View>

          {/* Content Row */}
          <View style={s.contentRow}>
            <View style={[s.iconTile, { backgroundColor: colors.mint }]}>
              <Ionicons name={categoryIcon} size={20} color={colors.mintText} />
            </View>
            <View style={s.textBlock}>
              <Text style={[s.titleText, { color: colors.text }]}>{cleanTitle}</Text>
              <Text style={[s.bodyText, { color: colors.muted }]}>{cleanDesc}</Text>
            </View>
          </View>

          {/* Dashed Receipt Strip */}
          <View style={[s.dashedReceiptStrip, { borderTopColor: colors.cardBorder }]}>
            <Text style={[s.dashedStripLabel, { color: colors.muted }]}>{stripLabel}</Text>
            <View style={[s.dashedStripChip, { backgroundColor: colors.mint }]}>
              <Text style={[s.dashedStripChipText, { color: colors.mintText }]}>{stripChip}</Text>
            </View>
          </View>
        </View>
      );
    }

    // ----------------------------------------------------
    // THEME 4: Targeted Academic & Book Alerts (Navy Gradient + Coral Chip)
    // ----------------------------------------------------
    if (isTheme4) {
      const isBook = type === 'book';
      const iconName: keyof typeof Ionicons.glyphMap = isBook
        ? 'book-outline'
        : 'document-text-outline';
      const chipLabel = data.chipText || (isBook ? 'CST Catalog' : 'CST · 5th Semester');

      return (
        <LinearGradient
          colors={['#0B2C4D', '#1B4A7A']}
          style={[s.cardOuter, s.navyCardBorder]}
        >
          {/* Header Row */}
          <View style={s.headerRow}>
            <View style={[s.logoCircle, { borderColor: logoBorderColor }]}>
              <Image
                source={TCEA_LOGO}
                style={s.logoImg}
                resizeMode="contain"
              />
            </View>
            <Text style={[s.appLabel, { color: headerLabelColor }]}>TCEA LIBRARY</Text>
            <Text style={[s.headerTime, { color: headerTimeColor }]}>{time}</Text>
          </View>

          {/* Content Row */}
          <View style={s.contentRow}>
            <View style={[s.iconTile, { backgroundColor: 'rgba(255,255,255,0.14)' }]}>
              <Ionicons name={categoryIcon} size={20} color="#FFFFFF" />
            </View>
            <View style={s.textBlock}>
              <Text style={[s.titleText, { color: '#FFFFFF' }]}>{cleanTitle}</Text>
              <Text style={[s.bodyText, { color: 'rgba(255,255,255,0.88)' }]}>{cleanDesc}</Text>
              <View style={s.theme4Chip}>
                <Text style={s.theme4ChipText}>{chipLabel}</Text>
              </View>
            </View>
          </View>
        </LinearGradient>
      );
    }

    // ----------------------------------------------------
    // THEME 5: Global Broadcast (Cream-to-Amber Gradient)
    // ----------------------------------------------------
    const broadcastLabel = data.chipText || 'Sent to all students';

    return (
      <LinearGradient
        colors={isDark ? ['#3B2608', '#4F320A'] : ['#FFF1DB', '#FFDFA8']}
        style={[s.cardOuter, isDark && { borderWidth: 1, borderColor: 'rgba(251,191,36,0.3)' }]}
      >
        {/* Header Row */}
        <View style={s.headerRow}>
          <View style={[s.logoCircle, { borderColor: logoBorderColor }]}>
            <Image
              source={TCEA_LOGO}
              style={s.logoImg}
              resizeMode="contain"
            />
          </View>
          <Text style={[s.appLabel, { color: headerLabelColor }]}>TCEA LIBRARY</Text>
          <Text style={[s.headerTime, { color: headerTimeColor }]}>{time}</Text>
        </View>

        {/* Content Row */}
        <View style={s.contentRow}>
          <View style={[s.iconTile, { backgroundColor: '#D97706' }]}>
            <Ionicons name={categoryIcon} size={20} color="#FFFFFF" />
          </View>
          <View style={s.textBlock}>
            <Text style={[s.titleText, { color: isDark ? '#FEF3C7' : '#4A2C05' }]}>{cleanTitle}</Text>
            <Text style={[s.bodyText, { color: isDark ? '#FDE68A' : '#6B4208' }]}>{cleanDesc}</Text>
            <View style={[s.theme5Chip, isDark && { backgroundColor: 'rgba(251,191,36,0.18)' }]}>
              <Ionicons name="people-outline" size={13} color={isDark ? '#FDE68A' : '#7A4A0A'} />
              <Text style={[s.theme5ChipText, isDark && { color: '#FDE68A' }]}>{broadcastLabel}</Text>
            </View>
          </View>
        </View>
      </LinearGradient>
    );
  };

  return (
    <View style={s.container}>
      {renderCardContent()}

      {/* Dismiss Button Below Card */}
      {onClose && (
        <Pressable
          onPress={onClose}
          style={({ pressed }) => [s.closeBtn, pressed && { opacity: 0.8 }]}
          accessibilityRole="button"
          accessibilityLabel="Close notification details"
        >
          <Text style={s.closeBtnText}>Close</Text>
        </Pressable>
      )}
    </View>
  );
}

const s = StyleSheet.create({
  container: {
    width: '100%',
    maxWidth: 380,
    alignItems: 'center',
  },
  cardOuter: {
    width: '100%',
    borderRadius: 24,
    paddingVertical: 18,
    paddingHorizontal: 18,
    shadowColor: '#071B31',
    shadowOpacity: 0.25,
    shadowRadius: 20,
    shadowOffset: { width: 0, height: 10 },
    elevation: 10,
    overflow: 'hidden',
  },
  whiteCard: {
    backgroundColor: '#FFFFFF',
  },
  navyCardBorder: {
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.14)',
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  logoCircle: {
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1.5,
  },
  logoImg: {
    width: 22,
    height: 22,
  },
  appLabel: {
    fontFamily: 'PlusJakartaSans_800ExtraBold',
    fontSize: 11.5,
    letterSpacing: 0.5,
    marginLeft: 8,
    flex: 1,
  },
  headerTime: {
    fontFamily: 'PlusJakartaSans_500Medium',
    fontSize: 11.5,
  },
  contentRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 12,
    marginTop: 14,
  },
  iconTile: {
    width: 44,
    height: 44,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  textBlock: {
    flex: 1,
  },
  titleText: {
    fontFamily: 'PlusJakartaSans_800ExtraBold',
    fontSize: 15.5,
    lineHeight: 21,
  },
  bodyText: {
    fontFamily: 'PlusJakartaSans_500Medium',
    fontSize: 13.5,
    lineHeight: 20,
    marginTop: 6,
  },

  // Theme 1
  theme1Chip: {
    backgroundColor: 'rgba(255,255,255,0.22)',
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 5,
    marginTop: 12,
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  theme1ChipText: {
    color: '#FFFFFF',
    fontFamily: 'PlusJakartaSans_700Bold',
    fontSize: 11.5,
  },

  // Theme 2
  theme2TitleRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
  },
  theme2RightChip: {
    backgroundColor: '#FDE7E4',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
  },
  theme2RightChipText: {
    color: '#C81E27',
    fontFamily: 'PlusJakartaSans_700Bold',
    fontSize: 12,
  },

  // Theme 3
  dashedReceiptStrip: {
    marginTop: 14,
    paddingTop: 10,
    borderTopWidth: 1.5,
    borderStyle: 'dashed',
    borderTopColor: '#DDE3F3',
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  dashedStripLabel: {
    fontSize: 12,
    fontFamily: 'PlusJakartaSans_500Medium',
    color: '#4B5563',
  },
  dashedStripChip: {
    backgroundColor: '#D9F5E8',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
  },
  dashedStripChipText: {
    color: '#0F7A4B',
    fontSize: 11.5,
    fontFamily: 'PlusJakartaSans_700Bold',
  },

  // Theme 4
  theme4Chip: {
    backgroundColor: '#E0533C',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    marginTop: 12,
    alignSelf: 'flex-start',
  },
  theme4ChipText: {
    color: '#FFFFFF',
    fontFamily: 'PlusJakartaSans_700Bold',
    fontSize: 11.5,
  },

  // Theme 5
  theme5Chip: {
    backgroundColor: 'rgba(217,119,6,0.18)',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    marginTop: 12,
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  theme5ChipText: {
    color: '#7A4A0A',
    fontFamily: 'PlusJakartaSans_700Bold',
    fontSize: 11.5,
  },

  // Dismiss Button
  closeBtn: {
    backgroundColor: 'rgba(255,255,255,0.18)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.35)',
    paddingHorizontal: 24,
    paddingVertical: 10,
    borderRadius: 999,
    marginTop: 14,
    alignSelf: 'center',
  },
  closeBtnText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontFamily: 'PlusJakartaSans_700Bold',
  },
});
