import { apiRequest } from './client';

export interface LoginRequest {
  email: string;
  password: string;
  device_id?: string;
  device_name?: string;
  browser?: string;
  os?: string;
}

export interface AuthUser {
  id: string;
  name: string;
  email: string;
  role: string;
  tenant_id: string;
}

export interface LoginResponse {
  status?: 'approved' | 'pending' | 'rejected';
  access_token?: string;
  user?: AuthUser;
  message?: string;
  device_id?: string;
}

/** The role as it is now; the one from the sign-in may be out of date. */
export async function getCurrentRole(): Promise<string> {
  return (await apiRequest<{ role: string }>('/auth/me')).role;
}

export function loginRequest(credentials: LoginRequest): Promise<LoginResponse> {
  return apiRequest<LoginResponse>('/auth/login', {
    method: 'POST',
    body: JSON.stringify(credentials),
    skipAuth: true,
  });
}
