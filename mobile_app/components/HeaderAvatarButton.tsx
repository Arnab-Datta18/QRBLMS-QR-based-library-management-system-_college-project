import React, { useEffect, useState } from 'react';
import { Image, Pressable, StyleSheet } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import { useStudentProfile } from '../context/StudentProfileContext';

interface HeaderAvatarButtonProps {
  onPress?: () => void;
  active?: boolean;
  overrideUri?: string | null;
}

/**
 * Shared top-right circular header avatar rendered across all primary screens.
 * Displays the student's synced profile photo with graceful fallback to the generic icon.
 */
export default function HeaderAvatarButton({
  onPress,
  active = false,
  overrideUri,
}: HeaderAvatarButtonProps) {
  const { avatarUri } = useStudentProfile();
  const resolvedUri = overrideUri !== undefined ? overrideUri : avatarUri;
  const [imageError, setImageError] = useState(false);

  useEffect(() => {
    setImageError(false);
  }, [resolvedUri]);

  const showPhoto = Boolean(resolvedUri && !imageError);

  const content = showPhoto ? (
    <Image
      source={{ uri: resolvedUri as string }}
      style={styles.avatarImage}
      resizeMode="cover"
      onError={() => setImageError(true)}
    />
  ) : (
    <LinearGradient colors={['#E0533C', '#C81E27']} style={styles.fallbackGradient}>
      <Ionicons name="person-outline" size={19} color="#FFFFFF" />
    </LinearGradient>
  );

  if (!onPress) {
    return (
      <LinearGradient
        colors={active ? ['#FFFFFF', 'rgba(255,255,255,0.65)'] : ['rgba(255,255,255,0.45)', 'rgba(255,255,255,0.18)']}
        style={[styles.ring, active && styles.ringActive]}
      >
        {content}
      </LinearGradient>
    );
  }

  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [
        styles.ring,
        active && styles.ringActive,
        pressed && { transform: [{ scale: 0.94 }] },
      ]}
      accessibilityRole="button"
      accessibilityLabel="Go to Profile"
    >
      {content}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  ring: {
    width: 42,
    height: 42,
    borderRadius: 21,
    borderWidth: 1.75,
    borderColor: 'rgba(255,255,255,0.55)',
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(255,255,255,0.12)',
  },
  ringActive: {
    borderWidth: 2,
    borderColor: '#FFFFFF',
  },
  avatarImage: {
    width: '100%',
    height: '100%',
    borderRadius: 21,
  },
  fallbackGradient: {
    width: '100%',
    height: '100%',
    alignItems: 'center',
    justifyContent: 'center',
  },
});
