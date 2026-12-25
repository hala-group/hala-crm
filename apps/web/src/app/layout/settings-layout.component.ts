import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { PermissionsStore } from '../core/permissions.store';

@Component({
  selector: 'hala-settings-layout',
  imports: [RouterLink, RouterLinkActive, RouterOutlet],
  template: `
    <div class="settings-bar">
      <a class="back" routerLink="/settings"><span aria-hidden="true">‹</span> الإعدادات</a>
      @if (showTeamTabs()) {
        <nav class="section-tabs" aria-label="الفريق">
          <a routerLink="/users" routerLinkActive="active" ariaCurrentWhenActive="page">المستخدمون</a>
          <a routerLink="/roles" routerLinkActive="active" ariaCurrentWhenActive="page">الأدوار والصلاحيات</a>
        </nav>
      }
    </div>
    <router-outlet />
  `,
  styles: [`
    .settings-bar { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: .5rem 1rem; max-width: 82rem; margin: 0 auto .75rem; padding: .25rem .5rem; }
    .back { display: inline-flex; align-items: center; gap: .4rem; min-height: 2.75rem; color: #0b6b56; font-weight: 600; text-decoration: none; }
    .back span { font-size: 1.4rem; line-height: 1; }
  `],
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class SettingsLayoutComponent {
  private readonly permissions = inject(PermissionsStore);
  private readonly router = inject(Router);
  readonly showTeamTabs = computed(() => {
    const url = this.router.lastSuccessfulNavigation()?.finalUrl?.toString() ?? '';
    return /^\/(users|roles)\b/.test(url) && this.permissions.can('users:read') && this.permissions.can('roles:read');
  });
}
