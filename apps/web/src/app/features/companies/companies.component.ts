import { ChangeDetectionStrategy, Component, computed, inject, OnInit, signal } from '@angular/core';
import { ScrollingModule } from '@angular/cdk/scrolling';
import { RouterLink } from '@angular/router';
import { AccountsStore } from '../accounts/accounts.store';
import { PermissionsStore } from '../../core/permissions.store';
import { CompaniesStore, type CompanyFilters } from './companies.store';
import { type CompanyImportCommitInput, type CompanyImportRowView } from '@hala/shared';

type ImportAction = 'create' | 'update' | 'ignore';
interface RowDecision { action: ImportAction; matchCompanyId?: string }

@Component({
  selector: 'hala-companies',
  imports: [ScrollingModule, RouterLink],
  template: `
    <main class="companies-page" dir="rtl">
      <header class="page-heading">
        <div><p class="eyebrow">بيانات ما قبل المحادثة</p><h1>الشركات</h1>
          <p>سجلات مرتبطة برقم العمل المحدد، ولا تنشئ جهة اتصال أو محادثة قبل أول تواصل.</p></div>
        <button type="button" class="secondary" (click)="refresh()" [disabled]="store.loading()">تحديث</button>
      </header>

      <section class="account-picker">
        <label for="company-account">رقم واتساب</label>
        <select id="company-account" [value]="store.accountId() ?? ''" (change)="selectAccount($event)">
          <option value="" disabled>اختر رقم العمل</option>
          @for (account of accounts.accounts(); track account._id) { <option [value]="account._id">{{ account.label }} · {{ account.phoneNumber || 'غير متصل' }}</option> }
        </select>
      </section>

      @if (store.error()) { <p class="error" role="alert">{{ store.error() }}</p> }
      @if (!store.featureEnabled()) { <p class="disabled-feature" role="status">ميزة الشركات غير مفعلة حاليًا لهذا الحساب. يفعّلها مسؤول التشغيل بمفتاح <code>companies-import</code>.</p> }
      @if (store.featureEnabled() && !permissions.can('accounts:read')) { <p class="empty">لا تملك صلاحية عرض أرقام واتساب المطلوبة للوصول إلى الشركات.</p> }

      @if (canImport()) {
        <section class="import-panel">
          <div class="section-heading"><div><h2>استيراد ملف شركات</h2><p>يدعم CSV بترميز UTF-8 وXLSX، حتى 500 صفًا و5 ميغابايت.</p></div>
            <label class="file-button">اختيار ملف<input type="file" accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" (change)="selectFile($event)" /></label>
          </div>
          @if (file(); as selectedFile) { <p class="file-name">{{ selectedFile.name }}</p> }

          @if (store.headerPreview(); as headers) {
            <div class="mapping-grid">
              <label>اسم الشركة <select #companyColumn><option value="">اختر عمودًا</option>@for (header of headers.headers; track $index) { <option [value]="$index">{{ header }}</option> }</select></label>
              <label>الدولة <select #countryColumn><option value="">اختر عمودًا</option>@for (header of headers.headers; track $index) { <option [value]="$index">{{ header }}</option> }</select></label>
              <label>القطاع <select #sectorColumn><option value="">بدون</option>@for (header of headers.headers; track $index) { <option [value]="$index">{{ header }}</option> }</select></label>
              <label>واتساب <select #whatsappColumn><option value="">بدون</option>@for (header of headers.headers; track $index) { <option [value]="$index">{{ header }}</option> }</select></label>
              <label>البريد <select #emailColumn><option value="">بدون</option>@for (header of headers.headers; track $index) { <option [value]="$index">{{ header }}</option> }</select></label>
              <label>ملاحظات <select #notesColumn><option value="">بدون</option>@for (header of headers.headers; track $index) { <option [value]="$index">{{ header }}</option> }</select></label>
            </div>
            <div class="sample-preview"><strong>عينة من الملف</strong>
              <div class="sample-scroll"><table><thead><tr>@for (header of headers.headers; track $index) { <th>{{ header }}</th> }</tr></thead>
                <tbody>@for (sample of headers.sampleRows; track sample.rowNumber) { <tr>@for (cell of sample.cells; track $index) { <td>{{ cell }}</td> }</tr> }</tbody></table></div>
            </div>
            <button type="button" (click)="preview(companyColumn.value, countryColumn.value, sectorColumn.value, whatsappColumn.value, emailColumn.value, notesColumn.value)" [disabled]="store.loading() || !file()">معاينة المطابقة</button>
          }

          @if (store.importPreview(); as preview) {
            <section class="preview-panel" aria-label="معاينة قرارات الاستيراد">
              <div class="section-heading"><div><h3>المعاينة</h3><p>بصمة الدفعة {{ preview.fingerprint.slice(0, 12) }}… · {{ preview.rows.length }} صفًا</p></div>
                <button type="button" class="quiet" (click)="clearPreview()">إلغاء المعاينة</button></div>
              <div class="counts">
                <article><span>جديدة</span><strong>{{ preview.counts.new }}</strong></article>
                <article><span>مكررة</span><strong>{{ preview.counts.duplicate }}</strong></article>
                <article><span>تعارض</span><strong>{{ preview.counts.ambiguous }}</strong></article>
                <article><span>غير صالحة</span><strong>{{ preview.counts.invalid }}</strong></article>
              </div>

              @if (preview.status === 'committed' && preview.result; as result) {
                <p class="success" role="status">اكتملت الدفعة: {{ result.created }} أُنشئت، {{ result.updated }} حُدثت، {{ result.ignored }} تم تجاهلها، {{ result.assigned }} أُسندت.</p>
              } @else {
                @if (preview.status === 'processing') { <p class="resume-note" role="status">الدفعة بدأت التنفيذ. إذا تعارض سجل مع تغييرات أحدث، غيّر ذلك الصف إلى «تجاهل» ثم استكمل؛ الصفوف التي حُفظت لا تتغير.</p> }
                <div class="assignment">
                  <label>الموظف أو الفريق
                    <select multiple size="4" [disabled]="preview.status === 'processing'" (change)="selectOwners($event)">
                      @for (owner of store.assignees(); track owner._id) { <option [value]="owner._id">{{ owner.name }}</option> }
                    </select>
                    <small>عند اختيار أكثر من موظف توزّع الصفوف المؤهلة بالتناوب.</small>
                  </label>
                  <label>الدولة المراد إسنادها <input type="text" [value]="countryFilter()" [disabled]="preview.status === 'processing'" (input)="updateCountry($event)" placeholder="اتركها فارغة لإسناد كل الصفوف" maxlength="100" /></label>
                </div>

                <div class="row-heading"><strong>قرارات الصفوف</strong><span>التجاهل هو الافتراضي للمكرر والمتعارض.</span></div>
                <cdk-virtual-scroll-viewport itemSize="116" class="preview-rows" aria-label="صفوف الملف">
                  <article class="preview-row" *cdkVirtualFor="let row of preview.rows; trackBy: trackRow" [class.invalid-row]="row.status === 'invalid'">
                    <div class="row-main"><strong>#{{ row.rowNumber }} · {{ row.companyName || 'اسم غير متوفر' }}</strong>
                      <span>{{ row.country || 'دولة غير متوفرة' }} · {{ statusLabel(row.status) }}</span>
                      <small>{{ row.reason || row.email || row.whatsapp || 'سجل جديد' }}</small></div>
                    <small class="assignment-preview">{{ assignmentPreview(row) }}</small>
                    <label>القرار<select [value]="decisionFor(row).action" [disabled]="preview.status === 'processing' && (decisionFor(row).action === 'ignore' || store.conflictRowNumber() !== row.rowNumber)" (change)="changeAction(row, $event)">
                      @if (preview.status === 'processing') {
                        <option [value]="decisionFor(row).action">{{ decisionLabel(decisionFor(row).action) }}</option>
                        @if (decisionFor(row).action !== 'ignore') { <option value="ignore">تجاهل الصف واستكمال الدفعة</option> }
                      } @else if (row.status === 'new') { <option value="create">إنشاء</option><option value="ignore">تجاهل</option> }
                      @else if (row.status !== 'invalid') {
                        <option value="ignore">تجاهل</option>
                        <option value="create">إنشاء سجل منفصل</option>
                        @if (row.candidates.length && permissions.can('companies:update', store.accountId() ?? undefined)) {
                          <option value="update">تحديث بعد المراجعة</option>
                        }
                      }
                      @else { <option value="ignore">تجاهل</option> }
                    </select></label>
                    @if (decisionFor(row).action === 'update' && row.candidates.length) {
                      <label>السجل المطابق<select [value]="decisionFor(row).matchCompanyId ?? ''" [disabled]="preview.status === 'processing'" (change)="changeMatch(row, $event)">
                        <option value="" disabled>اختر السجل</option>
                        @for (candidate of row.candidates; track candidate.company._id) {
                          <option [value]="candidate.company._id">{{ candidate.company.companyName }} · {{ candidate.company.country }}</option>
                        }
                      </select></label>
                    }
                    @for (candidate of row.candidates; track candidate.company._id) {
                      <details class="differences"><summary>الفروق مع {{ candidate.company.companyName }} ({{ candidate.differences.length }})</summary>
                        @if (candidate.differences.length) { @for (difference of candidate.differences; track difference.field) {
                          <p>{{ difference.field }}: {{ difference.current || 'فارغ' }} ← {{ difference.imported }}</p>
                        } } @else { <p>لا توجد فروق في الحقول المعينة.</p> }
                      </details>
                    }
                  </article>
                </cdk-virtual-scroll-viewport>
                @if (commitError()) { <p class="error" role="alert">{{ commitError() }}</p> }
                <button type="button" (click)="commit()" [disabled]="store.loading() || !selectedOwners().length">{{ preview.status === 'processing' ? 'استكمال الدفعة' : 'اعتماد التوزيع والاستيراد' }}</button>
              }
            </section>
          }
        </section>
      }

      @if (store.featureEnabled() && store.accountId()) {
      <section class="company-section">
        <div class="section-heading"><div><h2>الشركات المسندة لي أو المتاحة لي</h2><p>{{ store.total() }} شركة مطابقة · صفحة {{ store.page() }} من {{ pageCount() }}</p></div></div>
        <div class="company-filters">
          <label>بحث <input #searchInput type="search" maxlength="100" placeholder="الاسم أو الرقم أو البريد" [value]="store.filters().q" (keydown.enter)="browse({ q: searchInput.value.trim() })" (change)="browse({ q: searchInput.value.trim() })" /></label>
          <label>الدولة <select (change)="filterCountry($event)">
            <option value="" [selected]="!store.filters().country">كل الدول</option>
            @for (country of store.countries(); track country) { <option [value]="country" [selected]="country === store.filters().country">{{ country }}</option> }
          </select></label>
          <label>الإسناد <select (change)="filterOwner($event)">
            <option value="" [selected]="!store.filters().owner">الكل</option>
            <option value="me" [selected]="store.filters().owner === 'me'">مسندة لي</option>
            <option value="unassigned" [selected]="store.filters().owner === 'unassigned'">غير مسندة</option>
          </select></label>
        </div>

        @if (canAssign() && store.companies().length) {
          <div class="bulk-assign" aria-label="إسناد جماعي">
            <div class="bulk-select">
              <label class="check"><input type="checkbox" [checked]="pageSelected()" (change)="togglePage($event)" /> تحديد هذه الصفحة</label>
              @if (store.total() > store.companies().length) {
                <button type="button" class="quiet" (click)="allMatching.set(!allMatching())">{{ allMatching() ? 'إلغاء تحديد كل النتائج' : 'تحديد كل النتائج (' + store.total() + ')' }}</button>
              }
              <strong>{{ selectionCount() }} محددة</strong>
            </div>
            <label>الموظف أو أكثر للتوزيع بالتناوب
              <select #bulkOwners multiple size="3">
                @for (owner of store.assignees(); track owner._id) { <option [value]="owner._id">{{ owner.name }}</option> }
              </select>
            </label>
            <div class="bulk-actions">
              <button type="button" [disabled]="store.loading() || !selectionCount()" (click)="assignSelected(bulkOwners)">إسناد المحدد</button>
              <button type="button" class="quiet" [disabled]="store.loading() || !selectionCount()" (click)="assignSelected(null)">إلغاء الإسناد</button>
            </div>
          </div>
        }
        @if (assignStatus()) { <p class="success" role="status">{{ assignStatus() }}</p> }

        @if (store.loading() && !store.companies().length) { <p class="empty">جارٍ تحميل الشركات…</p> }
        @else if (!store.companies().length) { <p class="empty">لا توجد شركات مطابقة ضمن صلاحياتك على هذا الرقم.</p> }
        @else {
          <div class="company-list" aria-label="قائمة الشركات">
            @for (company of store.companies(); track company._id) {
              <article class="company-row" [class.selectable]="canAssign()">
                @if (canAssign()) { <input type="checkbox" [checked]="allMatching() || selected().includes(company._id)" [disabled]="allMatching()" (change)="toggle(company._id)" [attr.aria-label]="'تحديد ' + company.companyName" /> }
                <div class="company-name"><strong>{{ company.companyName }}</strong><span>{{ company.country }}@if (company.sector) { · {{ company.sector }} }</span>
                  @if (company.sourceName) { <small>المصدر: {{ company.sourceName }}</small> }</div>
                <div class="contact-details">@if (company.whatsapp) { <span dir="ltr">{{ company.whatsapp }}</span> }@if (company.email) { <span dir="ltr">{{ company.email }}</span> }</div>
                <small>المسؤول: {{ company.ownerName || 'غير مسندة' }}</small>
                @if (company.canStartChat && permissions.can('messages:send', company.accountId)) {
                  <a class="start-chat" routerLink="/inbox" [queryParams]="{ newChat: company.whatsapp, accountId: company.accountId }">بدء محادثة</a>
                }
              </article>
            }
          </div>
          @if (pageCount() > 1) {
            <nav class="pager" aria-label="صفحات الشركات">
              <button type="button" class="quiet" [disabled]="store.loading() || store.page() <= 1" (click)="goTo(store.page() - 1)">السابق</button>
              <span>{{ store.page() }} / {{ pageCount() }}</span>
              <button type="button" class="quiet" [disabled]="store.loading() || store.page() >= pageCount()" (click)="goTo(store.page() + 1)">التالي</button>
            </nav>
          }
        }
      </section>
      }
    </main>
  `,
  styles: [`
    :host { display:block; min-height:100%; background:#f4f7f5; }
    .companies-page { max-width:1250px; margin:auto; padding:2rem clamp(1rem,4vw,3rem); color:#19342e; }
    .page-heading,.section-heading { display:flex; align-items:center; justify-content:space-between; gap:1rem; }
    .page-heading { margin-block-end:1.4rem; }.eyebrow { margin:0; color:#43806c; font-weight:700; } h1 { margin:.15rem 0; font-size:clamp(1.8rem,4vw,2.5rem); }
    .page-heading p:last-child,.section-heading p { margin:.35rem 0 0; color:#64756e; }
    button,.file-button { border:0; border-radius:.65rem; padding:.65rem .9rem; background:#14745b; color:white; font:inherit; cursor:pointer; }
    button:disabled { opacity:.55; cursor:wait; }.secondary,.quiet { background:#e6efea; color:#185341; }.quiet { border:1px solid #d5dfd9; }
    .account-picker,.import-panel,.company-section { margin-block:1rem; padding:1rem; border:1px solid #e0e8e3; border-radius:1rem; background:white; box-shadow:0 5px 18px #183b2c0a; }
    .account-picker { display:flex; align-items:center; gap:.8rem; }.account-picker label,.mapping-grid label,.assignment label { display:grid; gap:.35rem; color:#49655a; font-size:.9rem; }
    select,input { min-height:2.55rem; border:1px solid #cbd8d0; border-radius:.55rem; padding:.4rem .6rem; font:inherit; background:white; color:#19342e; }
    .account-picker select { min-width:min(28rem,70vw); }.section-heading h2,.section-heading h3 { margin:0; }.file-button { position:relative; overflow:hidden; white-space:nowrap; }.file-button input { position:absolute; inset:0; width:100%; height:100%; opacity:0; cursor:pointer; }
    .file-name { margin:.75rem 0; color:#577066; }.mapping-grid { display:grid; grid-template-columns:repeat(3,minmax(0,1fr)); gap:.8rem; margin-block:1rem; }
    .sample-preview { margin-block:1rem; }.sample-scroll { overflow:auto; max-height:14rem; margin-block-start:.4rem; border:1px solid #e5ece7; border-radius:.6rem; }
    table { border-collapse:collapse; width:100%; white-space:nowrap; font-size:.82rem; } th,td { padding:.45rem .65rem; border-bottom:1px solid #e5ece7; text-align:right; max-width:16rem; overflow:hidden; text-overflow:ellipsis; }
    th { position:sticky; top:0; background:#eef5f1; }.preview-panel { margin-block-start:1.25rem; padding-block-start:1rem; border-block-start:1px solid #e6ece8; }
    .counts { display:grid; grid-template-columns:repeat(4,1fr); gap:.55rem; margin-block:1rem; }.counts article { display:flex; justify-content:space-between; align-items:center; padding:.7rem .9rem; border-radius:.65rem; background:#f1f6f3; }.counts strong { font-size:1.3rem; }
    .assignment { display:grid; grid-template-columns:1.2fr 1fr; gap:1rem; padding:1rem; background:#f8fbf9; border:1px solid #e4ece7; border-radius:.7rem; }.assignment select { height:auto; min-height:7rem; }.assignment small { color:#708178; }.assignment input { max-width:22rem; }
    .row-heading { display:flex; justify-content:space-between; gap:.5rem; margin-block:1rem .5rem; }.row-heading span { color:#75847d; font-size:.85rem; }
    .preview-rows { height:min(34rem,70vh); border:1px solid #e4ebe7; border-radius:.75rem; }.preview-row { min-height:116px; box-sizing:border-box; display:grid; grid-template-columns:minmax(13rem,1fr) minmax(9rem,.45fr) minmax(13rem,.7fr); align-items:center; gap:.45rem 1rem; padding:.7rem .9rem; border-block-end:1px solid #edf1ee; }
    .row-main { display:grid; gap:.25rem; min-width:0; }.row-main span,.row-main small { color:#687a71; overflow-wrap:anywhere; }.preview-row label { display:grid; gap:.25rem; color:#50675d; font-size:.84rem; }.assignment-preview { grid-column:2/-1; color:#0a7158; font-weight:600; }.differences { grid-column:1/-1; color:#5e7067; font-size:.83rem; }.differences p { margin:.25rem 0; }
    .invalid-row { background:#fff8f6; }.success { margin-block:1rem; padding:.9rem; border-radius:.65rem; background:#e9f7ef; color:#1c684a; }.resume-note { margin-block:1rem; padding:.8rem; border-radius:.65rem; background:#fff8e8; color:#775618; }.disabled-feature { padding:.85rem 1rem; border-radius:.65rem; background:#fff8e8; color:#775618; }.error { padding:.8rem; color:#9e3025; background:#fff0ed; border-radius:.6rem; }
    .company-section { padding:1rem; }.company-list { margin-block-start:1rem; border:1px solid #e4ebe7; border-radius:.75rem; }.company-row { min-height:82px; box-sizing:border-box; display:grid; grid-template-columns:1fr 1fr minmax(8rem,.6fr) auto; align-items:center; gap:.8rem; padding:.75rem 1rem; border-block-end:1px solid #edf1ee; }.company-name { display:grid; gap:.2rem; }.company-row span,.company-row small { color:#65766e; overflow-wrap:anywhere; }.contact-details { display:grid; gap:.2rem; }.empty { padding:2rem; text-align:center; color:#687a71; }.company-section .section-heading p { font-size:.86rem; }
    .company-filters { display:grid; grid-template-columns:2fr 1fr 1fr; gap:.8rem; margin-block:1rem; }.company-filters label,.bulk-assign > label { display:grid; gap:.35rem; color:#49655a; font-size:.9rem; }
    .bulk-assign { display:grid; grid-template-columns:1fr 1.2fr auto; align-items:end; gap:1rem; padding:.9rem; background:#f8fbf9; border:1px solid #e4ece7; border-radius:.7rem; }.bulk-assign select { height:auto; min-height:4.8rem; }.bulk-select { display:grid; gap:.5rem; justify-items:start; }.bulk-actions { display:flex; flex-wrap:wrap; gap:.5rem; }
    .check { display:flex; align-items:center; gap:.45rem; }.check input,.company-row > input { min-height:1.15rem; width:1.15rem; }.company-row.selectable { grid-template-columns:auto 1fr 1fr minmax(8rem,.6fr) auto; }
    .start-chat { padding:.5rem .8rem; border:1px solid #14745b; border-radius:.6rem; color:#14745b; text-decoration:none; white-space:nowrap; }.pager { display:flex; justify-content:center; align-items:center; gap:1rem; margin-block-start:1rem; }
    @media(max-width:760px) { .company-filters,.bulk-assign { grid-template-columns:1fr; }.company-row.selectable { grid-template-columns:auto 1fr; }.company-row.selectable > :not(input):not(.company-name) { grid-column:2; }.start-chat { justify-self:start; } .mapping-grid { grid-template-columns:repeat(2,minmax(0,1fr)); }.preview-row { grid-template-columns:1fr 1fr; }.row-main { grid-column:1/-1; }.differences { grid-column:1/-1; }.assignment { grid-template-columns:1fr; }.company-row { grid-template-columns:1fr; gap:.3rem; }.contact-details { display:flex; flex-wrap:wrap; gap:.7rem; }.counts { grid-template-columns:1fr 1fr; } }
    @media(max-width:480px) { .page-heading,.section-heading { align-items:flex-start; flex-direction:column; }.mapping-grid { grid-template-columns:1fr; }.account-picker { align-items:flex-start; flex-direction:column; }.account-picker select { min-width:0; width:100%; }.row-heading { flex-direction:column; }.file-button { align-self:stretch; text-align:center; } }
  `],
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class CompaniesComponent implements OnInit {
  readonly store = inject(CompaniesStore);
  readonly accounts = inject(AccountsStore);
  readonly permissions = inject(PermissionsStore);
  readonly file = signal<File | null>(null);
  readonly selectedOwners = signal<string[]>([]);
  readonly decisions = signal<Record<number, RowDecision>>({});
  readonly countryFilter = signal('');
  readonly commitError = signal('');
  readonly selected = signal<string[]>([]);
  readonly allMatching = signal(false);
  readonly assignStatus = signal('');
  readonly pageCount = computed(() => Math.max(1, Math.ceil(this.store.total() / this.store.pageSize())));
  readonly canAssign = computed(() => this.permissions.can('companies:assign', this.store.accountId() ?? undefined));
  readonly selectionCount = computed(() => this.allMatching() ? this.store.total() : this.selected().length);
  readonly pageSelected = computed(() => this.allMatching() || (this.store.companies().length > 0 &&
    this.store.companies().every(company => this.selected().includes(company._id))));
  readonly canImport = computed(() => this.store.featureEnabled() && this.permissions.can('companies:import', this.store.accountId() ?? undefined) &&
    this.permissions.can('companies:assign', this.store.accountId() ?? undefined));

  async ngOnInit(): Promise<void> {
    try { await this.store.loadCapabilities(); } catch { return; }
    if (!this.store.featureEnabled()) return;
    if (!this.permissions.can('accounts:read')) return;
    await this.accounts.load();
    const first = this.accounts.selectedId() ?? this.accounts.accounts()[0]?._id;
    if (first) await this.selectAccountId(first);
  }

  async selectAccount(event: Event): Promise<void> { await this.selectAccountId((event.target as HTMLSelectElement).value); }
  private async selectAccountId(id: string): Promise<void> {
    if (!id) return;
    this.file.set(null); this.selectedOwners.set([]); this.decisions.set({}); this.countryFilter.set(''); this.commitError.set('');
    this.clearSelection(); this.assignStatus.set('');
    await this.store.load(id);
    if (this.permissions.can('companies:assign', id)) {
      try { await this.store.loadAssignees(id); } catch { this.commitError.set('تعذر تحميل الموظفين المؤهلين لهذا الرقم.'); }
    }
  }

  private clearSelection(): void { this.selected.set([]); this.allMatching.set(false); }
  browse(filters: Partial<CompanyFilters>): void {
    const current = this.store.filters();
    if (Object.entries(filters).every(([key, value]) => current[key as keyof CompanyFilters] === value)) return;
    this.clearSelection(); this.assignStatus.set('');
    void this.store.browse(filters);
  }
  filterCountry(event: Event): void { this.browse({ country: (event.target as HTMLSelectElement).value }); }
  filterOwner(event: Event): void { this.browse({ owner: (event.target as HTMLSelectElement).value as CompanyFilters['owner'] }); }
  goTo(page: number): void { void this.store.browse({}, page); }
  toggle(id: string): void {
    this.selected.update(ids => ids.includes(id) ? ids.filter(item => item !== id) : [...ids, id]);
  }
  togglePage(event: Event): void {
    const page = this.store.companies().map(company => company._id);
    this.allMatching.set(false);
    this.selected.update(ids => (event.target as HTMLInputElement).checked
      ? [...new Set([...ids, ...page])] : ids.filter(id => !page.includes(id)));
  }
  async assignSelected(select: HTMLSelectElement | null): Promise<void> {
    const owners = select ? [...select.selectedOptions].map(option => option.value) : [];
    this.assignStatus.set('');
    if (select && !owners.length) { this.assignStatus.set('اختر موظفًا واحدًا على الأقل من القائمة.'); return; }
    const count = await this.store.assign(this.allMatching() ? null : this.selected(), owners);
    if (count === null) return;
    this.clearSelection();
    this.assignStatus.set(owners.length ? `تم إسناد ${count} شركة.` : `أُلغي إسناد ${count} شركة.`);
  }

  async selectFile(event: Event): Promise<void> {
    const file = (event.target as HTMLInputElement).files?.[0] ?? null;
    this.file.set(file); this.decisions.set({}); this.selectedOwners.set([]); this.commitError.set('');
    if (!file || !this.store.accountId()) return;
    await this.store.inspectFile(this.store.accountId()!, file);
  }

  async preview(companyName: string, country: string, sector: string, whatsapp: string, email: string, notes: string): Promise<void> {
    const file = this.file(); const accountId = this.store.accountId();
    if (!file || !accountId || companyName === '' || country === '') { this.commitError.set('اختر عمود اسم الشركة وعمود الدولة.'); return; }
    const mapping: Record<string, number> = { companyName: Number(companyName), country: Number(country) };
    if (sector !== '') mapping['sector'] = Number(sector);
    if (whatsapp !== '') mapping['whatsapp'] = Number(whatsapp);
    if (email !== '') mapping['email'] = Number(email);
    if (notes !== '') mapping['notes'] = Number(notes);
    await this.store.previewFile(accountId, file, mapping);
    const rows = this.store.importPreview()?.rows ?? [];
    this.decisions.set(Object.fromEntries(rows.map(row => [row.rowNumber, {
      action: row.status === 'new' ? 'create' as const : 'ignore' as const,
      matchCompanyId: row.candidates.length === 1 ? row.candidates[0]?.company._id : undefined
    }])));
  }

  selectOwners(event: Event): void {
    this.selectedOwners.set([...((event.target as HTMLSelectElement).selectedOptions)].map(option => option.value));
  }
  updateCountry(event: Event): void { this.countryFilter.set((event.target as HTMLInputElement).value); }
  changeAction(row: CompanyImportRowView, event: Event): void {
    const action = (event.target as HTMLSelectElement).value as ImportAction;
    const existing = this.decisionFor(row);
    this.decisions.update(current => ({ ...current, [row.rowNumber]: { action,
      matchCompanyId: action === 'update' ? existing.matchCompanyId ?? row.candidates[0]?.company._id : undefined } }));
  }
  changeMatch(row: CompanyImportRowView, event: Event): void {
    const matchCompanyId = (event.target as HTMLSelectElement).value;
    this.decisions.update(current => ({ ...current, [row.rowNumber]: { ...this.decisionFor(row), matchCompanyId } }));
  }
  decisionFor(row: CompanyImportRowView): RowDecision {
    return this.decisions()[row.rowNumber] ?? { action: row.status === 'new' ? 'create' : 'ignore',
      matchCompanyId: row.candidates.length === 1 ? row.candidates[0]?.company._id : undefined };
  }

  assignmentPreview(row: CompanyImportRowView): string {
    const decision = this.decisionFor(row);
    if (decision.action === 'ignore') return 'لن يُسند هذا الصف';
    const owners = this.selectedOwners();
    if (!owners.length) return 'اختر موظفًا لمعاينة المسؤول';
    const country = this.normalizedCountryFilter();
    if (country && this.normalizedCountry(row.country) !== country) return 'سيبقى هذا الصف دون مسؤول محدد';
    const rows = this.store.importPreview()?.rows ?? [];
    const eligibleBefore = rows.filter(candidate => candidate.rowNumber < row.rowNumber &&
      this.decisionFor(candidate).action !== 'ignore' && (!country || this.normalizedCountry(candidate.country) === country)).length;
    const ownerId = owners[eligibleBefore % owners.length];
    return `المسؤول المقترح: ${this.store.assignees().find(owner => owner._id === ownerId)?.name ?? 'غير محدد'}`;
  }
  private normalizedCountry(value?: string): string { return (value ?? '').normalize('NFKC').trim().replace(/\s+/g, ' ').toLocaleLowerCase('en'); }
  private normalizedCountryFilter(): string { return this.normalizedCountry(this.countryFilter()); }

  async commit(): Promise<void> {
    const preview = this.store.importPreview();
    if (!preview || !this.selectedOwners().length) { this.commitError.set('اختر موظفًا واحدًا على الأقل.'); return; }
    const decisions: CompanyImportCommitInput['decisions'] = preview.rows.map(row => {
      const decision = this.decisionFor(row);
      return { rowNumber: row.rowNumber, action: decision.action,
        ...(decision.action === 'update' && decision.matchCompanyId ? { matchCompanyId: decision.matchCompanyId } : {}) };
    });
    if (decisions.some(decision => decision.action === 'update' && !decision.matchCompanyId)) {
      this.commitError.set('اختر الشركة المطابقة لكل صف قررت تحديثه.'); return;
    }
    const input: CompanyImportCommitInput = { decisions, assignment: {
      ownerUserIds: this.selectedOwners(), ...(this.countryFilter().trim() ? { country: this.countryFilter().trim() } : {})
    } };
    this.commitError.set(''); await this.store.commit(preview.batchId, input);
    if (this.store.importPreview()?.status === 'committed') this.decisions.set({});
  }

  statusLabel(status: CompanyImportRowView['status']): string {
    return ({ new: 'جديد', duplicate: 'مكرر', ambiguous: 'بحاجة لمراجعة', invalid: 'غير صالح' })[status];
  }
  decisionLabel(action: ImportAction): string { return ({ create: 'إنشاء', update: 'تحديث', ignore: 'تجاهل' })[action]; }
  clearPreview(): void { this.file.set(null); this.decisions.set({}); this.selectedOwners.set([]); this.countryFilter.set(''); this.commitError.set(''); this.store.clearImport(); }
  refresh(): void { if (this.store.accountId()) void this.store.load(this.store.accountId()!); }
  trackRow(_index: number, row: CompanyImportRowView): number { return row.rowNumber; }
}
