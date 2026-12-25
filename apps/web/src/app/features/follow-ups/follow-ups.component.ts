import { ChangeDetectionStrategy, Component, computed, DestroyRef, inject, OnInit, signal } from '@angular/core';
import { FollowUpsStore, type FollowUpBucket } from './follow-ups.store';
import { formatCairoDate, toCairoLocalInput } from './follow-up-time';
import { AccountsStore } from '../accounts/accounts.store';
import { UsersStore } from '../users/users.store';
import { type FollowUpView } from '@hala/shared';
import { PermissionsStore } from '../../core/permissions.store';

@Component({
  selector: 'hala-follow-ups',
  template: `
    <section class="followups-page" dir="rtl" aria-labelledby="followups-title">
      <header class="page-heading">
        <div>
          <h1 id="followups-title">المتابعات</h1>
          <p>المواعيد بتوقيت القاهرة</p>
        </div>
        <button type="button" class="plain" (click)="refresh()" [disabled]="store.loading()">{{ store.loading() ? 'جارٍ التحديث…' : 'تحديث' }}</button>
      </header>

      <div class="tabs" role="group" aria-label="تصنيف المتابعات">
        @for (tab of tabs; track tab.bucket) {
          <button type="button" [attr.aria-pressed]="store.bucket() === tab.bucket" (click)="setBucket(tab.bucket)">
            {{ tab.label }}
            @if (tab.bucket === 'today' && store.summary(); as summary) { <span class="count">{{ summary.todayCount }}</span> }
            @if (tab.bucket === 'overdue' && store.summary(); as summary) { <span class="count" [class.late]="summary.overdueCount > 0">{{ summary.overdueCount }}</span> }
          </button>
        }
      </div>

      @if (unread().length) {
        <section class="alerts" aria-labelledby="alerts-title">
          <header>
            <h2 id="alerts-title">تنبيهات جديدة ({{ unread().length }})</h2>
            @if (unread().length > 1) { <button type="button" class="link" (click)="markAllRead()">تحديد الكل كمقروء</button> }
          </header>
          @for (item of unread(); track item._id) {
            <article>
              <div><strong>{{ item.title }}</strong><p>{{ item.body }}</p><time [attr.datetime]="item.createdAt">{{ formatDate(item.createdAt) }}</time></div>
              <button type="button" class="link" [attr.aria-label]="'تمت القراءة: ' + item.body" (click)="markRead(item._id)">تمت القراءة</button>
            </article>
          }
        </section>
      }

      @if (store.error()) { <p class="error" role="alert">{{ store.error() }}</p> }
      @if (actionError()) { <p class="error" role="alert">{{ actionError() }}</p> }
      @if (store.loading() && !store.items().length) { <p class="empty" role="status">جارٍ تحميل المتابعات…</p> }
      @else if (!store.items().length && !store.error()) {
        <div class="empty">
          <svg viewBox="0 0 24 24" width="40" height="40" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 3v4m8-4v4M4 10h16M5 5h14a1 1 0 0 1 1 1v14H4V6a1 1 0 0 1 1-1Zm4 10 2 2 4-4" /></svg>
          <strong>{{ emptyTitle() }}</strong>
          @if (store.bucket() === 'today' && store.summary()?.overdueCount) {
            <button type="button" class="plain" (click)="setBucket('overdue')">عرض المتابعات المتأخرة</button>
          } @else if (store.bucket() !== 'completed') { <p>لإضافة متابعة، افتح محادثة ثم «بيانات جهة الاتصال».</p> }
        </div>
      }
      @else {
        <section class="followup-list" aria-label="قائمة المتابعات">
          @for (item of store.items(); track item._id) {
            <article class="followup-card">
              <header>
                <div class="contact">
                  <strong>{{ item.contactName }}</strong>
                  @if (item.contactPhone && item.contactPhone !== item.contactName) { <span dir="ltr">{{ item.contactPhone }}</span> }
                </div>
                <time [attr.datetime]="item.dueAt" [class.late]="store.bucket() === 'overdue'">{{ formatDate(item.dueAt) }}</time>
              </header>
              <p class="note">{{ item.note }}</p>
              <p class="meta">{{ item.ownerName }}@if (accountLabel(item.accountId); as label) { · {{ label }} }@if (item.reminderNotifiedAt) { · أُرسل تنبيه }</p>
              @if (item.status === 'completed') {
                <p class="outcome"><strong>{{ outcomeLabel(item.outcome) }}</strong> · أغلقها {{ item.closedByName || 'غير محدد' }}@if (item.closedAt) { · {{ formatDate(item.closedAt) }} }</p>
              }
              @if (item.status === 'open' && canManage(item)) {
                <div class="actions">
                  <button type="button" class="primary" (click)="close(item._id, 'contacted')">تم التواصل</button>
                  <button type="button" class="plain" (click)="close(item._id, 'no_answer')">لم يرد</button>
                  <button type="button" class="link quiet" (click)="close(item._id, 'closed')">إغلاق دون تواصل</button>
                </div>
              }
              @if (item.status === 'open' && (canManage(item) || canAssign(item))) {
                <details>
                  <summary>تعديل المتابعة</summary>
                  <div class="edit">
                    @if (canManage(item)) {
                      <div class="field"><label>الموعد<input #dueInput type="datetime-local" [value]="toLocalInput(item.dueAt)" /></label>
                        <button type="button" class="plain" (click)="reschedule(item._id, dueInput.value)">حفظ الموعد</button></div>
                    }
                    @if (canAssign(item)) {
                      <div class="field"><label>المسؤول
                        <select #ownerInput>
                          @for (user of users.users(); track user._id) {
                            @if (user.status === 'active') { <option [value]="user._id" [selected]="user._id === item.ownerUserId">{{ user.name }}</option> }
                          }
                        </select></label>
                        <button type="button" class="plain" (click)="assignOwner(item._id, ownerInput.value)">إسناد</button></div>
                    }
                    @if (canManage(item)) {
                      <div class="field full"><label>الملاحظة<textarea #noteInput rows="2" maxlength="1000" [value]="item.note"></textarea></label>
                        <button type="button" class="plain" (click)="updateNote(item._id, noteInput.value)">حفظ الملاحظة</button></div>
                    }
                  </div>
                </details>
              }
              @if (item.changes.length) {
                <details>
                  <summary>سجل التغييرات ({{ item.changes.length }})</summary>
                  <ul class="log">
                    @for (change of item.changes; track $index) {
                      <li>{{ actionLabel(change.action) }} · {{ change.actorName || 'غير محدد' }} · {{ formatDate(change.at) }}</li>
                    }
                  </ul>
                </details>
              }
            </article>
          }
        </section>
      }
    </section>
  `,
  styles: [`
    :host { display: block; }
    .followups-page { max-width: 52rem; margin: auto; padding: 1.25rem clamp(.75rem, 3vw, 2rem) 3rem; color: #19342e; }
    .page-heading { display: flex; align-items: center; justify-content: space-between; gap: 1rem; margin-block-end: 1rem; }
    h1 { margin: 0; font-size: 1.5rem; }
    .page-heading p { margin: .15rem 0 0; color: #60736c; font-size: .88rem; }
    button { min-height: 2.5rem; padding: .45rem 1rem; border: 1px solid transparent; border-radius: .6rem; font: inherit; font-size: .9rem; }
    button:focus-visible, summary:focus-visible { outline: 2px solid #176f57; outline-offset: 2px; }
    .primary { background: #0d7664; color: #fff; }
    .plain { background: #fff; border-color: #d3dfda; color: #28564a; }
    .link { padding-inline: .5rem; background: none; color: #0b6b56; font-weight: 600; white-space: nowrap; } .link.quiet { color: #60736c; font-weight: 400; }

    .tabs { display: flex; gap: .2rem; padding: .2rem; border-radius: .7rem; background: #e6edea; }
    .tabs button { display: inline-flex; flex: 1; align-items: center; justify-content: center; gap: .4rem; min-width: 0; padding-inline: .4rem; background: transparent; color: #48615a; }
    .tabs button[aria-pressed='true'] { background: #fff; color: #005c4b; font-weight: 600; box-shadow: 0 1px 3px #123e3526; }
    .count { min-width: 1.4rem; padding: .05rem .35rem; border-radius: 1rem; background: #d5e0db; color: #38524a; font-size: .78rem; font-weight: 600; } .count.late { background: #b3412e; color: #fff; }

    .alerts { margin-block-start: 1rem; padding: .35rem 1rem; border: 1px solid #f0e4c6; border-radius: .9rem; background: #fdf8ec; }
    .alerts header, .alerts article { display: flex; align-items: center; justify-content: space-between; gap: 1rem; }
    .alerts header { min-height: 2.75rem; } .alerts h2 { margin: 0; font-size: .92rem; font-weight: 600; }
    .alerts article { padding-block: .6rem; border-block-start: 1px solid #f0e4c6; } .alerts article strong { font-size: .92rem; font-weight: 600; }
    .alerts p { margin: .1rem 0; overflow-wrap: anywhere; } .alerts time { color: #6d6246; font-size: .8rem; }

    .followup-list { display: grid; gap: .75rem; margin-block-start: 1rem; }
    .followup-card { display: grid; gap: .6rem; min-width: 0; padding: 1rem 1.1rem; border: 1px solid #e1e9e5; border-radius: .9rem; background: #fff; }
    .followup-card > header { display: flex; flex-wrap: wrap; align-items: baseline; justify-content: space-between; gap: .25rem 1rem; }
    .contact { display: flex; flex-wrap: wrap; align-items: baseline; gap: .1rem .6rem; min-width: 0; overflow-wrap: anywhere; } .contact strong { font-weight: 600; } .contact span { color: #60736c; font-size: .85rem; }
    .followup-card time { color: #48615a; font-size: .88rem; } .followup-card time.late { color: #b3412e; font-weight: 600; }
    .note { margin: 0; line-height: 1.7; white-space: pre-wrap; overflow-wrap: anywhere; }
    .meta, .outcome { margin: 0; color: #60736c; font-size: .85rem; } .outcome strong { color: #0b6b56; }
    .actions { display: flex; flex-wrap: wrap; gap: .5rem; margin-block-start: .2rem; }
    details { border-block-start: 1px solid #edf2ef; }
    summary { display: inline-flex; align-items: center; gap: .5rem; min-height: 2.5rem; color: #48615a; font-size: .87rem; cursor: pointer; list-style: none; }
    summary::-webkit-details-marker { display: none; }
    summary::after { content: ''; width: .35rem; height: .35rem; border: solid currentColor; border-width: 0 1.5px 1.5px 0; transform: translateY(-.1rem) rotate(45deg); } [open] > summary::after { transform: rotate(-135deg); }
    .edit { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 19rem), 1fr)); gap: .8rem; padding-block: .3rem .4rem; }
    .field { display: flex; align-items: end; gap: .5rem; min-width: 0; } .field.full { grid-column: 1 / -1; } .field button { flex: none; }
    .field label { display: grid; flex: 1; gap: .3rem; min-width: 0; color: #60736c; font-size: .82rem; }
    .field :is(input, select, textarea) { width: 100%; min-width: 0; min-height: 2.5rem; padding-block: .4rem; border: 1px solid #d3dfda; border-radius: .6rem; font: inherit; font-size: .9rem; }
    .field textarea { min-height: 4rem; }
    .field select:not([multiple]) { padding-inline: .8rem 2.3rem; }
    .log { display: grid; gap: .35rem; margin: 0; padding: 0 0 .4rem; color: #60736c; font-size: .85rem; list-style: none; }
    .empty { display: grid; justify-items: center; gap: .6rem; margin-block: 1rem; padding: 3rem 1rem; border: 1px solid #e1e9e5; border-radius: .9rem; background: #fff; color: #60736c; text-align: center; }
    .empty svg { color: #8fb0a4; } .empty strong { color: #19342e; font-weight: 600; } .empty p { margin: 0; font-size: .9rem; }
    .error { margin-block: 1rem 0; padding: .8rem 1rem; color: #982d27; background: #fff1ef; border-radius: .7rem; }
    @media (max-width: 480px) { .field { flex-direction: column; align-items: stretch; } .tabs button { font-size: .85rem; gap: .25rem; } .actions .primary, .actions .plain { flex: 1; } .actions .link { flex: 1 1 100%; } }
  `],
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class FollowUpsComponent implements OnInit {
  readonly store = inject(FollowUpsStore);
  readonly accounts = inject(AccountsStore);
  readonly users = inject(UsersStore);
  readonly permissions = inject(PermissionsStore);
  private readonly destroyRef = inject(DestroyRef);
  readonly actionError = signal('');
  readonly tabs: { bucket: FollowUpBucket; label: string }[] = [
    { bucket: 'today', label: 'اليوم' }, { bucket: 'overdue', label: 'متأخرة' },
    { bucket: 'upcoming', label: 'قادمة' }, { bucket: 'completed', label: 'مغلقة' }
  ];
  /** The personal daily summary is left out: it pops up on its own, and the tabs already show live counts. */
  readonly unread = computed(() => this.store.notifications().filter(item => !item.readAt && item.kind !== 'daily_summary'));
  readonly emptyTitle = computed(() => ({ today: 'لا توجد متابعات اليوم', overdue: 'لا توجد متابعات متأخرة',
    upcoming: 'لا توجد متابعات قادمة', completed: 'لا توجد متابعات مغلقة' })[this.store.bucket()]);

  ngOnInit(): void {
    void this.store.load();
    if (this.permissions.can('accounts:read')) void this.accounts.load().catch(() => {});
    if (this.permissions.can('users:read')) void this.users.load().catch(() => {});
    const timer = setInterval(() => void this.store.load(), 60_000);
    this.destroyRef.onDestroy(() => clearInterval(timer));
  }
  refresh(): void { void this.store.load(); }
  setBucket(bucket: FollowUpBucket): void { void this.store.selectBucket(bucket); }
  async close(id: string, outcome: 'contacted' | 'no_answer' | 'closed'): Promise<void> {
    await this.runAction(() => this.store.close(id, outcome));
  }
  async reschedule(id: string, value: string): Promise<void> { await this.runAction(() => this.store.reschedule(id, value)); }
  async updateNote(id: string, note: string): Promise<void> { await this.runAction(() => this.store.updateNote(id, note)); }
  async assignOwner(id: string, ownerUserId: string): Promise<void> { await this.runAction(() => this.store.assignOwner(id, ownerUserId)); }
  async markRead(id: string): Promise<void> { await this.runAction(() => this.store.markRead(id)); }
  async markAllRead(): Promise<void> {
    await this.runAction(async () => { await Promise.all(this.unread().map(item => this.store.markRead(item._id))); });
  }
  canAssign(item: FollowUpView): boolean {
    return this.permissions.can('followups:assign', item.accountId) && this.permissions.can('users:read');
  }
  canManage(item: FollowUpView): boolean {
    return this.permissions.can('followups:manage_all', item.accountId) ||
      (item.ownerUserId === this.permissions.me()?.id && this.permissions.can('followups:manage', item.accountId));
  }
  outcomeLabel(outcome?: string): string {
    return ({ contacted: 'تم التواصل', no_answer: 'لم يرد', closed: 'أُغلقت' } as Record<string, string>)[outcome ?? ''] ?? 'مكتملة';
  }
  accountLabel(id: string): string { return this.accounts.accounts().find(account => account._id === id)?.label ?? ''; }
  toLocalInput(value: string): string {
    return toCairoLocalInput(value);
  }
  formatDate(value: string): string { return formatCairoDate(value); }
  actionLabel(action: string): string {
    return ({ created: 'تم الإنشاء', rescheduled: 'تم تغيير الموعد', note_updated: 'تم تحديث الملاحظة',
      reassigned: 'تم تغيير المسؤول', closed: 'تم الإغلاق' } as Record<string, string>)[action] ?? action;
  }
  private async runAction(action: () => Promise<void>): Promise<void> {
    this.actionError.set('');
    try { await action(); }
    catch { this.actionError.set('تعذر حفظ التغيير. تحقق من الصلاحية والموعد ثم أعد المحاولة.'); }
  }
}
