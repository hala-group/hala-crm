import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { RouterLink, RouterLinkActive } from '@angular/router';
import { PermissionsStore } from '../core/permissions.store';

@Component({
  selector: 'hala-conversation-tabs',
  imports: [RouterLink, RouterLinkActive],
  template: `
    <nav class="section-tabs" aria-label="المحادثات والمكالمات">
      @if (permissions.can('conversations:read') || permissions.can('conversations:read_all')) {
        <a routerLink="/inbox" routerLinkActive="active" ariaCurrentWhenActive="page">المحادثات</a>
      }
      @if (permissions.can('calls:read')) {
        <a routerLink="/calls" routerLinkActive="active" ariaCurrentWhenActive="page">المكالمات</a>
      }
    </nav>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class ConversationTabsComponent {
  readonly permissions = inject(PermissionsStore);
}
