import { ChangeDetectionStrategy, Component, inject, OnInit, signal } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';
import { type AuditCategory } from '@hala/shared';

interface AuditVm {
  _id: string;
  action: string;
  resourceType: string;
  resourceId: string;
  actorName: string;
  affectedName: string;
  meta?: Record<string, unknown>;
  at: string;
}

const actionLabels: Record<string, string> = {
  'auth.login': 'تسجيل دخول', 'auth.password_change': 'تغيير كلمة المرور', 'user.accept_invite': 'قبول دعوة',
  'user.invite': 'دعوة مستخدم', 'user.update': 'تعديل مستخدم', 'user.suspend': 'إيقاف مستخدم', 'user.delete': 'حذف مستخدم',
  'role.create': 'إنشاء دور', 'role.update': 'تعديل صلاحيات دور', 'role.delete': 'حذف دور',
  'account.member.grant': 'منح وصول إلى رقم', 'account.member.revoke': 'سحب وصول إلى رقم',
  'account.create': 'إضافة رقم', 'account.update': 'تعديل رقم', 'account.disable': 'إيقاف رقم', 'account.enable': 'تفعيل رقم',
  'account.connect': 'ربط رقم', 'account.disconnect': 'فصل رقم', 'account.logout': 'تسجيل خروج رقم', 'account.delete': 'حذف رقم',
  'account.history.sync': 'مزامنة سجل رقم', 'account.chats.clear': 'مسح محادثات رقم',
  'conversation.assign': 'إسناد محادثة', 'conversations:archive': 'أرشفة محادثة', 'contacts:update': 'تعديل وسوم جهة اتصال',
  'contact.owner.assign': 'تعيين مسؤول عميل', 'contact.company.link': 'نقل بيانات شركة إلى جهة اتصال',
  'company.assign': 'إسناد شركات', 'company.unassign': 'إلغاء إسناد شركات', 'company.import.start': 'بدء استيراد شركات',
  'company.import.adjust': 'تعديل دفعة استيراد', 'company.import.commit': 'اعتماد استيراد شركات', 'company.delete': 'حذف شركات',
  'contact.individual.link': 'نقل بيانات فرد إلى جهة اتصال', 'individual.assign': 'إسناد أفراد', 'individual.unassign': 'إلغاء إسناد أفراد',
  'individual.import.start': 'بدء استيراد أفراد', 'individual.import.adjust': 'تعديل دفعة استيراد أفراد',
  'individual.import.commit': 'اعتماد استيراد أفراد', 'individual.delete': 'حذف أفراد',
  'followup.create': 'إنشاء متابعة', 'followup.update': 'تعديل متابعة', 'followup.close': 'إغلاق متابعة',
  'report.export': 'تصدير تقرير', 'report.settings.update': 'تعديل ساعات العمل',
  'call.handling.claim': 'إقرار بمكالمة', 'call.handling.review': 'مراجعة إقرار مكالمة',
  'message.send': 'إرسال رسالة', 'message.edit': 'تعديل رسالة', 'message.delete': 'حذف رسالة', 'message.forward': 'تحويل رسالة',
  'message.retry': 'إعادة إرسال رسالة', 'email.mailbox.update': 'تعديل صندوق البريد', 'email.message.send': 'إرسال بريد',
  'email.review.link': 'ربط بريد بعميل', 'email.contact.addresses.update': 'تعديل عناوين بريد عميل'
};

@Component({
  selector: 'hala-audit',
  template: `
    <section class="page">
      <h1>سجل التدقيق</h1>
      <div class="filters" role="group" aria-label="تصفية سجل التدقيق">
        @for (option of categories; track option.value) {
          <button type="button" [class.active]="category() === option.value" [attr.aria-pressed]="category() === option.value" (click)="select(option.value)">{{ option.label }}</button>
        }
      </div>
      @if (error()) { <p class="error" role="alert">{{ error() }}</p> }
      <div class="panel">
        @for (entry of items(); track entry._id) {
          <article class="row">
            <div><strong>{{ label(entry.action) }}</strong><span>{{ entry.resourceType }} · {{ entry.affectedName }}</span>
              <small>المنفذ: {{ entry.actorName }}</small>
              @if (changeSummary(entry.meta); as changes) { <details><summary>تفاصيل التغيير</summary><pre>{{ changes }}</pre></details> }
            </div>
            <time [attr.datetime]="entry.at">{{ formatTime(entry.at) }}</time>
          </article>
        } @empty { @if (!loading() && !error()) { <p>لا توجد أحداث في هذا التصنيف.</p> } }
      </div>
      @if (loading()) { <p role="status">جارٍ التحميل…</p> }
      @else if (nextCursor()) { <button type="button" class="more" (click)="load(false)">عرض أحداث أقدم</button> }
    </section>
  `,
  styles: [`
    .filters { display: flex; flex-wrap: wrap; gap: .5rem; margin-block: 1rem; }
    .filters button, .more { padding: .5rem .9rem; border: 1px solid #c9ddd5; border-radius: 999px; background: #fff; color: #19342e; font: inherit; cursor: pointer; }
    .filters button.active { border-color: #087f68; background: #087f68; color: #fff; }
    .more { display: block; margin: 1rem auto; }
    .panel { display: grid; gap: .75rem; }
    .row { display: flex; justify-content: space-between; gap: 1rem; padding: .85rem 0; border-block-end: 1px solid #e5ece8; }
    .row > div { display: grid; gap: .25rem; min-width: 0; }
    .row span, .row small, time { color: #667781; overflow-wrap: anywhere; }
    details { margin-block-start: .35rem; }
    summary { cursor: pointer; color: #087f68; }
    pre { max-width: 100%; overflow: auto; padding: .65rem; border-radius: .5rem; background: #f4f7f5; white-space: pre-wrap; overflow-wrap: anywhere; direction: ltr; text-align: left; }
    @media (max-width: 600px) { .row { display: grid; } }
  `],
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class AuditComponent implements OnInit {
  private readonly http = inject(HttpClient);
  readonly categories: { value: AuditCategory | ''; label: string }[] = [
    { value: '', label: 'الكل' }, { value: 'permissions', label: 'المستخدمون والصلاحيات' }, { value: 'assignments', label: 'الإسناد والمتابعات' },
    { value: 'data', label: 'الاستيراد والتصدير والبيانات' }, { value: 'accounts', label: 'الأرقام والبريد' },
    { value: 'messages', label: 'الرسائل' }, { value: 'sessions', label: 'الدخول' }
  ];
  readonly category = signal<AuditCategory | ''>('');
  readonly items = signal<AuditVm[]>([]);
  readonly nextCursor = signal<string | null>(null);
  readonly loading = signal(false);
  readonly error = signal('');
  private requestId = 0;

  ngOnInit(): void { void this.load(true); }
  select(category: AuditCategory | ''): void { this.category.set(category); void this.load(true); }

  async load(reset: boolean): Promise<void> {
    const requestId = ++this.requestId;
    const cursor = reset ? null : this.nextCursor();
    if (reset) { this.items.set([]); this.nextCursor.set(null); }
    this.loading.set(true); this.error.set('');
    let params = new HttpParams();
    if (this.category()) params = params.set('category', this.category());
    if (cursor) params = params.set('cursor', cursor);
    try {
      const page = await firstValueFrom(this.http.get<{ items: AuditVm[]; nextCursor: string | null }>('/api/v1/audit-logs', { params }));
      if (requestId !== this.requestId) return;
      this.items.update(items => [...items, ...page.items]);
      this.nextCursor.set(page.nextCursor);
    } catch { if (requestId === this.requestId) this.error.set('تعذر تحميل السجل.'); }
    finally { if (requestId === this.requestId) this.loading.set(false); }
  }

  label(action: string): string { return actionLabels[action] ?? action; }

  changeSummary(meta: Record<string, unknown> | undefined): string | null {
    if (!meta || (!('before' in meta) && !('after' in meta))) return null;
    return JSON.stringify({ before: meta['before'] ?? null, after: meta['after'] ?? null }, null, 2);
  }

  formatTime(value: string): string {
    return new Intl.DateTimeFormat('ar-EG', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Africa/Cairo' })
      .format(new Date(value));
  }
}
