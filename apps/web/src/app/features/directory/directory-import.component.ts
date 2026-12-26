import { NgTemplateOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, inject, linkedSignal, output, signal } from '@angular/core';
import { PermissionsStore } from '../../core/permissions.store';
import { DIRECTORY, type DirectoryCommit, type DirectoryImportRow } from './directory';
import { type ColumnMapping, guessColumns, mappingError } from './directory-columns';
import { DirectoryStore } from './directory.store';
import { OwnerPickerComponent } from './owner-picker.component';

type ImportAction = 'create' | 'update' | 'ignore';
type RowGroup = 'review' | 'new' | 'invalid';
interface RowDecision { action: ImportAction; matchId?: string }
const ROWS_PER_STEP = 50;
const normalized = (value?: string): string => (value ?? '').normalize('NFKC').trim().replace(/\s+/g, ' ').toLocaleLowerCase('en');

@Component({
  selector: 'hala-directory-import',
  imports: [NgTemplateOutlet, OwnerPickerComponent],
  template: `
    <section class="import-box" aria-labelledby="import-title">
      <header>
        <div><h2 id="import-title">{{ text.importTitle }}</h2>
          @if (!done()) { <p>الخطوة {{ step() }} من 3 · {{ stepLabel() }}</p> }</div>
        <button type="button" class="link quiet" (click)="close()">{{ done() ? 'إغلاق' : 'إلغاء' }}</button>
      </header>

      @if (store.importPreview(); as preview) {
        @if (preview.status === 'committed') {
          @if (preview.result; as result) {
            <p class="success" role="status">تم الاستيراد: {{ result.created }} جديدة، {{ result.updated }} محدّثة، {{ result.ignored }} متجاهلة. {{ text.imported }} {{ result.assigned }} {{ text.unit }}.</p>
          }
        } @else {
          @if (processing()) {
            <p class="hint" role="status">بدأ الحفظ ولم يكتمل. إن تعارض صف مع تعديل أحدث، فغيّره إلى «تجاهل» ثم أكمل. ما حُفظ لن يتغير.</p>
          } @else {
            <div class="assign">
              <div class="cell"><span>{{ text.importOwners }}</span>
                <hala-owner-picker label="الموظفون المسؤولون" [owners]="store.assignees()" [(selected)]="owners" />
                @if (owners().length > 1) { <small>{{ text.importShared }}</small> }
              </div>
              @if (countries().length > 1) {
                <label class="cell">{{ text.importCountry }}
                  <select (change)="country.set(valueOf($event))">
                    <option value="">كل الدول</option>
                    @for (name of countries(); track name) { <option [value]="name" [selected]="name === country()">{{ name }}</option> }
                  </select>
                </label>
              }
            </div>
          }

          <div class="tabs" role="group" aria-label="صفوف الملف">
            @for (tab of groups(); track tab.key) {
              <button type="button" [attr.aria-pressed]="group() === tab.key" (click)="showGroup(tab.key)">{{ tab.label }} <span class="count" [class.attention]="tab.key !== 'new' && tab.count > 0">{{ tab.count }}</span></button>
            }
          </div>
          @if (group() === 'review' && groupRows().length) { <p class="note">{{ text.importReview }}</p> }

          <ul class="rows">
            @if (conflict(); as row) { <li class="row stopped"><ng-container *ngTemplateOutlet="rowView; context: { $implicit: row }" /></li> }
            @for (row of visibleRows(); track row.rowNumber) { <li class="row"><ng-container *ngTemplateOutlet="rowView; context: { $implicit: row }" /></li> }
            @empty { @if (!conflict()) { <li class="none">لا توجد صفوف هنا</li> } }
          </ul>
          @if (groupRows().length > visibleRows().length) {
            <button type="button" class="plain more" (click)="limit.set(limit() + rowsPerStep)">عرض المزيد ({{ groupRows().length - visibleRows().length }})</button>
          }

          <footer>
            <p>{{ totals().create }} للإضافة · {{ totals().update }} للتحديث · {{ totals().ignore }} للتجاهل</p>
            <button type="button" class="primary" (click)="commit()" [disabled]="store.loading() || (!processing() && !owners().length)">
              {{ store.loading() ? 'جارٍ الحفظ…' : processing() ? 'إكمال الاستيراد' : 'استيراد وتوزيع' }}</button>
          </footer>
          @if (!processing() && !owners().length) { <p class="note end">اختر موظفًا واحدًا على الأقل للمتابعة.</p> }
        }
      } @else if (store.headerPreview(); as sheet) {
        <p class="note">حدد العمود المناسب من الملف لكل خانة. اخترنا ما تعرّفنا عليه، فراجعه.</p>
        <div class="mapping">
          @for (field of fields; track field.key) {
            <label class="cell"><span>{{ field.label }}@if (field.required) { <b> (مطلوب)</b> }</span>
              <select (change)="mapColumn(field.key, valueOf($event))">
                <option value="">{{ field.required ? 'اختر عمودًا' : 'بدون' }}</option>
                @for (header of sheet.headers; track $index) { <option [value]="$index" [selected]="mapping()[field.key] === $index">{{ header }}</option> }
              </select>
            </label>
          }
        </div>
        @if (sheet.sampleRows.length) {
          <div class="sample" tabindex="0" role="region" aria-label="عينة من الملف"><table>
            <thead><tr>@for (header of sheet.headers; track $index) { <th scope="col">{{ header }}</th> }</tr></thead>
            <tbody>@for (sample of sheet.sampleRows; track sample.rowNumber) { <tr>@for (cell of sample.cells; track $index) { <td><bdi>{{ cell }}</bdi></td> }</tr> }</tbody>
          </table></div>
        }
        <footer>
          <label class="plain file">تغيير الملف<input type="file" [accept]="accept" (change)="selectFile($event)" /></label>
          <button type="button" class="primary" (click)="preview()" [disabled]="store.loading()">{{ store.loading() ? 'جارٍ الفحص…' : 'متابعة' }}</button>
        </footer>
      } @else {
        <label class="drop file"><strong>{{ store.loading() ? 'جارٍ قراءة الملف…' : 'اختر ملف Excel أو CSV' }}</strong>
          <span>حتى 500 صف و5 ميغابايت. {{ text.importNeeds }}</span>
          <input type="file" [accept]="accept" [disabled]="store.loading()" (change)="selectFile($event)" /></label>
      }
      @if (problem() || store.error(); as message) { <p class="error" role="alert">{{ message }}</p> }
    </section>

    <ng-template #rowView let-row>
      <div class="info"><strong>{{ row.name || 'اسم غير متوفر' }}</strong>
        <span>صف {{ row.rowNumber }}@if (row.country || countryRequired) { · {{ row.country || 'دولة غير متوفرة' }} }@if (row.whatsapp || (!countryRequired && row.email); as contact) { · <bdi dir="ltr">{{ contact }}</bdi> }</span>
        @if (row.reason) { <span class="reason">{{ row.reason }}</span> }
        @if (ownerNames().get(row.rowNumber); as owner) { <span class="owner">المسؤول: {{ owner }}</span> }
      </div>
      @if (row.status !== 'invalid') {
        <div class="choice">
          <select [attr.aria-label]="'قرار ' + (row.name || 'الصف ' + row.rowNumber)" [disabled]="locked(row)" (change)="changeAction(row, valueOf($event))">
            @for (action of actionsFor(row); track action) { <option [value]="action" [selected]="decisionFor(row).action === action">{{ actionLabel(row, action) }}</option> }
          </select>
          @if (decisionFor(row).action === 'update' && row.candidates.length > 1) {
            <select [attr.aria-label]="'السجل الذي سيُحدَّث للصف ' + row.rowNumber" [disabled]="processing()" (change)="changeMatch(row, valueOf($event))">
              @for (candidate of row.candidates; track candidate.record._id) {
                <option [value]="candidate.record._id" [selected]="candidate.record._id === decisionFor(row).matchId">{{ candidate.record.name }}@if (candidate.record.country) { · {{ candidate.record.country }} }</option>
              }
            </select>
          }
        </div>
      }
      @if (row.candidates.length) {
        <details><summary>مقارنة مع المحفوظ</summary>
          @for (candidate of row.candidates; track candidate.record._id) {
            <p><strong>{{ candidate.record.name }}</strong>@if (candidate.record.country) { · {{ candidate.record.country }} }</p>
            <ul>@for (difference of candidate.differences; track difference.field) {
              <li>{{ difference.field }}: المحفوظ «{{ difference.current || 'فارغ' }}»، وفي الملف «{{ difference.imported || 'فارغ' }}»</li>
            } @empty { <li>لا توجد فروق</li> }</ul>
          }
        </details>
      }
    </ng-template>
  `,
  styles: [`
    :host { display: block; }
    .import-box { display: grid; gap: 1rem; min-width: 0; padding: 1rem 1.1rem 1.1rem; border: 1px solid #cfe0d9; border-radius: .9rem; background: #fff; }
    .import-box > * { min-width: 0; }
    header, footer { display: flex; align-items: center; justify-content: space-between; gap: 1rem; }
    h2 { margin: 0; font-size: 1.05rem; } p { margin: 0; } header p, footer p, .note { color: #60736c; font-size: .88rem; } .note.end { text-align: end; margin-block-start: -.6rem; }
    button, .file.plain { min-height: 2.5rem; box-sizing: border-box; padding: .45rem 1rem; border: 1px solid transparent; border-radius: .6rem; font: inherit; font-size: .9rem; cursor: pointer; }
    button:disabled { opacity: .55; cursor: default; }
    button:focus-visible, summary:focus-visible, .file:focus-within { outline: 2px solid #176f57; outline-offset: 2px; }
    .primary { background: #0d7664; color: #fff; } button.plain, .file.plain { background: #fff; border-color: #d3dfda; color: #28564a; } .link { padding-inline: .5rem; background: none; color: #60736c; }
    .file { position: relative; overflow: hidden; } .file input { position: absolute; inset: 0; width: 100%; height: 100%; opacity: 0; cursor: pointer; }
    .drop { display: grid; justify-items: center; gap: .3rem; padding: 2.2rem 1rem; border: 1.5px dashed #a9c7bb; border-radius: .8rem; background: #f7faf8; text-align: center; } .drop strong { color: #0b6b56; font-weight: 600; } .drop span { color: #60736c; font-size: .85rem; }
    .cell { display: grid; gap: .35rem; min-width: 0; color: #60736c; font-size: .85rem; } .cell b { font-weight: 400; color: #8a5a12; }
    select { width: 100%; min-width: 0; min-height: 2.5rem; padding: .35rem .8rem .35rem 2.3rem; border: 1px solid #d3dfda; border-radius: .6rem; font: inherit; font-size: .9rem; }
    .mapping { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: .8rem; }
    .sample { overflow: auto; max-height: 13rem; border: 1px solid #e6eeea; border-radius: .7rem; }
    table { width: 100%; border-collapse: collapse; font-size: .82rem; white-space: nowrap; } th, td { max-width: 14rem; overflow: hidden; padding: .5rem .8rem; border-block-end: 1px solid #edf2ef; text-align: start; text-overflow: ellipsis; } th { background: #f7faf8; color: #60736c; font-weight: 500; } tr:last-child td { border: 0; }
    .assign { display: grid; gap: 1rem; padding: .9rem 1rem; border-radius: .7rem; background: #f7faf8; } .assign label { max-width: 20rem; }
    .tabs { display: flex; gap: .2rem; padding: .2rem; border-radius: .7rem; background: #e6edea; }
    .tabs button { flex: 1; min-width: 0; padding-inline: .4rem; background: transparent; color: #48615a; } .tabs button[aria-pressed='true'] { background: #fff; color: #005c4b; font-weight: 600; box-shadow: 0 1px 3px #123e3526; }
    .count { padding: .05rem .45rem; border-radius: 1rem; background: #d5e0db; color: #38524a; font-size: .78rem; font-weight: 600; } .count.attention { background: #fdf1d9; color: #7a570f; }
    .rows { max-height: 32rem; overflow-y: auto; margin: 0; padding: 0; border: 1px solid #e6eeea; border-radius: .7rem; list-style: none; }
    .row { display: grid; grid-template-columns: minmax(0, 1fr) 13rem; align-items: center; gap: .3rem 1rem; padding: .75rem 1rem; } .row + .row { border-block-start: 1px solid #edf2ef; } .row.stopped { background: #fdf8ec; }
    .info { display: grid; gap: .15rem; min-width: 0; overflow-wrap: anywhere; } .info strong { font-weight: 600; } .info span { color: #60736c; font-size: .85rem; } .info .reason { color: #8a5a12; } .info .owner { color: #0b6b56; }
    .choice { display: grid; gap: .4rem; }
    details { grid-column: 1 / -1; font-size: .85rem; color: #48615a; } summary { display: inline-flex; align-items: center; min-height: 2rem; color: #0b6b56; cursor: pointer; } details p { margin-block: .3rem; } details ul { margin: 0; padding: 0 1.1rem; line-height: 1.8; overflow-wrap: anywhere; }
    .none { padding: 1.5rem; color: #60736c; text-align: center; } .more { justify-self: center; }
    .success, .hint, .error { padding: .8rem 1rem; border-radius: .7rem; font-size: .92rem; } .success { background: #e6f5ec; color: #1c684a; } .hint { background: #fdf8ec; color: #6d5417; } .error { background: #fff1ef; color: #982d27; }
    @media (max-width: 640px) { .mapping { grid-template-columns: 1fr; } .row { grid-template-columns: 1fr; } .rows { max-height: none; } .tabs button { font-size: .82rem; } }
    @media (max-width: 420px) { footer { flex-direction: column; align-items: stretch; text-align: center; } }
  `],
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class DirectoryImportComponent {
  readonly directory = inject(DIRECTORY);
  readonly text = this.directory.text;
  readonly store = inject(DirectoryStore);
  readonly permissions = inject(PermissionsStore);
  readonly closed = output();
  readonly fields = this.directory.fields;
  readonly countryRequired = this.fields.some(field => field.key === 'country' && field.required);
  readonly rowsPerStep = ROWS_PER_STEP;
  readonly accept = '.csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  readonly file = signal<File | null>(null);
  readonly mapping = linkedSignal<ColumnMapping>(() => guessColumns(this.fields, this.store.headerPreview()?.headers ?? []));
  readonly owners = signal<string[]>([]);
  readonly country = signal('');
  readonly problem = signal('');
  readonly limit = signal(ROWS_PER_STEP);
  readonly decisions = signal<Record<number, RowDecision>>({});

  readonly rows = computed(() => this.store.importPreview()?.rows ?? []);
  readonly processing = computed(() => this.store.importPreview()?.status === 'processing');
  readonly done = computed(() => this.store.importPreview()?.status === 'committed');
  readonly step = computed(() => this.store.importPreview() ? 3 : this.store.headerPreview() ? 2 : 1);
  readonly stepLabel = computed(() => ['اختيار الملف', 'مطابقة الأعمدة', 'المراجعة والتوزيع'][this.step() - 1]);
  readonly groups = computed(() => {
    const count = (group: RowGroup) => this.rows().filter(row => this.groupOf(row) === group).length;
    return ([['new', 'جديدة'], ['review', 'للمراجعة'], ['invalid', 'غير صالحة']] as const)
      .map(([key, label]) => ({ key, label, count: count(key) }));
  });
  private readonly batchId = computed(() => this.store.importPreview()?.batchId);
  /** Opens on the rows that need a decision, if there are any. */
  readonly group = linkedSignal<string | undefined, RowGroup>({
    source: this.batchId,
    computation: () => this.rows().some(row => this.groupOf(row) === 'review') ? 'review' : 'new'
  });
  readonly conflict = computed(() => this.rows().find(row => row.rowNumber === this.store.conflictRowNumber()));
  readonly groupRows = computed(() => this.rows().filter(row => this.groupOf(row) === this.group() && row !== this.conflict()));
  readonly visibleRows = computed(() => this.groupRows().slice(0, this.limit()));
  readonly countries = computed(() => [...new Map(this.rows().filter(row => row.status !== 'invalid' && row.country)
    .map(row => [normalized(row.country), row.country!])).values()].sort((a, b) => a.localeCompare(b, 'ar')));
  readonly totals = computed(() => {
    const totals = { create: 0, update: 0, ignore: 0 };
    for (const row of this.rows()) totals[this.decisionFor(row).action]++;
    return totals;
  });
  /** Mirrors the server's round-robin so the owner of each row is visible before saving. */
  readonly ownerNames = computed(() => {
    const names = new Map<number, string>();
    if (!this.owners().length || this.processing()) return names;
    const country = normalized(this.country());
    let next = 0;
    for (const row of this.rows()) {
      if (this.decisionFor(row).action === 'ignore' || (country && normalized(row.country) !== country)) continue;
      const id = this.owners()[next++ % this.owners().length];
      names.set(row.rowNumber, this.store.assignees().find(owner => owner._id === id)?.name ?? '');
    }
    return names;
  });

  valueOf(event: Event): string { return (event.target as HTMLSelectElement).value; }
  private groupOf(row: DirectoryImportRow): RowGroup {
    return row.status === 'new' || row.status === 'invalid' ? row.status : 'review';
  }
  showGroup(group: RowGroup): void { this.group.set(group); this.limit.set(ROWS_PER_STEP); }

  async selectFile(event: Event): Promise<void> {
    const file = (event.target as HTMLInputElement).files?.[0];
    const accountId = this.store.accountId();
    if (!file || !accountId) return;
    this.file.set(file); this.decisions.set({}); this.problem.set('');
    await this.store.inspectFile(accountId, file);
  }
  mapColumn(field: string, value: string): void {
    this.problem.set('');
    this.mapping.update(({ [field]: _previous, ...rest }) => value === '' ? rest : { ...rest, [field]: Number(value) });
  }
  async preview(): Promise<void> {
    const file = this.file(); const accountId = this.store.accountId();
    this.problem.set(mappingError(this.directory, this.mapping()));
    if (!file || !accountId || this.problem()) return;
    this.decisions.set({}); this.limit.set(ROWS_PER_STEP); this.country.set('');
    await this.store.previewFile(accountId, file, this.mapping() as Record<string, number>);
  }

  decisionFor(row: DirectoryImportRow): RowDecision {
    return this.decisions()[row.rowNumber] ?? { action: row.status === 'new' ? 'create' : 'ignore' };
  }
  actionsFor(row: DirectoryImportRow): ImportAction[] {
    if (row.status === 'new') return ['create', 'ignore'];
    return row.candidates.length && this.permissions.can(this.directory.permissions.update, this.store.accountId() ?? undefined)
      ? ['ignore', 'update', 'create'] : ['ignore', 'create'];
  }
  actionLabel(row: DirectoryImportRow, action: ImportAction): string {
    return ({ create: row.status === 'new' ? 'إضافة' : this.text.createSeparate, update: 'تحديث المحفوظ', ignore: 'تجاهل' })[action];
  }
  /** Once saving has started, only the row that stopped it can change, and only to "ignore". */
  locked(row: DirectoryImportRow): boolean {
    return this.processing() && (this.decisionFor(row).action === 'ignore' || this.store.conflictRowNumber() !== row.rowNumber);
  }
  changeAction(row: DirectoryImportRow, value: string): void {
    const action = value as ImportAction;
    this.decisions.update(current => ({ ...current, [row.rowNumber]: { action,
      ...(action === 'update' ? { matchId: row.candidates[0]?.record._id } : {}) } }));
  }
  changeMatch(row: DirectoryImportRow, matchId: string): void {
    this.decisions.update(current => ({ ...current, [row.rowNumber]: { action: 'update', matchId } }));
  }

  async commit(): Promise<void> {
    const preview = this.store.importPreview();
    // A resumed import keeps its saved owners; the API still requires the field.
    const ownerUserIds = this.owners().length ? this.owners() : this.processing() ? this.store.assignees().slice(0, 1).map(owner => owner._id) : [];
    if (!preview) return;
    if (!ownerUserIds.length) { this.problem.set('اختر موظفًا واحدًا على الأقل.'); return; }
    const input: DirectoryCommit = {
      decisions: preview.rows.map(row => ({ rowNumber: row.rowNumber, ...this.decisionFor(row) })),
      assignment: { ownerUserIds, ...(this.country() ? { country: this.country() } : {}) }
    };
    this.problem.set('');
    await this.store.commit(preview.batchId, input);
  }
  close(): void { this.store.clearImport(); this.closed.emit(); }
}
