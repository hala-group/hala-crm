import { Routes } from '@angular/router';
import { authGuard } from './core/auth.guard';
import { accountManagementGuard, emailPageGuard, permissionGuard, settingsGuard } from './core/permission.guard';

export const routes: Routes = [
  { path: 'login', loadComponent: () => import('./features/auth/login.component').then(m => m.LoginComponent) },
  { path: 'accept-invite', loadComponent: () => import('./features/auth/accept-invite.component').then(m => m.AcceptInviteComponent) },
  {
    path: '', canActivate: [authGuard], loadComponent: () => import('./layout/home.component').then(m => m.HomeComponent),
    children: [
      { path: '', pathMatch: 'full', redirectTo: 'inbox' },
      { path: 'dashboard', loadComponent: () => import('./features/home/home-dashboard.component').then(m => m.HomeDashboardComponent) },
      { path: 'access-denied', loadComponent: () => import('./features/access/access-denied.component').then(m => m.AccessDeniedComponent) },
      { path: 'inbox', canActivate: [permissionGuard('conversations:read')], loadComponent: () => import('./features/inbox/inbox.component').then(m => m.InboxComponent) },
      { path: 'inbox/:conversationId', canActivate: [permissionGuard('conversations:read')], loadComponent: () => import('./features/inbox/inbox.component').then(m => m.InboxComponent) },
      { path: 'calls', canActivate: [permissionGuard('calls:read')], loadComponent: () => import('./features/calls/calls.component').then(m => m.CallsComponent) },
      { path: 'follow-ups', canActivate: [permissionGuard('followups:read', 'follow-ups')], loadComponent: () => import('./features/follow-ups/follow-ups.component').then(m => m.FollowUpsComponent) },
      { path: 'companies', canActivate: [permissionGuard('companies:read', 'companies-import')], loadComponent: () => import('./features/companies/companies.component').then(m => m.CompaniesComponent) },
      { path: 'individuals', canActivate: [permissionGuard('individuals:read', 'individuals-import')], loadComponent: () => import('./features/individuals/individuals.component').then(m => m.IndividualsComponent) },
      { path: 'reports', canActivate: [permissionGuard('reports:read', 'reports')], loadComponent: () => import('./features/reports/reports.component').then(m => m.ReportsComponent) },
      { path: 'settings', canActivate: [settingsGuard], loadComponent: () => import('./features/settings/settings.component').then(m => m.SettingsComponent) },
      {
        path: '', loadComponent: () => import('./layout/settings-layout.component').then(m => m.SettingsLayoutComponent),
        children: [
          { path: 'emails', canActivate: [emailPageGuard], loadComponent: () => import('./features/emails/emails.component').then(m => m.EmailsComponent) },
          { path: 'accounts', canActivate: [accountManagementGuard], loadComponent: () => import('./features/accounts/accounts.component').then(m => m.AccountsComponent) },
          { path: 'users', canActivate: [permissionGuard('users:read')], loadComponent: () => import('./features/users/users.component').then(m => m.UsersComponent) },
          { path: 'roles', canActivate: [permissionGuard('roles:read')], loadComponent: () => import('./features/roles/roles.component').then(m => m.RolesComponent) },
          { path: 'audit', canActivate: [permissionGuard('audit:read')], loadComponent: () => import('./features/audit/audit.component').then(m => m.AuditComponent) }
        ]
      },
      { path: 'profile', loadComponent: () => import('./features/profile/profile.component').then(m => m.ProfileComponent) }
    ]
  },
  { path: '**', redirectTo: '' }
];
