import { ChangeDetectionStrategy, Component, DestroyRef, inject, OnInit, signal } from '@angular/core';
import { FollowUpsStore, type FollowUpBucket } from './follow-ups.store';
import { formatCairoDate, toCairoLocalInput } from './follow-up-time';
import { AccountsStore } from '../accounts/accounts.store';
import { UsersStore } from '../users/users.store';
import { type FollowUpView } from '@hala/shared';
import { PermissionsStore } from '../../core/permissions.store';

@Component({
  selector: 'hala-follow-ups',
  imports: [],
  template: `
    <main class="followups-page" dir="rtl">
      <header class="page-heading">
        <div>
          <p class="eyebrow">إدارة التواصل</p>
          <h1>المتابعات</h1>
          <p>المواعيد المستحقة حسب توقيت القاهرة، مع سجل واضح لكل تحديث.</p>
        </div>
        <button type="button" class="refresh" (click)="refresh()" [disabled]="store.loading()">تحديث</button>
      </header>

      @if (store.summary(); as summary) {
        <section class="summary" aria-label="ملخص اليوم">
          <article><span>متابعات اليوم</span><strong>{{ summary.todayCount }}</strong></article>
          <article class="late"><span>متابعات متأخرة</span><strong>{{ summary.overdueCount }}</strong></article>
          <small>ملخص {{ summary.date }} · توقيت القاهرة</small>
        </section>
      }

      @if (store.notifications().length) {
        <section class="notifications" aria-label="تنبيهات المتابعات">
          <h2>التنبيهات</h2>
          @for (item of store.notifications(); track item._id) {
            <article [class.unread]="!item.readAt">
              <div><strong>{{ item.title }}</strong><p>{{ item.body }}</p><time>{{ formatDate(item.createdAt) }}</time></div>
              @if (!item.readAt) { <button type="button" (click)="markRead(item._id)">تمت القراءة</button> }
            </article>
          }
        </section>
      }

      <nav class="tabs" aria-label="تصنيف المتابعات">
        <button type="button" [class.active]="store.bucket() === 'today'" (click)="setBucket('today')">اليوم</button>
        <button type="button" [class.active]="store.bucket() === 'overdue'" (click)="setBucket('overdue')">متأخرة</button>
        <button type="button" [class.active]="store.bucket() === 'upcoming'" (click)="setBucket('upcoming')">قادمة</button>
        <button type="button" [class.active]="store.bucket() === 'completed'" (click)="setBucket('completed')">مغلقة</button>
      </nav>

      @if (store.error()) { <p class="error" role="alert">{{ store.error() }}</p> }
      @if (actionError()) { <p class="error" role="alert">{{ actionError() }}</p> }
      @if (store.loading() && !store.items().length) { <p class="empty">جارٍ تحميل المتابعات…</p> }
      @else if (!store.items().length) { <p class="empty">لا توجد متابعات في هذا القسم.</p> }
      @else {
        <section class="followup-list" aria-label="قائمة المتابعات">
          @for (item of store.items(); track item._id) {
            <article class="followup-card" [class.overdue]="store.bucket() === 'overdue'">
              <div class="contact">
                <strong>{{ item.contactName }}</strong>
                @if (item.contactPhone) { <span dir="ltr">{{ item.contactPhone }}</span> }
                <small>المسؤول: {{ item.ownerName }}</small>
                <small>رقم واتساب: {{ accountLabel(item.accountId) }}</small>
              </div>
              <p class="note">{{ item.note }}</p>
              <time [attr.datetime]="item.dueAt">{{ formatDate(item.dueAt) }}</time>
              @if (item.status === 'completed') {
                <p class="outcome"><strong>{{ outcomeLabel(item.outcome) }}</strong> · أغلقها {{ item.closedByName || 'غير محدد' }}@if (item.closedAt) { · {{ formatDate(item.closedAt) }} }</p>
              }
              @if (item.reminderNotifiedAt) { <span class="reminder">تم إرسال تنبيه</span> }
              <details class="change-log">
                <summary>سجل التغييرات · {{ item.changes.length }}</summary>
                @for (change of item.changes; track $index) {
                  <p>{{ actionLabel(change.action) }} · {{ change.actorName || 'غير محدد' }} · {{ formatDate(change.at) }}</p>
                }
              </details>
              @if (item.status === 'open' && canManage(item)) {
                <label>ملاحظة المتابعة<textarea #noteInput rows="2" maxlength="1000" [value]="item.note"></textarea></label>
                <button type="button" class="secondary" (click)="updateNote(item._id, noteInput.value)">حفظ الملاحظة</button>
              }
              @if (item.status === 'open' && permissions.can('followups:assign', item.accountId) && permissions.can('users:read')) {
                <label>إعادة الإسناد
                  <select #ownerInput>
                    @for (user of users.users(); track user._id) {
                      @if (user.status === 'active') { <option [value]="user._id" [selected]="user._id === item.ownerUserId">{{ user.name }}</option> }
                    }
                  </select>
                </label>
                <button type="button" class="secondary" (click)="assignOwner(item._id, ownerInput.value)">إسناد</button>
              }
              @if (item.status === 'open' && canManage(item)) { <div class="actions">
                <label>تغيير الموعد <input #dueInput type="datetime-local" [value]="toLocalInput(item.dueAt)" /></label>
                <button type="button" class="secondary" (click)="reschedule(item._id, dueInput.value)">حفظ الموعد</button>
                <button type="button" (click)="close(item._id, 'contacted')">تم التواصل</button>
                <button type="button" class="secondary" (click)="close(item._id, 'no_answer')">لم يرد</button>
                <button type="button" class="quiet" (click)="close(item._id, 'closed')">إغلاق</button>
              </div> }
            </article>
          }
        </section>
      }
    </main>
  `,
  styles: [`
    :host { display: block; min-height: 100%; background: #f4f7f5; }
    .followups-page { max-width: 1120px; margin: auto; padding: 2rem clamp(1rem, 4vw, 3rem); color: #19342e; }
    .page-heading { display:flex; align-items:center; justify-content:space-between; gap:1rem; margin-block-end:1.5rem; }
    h1 { margin:.15rem 0; font-size:clamp(1.8rem,4vw,2.5rem); }
    .eyebrow { margin:0; color:#43806c; font-weight:700; }
    .page-heading p:last-child { margin:.4rem 0 0; color:#64756e; }
    button { border:0; border-radius:.65rem; padding:.65rem .9rem; background:#14745b; color:white; font:inherit; cursor:pointer; }
    button:disabled { opacity:.55; cursor:wait; }
    .refresh,.secondary { background:#e6efea; color:#185341; }
    .quiet { background:transparent; color:#596b63; border:1px solid #d5dfd9; }
    .summary { display:grid; grid-template-columns:1fr 1fr auto; align-items:center; gap:.75rem; margin-block-end:1rem; }
    .summary article,.notifications,.followup-card { background:white; border:1px solid #e0e8e3; border-radius:1rem; box-shadow:0 5px 18px #183b2c0a; }
    .summary article { display:flex; align-items:center; justify-content:space-between; padding:1rem 1.2rem; }
    .summary strong { font-size:1.7rem; }.summary .late strong { color:#b54632; }.summary small { color:#6a7a72; }
    .notifications { padding:1rem; margin-block-end:1rem; }.notifications h2 { font-size:1rem; margin:0 0 .7rem; }
    .notifications article { display:flex; justify-content:space-between; align-items:center; gap:1rem; padding:.65rem; border-radius:.6rem; }
    .notifications article.unread { background:#fff8e7; }.notifications p { margin:.25rem 0; }.notifications time { color:#6a7a72; font-size:.82rem; }
    .tabs { display:flex; gap:.5rem; border-bottom:1px solid #d9e3dd; margin-block:1.25rem; }
    .tabs button { border-radius:.65rem .65rem 0 0; background:transparent; color:#5c7067; }
    .tabs button.active { background:#14745b; color:white; }
    .followup-list { display:grid; gap:.8rem; }.followup-card { display:grid; grid-template-columns:minmax(10rem,1fr) minmax(12rem,2fr) auto; gap:.75rem 1rem; padding:1rem; align-items:start; }
    .followup-card.overdue { border-inline-start:4px solid #d4664e; }.contact { display:grid; gap:.2rem; }.contact span,.contact small { color:#65766e; }
    .note { margin:0; white-space:pre-wrap; overflow-wrap:anywhere; }.followup-card time { color:#405b50; }
    .reminder { grid-column:1/-1; justify-self:start; color:#a24c33; font-size:.85rem; }
    .outcome { grid-column:1/-1; margin:0; color:#185341; }
    .change-log { grid-column:1/-1; color:#60736a; }.change-log p { margin:.35rem 0; }
    .followup-card > label { display:grid; gap:.3rem; color:#60736a; font-size:.83rem; }
    .followup-card textarea,.followup-card select { min-height:2.45rem; border:1px solid #ccd8d0; border-radius:.55rem; padding:.35rem; font:inherit; }
    .actions { grid-column:1/-1; display:flex; flex-wrap:wrap; align-items:end; gap:.5rem; padding-block-start:.5rem; border-block-start:1px solid #edf1ee; }
    .actions label { display:grid; gap:.3rem; color:#60736a; font-size:.83rem; }.actions input { min-height:2.45rem; border:1px solid #ccd8d0; border-radius:.55rem; padding:.35rem; font:inherit; }
    .empty { padding:2.5rem; text-align:center; background:white; border-radius:1rem; color:#60736a; }.error { padding:.8rem; color:#9e3025; background:#fff0ed; border-radius:.6rem; }
    @media (max-width:720px) { .summary { grid-template-columns:1fr 1fr; }.summary small { grid-column:1/-1; }.followup-card { grid-template-columns:1fr; }.followup-card time { grid-column:1; } }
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
  canManage(item: FollowUpView): boolean {
    return this.permissions.can('followups:manage_all', item.accountId) ||
      (item.ownerUserId === this.permissions.me()?.id && this.permissions.can('followups:manage', item.accountId));
  }
  outcomeLabel(outcome?: string): string {
    return ({ contacted: 'تم التواصل', no_answer: 'لم يرد', closed: 'أُغلقت' } as Record<string, string>)[outcome ?? ''] ?? 'مكتملة';
  }
  accountLabel(id: string): string { return this.accounts.accounts().find(account => account._id === id)?.label ?? id; }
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
