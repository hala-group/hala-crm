import { ChangeDetectionStrategy, Component, inject, OnInit, signal } from '@angular/core';
import { FormField, form } from '@angular/forms/signals';
import { ScrollingModule } from '@angular/cdk/scrolling';
import { type ReportSettingsView } from '@hala/shared';
import { PermissionsStore } from '../../core/permissions.store';
import { ReportsStore } from './reports.store';

interface SettingsDraft { weeklyHours: ReportSettingsView['weeklyHours']; holidaysText: string }

@Component({
  selector: 'hala-reports',
  imports: [FormField, ScrollingModule],
  template: `
    <main class="reports-page" dir="rtl">
      <header class="page-heading">
        <div><p class="eyebrow">متابعة الأداء التشغيلي</p><h1>تقارير الإدارة</h1>
          <p>الأرقام المتاحة لك فقط، مع تعريف واضح لدورة الرد والمتابعات والمكالمات.</p></div>
        <div class="actions">
          @if (canExport()) { <button type="button" class="secondary" (click)="store.exportCsv()" [disabled]="store.loading() || !store.report()">تصدير CSV</button> }
          <button type="button" class="primary" (click)="refresh()" [disabled]="store.loading()">{{ store.loading() ? 'جارٍ التحديث…' : 'تحديث التقرير' }}</button>
        </div>
      </header>

      @if (!store.featureEnabled()) {
        <section class="notice"><strong>ميزة التقارير غير مفعلة</strong><p>يستطيع مسؤول التشغيل تفعيل مفتاح <code>reports</code> بعد مراجعة نطاق الإتاحة.</p></section>
      } @else {
        <section class="filters" aria-label="فلاتر التقرير">
          <label>من تاريخ القاهرة<input type="date" [formField]="filterFields.fromDate" /></label>
          <label>إلى تاريخ القاهرة<input type="date" [formField]="filterFields.toDate" /></label>
          <label>رقم واتساب
            <select [value]="store.selectedAccountId()" (change)="changeAccount($event)">
              <option value="">كل الأرقام المتاحة</option>
              @for (account of store.accounts(); track account._id) { <option [value]="account._id">{{ account.label }} · {{ account.phoneNumber || 'بدون رقم ظاهر' }}</option> }
            </select>
          </label>
          @if (store.users().length) {
            <label>الموظف
              <select [value]="store.selectedUserId()" (change)="changeEmployee($event)">
                <option value="">كل الموظفين</option>
                @for (user of store.users(); track user._id) { <option [value]="user._id" [selected]="user._id === store.selectedUserId()">{{ user.name }}</option> }
              </select>
            </label>
          }
          <button type="button" class="primary" (click)="applyFilters()" [disabled]="store.loading()">تطبيق الفترة</button>
        </section>

        @if (store.error()) { <p class="error" role="alert">{{ store.error() }}</p> }
        @if (store.report(); as report) {
          <section class="definition" [class.provisional]="!report.settingsConfirmed" role="note">
            <strong>{{ report.settingsConfirmed ? 'ساعات العمل معتمدة' : 'ساعات العمل افتراضية وتحتاج اعتمادًا' }}</strong>
            <span>أول رد بشري ناجح بعد أول رسالة واردة؛ الوارد المتتابع لا يعيد المؤقت. الرد المتأخر يتجاوز {{ report.lateThresholdMinutes }} دقيقة عمل.</span>
            <span>وقت العمل: {{ scheduleLabel(report.settings.weeklyHours) }} · المنطقة الزمنية {{ report.timeZone }} · العطلات المسجلة: {{ report.settings.holidays.length }}</span>
            <span>الانتظار المفتوح يظهر منفصلًا ويُستبعد من المتوسط. المتابعات تقاس عند نهاية الفترة، أو الآن إن لم تنته بعد، والمكالمات الفائتة تبقى على مستوى الرقم.</span>
          </section>

          <section class="summary-grid" aria-label="ملخص المؤشرات">
            <article><span>المحادثات</span><strong>{{ report.totals.conversations }}</strong></article>
            <article><span>الرسائل الواردة</span><strong>{{ report.totals.inboundMessages }}</strong></article>
            <article><span>الرسائل الصادرة الناجحة</span><strong>{{ report.totals.outboundMessages }}</strong></article>
            <article><span>متوسط أول رد · دقيقة عمل</span><strong>{{ minutes(report.totals.averageFirstReplyMinutes) }}</strong></article>
            <article class="late"><span>ردود تجاوزت العتبة</span><strong>{{ report.totals.lateReplies }}</strong></article>
            <article><span>دورات انتظار بلا رد</span><strong>{{ report.totals.unansweredCycles }}</strong></article>
            <article class="late"><span>متابعات متأخرة عند نهاية الفترة</span><strong>{{ report.totals.overdueFollowUps }}</strong></article>
            <article><span>مكالمات فائتة</span><strong>{{ report.totals.missedCalls }}</strong></article>
          </section>

          <section class="account-section">
            <div class="section-heading"><div><h2>التفصيل حسب رقم واتساب</h2>
              <p>عند اختيار موظف، تعرض المحادثات التي أرسل فيها ردًا ناجحًا خلال الفترة وتُنسب المتابعات إلى مالكها عند نهايتها. الانتظار بلا رد والمكالمات الفائتة غير منسوبين لموظف، لذلك يبقيان على مستوى الرقم.</p></div></div>
            @if (!report.accounts.length) { <p class="empty">لا توجد أرقام ضمن صلاحياتك أو لا توجد بيانات في هذه الفترة.</p> }
            @else {
              <div class="table-head"><span>رقم العمل</span><span>محادثات</span><span>واردة / صادرة</span><span>متوسط أول رد</span><span>متأخرة / بلا رد</span><span>متابعات / مكالمات</span></div>
              <cdk-virtual-scroll-viewport itemSize="68" class="account-list" aria-label="تفصيل مؤشرات الأرقام">
                <article class="account-row" *cdkVirtualFor="let account of report.accounts; trackBy: trackAccount">
                  <div class="account-name"><strong>{{ account.accountLabel }}</strong><small>{{ account.phoneNumber || 'رقم غير محدد' }}</small></div>
                  <span>{{ account.conversations }}</span>
                  <span>{{ account.inboundMessages }} / {{ account.outboundMessages }}</span>
                  <span>{{ minutes(account.averageFirstReplyMinutes) }} دقيقة</span>
                  <span>{{ account.lateReplies }} / {{ account.unansweredCycles }}</span>
                  <span>{{ account.overdueFollowUps }} / {{ account.missedCalls }}</span>
                </article>
              </cdk-virtual-scroll-viewport>
            }
          </section>
        } @else if (!store.loading() && !store.error()) { <p class="empty">اختر الفترة المطلوبة لعرض المؤشرات.</p> }

        @if (canManageSettings() && store.settings(); as settings) {
          <section class="settings-section">
            <div class="section-heading"><div><h2>ساعات العمل والعطلات</h2>
              <p>حفظ الإعدادات يؤكد اعتمادها لهذا المستأجر، وتُستخدم لحساب دقائق الرد فقط.</p></div>
              @if (settings.confirmed) { <span class="confirmed">معتمدة</span> } @else { <span class="provisional-badge">افتراضية</span> }
            </div>
            <form (submit)="saveSettings($event)">
              <div class="hours-grid">
                @for (day of draft().weeklyHours; track day.day; let index = $index) {
                  <div class="day-row">
                    <strong>{{ dayNames[day.day] }}</strong>
                    <label class="check"><input type="checkbox" [formField]="settingsFields.weeklyHours[index]!.enabled" /> يوم عمل</label>
                    <label>من <input type="time" [formField]="settingsFields.weeklyHours[index]!.start" /></label>
                    <label>إلى <input type="time" [formField]="settingsFields.weeklyHours[index]!.end" /></label>
                  </div>
                }
              </div>
              <label class="holidays">العطلات الرسمية — تاريخ واحد في كل سطر بصيغة YYYY-MM-DD
                <textarea [formField]="settingsFields.holidaysText" rows="4" placeholder="2026-01-07"></textarea>
              </label>
              <button class="primary" type="submit" [disabled]="store.loading()">حفظ واعتماد ساعات العمل</button>
            </form>
          </section>
        }
      }
    </main>
  `,
  styles: [`
    .reports-page { max-width: 1400px; margin: auto; padding: 2rem clamp(1rem,4vw,3rem); color: #19342e; }
    .page-heading,.section-heading,.actions { display:flex; align-items:center; justify-content:space-between; gap:1rem; }
    .page-heading { margin-block-end:1.4rem; } h1,h2,p { margin-block:0 .5rem; } h1 { font-size:clamp(1.7rem,3vw,2.3rem); }
    .eyebrow { color:#16806a; font-weight:700; } .page-heading p,.section-heading p { color:#64736f; }
    button { border:0; border-radius:.7rem; padding:.72rem 1rem; font:inherit; cursor:pointer; }
    button:disabled { opacity:.55; cursor:wait; } .primary { background:#0d7664; color:white; } .secondary { background:#eef5f2; color:#164b40; }
    .filters { display:flex; flex-wrap:wrap; align-items:end; gap:.85rem; padding:1rem; border:1px solid #dce7e2; border-radius:1rem; background:#fff; margin-block:1rem; }
    label { display:grid; gap:.38rem; color:#52645d; font-size:.9rem; } input,select,textarea { min-height:2.6rem; min-width:10rem; padding:.5rem .65rem; border:1px solid #cbd8d2; border-radius:.55rem; background:white; color:#19342e; font:inherit; }
    .notice,.definition,.settings-section,.account-section { margin-block:1rem; padding:1rem; border:1px solid #dce7e2; border-radius:1rem; background:white; }
    .notice { background:#fff8e9; border-color:#f0dba7; }.notice p { margin-block-start:.4rem; }
    .definition { display:grid; gap:.35rem; line-height:1.55; background:#f0f8f4; }.definition.provisional { background:#fff8e9; border-color:#f0dba7; }
    .summary-grid { display:grid; grid-template-columns:repeat(auto-fit,minmax(175px,1fr)); gap:.75rem; margin-block:1rem; }
    .summary-grid article { min-height:6.1rem; display:grid; align-content:space-between; gap:.5rem; padding:1rem; border:1px solid #dce7e2; border-radius:.9rem; background:white; }
    .summary-grid article span { color:#63736d; font-size:.9rem; }.summary-grid article strong { font-size:1.65rem; }.summary-grid .late { border-color:#f0c9c5; background:#fff7f6; }
    .section-heading { margin-block-end:1rem; }.table-head,.account-row { display:grid; grid-template-columns:1.5fr .7fr 1fr 1fr 1fr 1fr; gap:.75rem; align-items:center; }
    .table-head { padding:.65rem .9rem; color:#66766f; font-size:.82rem; border-bottom:1px solid #e4ebe7; }.account-list { height:min(420px,55vh); min-height:140px; }
    .account-row { min-height:68px; padding:.6rem .9rem; border-bottom:1px solid #edf1ef; }.account-name { display:grid; gap:.2rem; }.account-name small { color:#6d7a76; }
    .settings-section form { display:grid; gap:1rem; }.hours-grid { display:grid; gap:.5rem; }.day-row { display:grid; grid-template-columns:1fr 1fr 1fr 1fr; align-items:center; gap:.75rem; padding:.6rem; background:#f8faf9; border-radius:.65rem; }.day-row label,.check { display:flex; align-items:center; gap:.4rem; }
    .day-row input[type=time] { min-width:0; }.day-row input[type=checkbox] { min-width:1rem; min-height:1rem; }.holidays textarea { width:100%; resize:vertical; }.confirmed,.provisional-badge { border-radius:99px; padding:.4rem .7rem; background:#e6f5ec; color:#23754f; }.provisional-badge { background:#fff0d6; color:#835b0b; }
    .error { padding:.8rem; color:#982d27; background:#fff1ef; border-radius:.6rem; }.empty { color:#65746f; padding:1.5rem; text-align:center; }
    @media (max-width:800px) { .page-heading { align-items:flex-start; flex-direction:column; }.table-head { display:none; }.account-row { grid-template-columns:1fr 1fr; padding-block:1rem; }.day-row { grid-template-columns:1fr 1fr; } }
  `],
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class ReportsComponent implements OnInit {
  readonly store = inject(ReportsStore);
  readonly permissions = inject(PermissionsStore);
  readonly dayNames = ['الأحد', 'الإثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];
  readonly draft = signal<SettingsDraft>({ weeklyHours: [], holidaysText: '' });
  readonly settingsFields = form(this.draft);
  readonly filterDraft = signal({ fromDate: '', toDate: '' });
  readonly filterFields = form(this.filterDraft);
  readonly canExport = () => this.permissions.can('reports:export');
  readonly canManageSettings = () => this.permissions.can('reports:manage_settings');

  async ngOnInit(): Promise<void> {
    await this.store.init();
    this.filterDraft.set({ fromDate: this.store.fromDate(), toDate: this.store.toDate() });
    const settings = this.store.settings();
    if (settings) this.draft.set({ weeklyHours: settings.weeklyHours.map(day => ({ ...day })), holidaysText: settings.holidays.join('\n') });
  }

  applyFilters(): void { void this.store.setDates(this.filterDraft().fromDate, this.filterDraft().toDate); }
  changeAccount(event: Event): void { void this.store.setAccount((event.target as HTMLSelectElement).value); }
  changeEmployee(event: Event): void { void this.store.setEmployee((event.target as HTMLSelectElement).value); }
  refresh(): void { void this.store.loadReport(); }
  minutes(value: number | null): string { return value === null ? '—' : new Intl.NumberFormat('ar-EG', { maximumFractionDigits: 2 }).format(value); }
  trackAccount(_index: number, account: { accountId: string }): string { return account.accountId; }
  scheduleLabel(hours: ReportSettingsView['weeklyHours']): string {
    const working = hours.filter(item => item.enabled).map(item => `${this.dayNames[item.day]} ${item.start}–${item.end}`);
    return working.length ? working.join('، ') : 'لا توجد ساعات عمل مسجلة';
  }
  async saveSettings(event: Event): Promise<void> {
    event.preventDefault();
    const holidays = this.draft().holidaysText.split(/\r?\n/).map(value => value.trim()).filter(Boolean);
    await this.store.saveSettings({ weeklyHours: this.draft().weeklyHours, holidays });
    const settings = this.store.settings();
    if (settings) this.draft.set({ weeklyHours: settings.weeklyHours.map(day => ({ ...day })), holidaysText: settings.holidays.join('\n') });
  }
}
