import axios from 'axios';

export const BACKEND_URL = 'https://qrblms.pythonanywhere.com'.replace(/\/+$/, '');
export const baseURL = `${BACKEND_URL}/api`;

const apiClient = axios.create({
  baseURL,
  headers: {
    'Content-Type': 'application/json',
  },
});

export const login = async (student_id: string, password: string) => {
  const response = await apiClient.post('/login', { student_id, password });
  return response.data;
};

export const getDashboard = async (student_id: string) => {
  const response = await apiClient.get(`/student/dashboard/${student_id}`);
  return response.data;
};

export const getCatalog = async (student_id: string) => {
  const response = await apiClient.get(`/books/catalog/${student_id}`);
  return response.data;
};

export const getPyqs = async (student_id: string) => {
  const response = await apiClient.get(`/pyq/${student_id}`);
  return response.data;
};

export const getNotifications = async (student_id: string) => {
  const response = await apiClient.get(`/student/notifications/${student_id}`);
  return response.data;
};

export const markNotificationRead = async (student_id: string, notification_id: string | number) => {
  const response = await apiClient.post('/student/notifications/mark-read', {
    student_id,
    notification_id,
  });
  return response.data;
};

export const markAllNotificationsRead = async (student_id: string) => {
  const response = await apiClient.post('/student/notifications/mark-all-read', {
    student_id,
  });
  return response.data;
};

export const getHistory = async (student_id: string) => {
  const response = await apiClient.get(`/student/history/${student_id}`);
  return response.data;
};


export const changePassword = async (student_id: string, current_password: string, new_password: string) => {
  const response = await apiClient.post('/change-password', {
    student_id,
    current_password,
    new_password,
  });
  return response.data;
};

export const getFullImageUrl = (path?: string | null) => {
  if (!path) return null;
  const trimmed = String(path).trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('http://') || trimmed.startsWith('https://') || trimmed.startsWith('file://')) {
    return trimmed;
  }
  const serverRoot = baseURL.replace('/api', '').replace(/\/+$/, '');
  const cleanPath = trimmed.replace(/^\/+/, '');
  if (!cleanPath.includes('/')) {
    return `${serverRoot}/static/uploads/${cleanPath}`;
  }
  return `${serverRoot}/${cleanPath}`;
};

export interface UpdateStudentProfilePayload {
  email?: string;
  phone?: string;
}

export const updateStudentProfile = async (
  student_id: string,
  payload: UpdateStudentProfilePayload
) => {
  const response = await apiClient.put(`/student/profile/${encodeURIComponent(student_id.trim())}`, payload);
  return response.data;
};

export const uploadAvatar = async (
  studentId: string,
  imageUri: string,
  mimeType?: string,
  fileName?: string
) => {
  const formData = new FormData();
  const ext = imageUri.split('.').pop()?.toLowerCase() || 'jpg';
  const cleanName = fileName || `avatar_${studentId}.${ext}`;
  const resolvedType =
    mimeType ||
    (ext === 'png' ? 'image/png' : ext === 'webp' ? 'image/webp' : 'image/jpeg');

  formData.append('student_id', studentId);
  formData.append('avatar', {
    uri: imageUri,
    name: cleanName,
    type: resolvedType,
  } as any);

  const response = await apiClient.post('/student/upload-avatar', formData, {
    headers: {
      'Content-Type': 'multipart/form-data',
    },
  });
  return response.data;
};

export const requestBookRenewal = async (
  studentId: string,
  loanId: number | string,
  requestedDays: number
) => {
  const response = await apiClient.post('/student/renew-loan', {
    student_id: studentId,
    loan_id: loanId,
    requested_days: requestedDays,
  });
  return response.data;
};

export const registerDeviceToken = async (
  student_id: string,
  token: string,
  platform: string = 'android'
) => {
  const response = await apiClient.post('/register-device', {
    student_id,
    token,
    platform,
  });
  return response.data;
};

export const unregisterDeviceToken = async (token: string, student_id?: string) => {
  const response = await apiClient.post('/unregister-device', {
    token,
    student_id,
  });
  return response.data;
};

export const sendTestPush = async (student_id: string) => {
  const response = await apiClient.post('/notifications/test-push', {
    student_id,
  });
  return response.data;
};

export default apiClient;