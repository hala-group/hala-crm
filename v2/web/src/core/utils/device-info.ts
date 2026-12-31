export interface DeviceInfo {
  device_id: string;
  device_name: string;
  browser: string;
  os: string;
}

const STORAGE_KEY = 'hala_device_uuid';

export function getOrCreateDeviceId(): string {
  try {
    let deviceId = localStorage.getItem(STORAGE_KEY);
    if (!deviceId || deviceId.trim().length === 0) {
      if (typeof crypto !== 'undefined' && crypto.randomUUID) {
        deviceId = crypto.randomUUID();
      } else {
        deviceId = 'dev_' + Date.now().toString(36) + '_' + Math.random().toString(36).substring(2, 10);
      }
      localStorage.setItem(STORAGE_KEY, deviceId);
    }
    return deviceId;
  } catch {
    return 'fallback_device_' + Date.now();
  }
}

export function getDeviceDetails(): DeviceInfo {
  const device_id = getOrCreateDeviceId();
  let browser = 'متصفح غير معروف';
  let os = 'نظام غير معروف';

  if (typeof navigator !== 'undefined') {
    const ua = navigator.userAgent || '';

    if (/Windows NT 10.0/i.test(ua)) os = 'Windows 10/11';
    else if (/Windows NT 6.3/i.test(ua)) os = 'Windows 8.1';
    else if (/Windows NT 6.1/i.test(ua)) os = 'Windows 7';
    else if (/Macintosh|Mac OS X/i.test(ua)) os = 'macOS';
    else if (/Android/i.test(ua)) os = 'Android';
    else if (/iPhone|iPad|iPod/i.test(ua)) os = 'iOS';
    else if (/Linux/i.test(ua)) os = 'Linux';

    if (/Edg\//i.test(ua)) browser = 'Microsoft Edge';
    else if (/Chrome\//i.test(ua)) browser = 'Google Chrome';
    else if (/Safari\//i.test(ua) && !/Chrome\//i.test(ua)) browser = 'Apple Safari';
    else if (/Firefox\//i.test(ua)) browser = 'Mozilla Firefox';
    else if (/Opera|OPR\//i.test(ua)) browser = 'Opera';
  }

  return {
    device_id,
    device_name: `${browser} على ${os}`,
    browser,
    os,
  };
}

/**
 * Formats verbose device string (e.g. "Microsoft Edge على Windows 10/11") into short form ("Edge · Windows").
 */
export function formatShortDeviceName(rawName: string | null | undefined): string {
  if (!rawName) return 'غير معروف';
  const s = rawName.trim();

  let browser = '';
  if (/edge|edg/i.test(s)) browser = 'Edge';
  else if (/chrome/i.test(s)) browser = 'Chrome';
  else if (/safari/i.test(s)) browser = 'Safari';
  else if (/firefox/i.test(s)) browser = 'Firefox';
  else if (/opera|opr/i.test(s)) browser = 'Opera';

  let os = '';
  if (/windows/i.test(s)) os = 'Windows';
  else if (/mac\s?os|macintosh/i.test(s)) os = 'macOS';
  else if (/android/i.test(s)) os = 'Android';
  else if (/iphone|ipad|ios/i.test(s)) os = 'iOS';
  else if (/linux/i.test(s)) os = 'Linux';

  if (browser && os) return `${browser} · ${os}`;
  if (browser || os) return browser || os;
  return s;
}
