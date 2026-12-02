import React, { useEffect, useRef } from 'react';
import { Animated, Pressable, StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';

interface DarkModeSwitchProps {
  value: boolean;
  onToggle: () => void;
  disabled?: boolean;
}

const TRACK_WIDTH = 78;
const TRACK_HEIGHT = 34;
const PADDING = 3;
const THUMB_SIZE = 28;
const MAX_TRANSLATE = TRACK_WIDTH - PADDING * 2 - THUMB_SIZE;

/**
 * Custom animated sliding pill switch for Dark Mode:
 * - Light Mode (OFF): crisp white pill with "OFF" in TCEA red (#E2261D) on the right side.
 * - Dark Mode (ON): smooth slide to the right with active "ON" label on the left side.
 */
export default function DarkModeSwitch({ value, onToggle, disabled }: DarkModeSwitchProps) {
  const anim = useRef(new Animated.Value(value ? 1 : 0)).current;

  useEffect(() => {
    Animated.spring(anim, {
      toValue: value ? 1 : 0,
      speed: 18,
      bounciness: 5,
      useNativeDriver: false,
    }).start();
  }, [anim, value]);

  const thumbTranslateX = anim.interpolate({
    inputRange: [0, 1],
    outputRange: [0, MAX_TRANSLATE],
  });

  const trackBackgroundColor = anim.interpolate({
    inputRange: [0, 1],
    outputRange: ['#FFFFFF', '#E2261D'],
  });

  const trackBorderColor = anim.interpolate({
    inputRange: [0, 1],
    outputRange: ['#E2E8F0', '#E2261D'],
  });

  const offOpacity = anim.interpolate({
    inputRange: [0, 0.45, 1],
    outputRange: [1, 0, 0],
  });

  const onOpacity = anim.interpolate({
    inputRange: [0, 0.55, 1],
    outputRange: [0, 0, 1],
  });

  return (
    <Pressable
      onPress={onToggle}
      disabled={disabled}
      hitSlop={8}
      accessibilityRole="switch"
      accessibilityLabel="Dark Mode"
      accessibilityState={{ checked: value }}
      style={({ pressed }) => [pressed && { opacity: 0.88 }]}
    >
      <Animated.View
        style={[
          styles.track,
          {
            backgroundColor: trackBackgroundColor,
            borderColor: trackBorderColor,
          },
        ]}
      >
        <Animated.Text style={[styles.labelLeft, { opacity: onOpacity }]}>
          ON
        </Animated.Text>
        <Animated.Text style={[styles.labelRight, { opacity: offOpacity }]}>
          OFF
        </Animated.Text>

        <Animated.View
          style={[
            styles.thumb,
            {
              transform: [{ translateX: thumbTranslateX }],
            },
          ]}
        >
          <View style={styles.thumbInner}>
            <Ionicons
              name={value ? 'moon-outline' : 'sunny-outline'}
              size={14}
              color={value ? '#0B2C4D' : '#E2261D'}
            />
          </View>
        </Animated.View>
      </Animated.View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  track: {
    width: TRACK_WIDTH,
    height: TRACK_HEIGHT,
    borderRadius: TRACK_HEIGHT / 2,
    borderWidth: 1.5,
    padding: PADDING,
    justifyContent: 'center',
    position: 'relative',
    shadowColor: '#0B2C4D',
    shadowOpacity: 0.1,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 2 },
    elevation: 2,
  },
  labelRight: {
    position: 'absolute',
    right: 11,
    fontSize: 11.5,
    fontFamily: 'PlusJakartaSans_800ExtraBold',
    color: '#E2261D',
    letterSpacing: 0.6,
  },
  labelLeft: {
    position: 'absolute',
    left: 13,
    fontSize: 11.5,
    fontFamily: 'PlusJakartaSans_800ExtraBold',
    color: '#FFFFFF',
    letterSpacing: 0.6,
  },
  thumb: {
    width: THUMB_SIZE,
    height: THUMB_SIZE,
    borderRadius: THUMB_SIZE / 2,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: 'rgba(11, 44, 77, 0.12)',
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#071B31',
    shadowOpacity: 0.18,
    shadowRadius: 4,
    shadowOffset: { width: 0, height: 2 },
    elevation: 3,
  },
  thumbInner: {
    alignItems: 'center',
    justifyContent: 'center',
  },
});
