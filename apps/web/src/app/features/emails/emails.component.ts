import { ChangeDetectionStrategy, Component, inject, OnInit, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { HttpClient } from '@angular/common/http';
import { FormField, form, required } from '@angular/forms/signals';
import { firstValueFrom } from 'rxjs';
import { type EmailMailboxView, type EmailReviewView } from '@hala/shared';
import { PermissionsStore } from '../../core/permissions.store';

interface ReviewContact { contactId: string; name: string; emails: string[] }

@Component({
  selector: 'hala-emails',
  imports: [FormField, DatePipe],
  template: `
    <main class="email-page" dir="rtl">
      <header class="page-heading">
        <div><h1>البريد الإلكتروني</h1><p>صندوق واحد للمزامنة والرد داخل ملفات العملاء.</p></div>
        @if (capabilitiesLoaded()) {
          <span class="feature-state" [class.enabled]="featureEnabled()">{{ featureEnabled() ? 'المزامنة مفعلة' : 'المزامنة متوقفة' }}</span>
        }
      </header>

      @if (permissions.can('emails:manage')) {
        <section class="panel mailbox-panel">
          <h2>إعداد صندوق البريد</h2>
          <p class="hint">يلزم TLS: يستخدم IMAP التشفير المباشر على المنفذ 993 أو STARTTLS الإلزامي على 143. ويتطلب SMTP تشفيرًا مباشرًا أو STARTTLS. كلمة المرور تحفظ مشفرة ولا تظهر بعد الحفظ.</p>
          <form (submit)="saveMailbox($event)">
            <div class="form-grid">
              <label>خادم IMAP<input [formField]="fields.host" autocomplete="off" placeholder="imap.example.com" /></label>
              <label>منفذ IMAP<input type="number" [formField]="fields.imapPort" /></label>
              <label>خادم SMTP<input [formField]="fields.smtpHost" autocomplete="off" placeholder="smtp.example.com" /></label>
              <label>منفذ SMTP<input type="number" [formField]="fields.smtpPort" /></label>
              <label>اسم المستخدم<input [formField]="fields.username" autocomplete="username" /></label>
              <label>كلمة المرور<input type="password" [formField]="fields.password" [autocomplete]="mailbox()?.configured ? 'new-password' : 'current-password'" /></label>
              <label>اسم المرسل<input [formField]="fields.fromName" /></label>
              <label>عنوان المرسل<input type="email" dir="ltr" [formField]="fields.fromAddress" placeholder="support@example.com" /></label>
            </div>
            <label class="enable-row"><input type="checkbox" [formField]="fields.enabled" /> تفعيل هذا الصندوق للمزامنة والإرسال</label>
            @if (mailbox()?.configured) {
              <p class="configured-address">الصندوق الحالي: <span dir="ltr">{{ mailbox()?.username }}</span> · الإرسال من <span dir="ltr">{{ mailbox()?.fromAddress }}</span></p>
            }
            @if (mailbox()) {
              <dl class="mailbox-status">
                <div><dt>حالة المزامنة</dt><dd>{{ statusLabel(mailbox()!.syncStatus) }}</dd></div>
                <div><dt>آخر تحديث</dt><dd>{{ mailbox()?.lastSyncAt ? (mailbox()!.lastSyncAt | date:'medium') : 'لم يبدأ بعد' }}</dd></div>
                <div><dt>الزمن المستهدف</dt><dd>{{ mailbox()?.syncIntervalSeconds }} ثانية (مبدئي)</dd></div>
              </dl>
              @if (mailbox()?.lastError) { <p class="error" role="status">{{ mailbox()?.lastError }}</p> }
            }
            @if (saveError()) { <p class="error" role="alert">{{ saveError() }}</p> }
            @if (saveStatus()) { <p class="success" role="status">{{ saveStatus() }}</p> }
            <button type="submit" [disabled]="saving()">{{ saving() ? 'جارٍ الحفظ…' : 'حفظ الإعدادات' }}</button>
          </form>
        </section>
      }

      @if (permissions.can('emails:review')) {
        <section class="panel review-panel">
          <header><h2>طلبات ربط البريد</h2><button type="button" [disabled]="reviewLoading() || !featureEnabled()" (click)="loadReviewQueue()">تحديث القائمة</button></header>
          @if (!featureEnabled()) {
            <p class="hint">تظهر الرسائل هنا بعد تفعيل البريد في إعدادات النشر.</p>
          } @else if (reviewLoading()) { <p>جارٍ تحميل الرسائل…</p> }
          @else if (reviewError()) { <p class="error" role="alert">{{ reviewError() }}</p> }
          @else if (!reviewItems().length) { <p class="hint">لا توجد رسائل تنتظر الربط.</p> }
          @else {
            <div class="review-list">
              @for (item of reviewItems(); track item._id) {
                <article class="review-card">
                  <div class="review-heading">
                    <strong dir="ltr">{{ item.fromEmail || 'عنوان مرسل غير معروف' }}</strong>
                    <time>{{ item.timestamp | date:'dd/MM/yyyy HH:mm' }}</time>
                  </div>
                  <span class="match-label">{{ item.matchStatus === 'ambiguous' ? 'تطابق دقيق لأكثر من جهة' : 'لا يوجد تطابق دقيق' }}</span>
                  @if (item.subject) { <h3>{{ item.subject }}</h3> }
                  @if (item.text) { <p class="review-body" dir="auto">{{ item.text }}</p> }
                  @if (item.exactCandidates.length) {
                    <div class="suggestions"><strong>مطابقات العنوان الدقيقة — اختر جهة واحدة:</strong>
                      @for (contact of item.exactCandidates; track contact.contactId) {
                        <button type="button" (click)="linkToContact(item, contact.contactId)">{{ contact.name }}</button>
                      }
                    </div>
                  }
                  @if (item.domainSuggestions.length) {
                    <div class="suggestions"><strong>اقتراحات من النطاق نفسه؛ لا تربط تلقائيًا:</strong>
                      @for (contact of item.domainSuggestions; track contact.contactId + contact.email) {
                        <button type="button" (click)="linkToContact(item, contact.contactId)">{{ contact.name }} · <span dir="ltr">{{ contact.email }}</span></button>
                      }
                    </div>
                  }
                  <div class="manual-link">
                    <input #contactSearch type="search" placeholder="ابحث عن جهة اتصال بالاسم أو البريد" />
                    <button type="button" (click)="searchContacts(item._id, contactSearch.value)">بحث</button>
                  </div>
                  @for (contact of searchResults()[item._id] || []; track contact.contactId) {
                    <button class="contact-result" type="button" (click)="linkToContact(item, contact.contactId)">
                      {{ contact.name }}@if (contact.emails.length) { · <span dir="ltr">{{ contact.emails.join('، ') }}</span> }
                    </button>
                  }
                </article>
              }
            </div>
          }
        </section>
      }
    </main>
  `,
  styles: [`
    .email-page { max-width: 76rem; margin: 0 auto; padding: 1rem; display: grid; gap: 1rem; color: #19342e; }
    .page-heading, .panel > header { display: flex; justify-content: space-between; align-items: center; gap: 1rem; }
    h1, h2, h3, p { margin-block: .35rem; }
    h1 { font-size: 1.45rem; } h2 { font-size: 1.1rem; }
    .page-heading p, .hint { color: #667781; font-size: .9rem; }
    .panel { padding: 1rem; border: 1px solid #d9e3df; border-radius: .8rem; background: white; box-shadow: 0 2px 8px #173f3510; }
    .feature-state, .match-label { padding: .2rem .55rem; border-radius: 999px; background: #fff1da; color: #8a5600; font-size: .78rem; }
    .feature-state.enabled { background: #e2f2e9; color: #116149; }
    .form-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: .75rem; }
    label { display: grid; gap: .3rem; font-size: .85rem; }
    input:not([type=checkbox]) { min-width: 0; padding: .55rem .65rem; border: 1px solid #cbd5d1; border-radius: .45rem; font: inherit; }
    .enable-row { display: flex; align-items: center; margin-block: .85rem; }
    form button, .review-panel button { padding: .45rem .7rem; border: 1px solid #b8d4c8; border-radius: .45rem; background: #f2faf6; color: #116149; cursor: pointer; }
    button:disabled { opacity: .6; cursor: wait; }
    .configured-address { color: #667781; font-size: .82rem; }
    .mailbox-status { display: flex; flex-wrap: wrap; gap: .5rem 1.5rem; padding: .65rem 0; margin: 0; }
    .mailbox-status div { display: flex; gap: .45rem; } .mailbox-status dt { color: #667781; } .mailbox-status dd { margin: 0; }
    .error { color: #a02626; } .success { color: #116149; }
    .review-list { display: grid; gap: .75rem; margin-block-start: .75rem; }
    .review-card { display: grid; gap: .5rem; padding: .8rem; border: 1px solid #e1e7e4; border-radius: .65rem; }
    .review-heading { display: flex; justify-content: space-between; gap: 1rem; } .review-heading time { color: #667781; font-size: .78rem; }
    .review-body { max-height: 11rem; overflow: auto; white-space: pre-wrap; overflow-wrap: anywhere; }
    .suggestions { display: flex; align-items: center; flex-wrap: wrap; gap: .4rem; font-size: .8rem; }
    .manual-link { display: flex; gap: .4rem; } .manual-link input { flex: 1; }
    .contact-result { justify-self: start; text-align: right; }
    @media (max-width: 640px) { .form-grid { grid-template-columns: 1fr; } .page-heading, .review-heading { align-items: flex-start; flex-direction: column; } }
  `],
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class EmailsComponent implements OnInit {
  readonly permissions = inject(PermissionsStore);
  private readonly http = inject(HttpClient);
  readonly featureEnabled = signal(false);
  readonly capabilitiesLoaded = signal(false);
  readonly mailbox = signal<EmailMailboxView | null>(null);
  readonly reviewItems = signal<EmailReviewView[]>([]);
  readonly searchResults = signal<Record<string, ReviewContact[]>>({});
  readonly draft = signal({ host: '', imapPort: 993, smtpHost: '', smtpPort: 465, username: '', password: '',
    fromName: '', fromAddress: '', enabled: true });
  readonly fields = form(this.draft, path => {
    required(path.host); required(path.smtpHost); required(path.username); required(path.fromAddress);
  });
  readonly saving = signal(false);
  readonly saveError = signal('');
  readonly saveStatus = signal('');
  readonly reviewLoading = signal(false);
  readonly reviewError = signal('');

  ngOnInit(): void {
    if (this.permissions.can('emails:read')) {
      void firstValueFrom(this.http.get<{ enabled: boolean }>('/api/v1/emails/capabilities'))
        .then(result => {
          this.featureEnabled.set(result.enabled);
          this.capabilitiesLoaded.set(true);
          if (result.enabled && this.permissions.can('emails:review')) void this.loadReviewQueue();
        }).catch(() => this.capabilitiesLoaded.set(true));
    }
    if (this.permissions.can('emails:manage')) void this.loadMailbox();
  }

  private async loadMailbox(): Promise<void> {
    try {
      const mailbox = await firstValueFrom(this.http.get<EmailMailboxView>('/api/v1/emails/mailbox'));
      this.mailbox.set(mailbox);
      if (mailbox.configured) this.draft.update(current => ({ ...current, host: mailbox.host ?? '', imapPort: mailbox.imapPort ?? 993,
        smtpHost: mailbox.smtpHost ?? '', smtpPort: mailbox.smtpPort ?? 465, username: mailbox.username ?? '',
        fromName: mailbox.fromName ?? '', fromAddress: mailbox.fromAddress ?? '', enabled: mailbox.enabled }));
    } catch { this.saveError.set('تعذر تحميل إعدادات صندوق البريد.'); }
  }

  async saveMailbox(event: Event): Promise<void> {
    event.preventDefault();
    this.saving.set(true); this.saveError.set(''); this.saveStatus.set('');
    if (!this.mailbox()?.configured && !this.draft().password) {
      this.saveError.set('أدخل كلمة مرور صندوق البريد أول مرة.');
      this.saving.set(false);
      return;
    }
    try {
      const { password, ...configuration } = this.draft();
      const mailbox = await firstValueFrom(this.http.put<EmailMailboxView>('/api/v1/emails/mailbox', {
        ...configuration, ...(password ? { password } : {})
      }));
      this.mailbox.set(mailbox);
      this.draft.update(current => ({ ...current, password: '' }));
      this.saveStatus.set('حُفظت الإعدادات. ستبدأ المزامنة عند تفعيل الميزة في إعدادات النشر.');
    } catch { this.saveError.set('تعذر حفظ الإعدادات. راجع الحقول ومفتاح التشفير.'); }
    finally { this.saving.set(false); }
  }

  async loadReviewQueue(): Promise<void> {
    if (!this.featureEnabled()) return;
    this.reviewLoading.set(true); this.reviewError.set('');
    try { this.reviewItems.set(await firstValueFrom(this.http.get<EmailReviewView[]>('/api/v1/emails/review'))); }
    catch { this.reviewError.set('تعذر تحميل طلبات الربط.'); }
    finally { this.reviewLoading.set(false); }
  }

  async searchContacts(reviewId: string, value: string): Promise<void> {
    const q = value.trim();
    if (q.length < 2) { this.reviewError.set('أدخل حرفين على الأقل للبحث عن جهة.'); return; }
    try {
      const items = await firstValueFrom(this.http.get<ReviewContact[]>('/api/v1/emails/review/contacts', { params: { q } }));
      this.searchResults.update(current => ({ ...current, [reviewId]: items }));
      this.reviewError.set('');
    } catch { this.reviewError.set('تعذر البحث عن جهة الاتصال.'); }
  }

  async linkToContact(item: EmailReviewView, contactId: string): Promise<void> {
    try {
      await firstValueFrom(this.http.post(`/api/v1/emails/review/${item._id}/link`, { contactId }));
      this.reviewItems.update(items => items.filter(candidate => candidate._id !== item._id));
      this.searchResults.update(current => { const next = { ...current }; delete next[item._id]; return next; });
    } catch { this.reviewError.set('تعذر ربط الرسالة. تأكد من صلاحية الوصول إلى ملف العميل.'); }
  }

  statusLabel(status: EmailMailboxView['syncStatus']): string {
    return ({ not_configured: 'غير مهيأ', waiting: 'بانتظار التفعيل', connected: 'متصل', warning: 'يحتاج مراجعة الاتصال' })[status];
  }
}
