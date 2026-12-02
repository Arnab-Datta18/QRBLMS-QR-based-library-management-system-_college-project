import * as SecureStore from 'expo-secure-store';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { login, getFullImageUrl } from './client';

const REFRESH_TOKEN_KEY = 'qrblms_refresh_token';
const STUDENT_ID_KEY = 'qrblms_student_id';
const SAVED_BIOMETRIC_ID_KEY = 'qrblms_biometric_student_id';
const STUDENT_PROFILE_STORAGE_KEY = '@qrblms_student_profile';

export interface StudentProfileSession {
  id?: string;
  student_id?: string;
  name?: string;
  student_name?: string;
  course?: string;
  department?: string;
  semester?: string | number;
  email?: string;
  phone?: string;
  avatar_url?: string | null;
  profile_pic_url?: string | null;
  profile_pic?: string | null;
}

export const resolveProfileAvatarUri = (profile?: Partial<StudentProfileSession> | null): string | null => {
  if (!profile) return null;
  const raw = profile.avatar_url || profile.profile_pic_url || profile.profile_pic;
  return getFullImageUrl(raw);
};

export const storeStudentProfile = async (
  partial: Partial<StudentProfileSession>
): Promise<StudentProfileSession> => {
  const existing = await getStoredStudentProfile();
  const merged: StudentProfileSession = {
    ...(existing || {}),
    ...partial,
  };
  const hasExplicitAvatarField =
    Object.prototype.hasOwnProperty.call(partial, 'avatar_url') ||
    Object.prototype.hasOwnProperty.call(partial, 'profile_pic_url') ||
    Object.prototype.hasOwnProperty.call(partial, 'profile_pic');

  if (hasExplicitAvatarField) {
    const resolved = resolveProfileAvatarUri(partial);
    merged.avatar_url = resolved;
    merged.profile_pic_url = resolved;
    merged.profile_pic = resolved;
  }

  try {
    await AsyncStorage.setItem(STUDENT_PROFILE_STORAGE_KEY, JSON.stringify(merged));
  } catch (e) {
    console.warn('[Auth] Failed to persist student profile:', e);
  }
  return merged;
};

export const getStoredStudentProfile = async (): Promise<StudentProfileSession | null> => {
  try {
    const raw = await AsyncStorage.getItem(STUDENT_PROFILE_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch (e) {
    console.warn('[Auth] Failed to read student profile:', e);
    return null;
  }
};

export const clearStoredStudentProfile = async (): Promise<void> => {
  try {
    await AsyncStorage.removeItem(STUDENT_PROFILE_STORAGE_KEY);
  } catch (e) {}
};

export const storeAuthData = async (token: string, studentId: string) => {
  await SecureStore.setItemAsync(REFRESH_TOKEN_KEY, token);
  await SecureStore.setItemAsync(STUDENT_ID_KEY, studentId);
  await SecureStore.setItemAsync(SAVED_BIOMETRIC_ID_KEY, studentId);
};

export const getRefreshToken = async () => {
  return await SecureStore.getItemAsync(REFRESH_TOKEN_KEY);
};

export const getStudentId = async () => {
  return await SecureStore.getItemAsync(STUDENT_ID_KEY);
};

export const getSavedStudentId = async () => {
  return await SecureStore.getItemAsync(SAVED_BIOMETRIC_ID_KEY);
};

export const clearTokens = async () => {
  try {
    await SecureStore.deleteItemAsync(REFRESH_TOKEN_KEY);
  } catch (e) {}
  try {
    await SecureStore.deleteItemAsync(STUDENT_ID_KEY);
  } catch (e) {}
  try {
    await SecureStore.deleteItemAsync(SAVED_BIOMETRIC_ID_KEY);
  } catch (e) {}
  await clearStoredStudentProfile();
};

export const loginWithCredentials = async (student_id: string, password: string) => {
  const data = await login(student_id, password);
  
  if (data.refresh_token && data.student?.id) {
    await storeAuthData(data.refresh_token, data.student.id);
  }
  if (data.student) {
    await storeStudentProfile(data.student);
  }
  return data;
};

