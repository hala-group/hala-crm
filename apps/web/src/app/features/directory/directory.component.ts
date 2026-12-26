import { ChangeDetectionStrategy, Component, computed, inject, OnInit, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AccountsStore } from '../accounts/accounts.store';
import { PermissionsStore } from '../../core/permissions.store';
import { DIRECTORY, type DirectoryItem } from './directory';
import { DirectoryImportComponent } from './directory-import.component';
import { type DirectoryFilters, DirectoryStore } from './directory.store';
import { OwnerPickerComponent } from './owner-picker.component';

@Component({
  selector: 'hala-directory',
  imports: [RouterLink, DirectoryImportComponent, OwnerPickerComponent],
  template: `
    <main class="directory-page" dir="rtl">
      <header class="page-heading">
        <div><h1>{{ text.title }}</h1><p>{{ text.subtitle }}</p></div>
        <div class="actions">
          @if (canImport() && !importing()) { <button type="button" class="primary" (click)="startImport()">استيراد ملف</button> }
          @if (store.accountId() && !importing()) { <button type="button" class="plain" (click)="refresh()" [disabled]="store.loading()">تحديث</button> }
        </div>
      </header>

      @if (blocked(); as message) { <p class="empty" role="status">{{ message }}</p> }
      @if (importing()) { <hala-directory-import (closed)="importing.set(false)" /> }
      @else if (store.error()) { <p class="error" role="alert">{{ store.error() }}</p> }

      @if (store.featureEnabled() && store.accountId() && !importing()) {
        <section class="filters" aria-label="البحث والتصفية">
          <label class="search">بحث
            <input #searchInput type="search" maxlength="100" placeholder="الاسم أو الرقم أو البريد" [value]="store.filters().q"
              (keydown.enter)="browse({ q: searchInput.value.trim() })" (change)="browse({ q: searchInput.value.trim() })" /></label>
          @if (store.countries().length > 1 || store.filters().country) {
            <label>الدولة <select (change)="browse({ country: valueOf($event) })">
              <option value="" [selected]="!store.filters().country">كل الدول</option>
              @for (country of store.countries(); track country) { <option [value]="country" [selected]="country === store.filters().country">{{ country }}</option> }
            </select></label>
          }
          @if (accounts.accounts().length > 1) {
            <label>رقم واتساب <select (change)="selectAccount(valueOf($event))">
              @for (account of accounts.accounts(); track account._id) { <option [value]="account._id" [selected]="account._id === store.accountId()">{{ account.label }}</option> }
            </select></label>
          }
          <div class="tabs" role="group" aria-label="الإسناد">
            @for (tab of ownerTabs; track tab.value) {
              <button type="button" [attr.aria-pressed]="store.filters().owner === tab.value" (click)="browse({ owner: tab.value })">{{ tab.label }}</button>
            }
          </div>
        </section>

        @if (status()) { <p class="success" role="status">{{ status() }}</p> }

        @if (store.items().length) {
          <section class="list" [class.refreshing]="store.loading()" [attr.aria-label]="text.listLabel">
            <header>
              @if (canSelect()) {
                <label class="check"><input type="checkbox" [checked]="pageSelected()" (change)="togglePage($event)" /> تحديد {{ pageCount() > 1 ? 'الصفحة' : 'الكل' }}</label>
              }
              <span>{{ store.total() }} {{ text.unit }}</span>
            </header>
            <ul>
              @for (item of store.items(); track item._id) {
                <li [class.selected]="isSelected(item._id)">
                  @if (canSelect()) { <input type="checkbox" [checked]="isSelected(item._id)" [disabled]="allMatching()" (change)="toggle(item._id)" [attr.aria-label]="'تحديد ' + item.name" /> }
                  <div class="name"><strong>{{ item.name }}</strong><span>{{ summary(item) }}</span></div>
                  <div class="contact">
                    @if (item.whatsapp) { <bdi dir="ltr">{{ item.whatsapp }}</bdi> }
                    @if (item.email) { <bdi dir="ltr">{{ item.email }}</bdi> }
                    @if (!item.whatsapp && !item.email) { <span>لا توجد بيانات تواصل</span> }
                  </div>
                  <span class="owner" [class.none]="!item.ownerName">{{ item.ownerName || text.noOwner }}</span>
                  @if (item.canStartChat && permissions.can('messages:send', item.accountId)) {
                    <a class="plain" routerLink="/inbox" [queryParams]="{ newChat: item.whatsapp, accountId: item.accountId }" [attr.aria-label]="'بدء محادثة مع ' + item.name">بدء محادثة</a>
                  }
                </li>
              }
            </ul>
          </section>
          @if (pageCount() > 1) {
            <nav class="pager" [attr.aria-label]="text.pagesLabel">
              <button type="button" class="plain" [disabled]="store.loading() || store.page() <= 1" (click)="goTo(store.page() - 1)">السابق</button>
              <span>صفحة {{ store.page() }} من {{ pageCount() }}</span>
              <button type="button" class="plain" [disabled]="store.loading() || store.page() >= pageCount()" (click)="goTo(store.page() + 1)">التالي</button>
            </nav>
          }
        } @else if (store.loading()) { <p class="empty" role="status">{{ text.loading }}</p> }
        @else if (!store.error()) {
          <div class="empty">
            @if (filtered()) {
              <strong>{{ text.noneFiltered }}</strong>
              <button type="button" class="plain" (click)="clearFilters()">مسح التصفية</button>
            } @else {
              <strong>{{ text.none }}</strong>
              <p>{{ canImport() ? 'ابدأ باستيراد ملف Excel أو CSV. لن تُرسل أي رسالة تلقائيًا.' : text.noneAvailable }}</p>
            }
          </div>
        }

        @if (canSelect() && selectionCount()) {
          <section class="bulk" [attr.aria-label]="text.bulkLabel">
            <div class="bulk-head"><strong>{{ selectionCount() }} محددة</strong>
              @if (!allMatching() && pageSelected() && store.total() > selectionCount()) { <button type="button" class="link" (click)="allMatching.set(true)">تحديد كل النتائج ({{ store.total() }})</button> }
              <button type="button" class="link quiet" (click)="clearSelection()">إلغاء التحديد</button></div>
            @if (canAssign()) { <hala-owner-picker label="إسناد إلى" [owners]="store.assignees()" [(selected)]="bulkOwners" /> }
            <div class="actions">
              @if (canAssign()) {
              <button type="button" class="primary" [disabled]="store.loading() || !bulkOwners().length" (click)="assignSelected(bulkOwners())">{{ bulkOwners().length > 1 ? 'توزيع بالتناوب' : 'إسناد' }}</button>
              <button type="button" class="plain" [disabled]="store.loading()" (click)="assignSelected([])">إزالة المسؤول</button>
              }
              @if (canDelete()) { <button type="button" class="danger" [disabled]="store.loading()" (click)="deleteSelected()">حذف</button> }
            </div>
          </section>
        }
      }
    </main>
  `,
  styles: [`
    :host { display: block; }
    .directory-page { display: grid; gap: 1rem; max-width: 64rem; box-sizing: border-box; margin: auto; padding: 1.25rem clamp(.75rem, 3vw, 2rem) 3rem; color: #19342e; }
    .directory-page > * { min-width: 0; margin: 0; }
    .page-heading { display: flex; align-items: center; justify-content: space-between; gap: 1rem; } .actions { display: flex; gap: .5rem; } .bulk .actions { flex-wrap: wrap; }
    h1 { margin: 0; font-size: 1.5rem; } .page-heading p { margin: .15rem 0 0; color: #60736c; font-size: .88rem; }
    button, a.plain { min-height: 2.5rem; box-sizing: border-box; padding: .45rem 1rem; border: 1px solid transparent; border-radius: .6rem; font: inherit; font-size: .9rem; white-space: nowrap; cursor: pointer; }
    button:disabled { opacity: .55; cursor: default; }
    button:focus-visible, a:focus-visible { outline: 2px solid #176f57; outline-offset: 2px; }
    .primary { background: #0d7664; color: #fff; } button.plain, a.plain { background: #fff; border-color: #d3dfda; color: #28564a; text-decoration: none; }
    .danger { margin-inline-start: auto; background: #fff; border-color: #e0b4ae; color: #a3302a; }
    .link { padding-inline: .5rem; background: none; color: #0b6b56; font-weight: 600; } .link.quiet { color: #60736c; font-weight: 400; }

    .filters { display: flex; flex-wrap: wrap; align-items: end; gap: .75rem; padding: .9rem 1rem; border: 1px solid #e1e9e5; border-radius: .9rem; background: #fff; }
    .filters label { display: grid; flex: 1 1 10rem; gap: .3rem; min-width: 0; color: #60736c; font-size: .82rem; } .filters .search { flex: 2 1 15rem; }
    .filters :is(input, select) { width: 100%; min-width: 0; min-height: 2.5rem; box-sizing: border-box; padding: .35rem .8rem; border: 1px solid #d3dfda; border-radius: .6rem; font: inherit; font-size: .9rem; } .filters select { padding-inline-end: 2.3rem; }
    .tabs { display: inline-flex; gap: .2rem; padding: .2rem; border-radius: .65rem; background: #edf2f0; }
    .tabs button { flex: 1; min-height: 2.1rem; padding: .2rem .8rem; background: transparent; color: #48615a; } .tabs button[aria-pressed='true'] { background: #fff; color: #005c4b; font-weight: 600; box-shadow: 0 1px 3px #123e3526; }

    .list { overflow: hidden; border: 1px solid #e1e9e5; border-radius: .9rem; background: #fff; transition: opacity .15s; } .list.refreshing { opacity: .55; }
    .list header { display: flex; align-items: center; justify-content: space-between; gap: 1rem; min-height: 2.9rem; padding-inline: 1rem; background: #f7faf8; color: #60736c; font-size: .87rem; }
    .check { display: inline-flex; align-items: center; gap: .75rem; min-height: 2.5rem; cursor: pointer; } input[type='checkbox'] { flex: none; width: 1.1rem; height: 1.1rem; margin: 0; }
    ul { margin: 0; padding: 0; list-style: none; }
    li { display: grid; grid-template-columns: minmax(0, 1.4fr) minmax(0, 1fr) 9rem 7.5rem; align-items: center; gap: .3rem 1rem; padding: .8rem 1rem; border-block-start: 1px solid #edf2ef; } li:has(> input) { grid-template-columns: 1.1rem minmax(0, 1.4fr) minmax(0, 1fr) 9rem 7.5rem; } li.selected { background: #f0f8f4; }
    .name, .contact { display: grid; gap: .15rem; min-width: 0; overflow-wrap: anywhere; } .name strong { font-weight: 600; } .name span, .contact { color: #60736c; font-size: .85rem; } .contact bdi { justify-self: start; }
    .owner { min-width: 0; overflow-wrap: anywhere; color: #48615a; font-size: .87rem; } .owner.none { color: #8a5a12; }
    li a { display: inline-flex; align-items: center; justify-self: end; }
    .pager { display: flex; align-items: center; justify-content: center; gap: 1rem; color: #60736c; font-size: .88rem; }

    .bulk { position: sticky; inset-block-end: .75rem; display: grid; gap: .7rem; padding: .9rem 1rem; border: 1px solid #b9d5ca; border-radius: .9rem; background: #fff; box-shadow: 0 8px 28px #123e3529; }
    .bulk-head { display: flex; flex-wrap: wrap; align-items: center; gap: 0 .5rem; } .bulk-head .quiet { margin-inline-start: auto; }
    .empty { display: grid; justify-items: center; gap: .6rem; padding: 3rem 1rem; border: 1px solid #e1e9e5; border-radius: .9rem; background: #fff; color: #60736c; text-align: center; } .empty strong { color: #19342e; font-weight: 600; } .empty p { margin: 0; font-size: .9rem; }
    .success, .error { padding: .8rem 1rem; border-radius: .7rem; } .success { background: #e6f5ec; color: #1c684a; } .error { background: #fff1ef; color: #982d27; }
    @media (max-width: 700px) {
      .tabs { flex: 1 1 100%; } .tabs button { padding-inline: .3rem; }
      li { grid-template-columns: minmax(0, 1fr) auto; } li:has(> input) { grid-template-columns: 1.1rem minmax(0, 1fr) auto; }
      li > input { align-self: start; margin-block-start: .3rem; } .name, .contact { grid-column: 1 / -1; } li:has(> input) :is(.name, .contact) { grid-column: 2 / -1; } li:has(> input) .owner { grid-column: 2; }
    }
  `],
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class DirectoryComponent implements OnInit {
  private readonly directory = inject(DIRECTORY);
  readonly text = this.directory.text;
  readonly store = inject(DirectoryStore);
  readonly accounts = inject(AccountsStore);
  readonly permissions = inject(PermissionsStore);
  readonly importing = signal(false);
  readonly blocked = signal('');
  readonly selected = signal<string[]>([]);
  readonly allMatching = signal(false);
  readonly bulkOwners = signal<string[]>([]);
  readonly status = signal('');
  readonly ownerTabs: { value: DirectoryFilters['owner']; label: string }[] = [
    { value: '', label: 'الكل' }, { value: 'me', label: this.text.mine }, { value: 'unassigned', label: this.text.unassigned }
  ];
  readonly pageCount = computed(() => Math.max(1, Math.ceil(this.store.total() / this.store.pageSize())));
  readonly filtered = computed(() => Object.values(this.store.filters()).some(Boolean));
  readonly canAssign = computed(() => this.permissions.can(this.directory.permissions.assign, this.store.accountId() ?? undefined));
  readonly canDelete = computed(() => this.permissions.can(this.directory.permissions.delete, this.store.accountId() ?? undefined));
  readonly canSelect = computed(() => this.canAssign() || this.canDelete());
  readonly canImport = computed(() => this.store.featureEnabled() && Boolean(this.store.accountId()) && this.canAssign() &&
    this.permissions.can(this.directory.permissions.import, this.store.accountId() ?? undefined));
  readonly selectionCount = computed(() => this.allMatching() ? this.store.total() : this.selected().length);
  readonly pageSelected = computed(() => this.store.items().length > 0 &&
    this.store.items().every(item => this.isSelected(item._id)));

  async ngOnInit(): Promise<void> {
    try {
      await this.store.loadCapabilities();
      if (!this.store.featureEnabled()) { this.blocked.set(this.text.disabled); return; }
      if (!this.permissions.can('accounts:read')) { this.blocked.set(this.text.noAccounts); return; }
      await this.accounts.load();
    } catch { this.blocked.set(this.text.openFailed); return; }
    const first = this.accounts.selectedId() ?? this.accounts.accounts()[0]?._id;
    if (first) await this.selectAccount(first); else this.blocked.set('أضف رقم واتساب أولًا من الإعدادات.');
  }

  valueOf(event: Event): string { return (event.target as HTMLSelectElement).value; }
  async selectAccount(id: string): Promise<void> {
    this.importing.set(false); this.clearSelection(); this.status.set('');
    await this.store.load(id);
    if (!this.permissions.can(this.directory.permissions.assign, id)) return;
    try { await this.store.loadAssignees(id); } catch { this.status.set('تعذر تحميل قائمة الموظفين. حدّث الصفحة قبل الإسناد.'); }
  }

  startImport(): void { this.clearSelection(); this.status.set(''); this.importing.set(true); }
  clearSelection(): void { this.selected.set([]); this.allMatching.set(false); this.bulkOwners.set([]); }
  browse(filters: Partial<DirectoryFilters>): void {
    const current = this.store.filters();
    if (Object.entries(filters).every(([key, value]) => current[key as keyof DirectoryFilters] === value)) return;
    this.clearSelection(); this.status.set('');
    void this.store.browse(filters);
  }
  clearFilters(): void { this.browse({ q: '', country: '', owner: '' }); }
  goTo(page: number): void { void this.store.browse({}, page); }
  refresh(): void { void this.store.browse({}, this.store.page()); }

  summary(item: DirectoryItem): string { return [item.country, item.detail].filter(Boolean).join(' · '); }
  isSelected(id: string): boolean { return this.allMatching() || this.selected().includes(id); }
  toggle(id: string): void {
    this.selected.update(ids => ids.includes(id) ? ids.filter(item => item !== id) : [...ids, id]);
  }
  togglePage(event: Event): void {
    const page = this.store.items().map(item => item._id);
    this.allMatching.set(false);
    this.selected.update(ids => (event.target as HTMLInputElement).checked
      ? [...new Set([...ids, ...page])] : ids.filter(id => !page.includes(id)));
  }
  async assignSelected(owners: string[]): Promise<void> {
    this.status.set('');
    const count = await this.store.assign(this.allMatching() ? null : this.selected(), owners);
    if (count === null) return;
    this.clearSelection();
    this.status.set(owners.length ? `تم إسناد ${count} ${this.text.unit}.` : `أُزيل المسؤول عن ${count} ${this.text.unit}.`);
  }
  async deleteSelected(): Promise<void> {
    const count = this.selectionCount();
    const single = count === 1 ? this.store.items().find(item => this.isSelected(item._id))?.name : undefined;
    const target = single ? this.text.deleteOne(single) : this.text.deleteQuestion(count);
    if (!window.confirm(`${target} ولا يمكن التراجع. لن تتأثر المحادثات. هل تريد المتابعة؟`)) return;
    this.status.set('');
    const deleted = await this.store.remove(this.allMatching() ? null : this.selected(), count);
    this.clearSelection();
    if (deleted !== null) this.status.set(single ? this.text.deletedOne(single) : `تم حذف ${deleted} ${this.text.unit}.`);
  }
}
