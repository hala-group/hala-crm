import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { canManageAccounts, canOpenEmailPage } from '../../core/permission.guard';
import { PermissionsStore } from '../../core/permissions.store';
import { NavigationIconComponent, type NavigationIcon } from '../../layout/navigation-icon.component';
import { numberNeedsAttention } from '../../layout/navigation';
import { AccountsStore } from '../accounts/accounts.store';

interface SettingsLink { path: string; icon: NavigationIcon; title: string; description: string; warning?: string }

@Component({
  selector: 'hala-settings',
  imports: [RouterLink, NavigationIconComponent],
  template: `
    <section class="settings" aria-labelledby="settings-title">
      <h1 id="settings-title">الإعدادات</h1>
      <ul>
        @for (link of links(); track link.path) {
          <li>
            <a [routerLink]="link.path">
              <span class="icon-wrap"><hala-navigation-icon [name]="link.icon" /></span>
              <span class="text">
                <strong>{{ link.title }}</strong>
                <span>{{ link.description }}</span>
                @if (link.warning) { <span class="warning">{{ link.warning }}</span> }
              </span>
              <span class="chevron" aria-hidden="true">›</span>
            </a>
          </li>
        }
      </ul>
    </section>
  `,
  styles: [`
    .settings { max-width: 46rem; margin-inline: auto; padding: .75rem .75rem 2rem; }
    h1 { margin: 0 0 1rem; font-size: 1.4rem; }
    ul { display: grid; margin: 0; padding: 0; list-style: none; border: 1px solid #d7e5df; border-radius: 1rem; background: #fff; overflow: hidden; }
    li + li { border-block-start: 1px solid #e6efeb; }
    a { display: flex; align-items: center; gap: .9rem; min-height: 4.5rem; padding: .85rem 1rem; color: #19342e; text-decoration: none; }
    a:focus-visible { outline: 2px solid #00876d; outline-offset: -2px; }
    @media (hover: hover) { a:hover { background: #f5faf8; } }
    .icon-wrap { display: grid; place-items: center; flex: 0 0 2.75rem; height: 2.75rem; border-radius: .75rem; background: #edf6f2; color: #16715d; }
    .text { display: grid; flex: 1; gap: .2rem; min-width: 0; color: #557069; font-size: .88rem; line-height: 1.5; }
    strong { color: #19342e; font-size: 1rem; }
    .warning { color: #a02626; font-weight: 600; }
    .chevron { color: #7b938b; font-size: 1.5rem; }
  `],
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class SettingsComponent {
  private readonly permissions = inject(PermissionsStore);
  private readonly accounts = inject(AccountsStore);

  readonly links = computed<SettingsLink[]>(() => {
    const links: SettingsLink[] = [];
    const canReadUsers = this.permissions.can('users:read');
    if (canManageAccounts(this.permissions)) {
      links.push({ path: '/accounts', icon: 'accounts', title: 'إدارة الأرقام', description: 'ربط أرقام واتساب وحالتها ومن يصل إليها.',
        warning: this.accounts.accounts().some(numberNeedsAttention) ? 'يوجد رقم منقطع يحتاج إلى مراجعة' : undefined });
    }
    if (canReadUsers || this.permissions.can('roles:read')) {
      links.push({ path: canReadUsers ? '/users' : '/roles', icon: 'users', title: 'الفريق', description: 'المستخدمون والدعوات والأدوار والصلاحيات.' });
    }
    if (canOpenEmailPage(this.permissions)) {
      links.push({ path: '/emails', icon: 'email', title: 'البريد', description: 'إعداد صندوق البريد ومراجعة طلبات الربط.' });
    }
    if (this.permissions.can('audit:read')) {
      links.push({ path: '/audit', icon: 'audit', title: 'سجل التدقيق', description: 'سجل العمليات الحساسة ومن نفذها.' });
    }
    return links;
  });
}
