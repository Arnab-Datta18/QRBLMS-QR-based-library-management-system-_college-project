import React, { useEffect, useState, useRef } from 'react';
import { View, Text, TouchableOpacity, StyleSheet, LogBox, Image, Dimensions, StatusBar, Animated, Easing } from 'react-native';
import { NavigationContainer, DefaultTheme, DarkTheme, useNavigationContainerRef } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { Ionicons } from '@expo/vector-icons';
import * as Notifications from 'expo-notifications';
import {
  useFonts,
  PlusJakartaSans_500Medium,
  PlusJakartaSans_700Bold,
  PlusJakartaSans_800ExtraBold,
} from '@expo-google-fonts/plus-jakarta-sans';
import { JetBrainsMono_700Bold } from '@expo-google-fonts/jetbrains-mono';
import * as SplashScreen from 'expo-splash-screen';
import { SafeAreaProvider } from 'react-native-safe-area-context';

// Prevent native splash screen from hiding before fonts/assets load
SplashScreen.preventAutoHideAsync();

LogBox.ignoreLogs(['[expo-notifications]', 'expo-notifications']);

import Login from './screens/Login';
import Home from './screens/Home';
import Academics from './screens/Academics';
import Borrowed from './screens/Borrowed';
import Profile from './screens/Profile';
import NotificationsScreen from './screens/Notifications';
import OfflineScreen from './components/OfflineScreen';
import { ThemeProvider, useTheme } from './context/ThemeContext';
import { StudentProfileProvider, useStudentProfile } from './context/StudentProfileContext';
import { clearTokens, getStudentId, getSavedStudentId } from './api/auth';
import { checkInternetConnectivity } from './utils/connectivity';
import {
  setupNotificationChannelsAsync,
  registerForPushNotificationsAsync,
  unregisterPushNotificationsAsync,
} from './utils/pushNotifications';

const Stack = createNativeStackNavigator();
const Tab = createBottomTabNavigator();

// Floating Tab Bar Component
function CustomTabBar({ state, navigation }: any) {
  const [fontsLoaded] = useFonts({ PlusJakartaSans_700Bold });
  const { colors, isDark } = useTheme();

  // Only render Home, Borrowed, Academics in the floating bottom pill
  const visibleRoutes = state.routes.filter(
    (route: any) => route.name !== 'Profile' && route.name !== 'Notifications'
  );

  return (
    <View style={tabStyles.container}>
      <View
        style={[
          tabStyles.pill,
          {
            backgroundColor: colors.tabBarBg,
            shadowColor: colors.shadowColor,
            borderWidth: isDark ? 1 : 0,
            borderColor: colors.tabBarBorder,
          },
        ]}
      >
        {visibleRoutes.map((route: any) => {
          // If user is on Profile screen, isFocused is false for all 3 tabs!
          const isFocused = state.routes[state.index]?.name === route.name;
          
          const onPress = () => {
            const event = navigation.emit({
              type: 'tabPress',
              target: route.key,
              canPreventDefault: true,
            });

            if (!isFocused && !event.defaultPrevented) {
              navigation.navigate(route.name);
            }
          };

          let iconName: keyof typeof Ionicons.glyphMap = 'home-outline';
          if (route.name === 'Home') iconName = 'home-outline';
          else if (route.name === 'Borrowed') iconName = 'book-outline';
          else if (route.name === 'Academics') iconName = 'school-outline';

          return (
            <TouchableOpacity
              key={route.key}
              accessibilityRole="button"
              accessibilityState={isFocused ? { selected: true } : {}}
              onPress={onPress}
              style={[tabStyles.tabButton, isFocused && tabStyles.tabButtonFocused]}
            >
              <Ionicons 
                name={iconName} 
                size={19} 
                color={isFocused ? '#fff' : colors.tabInactiveText} 
              />
              {fontsLoaded && (
                <Text
                  style={[
                    tabStyles.tabText,
                    !isFocused && { color: colors.tabInactiveText },
                  ]}
                >
                  {route.name}
                </Text>
              )}
            </TouchableOpacity>
          );
        })}
      </View>
    </View>
  );
}

const tabStyles = StyleSheet.create({
  container: {
    position: 'absolute',
    bottom: 24,
    left: 0,
    right: 0,
    alignItems: 'center',
    backgroundColor: 'transparent',
    elevation: 0,
  },
  pill: {
    flexDirection: 'row',
    backgroundColor: '#fff',
    borderRadius: 999,
    padding: 6,
    gap: 4,
    shadowColor: '#0B2C4D',
    shadowOpacity: 0.14,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: 8 },
    elevation: 8,
  },
  tabButton: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 10,
    paddingHorizontal: 16,
    borderRadius: 999,
  },
  tabButtonFocused: {
    backgroundColor: '#C81E27',
  },
  tabText: {
    color: '#fff',
    marginLeft: 6,
    fontFamily: 'PlusJakartaSans_700Bold',
    fontSize: 13.5,
  },
  tabTextInactive: {
    color: '#0B2C4D',
  },
});

// Bottom Tabs setup
function MainTabs({ navigation }: any) {
  const { clearProfile } = useStudentProfile();

  const handleLogout = async () => {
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
    navigation.reset({
      index: 0,
      routes: [{ name: 'Login' }],
    });
  };

  return (
    <Tab.Navigator
      tabBar={props => <CustomTabBar {...props} />}
      screenOptions={{
        headerShown: false,
      }}
    >
      <Tab.Screen name="Home" component={Home} />
      <Tab.Screen name="Borrowed" component={Borrowed} />
      <Tab.Screen name="Academics" component={Academics} />
      <Tab.Screen name="Profile">
        {props => <Profile {...props} onLogout={handleLogout} />}
      </Tab.Screen>
      <Tab.Screen name="Notifications" component={NotificationsScreen} />
    </Tab.Navigator>
  );
}

// Prominent, High-Quality QRBLMS Loading Screen with Rotating Outer Ring
function LoadingScreen({ fontsLoaded }: { fontsLoaded: boolean }) {
  const { width } = Dimensions.get('window');
  const logoSize = Math.min(width * 0.65, 260);
  const { isDark, colors } = useTheme();

  const spinAnim = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    const animation = Animated.loop(
      Animated.timing(spinAnim, {
        toValue: 1,
        duration: 4000,
        easing: Easing.linear,
        useNativeDriver: true,
      })
    );
    animation.start();
    return () => {
      animation.stop();
    };
  }, [spinAnim]);

  const spin = spinAnim.interpolate({
    inputRange: [0, 1],
    outputRange: ['0deg', '360deg'],
  });

  return (
    <View style={[loadingStyles.container, { backgroundColor: isDark ? colors.surface : '#FFFFFF' }]}>
      <StatusBar barStyle={isDark ? 'light-content' : 'dark-content'} />
      <View style={[loadingStyles.logoWrapper, { width: logoSize, height: logoSize, shadowColor: colors.shadowColor }]}>
        {/* Rotating outer QR ring */}
        <Animated.Image
          source={require('./assets/splash_ring.png')}
          style={[
            loadingStyles.logoImage,
            {
              width: logoSize,
              height: logoSize,
              transform: [{ rotate: spin }],
            },
          ]}
          resizeMode="contain"
        />

        {/* Stationary central TCEA crest emblem */}
        <Image
          source={require('./assets/splash_logo.png')}
          style={[
            loadingStyles.logoImage,
            {
              width: logoSize,
              height: logoSize,
            },
          ]}
          resizeMode="contain"
        />
      </View>

      <Text style={[loadingStyles.brandTitle, { color: colors.textNavy }, fontsLoaded && { fontFamily: 'PlusJakartaSans_700Bold' }]}>
        Techno College of Engineering Agartala
      </Text>
      <Text style={[loadingStyles.brandSub, { color: colors.mutedSoft }, fontsLoaded && { fontFamily: 'PlusJakartaSans_500Medium' }]}>
        QR-Based Library Management System
      </Text>
    </View>
  );
}

const loadingStyles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#FFFFFF',
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 24,
  },
  logoWrapper: {
    justifyContent: 'center',
    alignItems: 'center',
    position: 'relative',
    shadowColor: '#0B2C4D',
    shadowOpacity: 0.12,
    shadowRadius: 18,
    shadowOffset: { width: 0, height: 8 },
    elevation: 4,
  },
  logoImage: {
    position: 'absolute',
  },
  brandTitle: {
    marginTop: 32,
    fontSize: 14.5,
    color: '#0B2C4D',
    textAlign: 'center',
    letterSpacing: 0.2,
    fontWeight: '700',
  },
  brandSub: {
    marginTop: 5,
    fontSize: 12,
    color: '#6B7280',
    textAlign: 'center',
  },
});

function AppRoot() {
  const navigationRef = useNavigationContainerRef();
  const [appReady, setAppReady] = useState(false);
  const [isConnected, setIsConnected] = useState<boolean | null>(null);
  const { isDark, colors } = useTheme();

  const [fontsLoaded] = useFonts({
    PlusJakartaSans_500Medium,
    PlusJakartaSans_700Bold,
    PlusJakartaSans_800ExtraBold,
    JetBrainsMono_700Bold,
  });

  // Deep linking helper for push notifications
  const handleNotificationResponse = (response: Notifications.NotificationResponse) => {
    try {
      const data = response?.notification?.request?.content?.data as any;
      const targetScreen = data?.screen || data?.route;
      if (!targetScreen) return;

      const validTabs = ['Home', 'Borrowed', 'Academics', 'Profile', 'Notifications'];
      if (validTabs.includes(targetScreen)) {
        if (navigationRef.isReady()) {
          (navigationRef as any).navigate('MainTabs', { screen: targetScreen });
        } else {
          setTimeout(() => {
            if (navigationRef.isReady()) {
              (navigationRef as any).navigate('MainTabs', { screen: targetScreen });
            }
          }, 600);
        }
      }
    } catch (err) {
      console.warn('Error handling notification response navigation:', err);
    }
  };

  // Push notification channels & response listener setup
  useEffect(() => {
    // 1. Configure high-priority Android notification channels
    setupNotificationChannelsAsync().catch(err => {
      console.warn('Notification channel setup error:', err);
    });

    // 2. Handle cold-start launch from killed state
    Notifications.getLastNotificationResponseAsync().then(response => {
      if (response) {
        handleNotificationResponse(response);
      }
    });

    // 3. Handle foreground / background taps on received notifications
    const responseSubscription = Notifications.addNotificationResponseReceivedListener(response => {
      handleNotificationResponse(response);
    });

    return () => {
      responseSubscription.remove();
    };
  }, []);

  // Re-sync push token once internet connectivity is confirmed (without clearing saved tokens offline)
  useEffect(() => {
    if (isConnected !== true) return;

    const resolveSavedStudentId = async () => {
      const id = await getStudentId();
      if (id) return id;
      return await getSavedStudentId();
    };

    resolveSavedStudentId().then(studentId => {
      if (studentId) {
        registerForPushNotificationsAsync(studentId).catch(err => {
          console.warn('Push notification re-sync error:', err);
        });
      }
    });
  }, [isConnected]);

  useEffect(() => {
    let isMounted = true;
    async function prepare() {
      if (fontsLoaded) {
        try {
          await SplashScreen.hideAsync().catch(() => {});
        } catch (e) {
          console.warn('Error hiding native splash:', e);
        }
        const [, reachable] = await Promise.all([
          new Promise(resolve => setTimeout(resolve, 2000)),
          checkInternetConnectivity(1800),
        ]);
        if (isMounted) {
          setIsConnected(reachable);
          setAppReady(true);
        }
      }
    }
    prepare();
    return () => {
      isMounted = false;
    };
  }, [fontsLoaded]);

  if (!fontsLoaded || !appReady) {
    return <LoadingScreen fontsLoaded={fontsLoaded} />;
  }

  const navTheme = isDark
    ? {
        ...DarkTheme,
        colors: {
          ...DarkTheme.colors,
          background: colors.surface,
          card: colors.card,
          text: colors.text,
          border: colors.cardBorder,
        },
      }
    : {
        ...DefaultTheme,
        colors: {
          ...DefaultTheme.colors,
          background: colors.surface,
        },
      };

  return (
    <SafeAreaProvider>
      {isConnected === false ? (
        <OfflineScreen
          fontsLoaded={fontsLoaded}
          onConnected={() => setIsConnected(true)}
        />
      ) : (
        <NavigationContainer ref={navigationRef} theme={navTheme}>
          <Stack.Navigator initialRouteName="Login">
            {/* Login Screen (No Header) */}
            <Stack.Screen
              name="Login"
              component={Login}
              options={{ headerShown: false }}
            />

            {/* Main App (Header now handled internally per screen) */}
            <Stack.Screen
              name="MainTabs"
              component={MainTabs}
              options={{ headerShown: false }}
            />
          </Stack.Navigator>
        </NavigationContainer>
      )}
    </SafeAreaProvider>
  );
}

export default function App() {
  return (
    <ThemeProvider>
      <StudentProfileProvider>
        <AppRoot />
      </StudentProfileProvider>
    </ThemeProvider>
  );
}
