import { ChangeDetectionStrategy, Component, computed, DestroyRef, ElementRef, inject, OnInit, signal, viewChild } from '@angular/core';
import { FormField, form } from '@angular/forms/signals';
import { ScrollingModule } from '@angular/cdk/scrolling';
import { type ReportSettingsView } from '@hala/shared';
import { PermissionsStore } from '../../core/permissions.store';
import { DAY_NAMES, lastDays, scheduleLabel } from './report-schedule';
import { ReportsStore } from './reports.store';

interface SettingsDraft { weeklyHours: ReportSettingsView['weeklyHours']; holidays: string[] }

@Component({
  selector: 'hala-reports',
  imports: [FormField, ScrollingModule],
  template: `
    <section class="reports-page" dir="rtl" aria-labelledby="reports-title">
      <header class="page-heading">
        <h1 id="reports-title">التقارير</h1>
        @if (store.featureEnabled()) {
          <div class="actions">
            @if (canExport()) { <button type="button" class="plain" (click)="store.exportCsv()" [disabled]="store.loading() || !store.report()">تصدير CSV</button> }
            <button type="button" class="plain" (click)="refresh()" [disabled]="store.loading()">{{ store.loading() ? 'جارٍ التحديث…' : 'تحديث' }}</button>
          </div>
        }
      </header>

      @if (!store.featureEnabled()) {
        @if (store.loading()) { <p class="empty" role="status">جارٍ تحميل التقارير…</p> }
        @else if (store.error()) { <p class="error" role="alert">{{ store.error() }}</p> }
        @else { <section class="card notice"><strong>ميزة التقارير غير مفعلة</strong><p>يستطيع مسؤول التشغيل تفعيل مفتاح <code>reports</code> بعد مراجعة نطاق الإتاحة.</p></section> }
      } @else {
        <section class="card filters" aria-label="فلاتر التقرير">
          <div class="periods" role="group" aria-label="الفترة">
            @for (option of periods; track option.days) {
              <button type="button" [attr.aria-pressed]="activePeriod() === option.days" (click)="setPeriod(option.days)">{{ option.label }}</button>
            }
          </div>
          <label>من<input type="date" [formField]="filterFields.fromDate" /></label>
          <label>إلى<input type="date" [formField]="filterFields.toDate" /></label>
          @if (datesChanged()) { <button type="button" class="primary" (click)="applyFilters()" [disabled]="store.loading()">تطبيق</button> }
          <label class="wide">رقم واتساب
            <select [value]="store.selectedAccountId()" (change)="changeAccount($event)">
              <option value="">كل الأرقام</option>
              @for (account of store.accounts(); track account._id) { <option [value]="account._id">{{ account.label }} · {{ account.phoneNumber || 'بدون رقم ظاهر' }}</option> }
            </select>
          </label>
          @if (store.users().length) {
            <label class="wide">الموظف
              <select [value]="store.selectedUserId()" (change)="changeEmployee($event)">
                <option value="">كل الموظفين</option>
                @for (user of store.users(); track user._id) { <option [value]="user._id" [selected]="user._id === store.selectedUserId()">{{ user.name }}</option> }
              </select>
            </label>
          }
        </section>

        @if (store.error()) { <p class="error" role="alert">{{ store.error() }}</p> }
        @if (store.report(); as report) {
          @if (!report.settingsConfirmed) {
            <p class="hint" role="note">
              <span>أوقات الرد محسوبة على ساعات عمل افتراضية لم تُعتمد بعد.</span>
              @if (canManageSettings()) { <button type="button" (click)="openSettings()">مراجعة ساعات العمل</button> }
            </p>
          }

          <div class="results" [class.refreshing]="store.loading()" [attr.aria-busy]="store.loading()">
            <h2 id="attention-title">يحتاج إلى انتباهك</h2>
            <section class="metrics" aria-labelledby="attention-title">
              <article [class.alert]="report.totals.unansweredCycles > 0"><strong>{{ report.totals.unansweredCycles }}</strong><span>بانتظار الرد</span></article>
              <article [class.alert]="report.totals.lateReplies > 0"><strong>{{ report.totals.lateReplies }}</strong><span>ردود متأخرة</span></article>
              <article [class.alert]="report.totals.overdueFollowUps > 0"><strong>{{ report.totals.overdueFollowUps }}</strong><span>متابعات متأخرة</span></article>
              <article [class.alert]="report.totals.missedCalls > 0"><strong>{{ report.totals.missedCalls }}</strong><span>مكالمات فائتة</span></article>
            </section>

            <h2 id="activity-title">النشاط</h2>
            <section class="metrics" aria-labelledby="activity-title">
              <article><strong>{{ report.totals.conversations }}</strong><span>محادثات</span></article>
              <article><strong>{{ report.totals.inboundMessages }}</strong><span>رسائل واردة</span></article>
              <article><strong>{{ report.totals.outboundMessages }}</strong><span>رسائل صادرة</span></article>
              <article>
                <strong>{{ minutes(report.totals.averageFirstReplyMinutes) }}@if (report.totals.averageFirstReplyMinutes !== null) { <small> دقيقة</small> }</strong>
                <span>متوسط أول رد</span>
              </article>
            </section>

            @if (!report.accounts.length) { <p class="card empty">لا توجد أرقام ضمن صلاحياتك أو لا توجد بيانات في هذه الفترة.</p> }
            @else if (report.accounts.length > 1) {
              <h2 id="accounts-title">حسب رقم واتساب</h2>
              <section class="card accounts" aria-labelledby="accounts-title">
                <div class="table-head" aria-hidden="true">
                  <span>الرقم</span><span>محادثات</span><span>واردة</span><span>صادرة</span><span>أول رد</span><span>بلا رد</span><span>ردود متأخرة</span><span>متابعات متأخرة</span><span>مكالمات فائتة</span>
                </div>
                <cdk-virtual-scroll-viewport [itemSize]="rowHeight()" [style.height.px]="listHeight()" class="account-list" aria-label="تفصيل مؤشرات الأرقام">
                  <article class="account-row" [style.height.px]="rowHeight()" *cdkVirtualFor="let account of report.accounts; trackBy: trackAccount">
                    <div class="account-name"><strong>{{ account.accountLabel }}</strong><small dir="ltr">{{ account.phoneNumber || 'رقم غير محدد' }}</small></div>
                    <span><small>محادثات</small>{{ account.conversations }}</span>
                    <span><small>واردة</small>{{ account.inboundMessages }}</span>
                    <span><small>صادرة</small>{{ account.outboundMessages }}</span>
                    <span><small>أول رد (دقيقة)</small>{{ minutes(account.averageFirstReplyMinutes) }}</span>
                    <span [class.warn]="account.unansweredCycles > 0"><small>بلا رد</small>{{ account.unansweredCycles }}</span>
                    <span [class.warn]="account.lateReplies > 0"><small>ردود متأخرة</small>{{ account.lateReplies }}</span>
                    <span [class.warn]="account.overdueFollowUps > 0"><small>متابعات متأخرة</small>{{ account.overdueFollowUps }}</span>
                    <span [class.warn]="account.missedCalls > 0"><small>مكالمات فائتة</small>{{ account.missedCalls }}</span>
                  </article>
                </cdk-virtual-scroll-viewport>
              </section>
            }
          </div>

          <details class="card fold">
            <summary><strong>كيف تُحسب هذه الأرقام؟</strong></summary>
            <ul>
              <li>أول رد هو أول رد ناجح من موظف بعد أول رسالة واردة. الرسائل الواردة المتتالية لا تعيد بدء الحساب.</li>
              <li>الرد المتأخر هو ما تجاوز {{ report.lateThresholdMinutes }} دقيقة من وقت العمل.</li>
              <li>وقت العمل: {{ scheduleLabel(report.settings.weeklyHours) }} بتوقيت القاهرة، وعدد العطلات المسجلة {{ report.settings.holidays.length }}.</li>
              <li>المحادثات التي ما زالت بانتظار الرد لا تدخل في متوسط أول رد.</li>
              <li>المتابعات المتأخرة تُقاس عند نهاية الفترة، أو الآن إن لم تنتهِ بعد.</li>
              <li>عند اختيار موظف، تظهر المحادثات التي رد فيها والمتابعات المسندة إليه. أما «بانتظار الرد» و«المكالمات الفائتة» فتبقى لكل الرقم.</li>
            </ul>
          </details>
        } @else if (store.loading()) { <p class="card empty" role="status">جارٍ حساب المؤشرات…</p> }
        @else if (!store.error()) { <p class="card empty">اختر الفترة المطلوبة لعرض المؤشرات.</p> }

        @if (canManageSettings() && store.settings(); as settings) {
          <details #settingsPanel class="card fold">
            <summary>
              <strong>ساعات العمل والعطلات</strong>
              <span class="fold-note">{{ scheduleLabel(settings.weeklyHours) }}</span>
              <span class="badge" [class.pending]="!settings.confirmed">{{ settings.confirmed ? 'معتمدة' : 'غير معتمدة' }}</span>
            </summary>
            <form (submit)="saveSettings($event)">
              <p class="muted">تُستخدم لحساب وقت الرد فقط، بتوقيت القاهرة.</p>
              <div class="days">
                @for (day of draft().weeklyHours; track day.day; let index = $index) {
                  <div class="day-row" [class.off]="!day.enabled">
                    <label class="check"><input type="checkbox" [formField]="settingsFields.weeklyHours[index]!.enabled" /> {{ dayNames[day.day] }}</label>
                    @if (day.enabled) {
                      <span class="times">
                        <input type="time" [attr.aria-label]="'بداية العمل يوم ' + dayNames[day.day]" [formField]="settingsFields.weeklyHours[index]!.start" />
                        <span>إلى</span>
                        <input type="time" [attr.aria-label]="'نهاية العمل يوم ' + dayNames[day.day]" [formField]="settingsFields.weeklyHours[index]!.end" />
                      </span>
                    } @else { <span class="muted">إجازة</span> }
                  </div>
                }
              </div>
              <div class="holidays">
                <label>إضافة عطلة رسمية<input #holidayInput type="date" /></label>
                <button type="button" class="plain" (click)="addHoliday(holidayInput)">إضافة</button>
                @if (draft().holidays.length) {
                  <ul aria-label="العطلات المسجلة">
                    @for (holiday of draft().holidays; track holiday) {
                      <li><span dir="ltr">{{ holiday }}</span><button type="button" [attr.aria-label]="'حذف عطلة ' + holiday" (click)="removeHoliday(holiday)">×</button></li>
                    }
                  </ul>
                }
              </div>
              <div class="save-row">
                <button class="primary" type="submit" [disabled]="store.loading()">{{ settings.confirmed ? 'حفظ' : 'حفظ واعتماد' }}</button>
                @if (saved()) { <span class="saved" role="status">تم الحفظ</span> }
              </div>
            </form>
          </details>
        }
      }
    </section>
  `,
  styles: [`
    :host { display: block; }
    .reports-page { max-width: 68rem; margin: auto; padding: 1.25rem clamp(.75rem, 3vw, 2rem) 3rem; color: #19342e; }
    .page-heading, .actions { display: flex; align-items: center; justify-content: space-between; gap: .5rem; }
    .page-heading { margin-block-end: 1rem; }
    h1 { margin: 0; font-size: 1.5rem; }
    h2 { margin: 1.5rem 0 .6rem; font-size: .95rem; font-weight: 600; color: #557069; }
    .card { border: 1px solid #e1e9e5; border-radius: .9rem; background: #fff; }
    button { min-height: 2.5rem; padding: .45rem 1rem; border: 1px solid transparent; border-radius: .6rem; font: inherit; font-size: .9rem; }
    button:focus-visible, summary:focus-visible { outline: 2px solid #176f57; outline-offset: 2px; }
    .primary { background: #0d7664; color: #fff; }
    .plain { background: #fff; border-color: #d3dfda; color: #28564a; }
    .muted { margin: 0; color: #60736c; font-size: .88rem; }

    .filters { display: flex; flex-wrap: wrap; align-items: end; gap: .75rem; padding: .9rem 1rem; }
    label { display: grid; gap: .3rem; color: #60736c; font-size: .82rem; }
    input:not([type='checkbox']), select { width: auto; min-height: 2.5rem; padding-block: .35rem; border: 1px solid #d3dfda; border-radius: .6rem; font: inherit; font-size: .9rem; }
    select:not([multiple]) { padding-inline: .8rem 2.3rem; }
    .wide { flex: 1 1 11rem; } .wide select { width: 100%; }
    .periods { display: inline-flex; gap: .2rem; padding: .2rem; border-radius: .65rem; background: #edf2f0; }
    .periods button { min-height: 2.1rem; padding: .2rem .8rem; background: transparent; color: #48615a; }
    .periods button[aria-pressed='true'] { background: #fff; color: #005c4b; font-weight: 600; box-shadow: 0 1px 3px #123e3526; }

    .hint { display: flex; flex-wrap: wrap; align-items: center; gap: .25rem .75rem; margin: .9rem 0 0; padding: .3rem 1rem; border-radius: .7rem; background: #fdf8ec; color: #6d5417; font-size: .88rem; }
    .hint span { padding-block: .4rem; }
    .hint button { padding: .2rem 0; background: none; color: #0b6b56; font-weight: 600; text-decoration: underline; text-underline-offset: .2rem; }
    .results { transition: opacity .15s; } .results.refreshing { opacity: .55; }
    .metrics { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: .75rem; }
    .metrics article { display: grid; gap: .2rem; padding: 1rem 1.1rem; border: 1px solid #e1e9e5; border-radius: .9rem; background: #fff; }
    .metrics strong { font-size: 1.7rem; font-weight: 650; line-height: 1.2; font-variant-numeric: tabular-nums; }
    .metrics strong small { font-size: .85rem; font-weight: 400; color: #60736c; }
    .metrics span { color: #60736c; font-size: .88rem; }
    .metrics .alert strong { color: #b3412e; }

    .accounts { overflow: hidden; }
    .table-head, .account-row { display: grid; grid-template-columns: minmax(9rem, 2fr) repeat(8, minmax(0, 1fr)); gap: .5rem; align-items: center; box-sizing: border-box; padding-inline: 1rem; }
    .table-head { padding-block: .7rem; background: #f7faf8; color: #60736c; font-size: .78rem; }
    .account-row { border-block-start: 1px solid #edf2ef; font-variant-numeric: tabular-nums; }
    .account-row > span > small { display: none; }
    .account-name { display: grid; justify-items: start; gap: .1rem; min-width: 0; } .account-name small { color: #60736c; }
    .account-name strong { max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 600; }
    .warn { color: #b3412e; font-weight: 600; }

    .fold { margin-block-start: 1rem; }
    .fold summary { display: flex; align-items: center; gap: .75rem; min-height: 3.25rem; padding: .5rem 1rem; cursor: pointer; list-style: none; }
    .fold summary::-webkit-details-marker { display: none; }
    .fold summary::after { content: ''; flex: 0 0 .45rem; height: .45rem; margin-inline-start: auto; border: solid #60736c; border-width: 0 1.5px 1.5px 0; transform: rotate(45deg); }
    .fold[open] summary::after { transform: rotate(-135deg); }
    .fold summary strong { font-weight: 600; font-size: .95rem; }
    .fold > ul { display: grid; gap: .45rem; margin: 0; padding: 0 2.2rem 1.1rem 1rem; color: #48615a; font-size: .9rem; line-height: 1.7; }
    .fold-note { color: #60736c; font-size: .85rem; }
    .badge { padding: .15rem .6rem; border-radius: 1rem; background: #e6f5ec; color: #23754f; font-size: .78rem; white-space: nowrap; } .badge.pending { background: #fdf1d9; color: #7a570f; }
    .fold form { display: grid; gap: 1rem; padding: 0 1rem 1.1rem; }
    .days { border: 1px solid #e6eeea; border-radius: .7rem; }
    .day-row { display: flex; align-items: center; justify-content: space-between; gap: .75rem; min-height: 3.4rem; padding: .35rem .9rem; } .day-row + .day-row { border-block-start: 1px solid #edf2ef; }
    .check { display: inline-flex; align-items: center; gap: .6rem; min-height: 2.5rem; color: #19342e; font-size: .95rem; cursor: pointer; } .check input { width: 1.1rem; height: 1.1rem; }
    .off .check { color: #60736c; }
    .times { display: inline-flex; align-items: center; gap: .5rem; color: #60736c; font-size: .85rem; } .times input { width: 8.2rem; }
    .holidays { display: flex; flex-wrap: wrap; align-items: end; gap: .6rem; }
    .holidays ul { display: flex; flex-wrap: wrap; flex-basis: 100%; gap: .4rem; margin: 0; padding: 0; list-style: none; }
    .holidays li { display: inline-flex; align-items: center; padding-inline-start: .8rem; border-radius: 2rem; background: #edf2f0; font-size: .88rem; }
    .holidays li button { min-height: 2.25rem; width: 2.25rem; padding: 0; background: none; color: #60736c; font-size: 1.1rem; }
    .save-row { display: flex; align-items: center; gap: .8rem; } .saved { color: #23754f; font-size: .9rem; }
    .notice { padding: 1rem; } .notice p { margin: .4rem 0 0; color: #60736c; }
    .error { padding: .8rem 1rem; color: #982d27; background: #fff1ef; border-radius: .7rem; }
    .empty { margin-block: 1rem; padding: 2.5rem 1rem; color: #60736c; text-align: center; }

    @media (max-width: 800px) {
      .metrics { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: .6rem; }
      .metrics article { padding: .8rem .9rem; } .metrics strong { font-size: 1.45rem; }
      .periods { flex: 1 1 100%; } .periods button { flex: 1; padding-inline: .3rem; }
      .filters label { flex: 1 1 8rem; min-width: 0; } .filters input { width: 100%; min-width: 0; } .filters .primary { flex: 1 1 100%; }
      .table-head { display: none; }
      .account-row { grid-template-columns: repeat(4, minmax(0, 1fr)); align-content: center; gap: .7rem .5rem; }
      .account-row > span { display: grid; align-content: start; } .account-row > span > small { display: block; color: #60736c; font-size: .72rem; font-weight: 400; }
      .account-name { grid-column: 1 / -1; }
      .fold-note { display: none; }
    }
    @media (max-width: 420px) { .day-row { flex-wrap: wrap; gap: 0 .75rem; } .times { flex: 1 1 100%; padding-block-end: .5rem; } .times input { flex: 1; width: 0; min-width: 0; padding-inline: .5rem; } }
  `],
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class ReportsComponent implements OnInit {
  readonly store = inject(ReportsStore);
  readonly permissions = inject(PermissionsStore);
  readonly dayNames = DAY_NAMES;
  readonly scheduleLabel = scheduleLabel;
  readonly periods = [{ days: 7, label: '7 أيام' }, { days: 30, label: '30 يومًا' }, { days: 90, label: '90 يومًا' }];
  readonly draft = signal<SettingsDraft>({ weeklyHours: [], holidays: [] });
  readonly settingsFields = form(this.draft);
  readonly filterDraft = signal({ fromDate: '', toDate: '' });
  readonly filterFields = form(this.filterDraft);
  private readonly savedDraft = signal<SettingsDraft | null>(null);
  readonly saved = computed(() => this.savedDraft() === this.draft());
  readonly datesChanged = computed(() =>
    this.filterDraft().fromDate !== this.store.fromDate() || this.filterDraft().toDate !== this.store.toDate());
  readonly activePeriod = computed(() => this.periods.find(({ days }) => {
    const range = lastDays(days);
    return range.fromDate === this.store.fromDate() && range.toDate === this.store.toDate();
  })?.days);
  readonly canExport = () => this.permissions.can('reports:export');
  readonly canManageSettings = () => this.permissions.can('reports:manage_settings');
  private readonly settingsPanel = viewChild<ElementRef<HTMLDetailsElement>>('settingsPanel');

  // Virtual scrolling needs a fixed row height, and a phone row stacks its figures.
  private readonly narrow = signal(false);
  readonly rowHeight = computed(() => this.narrow() ? 176 : 64);
  readonly listHeight = computed(() => Math.min((this.store.report()?.accounts.length ?? 0) * this.rowHeight(), this.narrow() ? 528 : 448));

  constructor() {
    const query = window.matchMedia('(max-width: 800px)');
    const update = (): void => this.narrow.set(query.matches);
    update();
    query.addEventListener('change', update);
    inject(DestroyRef).onDestroy(() => query.removeEventListener('change', update));
  }

  async ngOnInit(): Promise<void> {
    this.syncFilters();
    await this.store.init();
    this.syncSettings();
  }

  setPeriod(days: number): void {
    const { fromDate, toDate } = lastDays(days);
    void this.store.setDates(fromDate, toDate);
    this.syncFilters();
  }
  applyFilters(): void { void this.store.setDates(this.filterDraft().fromDate, this.filterDraft().toDate); }
  changeAccount(event: Event): void { void this.store.setAccount((event.target as HTMLSelectElement).value); }
  changeEmployee(event: Event): void { void this.store.setEmployee((event.target as HTMLSelectElement).value); }
  refresh(): void { void this.store.loadReport(); }
  minutes(value: number | null): string {
    return value === null ? '—' : new Intl.NumberFormat('en', { maximumFractionDigits: 1 }).format(value);
  }
  trackAccount(_index: number, account: { accountId: string }): string { return account.accountId; }

  openSettings(): void {
    const panel = this.settingsPanel()?.nativeElement;
    if (!panel) return;
    panel.open = true;
    panel.scrollIntoView({ block: 'start' });
    panel.querySelector('summary')?.focus({ preventScroll: true });
  }
  addHoliday(input: HTMLInputElement): void {
    const date = input.value;
    if (!date) return;
    this.draft.update(draft => ({ ...draft, holidays: [...new Set([...draft.holidays, date])].sort() }));
    input.value = '';
  }
  removeHoliday(date: string): void {
    this.draft.update(draft => ({ ...draft, holidays: draft.holidays.filter(holiday => holiday !== date) }));
  }
  async saveSettings(event: Event): Promise<void> {
    event.preventDefault();
    // Keep the entered hours when saving fails so they can be corrected.
    if (!await this.store.saveSettings({ weeklyHours: this.draft().weeklyHours, holidays: this.draft().holidays })) return;
    this.syncSettings();
    this.savedDraft.set(this.draft());
  }

  private syncFilters(): void { this.filterDraft.set({ fromDate: this.store.fromDate(), toDate: this.store.toDate() }); }
  private syncSettings(): void {
    const settings = this.store.settings();
    if (settings) this.draft.set({ weeklyHours: settings.weeklyHours.map(day => ({ ...day })), holidays: [...settings.holidays] });
  }
}
