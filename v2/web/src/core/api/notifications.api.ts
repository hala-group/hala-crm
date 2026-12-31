import { apiRequest } from './client';
import {
  mapRawNotification,
  type NotificationItem,
} from '../utils/notifications';

export type { NotificationItem, NotificationCategory } from '../utils/notifications';

export async function getMyNotifications(): Promise<NotificationItem[]> {
  const res = await apiRequest<unknown>('/notifications/my-notifications', {
    method: 'GET',
  });
  const list = Array.isArray(res)
    ? res
    : Array.isArray((res as { data?: unknown[] })?.data)
      ? (res as { data: unknown[] }).data
      : [];
  return list.map((n) => mapRawNotification(n as Record<string, unknown>));
}

export async function markNotificationRead(id: string): Promise<void> {
  await apiRequest(`/notifications/${id}/read`, {
    method: 'PATCH',
    body: JSON.stringify({}),
  });
}

export async function markAllNotificationsRead(userId: string): Promise<void> {
  await apiRequest('/notifications/read-all', {
    method: 'PATCH',
    body: JSON.stringify({ user_id: userId }),
  });
}

export async function registerDeviceToken(
  token: string,
  platform: string = 'web',
): Promise<void> {
  await apiRequest('/notifications/device-token', {
    method: 'POST',
    body: JSON.stringify({ token, platform }),
  });
}

export async function removeDeviceToken(token: string): Promise<void> {
  await apiRequest('/notifications/device-token', {
    method: 'DELETE',
    body: JSON.stringify({ token }),
  });
}
