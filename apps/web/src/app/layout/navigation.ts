import { type AccountView } from '@hala/shared';

export type NavigationSection = 'conversations' | 'follow-ups' | 'companies' | 'individuals' | 'reports' | 'settings';

const sections: Record<string, NavigationSection> = {
  inbox: 'conversations', calls: 'conversations', 'follow-ups': 'follow-ups', companies: 'companies', individuals: 'individuals', reports: 'reports',
  settings: 'settings', accounts: 'settings', users: 'settings', roles: 'settings', emails: 'settings', audit: 'settings'
};

/** The main menu entry a page belongs to, or null for pages outside the menu such as the profile. */
export function navigationSection(url: string): NavigationSection | null {
  const page = url.split(/[?#]/)[0]?.split('/')[1] ?? '';
  return sections[page] ?? null;
}

/** True when a number that should be working is not; numbers switched off on purpose do not count. */
export function numberNeedsAttention(account: Pick<AccountView, 'status' | 'desiredState' | 'isDisabled' | 'cleanup'>): boolean {
  if (account.isDisabled || account.cleanup) return false;
  return account.status === 'logged_out' || account.status === 'error' ||
    (account.status === 'disconnected' && account.desiredState === 'connected');
}
