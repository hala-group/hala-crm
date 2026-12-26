import { ChangeDetectionStrategy, Component, ElementRef, computed, inject, signal, viewChild } from '@angular/core';
import { NgOptimizedImage, NgTemplateOutlet } from '@angular/common';
import { Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { AuthStore } from '../core/auth.store';
import { PermissionsStore } from '../core/permissions.store';
import { CallAlertsStore } from '../core/call-alerts.store';
import { RealtimeService } from '../core/realtime.service';
import { canManageAccounts, canOpenSettings } from '../core/permission.guard';
import { AccountsStore } from '../features/accounts/accounts.store';
import { navigationSection, numberNeedsAttention } from './navigation';
import { NavigationIconComponent } from './navigation-icon.component';

@Component({
  selector: 'hala-home',
  imports: [NgOptimizedImage, NgTemplateOutlet, RouterLink, RouterLinkActive, RouterOutlet, NavigationIconComponent],
  host: { '(window:resize)': 'closeNavigationOnDesktop()' },
  template: `
    <div class="shell">
      <header class="mobile-header">
        <button type="button" class="mobile-menu-button" aria-label="فتح قائمة التنقل" aria-controls="mobile-navigation" [attr.aria-expanded]="navigationOpen()" (click)="openNavigation()">
          <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M4 6h16M4 12h16M4 18h16" /></svg>
          @if (numberAlert()) { <span class="alert-dot" aria-hidden="true"></span> }
        </button>
        <a class="brand" routerLink="/" aria-label="Hala CRM">
          <img ngSrc="/assets/imgs/logo.webp" width="44" height="44" alt="" />
          <strong>Hala CRM</strong>
        </a>
      </header>
        <ng-template #navigationLinks>
          @if (permissions.can('conversations:read') || permissions.can('conversations:read_all')) {
            <a routerLink="/inbox" [class.active]="section() === 'conversations'" [attr.aria-current]="section() === 'conversations' ? 'page' : null"><hala-navigation-icon name="inbox" />المحادثات</a>
          } @else if (permissions.can('calls:read')) {
            <a routerLink="/calls" [class.active]="section() === 'conversations'" [attr.aria-current]="section() === 'conversations' ? 'page' : null"><hala-navigation-icon name="calls" />المكالمات</a>
          }
          @if (permissions.feature('follow-ups') && (permissions.can('followups:read') || permissions.can('followups:read_all'))) {
            <a routerLink="/follow-ups" [class.active]="section() === 'follow-ups'" [attr.aria-current]="section() === 'follow-ups' ? 'page' : null"><hala-navigation-icon name="followups" />المتابعات</a>
          }
          @if (permissions.feature('companies-import') && (permissions.can('companies:read') || permissions.can('companies:read_all'))) {
            <a routerLink="/companies" [class.active]="section() === 'companies'" [attr.aria-current]="section() === 'companies' ? 'page' : null"><hala-navigation-icon name="companies" />الشركات</a>
          }
          @if (permissions.feature('individuals-import') && (permissions.can('individuals:read') || permissions.can('individuals:read_all'))) {
            <a routerLink="/individuals" [class.active]="section() === 'individuals'" [attr.aria-current]="section() === 'individuals' ? 'page' : null"><hala-navigation-icon name="individuals" />الأفراد</a>
          }
          @if (permissions.feature('reports') && permissions.can('reports:read')) {
            <a routerLink="/reports" [class.active]="section() === 'reports'" [attr.aria-current]="section() === 'reports' ? 'page' : null"><hala-navigation-icon name="reports" />التقارير</a>
          }
          @if (canOpenSettings(permissions)) {
            <a routerLink="/settings" [class.active]="section() === 'settings'" [attr.aria-current]="section() === 'settings' ? 'page' : null"><hala-navigation-icon name="settings" />الإعدادات@if (numberAlert()) { <span class="alert-dot" role="img" aria-label="يوجد رقم منقطع"></span> }</a>
          }
        </ng-template>
      <aside class="sidebar">
        <a class="brand sidebar-brand" routerLink="/" aria-label="Hala CRM">
          <img ngSrc="/assets/imgs/logo.webp" width="44" height="44" alt="" />
          <strong>Hala CRM</strong>
        </a>
        <nav class="sidebar-nav" aria-label="التنقل الرئيسي"><ng-container [ngTemplateOutlet]="navigationLinks" /></nav>
        <div class="user-nav">
          <a routerLink="/profile" routerLinkActive="active" class="profile-link" aria-label="الملف الشخصي وإعدادات الحساب" title="الملف الشخصي وإعدادات الحساب">
            <span class="user-avatar">{{ userInitials() }}</span>
            <span class="user-name">{{ permissions.me()?.name }}</span>
            <span class="user-role-badge">{{ userRoleLabel() }}</span>
          </a>
          <button type="button" class="btn-logout" (click)="logout()" title="تسجيل الخروج">خروج</button>
        </div>
      </aside>
      <dialog #navigationDialog id="mobile-navigation" class="navigation-drawer" aria-labelledby="navigation-title" (close)="navigationOpen.set(false)" (click)="closeNavigationOnBackdrop($event)">
        <div class="drawer-heading">
          <strong id="navigation-title">القائمة الرئيسية</strong>
          <button type="button" class="drawer-close" aria-label="إغلاق قائمة التنقل" (click)="closeNavigation()" autofocus>×</button>
        </div>
        <a class="drawer-profile" routerLink="/profile" (click)="closeNavigation()">
          <span class="user-avatar">{{ userInitials() }}</span>
          <span><strong>{{ permissions.me()?.name }}</strong><small>الملف الشخصي · {{ userRoleLabel() }}</small></span>
        </a>
        <nav class="drawer-nav" aria-label="التنقل على الموبايل" (click)="closeNavigation()"><ng-container [ngTemplateOutlet]="navigationLinks" /></nav>
        <button type="button" class="drawer-logout" (click)="closeNavigation(); logout()">تسجيل الخروج</button>
      </dialog>
      @if (callAlerts.pushError(); as error) { <p class="call-push-error" role="alert">{{ error }}</p> }
      <aside class="call-alerts" aria-live="polite" aria-label="تنبيهات المكالمات">
        @for (alert of callAlerts.alerts(); track alert.id) {
          <div class="call-alert" role="status">
            <strong>{{ alert.title }}</strong>
            <span>{{ alert.body }}</span>
            <a routerLink="/calls" (click)="callAlerts.dismiss(alert.id)">عرض المكالمات</a>
            <button type="button" (click)="callAlerts.dismiss(alert.id)" aria-label="إغلاق التنبيه">×</button>
          </div>
        }
      </aside>
      <aside class="followup-alerts" aria-live="polite" aria-label="تنبيهات المتابعات">
        @for (summary of realtime.dailyFollowUpAlerts(); track summary.id) {
          <div class="call-alert" role="status">
            <strong>ملخص المتابعات اليوم</strong>
            <span>{{ summary.todayCount }} اليوم · {{ summary.overdueCount }} متأخرة</span>
            <a routerLink="/follow-ups" (click)="realtime.dismissDailyFollowUpAlert(summary.id)">عرض الملخص</a>
            <button type="button" (click)="realtime.dismissDailyFollowUpAlert(summary.id)" aria-label="إغلاق التنبيه">×</button>
          </div>
        }
        @for (alert of realtime.followUpAlerts(); track alert.id) {
          <div class="call-alert" role="status">
            <strong>موعد متابعة متأخر</strong>
            <span>حان موعد متابعة جهة اتصال</span>
            <a routerLink="/follow-ups" (click)="realtime.dismissFollowUpAlert(alert.id)">عرض المتابعات</a>
            <button type="button" (click)="realtime.dismissFollowUpAlert(alert.id)" aria-label="إغلاق التنبيه">×</button>
          </div>
        }
      </aside>
      <main><router-outlet /></main>
    </div>
  `,
  styles: [`

    .shell { min-height: 100dvh; padding-inline-start: var(--sidebar-width); --sidebar-width: 15.5rem; --shell-header-height: 0rem; --shell-content-padding: 1rem; }
    .mobile-header { display: none; }
    .sidebar { position: fixed; z-index: 100; inset-block: 0; inset-inline-start: 0; width: var(--sidebar-width); height: 100dvh; display: flex; flex-direction: column; gap: 1rem; padding: 1.25rem .85rem; background: #fff; color: #19342e; border-inline-end: 1px solid #dfe8e4; }
    .brand { display: inline-flex; align-items: center; gap: .65rem; color: inherit; text-decoration: none; white-space: nowrap; font-size: 1.15rem; }
    .brand img { width: 2.75rem; height: 2.75rem; border-radius: 50%; object-fit: cover; background: white; }
    .sidebar-brand { padding: .25rem .55rem 1.2rem; border-block-end: 1px solid #e6efeb; }
    .sidebar-nav { display: flex; flex-direction: column; gap: .3rem; overflow-y: auto; min-height: 0; scrollbar-width: thin; scrollbar-color: #c4d3cd transparent; }
    nav a { display: flex; align-items: center; gap: .8rem; text-decoration: none; font-weight: 500; font-size: .95rem; border: 1px solid transparent; }
    .sidebar-nav a { padding: .75rem .85rem; color: #3f5750; border-radius: .7rem; }
    @media (max-height: 900px) { .sidebar { gap: .6rem; padding-block: .8rem; } .sidebar-brand { padding-block-end: .7rem; } .sidebar-nav { gap: .1rem; } .sidebar-nav a { padding-block: .5rem; } }
    @media (hover: hover) { .sidebar-nav a:hover { color: #19342e; background: #f3f7f5; } .drawer-nav a:hover { background: #f5faf8; } }
    .sidebar-nav a.active { color: #005c4b; background: #e3f1eb; font-weight: 700; }
    .user-nav { margin-block-start: auto; display: grid; gap: .7rem; border-block-start: 1px solid #e6efeb; padding-block-start: 1rem; }
    .profile-link { display: flex; align-items: center; gap: .5rem; text-decoration: none; color: inherit; padding: .5rem; border-radius: .7rem; background: #f3f7f5; border: 1px solid #dfe8e4; flex-wrap: wrap; }
    .profile-link:hover, .profile-link.active { background: #e3f1eb; }
    .user-avatar { width: 2.1rem; height: 2.1rem; border-radius: 50%; background: #00a884; color: white; display: grid; place-items: center; font-size: .75rem; font-weight: 700; flex-shrink: 0; }
    .user-name { font-size: .875rem; font-weight: 600; overflow-wrap: anywhere; }
    .user-role-badge { font-size: .7rem; background: #d5ebe2; color: #005c4b; padding: .12rem .45rem; border-radius: 1rem; font-weight: 600; }
    .btn-logout { background: #fff; border: 1px solid #eed4d4; color: #a02626; border-radius: .55rem; padding: .5rem .85rem; cursor: pointer; font-size: .85rem; }
    .btn-logout:hover { background: #fdf4f4; }
    .navigation-drawer { inset-block: 0; inset-inline: 0 auto; margin: 0; width: min(20rem, 88vw); height: 100dvh; max-height: 100dvh; max-width: none; padding: 1rem; border: 0; background: #fff; color: #19342e; box-shadow: 0 0 40px #0003; overflow-y: auto; }
    .navigation-drawer::backdrop { background: #0b141a88; }
    .drawer-heading { display: flex; justify-content: space-between; align-items: center; padding-block-end: 1rem; }
    .drawer-close { display: grid; place-items: center; width: 2.75rem; height: 2.75rem; padding: 0; border: 1px solid #d1d7db; border-radius: 50%; background: #f0f2f5; color: #19342e; font-size: 1.5rem; cursor: pointer; }
    .drawer-profile { display: flex; gap: .75rem; align-items: center; padding: .75rem; margin-block-end: 1rem; border-radius: .75rem; background: #eef6f2; color: inherit; text-decoration: none; }
    .drawer-profile .user-avatar { width: 2.75rem; height: 2.75rem; }
    .drawer-profile strong, .drawer-profile small { display: block; overflow-wrap: anywhere; }
    .drawer-profile small { margin-block-start: .2rem; color: #667781; }
    .drawer-nav { display: grid; gap: .25rem; }
    .drawer-nav a { padding: .75rem 1rem; border-radius: .65rem; color: #19342e; }
    .drawer-nav a.active { color: #005c4b; background: #e3f1eb; font-weight: 700; }
    nav .alert-dot { margin-inline-start: auto; }
    .alert-dot { width: .6rem; height: .6rem; border-radius: 50%; background: #e5484d; }
    .mobile-menu-button .alert-dot { position: absolute; inset-block-start: -.2rem; inset-inline-end: -.2rem; border: 2px solid #123e35; box-sizing: content-box; }
    .drawer-logout { width: 100%; margin-block-start: 1.25rem; min-height: 2.75rem; background: #fff; color: #a02626; border: 1px solid #eed4d4; border-radius: .65rem; cursor: pointer; }
    .mobile-menu-button { position: relative; display: grid; place-items: center; flex: 0 0 2.75rem; width: 2.75rem; height: 2.75rem; padding: 0; border: 1px solid #286d5e; border-radius: .6rem; background: #1c5247; color: white; cursor: pointer; }
    .mobile-header { position: relative; z-index: 50; align-items: center; justify-content: space-between; gap: .65rem; height: var(--shell-header-height); padding: .5rem .75rem; background: #123e35; color: white; }
    .call-push-error { margin: .5rem 1rem; color: #a02626; }
    .call-alerts { position: fixed; z-index: 100; inset-block-start: 5.5rem; inset-inline-start: 1rem; display: grid; gap: .5rem; max-width: min(22rem, calc(100vw - 2rem)); }
    .followup-alerts { position: fixed; z-index: 100; inset-block-start: 5.5rem; inset-inline-start: 1rem; display: grid; gap: .5rem; max-width: min(22rem, calc(100vw - 2rem)); margin-block-start: 7.25rem; }
    .call-alert { display: grid; grid-template-columns: 1fr auto; gap: .3rem .8rem; padding: .85rem 1rem; border: 1px solid #a8cbbb; border-radius: .7rem; background: #fff; color: #19342e; box-shadow: 0 8px 26px #123e352e; }
    .call-alert strong, .call-alert span { grid-column: 1; }
    .call-alert a { grid-column: 1; color: #0d765e; text-decoration: underline; }
    .call-alert button { grid-column: 2; grid-row: 1; align-self: start; min-width: 2rem; }
    main { width: 100%; max-width: none; box-sizing: border-box; margin: 0; padding: var(--shell-content-padding); }


    @media (max-width: 1024px) {
      .shell { --sidebar-width: 0rem; --shell-header-height: 3.75rem; --shell-content-padding: .5rem; }
      .sidebar { display: none; }
      .mobile-header { display: flex; }
      .mobile-header .brand { flex: 1; font-size: 1.05rem; }
      .mobile-header .brand img { width: 2.25rem; height: 2.25rem; }
    }
    @media (max-width: 720px) { .shell { --shell-content-padding: 0rem; } }
  `],
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class HomeComponent {
  readonly auth = inject(AuthStore);
  readonly permissions = inject(PermissionsStore);
  readonly callAlerts = inject(CallAlertsStore);
  readonly realtime = inject(RealtimeService);
  readonly canOpenSettings = canOpenSettings;
  private readonly accounts = inject(AccountsStore);
  private readonly router = inject(Router);
  readonly section = computed(() => navigationSection(this.router.lastSuccessfulNavigation()?.finalUrl?.toString() ?? ''));
  readonly numberAlert = computed(() => canManageAccounts(this.permissions) && this.accounts.accounts().some(numberNeedsAttention));
  readonly navigationOpen = signal(false);
  private readonly navigationDialog = viewChild<ElementRef<HTMLDialogElement>>('navigationDialog');

  openNavigation(): void {
    const dialog = this.navigationDialog()?.nativeElement;
    if (!dialog || dialog.open) return;
    dialog.showModal();
    this.navigationOpen.set(true);
  }

  closeNavigation(): void { this.navigationDialog()?.nativeElement.close(); }

  closeNavigationOnBackdrop(event: MouseEvent): void {
    if (event.target === event.currentTarget) this.closeNavigation();
  }

  closeNavigationOnDesktop(): void {
    if (window.matchMedia('(min-width: 1025px)').matches) this.closeNavigation();
  }

  readonly userInitials = computed(() => {
    const name = this.permissions.me()?.name;
    if (!name) return '؟';
    const parts = name.trim().split(/\s+/);
    const first = parts[0];
    const second = parts[1];
    if (first && second) return `${first.charAt(0)}${second.charAt(0)}`.toUpperCase();
    return name.slice(0, 2).toUpperCase();
  });

  readonly userRoleLabel = computed(() => {
    const role = this.permissions.me()?.role?.name?.toLowerCase();
    switch (role) {
      case 'owner': return 'مالك';
      case 'admin': return 'مدير';
      case 'agent': return 'موظف';
      case 'supervisor': return 'مشرف';
      case 'viewer': return 'مشاهد';
      default: return role ?? 'مستخدم';
    }
  });

  async logout(): Promise<void> {
    try {
      await this.auth.logout();
    } catch {
      window.location.href = '/login';
    }
  }
}
