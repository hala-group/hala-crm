export const PERMISSIONS = [
  'users:read', 'users:create', 'users:update', 'users:delete',
  'roles:read', 'roles:manage',
  'accounts:read', 'accounts:create', 'accounts:connect', 'accounts:update', 'accounts:delete', 'accounts:members', 'accounts:access_all',
  'conversations:read', 'conversations:read_all', 'conversations:assign', 'conversations:archive',
  'messages:send', 'messages:send_media', 'messages:edit', 'messages:delete',
  'contacts:read', 'contacts:update', 'contacts:delete', 'contacts:export', 'contacts:assign_owner',
  'calls:read', 'calls:claim', 'calls:review',
  'followups:read', 'followups:read_all', 'followups:manage', 'followups:manage_all', 'followups:assign',
  'companies:read', 'companies:read_all', 'companies:import', 'companies:assign', 'companies:update', 'companies:delete',
  'individuals:read', 'individuals:read_all', 'individuals:import', 'individuals:assign', 'individuals:update', 'individuals:delete',
  'emails:read', 'emails:send', 'emails:manage', 'emails:review',
  'reports:read', 'reports:export', 'reports:manage_settings',
  'audit:read', 'settings:manage'
] as const;

export type Permission = (typeof PERMISSIONS)[number];
export type SystemRoleKey = 'owner' | 'admin' | 'supervisor' | 'agent' | 'viewer';

export const SYSTEM_ROLES: Record<SystemRoleKey, readonly Permission[]> = {
  owner: PERMISSIONS,
  admin: PERMISSIONS,
  supervisor: [
    'users:read', 'accounts:read', 'conversations:read_all', 'conversations:assign',
    'conversations:archive', 'messages:send', 'messages:send_media', 'messages:edit',
    'messages:delete', 'contacts:read', 'contacts:update', 'contacts:delete',
    'contacts:export', 'contacts:assign_owner', 'calls:read', 'calls:claim', 'calls:review',
    'followups:read', 'followups:read_all', 'followups:manage', 'followups:manage_all', 'followups:assign',
    'companies:read_all', 'companies:import', 'companies:assign', 'companies:update',
    'individuals:read_all', 'individuals:import', 'individuals:assign', 'individuals:update',
    'emails:read', 'emails:send', 'emails:review',
    'reports:read', 'reports:export'
  ],
  agent: [
    'accounts:read',
    'conversations:read', 'conversations:read_all', 'conversations:archive', 'messages:send',
    'messages:send_media', 'contacts:read', 'contacts:update', 'calls:read', 'calls:claim',
    'followups:read', 'followups:manage', 'companies:read', 'individuals:read', 'emails:read', 'emails:send'
  ],
  viewer: ['conversations:read_all', 'contacts:read', 'calls:read', 'followups:read']
};

export const SYSTEM_ROLE_KEYS = Object.keys(SYSTEM_ROLES) as SystemRoleKey[];

export function isPermission(value: string): value is Permission {
  return (PERMISSIONS as readonly string[]).includes(value);
}
