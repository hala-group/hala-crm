import { ChangeDetectionStrategy, Component, input } from '@angular/core';

export type NavigationIcon = 'inbox' | 'users' | 'accounts' | 'calls' | 'followups' | 'companies' | 'individuals' | 'reports' | 'email' | 'home' | 'roles' | 'audit' | 'settings';

const paths: Record<NavigationIcon, string> = {
  inbox: 'M21 11.5a8.5 8.5 0 0 1-8.5 8.5H4l2.1-4.2A8.5 8.5 0 1 1 21 11.5Z',
  users: 'M16 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2m6-10a4 4 0 1 0 0-8 4 4 0 0 0 0 8Zm10 10v-2a4 4 0 0 0-3-3.9M16 3.1a4 4 0 0 1 0 7.8',
  accounts: 'M7 3h10a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Zm3 15h4',
  calls: 'M22 16.9v2.3a2 2 0 0 1-2.2 2 19 19 0 0 1-8.3-3 19 19 0 0 1-5.8-5.8 19 19 0 0 1-3-8.3A2 2 0 0 1 4.7 2h2.4a2 2 0 0 1 2 1.7l.4 2.7a2 2 0 0 1-.6 1.7L7.7 9.4a15 15 0 0 0 6.9 6.9l1.3-1.2a2 2 0 0 1 1.7-.6l2.7.4a2 2 0 0 1 1.7 2Z',
  followups: 'M8 3v4m8-4v4M4 10h16M5 5h14a1 1 0 0 1 1 1v14H4V6a1 1 0 0 1 1-1Zm4 10 2 2 4-4',
  companies: 'M4 21V5l9-2v18M13 9h7v12M2 21h20M7 8h2m-2 4h2m-2 4h2m9-3h-2m2 4h-2',
  individuals: 'M19 21v-2a5 5 0 0 0-5-5h-4a5 5 0 0 0-5 5v2M12 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8Z',
  reports: 'M4 20h16M7 16v-5m5 5V5m5 11V8',
  email: 'M3 5h18v14H3Zm0 1 9 7 9-7',
  home: 'M3 11.5 12 4l9 7.5M5 10v10h5v-6h4v6h5V10',
  roles: 'M5 11h14v10H5Zm3 0V7a4 4 0 0 1 8 0v4m-4 4v2',
  audit: 'M6 4h12v17H6Zm3-2h6v3H9Zm0 8h6m-6 4h6m-6 4h4',
  settings: 'M4 7h9m4 0h3M4 17h3m4 0h9M15 4.5v5M9 14.5v5'
};

@Component({
  selector: 'hala-navigation-icon',
  template: `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path [attr.d]="path()" /></svg>`,
  styles: [':host { display: inline-flex; flex: 0 0 auto; }'],
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class NavigationIconComponent {
  readonly name = input.required<NavigationIcon>();
  path(): string { return paths[this.name()]; }
}
