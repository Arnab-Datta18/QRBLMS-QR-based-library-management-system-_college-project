import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import {
  clearStoredStudentProfile,
  getStoredStudentProfile,
  resolveProfileAvatarUri,
  storeStudentProfile,
  StudentProfileSession,
} from '../api/auth';

interface StudentProfileContextValue {
  profile: StudentProfileSession | null;
  avatarUri: string | null;
  syncFromPayload: (payload: Partial<StudentProfileSession>) => Promise<StudentProfileSession>;
  clearProfile: () => Promise<void>;
  refreshStoredProfile: () => Promise<void>;
}

const StudentProfileContext = createContext<StudentProfileContextValue>({
  profile: null,
  avatarUri: null,
  syncFromPayload: async (payload) => payload,
  clearProfile: async () => {},
  refreshStoredProfile: async () => {},
});

export function StudentProfileProvider({ children }: { children: React.ReactNode }) {
  const [profile, setProfile] = useState<StudentProfileSession | null>(null);

  const refreshStoredProfile = useCallback(async () => {
    const stored = await getStoredStudentProfile();
    setProfile(stored);
  }, []);

  useEffect(() => {
    refreshStoredProfile();
  }, [refreshStoredProfile]);

  const syncFromPayload = useCallback(async (payload: Partial<StudentProfileSession>) => {
    const updated = await storeStudentProfile(payload);
    setProfile(updated);
    return updated;
  }, []);

  const clearProfile = useCallback(async () => {
    await clearStoredStudentProfile();
    setProfile(null);
  }, []);

  const avatarUri = useMemo(() => resolveProfileAvatarUri(profile), [profile]);

  const value = useMemo<StudentProfileContextValue>(
    () => ({
      profile,
      avatarUri,
      syncFromPayload,
      clearProfile,
      refreshStoredProfile,
    }),
    [avatarUri, clearProfile, profile, refreshStoredProfile, syncFromPayload],
  );

  return (
    <StudentProfileContext.Provider value={value}>
      {children}
    </StudentProfileContext.Provider>
  );
}

export function useStudentProfile() {
  return useContext(StudentProfileContext);
}
