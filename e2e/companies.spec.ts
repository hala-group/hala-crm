import { expect, test, type Page } from '@playwright/test';

test.use({ serviceWorkers: 'block' });

const accountId = '507f1f77bcf86cd799439011';
const userId = '507f1f77bcf86cd799439013';
const tenantId = '507f1f77bcf86cd799439014';
const people = [{ _id: userId, name: 'مالك النظام' }, { _id: '507f1f77bcf86cd799439021', name: 'سارة أحمد' }];
const company = (index: number, extra: object = {}) => ({ _id: `607f1f77bcf86cd79943900${index}`, accountId, companyName: `شركة النور ${index}`, country: 'مصر',
  sector: 'مقاولات', whatsapp: `+20100000000${index}`, email: `sales${index}@example.test`, canStartChat: true, createdAt: '', updatedAt: '', ...extra });
const saved = [company(1, { ownerUserId: userId, ownerName: 'مالك النظام' }),
  company(2, { companyName: 'مؤسسة الأفق للتوريدات العمومية والخدمات اللوجستية', country: 'السعودية' }),
  company(3, { whatsapp: undefined, email: undefined, canStartChat: false })];
const rows = [
  { rowNumber: 2, companyName: 'شركة جديدة 1', country: 'مصر', whatsapp: '+201000000010', status: 'new', candidates: [] },
  { rowNumber: 3, companyName: 'شركة جديدة 2', country: 'السعودية', status: 'new', candidates: [] },
  { rowNumber: 4, companyName: 'شركة النور 1', country: 'مصر', status: 'duplicate', reason: 'يطابق سجلًا محفوظًا',
    candidates: [{ company: saved[0], differences: [{ field: 'القطاع', current: 'مقاولات', imported: 'عقارات' }] }] },
  { rowNumber: 5, country: 'مصر', status: 'invalid', reason: 'اسم الشركة مفقود', candidates: [] }];

async function open(page: Page, options: { items?: object[]; conflictOnce?: boolean; noDelete?: boolean; deleteStatus?: number } = {}) {
  const calls: { path: string; query: URLSearchParams; body: string }[] = [];
  let removed: string[] = [];
  let conflicts = options.conflictOnce ? 1 : 0;
  const preview = { batchId: '807f1f77bcf86cd799439011', accountId, fingerprint: 'abc', status: 'preview', headers: [],
    counts: { total: 4, new: 2, duplicate: 1, ambiguous: 0, invalid: 1 }, rows };
  await page.route('**/socket.io/**', route => route.abort());
  await page.route('**/api/v1/**', async route => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname.replace('/api/v1', '');
    if (path.startsWith('/companies')) calls.push({ path, query: url.searchParams, body: request.postDataBuffer()?.toString('utf8') ?? '' });
    let body: unknown = {};
    if (path === '/auth/refresh') body = { accessToken: 'isolated-layout-test', expiresIn: 900 };
    else if (path === '/me') body = { id: userId, tenantId, name: 'مالك النظام', email: 'layout@example.test', status: 'active',
      features: ['companies-import'], accountMemberships: [{ accountId, level: 'manage' }],
      role: { id: '507f1f77bcf86cd799439015', name: 'Owner', permissions: ['accounts:access_all', 'accounts:read', 'messages:send',
        'companies:read_all', 'companies:import', 'companies:assign', 'companies:update', ...(options.noDelete ? [] : ['companies:delete'])] } };
    else if (path === '/whatsapp/accounts') body = [{ _id: accountId, label: 'رقم المبيعات', phoneNumber: '+201000000001', status: 'connected' }];
    else if (path === '/message-push/config') body = { enabled: false };
    else if (path === '/calls') body = [];
    else if (path === '/companies/capabilities') body = { enabled: true };
    else if (path === '/companies/assignees') body = people;
    else if (path === '/companies/assign') body = { assigned: 3 };
    else if (path === '/companies/delete') {
      if (options.deleteStatus) { await route.fulfill({ status: options.deleteStatus, json: { message: 'changed' } }); return; }
      const input = request.postDataJSON() as { companyIds: string[] };
      removed = input.companyIds;
      body = { deleted: removed.length };
    } else if (path === '/companies/imports/preview') body = calls.at(-1)!.body.includes('name="mapping"') ? preview
      : { headers: ['اسم الشركة', 'الدولة', 'رقم الجوال', 'ملاحظات'], sampleRows: [{ rowNumber: 2, cells: ['شركة جديدة 1', 'مصر', '+201000000010', ''] }] };
    else if (path.endsWith('/commit')) {
      if (conflicts-- > 0) { await route.fulfill({ status: 409, json: { message: 'تغيّر السجل', batchStatus: 'processing', rowNumber: 4 } }); return; }
      body = { ...preview, status: 'committed', result: { created: 2, updated: 1, ignored: 1, assigned: 3 } };
    } else if (path === '/companies') {
      const items = (options.items ?? saved).filter(item => !removed.includes((item as { _id: string })._id));
      body = { items: url.searchParams.get('q') ? [] : items, total: items.length, page: 1, pageSize: 50, countries: ['السعودية', 'مصر'] };
    }
    await route.fulfill({ json: body });
  });
  await page.goto('/companies');
  return calls;
}

const fits = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
const upload = async (page: Page) => {
  await page.getByRole('button', { name: 'استيراد ملف' }).click();
  await page.locator('input[type=file]').setInputFiles({ name: 'companies.csv', mimeType: 'text/csv', buffer: Buffer.from('name,country') });
};
const committed = (calls: Awaited<ReturnType<typeof open>>) => calls.filter(call => call.path.endsWith('/commit')).map(call => JSON.parse(call.body));

for (const width of [320, 390, 1440]) {
  test(`companies stay readable at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await open(page);
    await expect(page.locator('.list li')).toHaveCount(3);
    await fits(page);
    await page.screenshot({ path: `.tmp/companies-${width}.png`, fullPage: true });
    await page.getByLabel('تحديد الكل').check();
    await expect(page.locator('.bulk')).toContainText('3 محددة');
    await fits(page);
    await page.screenshot({ path: `.tmp/companies-bulk-${width}.png`, fullPage: true });
    await page.getByRole('button', { name: 'إلغاء التحديد' }).click();
    await upload(page);
    await expect(page.locator('.mapping select').first()).toHaveValue('0');
    await fits(page);
    await page.screenshot({ path: `.tmp/companies-columns-${width}.png`, fullPage: true });
    await page.getByRole('button', { name: 'متابعة' }).click();
    await page.getByText('مقارنة مع المحفوظ').click();
    await fits(page);
    await page.screenshot({ path: `.tmp/companies-review-${width}.png`, fullPage: true });
  });
}

test('selected companies are shared between employees and can be released', async ({ page }) => {
  const calls = await open(page);
  await page.getByLabel('تحديد شركة النور 1').check();
  await page.getByLabel('تحديد شركة النور 3').check();
  // Ticked in reverse; the request keeps the displayed order.
  await page.locator('.bulk').getByLabel('سارة أحمد').check();
  await page.locator('.bulk').getByLabel('مالك النظام').check();
  await page.getByRole('button', { name: 'توزيع بالتناوب' }).click();
  await expect(page.getByText('تم إسناد 3 شركة.')).toBeVisible();
  await expect(page.locator('.bulk')).toHaveCount(0);
  await page.getByLabel('تحديد شركة النور 1').check();
  await page.getByRole('button', { name: 'إزالة المسؤول' }).click();
  await expect(page.getByText('أُزيل المسؤول')).toBeVisible();
  expect(calls.filter(call => call.path === '/companies/assign').map(call => JSON.parse(call.body))).toEqual([
    { accountId, ownerUserIds: people.map(person => person._id), companyIds: [saved[0]!._id, saved[2]!._id] },
    { accountId, ownerUserIds: [], companyIds: [saved[0]!._id] }]);
});

test('deleting asks first, then removes only the selected companies', async ({ page }) => {
  const calls = await open(page);
  const deletions = () => calls.filter(call => call.path === '/companies/delete').map(call => JSON.parse(call.body));
  const answers = [false, true];
  const questions: string[] = [];
  page.on('dialog', dialog => { questions.push(dialog.message()); return answers.shift() ? dialog.accept() : dialog.dismiss(); });
  await page.getByLabel('تحديد شركة النور 1').check();
  await page.getByRole('button', { name: 'حذف', exact: true }).click();
  expect(questions[0]).toContain('«شركة النور 1» نهائيًا');
  expect(deletions()).toEqual([]);
  await page.getByLabel('تحديد شركة النور 3').check();
  await page.getByRole('button', { name: 'حذف', exact: true }).click();
  await expect(page.getByText('تم حذف 2 شركة.')).toBeVisible();
  await expect(page.locator('.list li')).toHaveCount(1);
  await expect(page.locator('.bulk')).toHaveCount(0);
  expect(deletions()).toEqual([{ accountId, expectedCount: 2, companyIds: [saved[0]!._id, saved[2]!._id] }]);
});

test('a refused deletion explains why, and the button needs permission', async ({ page }) => {
  await open(page, { deleteStatus: 409 });
  page.on('dialog', dialog => dialog.accept());
  await page.getByLabel('تحديد الكل').check();
  await page.getByRole('button', { name: 'حذف', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('لم يُحذف شيء');
  await expect(page.locator('.list li')).toHaveCount(3);
  await page.unroute('**/api/v1/**');
  await open(page, { noDelete: true });
  await page.getByLabel('تحديد الكل').check();
  await expect(page.getByRole('button', { name: 'إزالة المسؤول' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'حذف', exact: true })).toHaveCount(0);
});

test('filters reach the API and can be cleared', async ({ page }) => {
  const calls = await open(page);
  await page.getByRole('button', { name: 'غير مسندة' }).click();
  await page.getByLabel('الدولة').selectOption('مصر');
  await page.getByLabel('بحث', { exact: true }).fill('لا أحد');
  await page.getByLabel('بحث', { exact: true }).press('Enter');
  await expect(page.getByText('لا توجد شركات بهذه التصفية')).toBeVisible();
  expect(Object.fromEntries(calls.at(-1)!.query)).toEqual({ accountId, page: '1', q: 'لا أحد', country: 'مصر', owner: 'unassigned' });
  await page.getByRole('button', { name: 'مسح التصفية' }).click();
  await expect(page.locator('.list li')).toHaveCount(3);
  await expect(page.getByLabel('بحث', { exact: true })).toHaveValue('');
});

test('an import sends the chosen columns, decisions and owners', async ({ page }) => {
  const calls = await open(page, { items: [] });
  await expect(page.getByText('لا توجد شركات بعد')).toBeVisible();
  await upload(page);
  await page.getByLabel('واتساب').selectOption({ label: 'رقم الجوال' });
  await page.getByRole('button', { name: 'متابعة' }).click();
  await expect(page.getByRole('button', { name: 'استيراد وتوزيع' })).toBeDisabled();
  expect(calls.at(-1)!.body).toContain('{"companyName":0,"country":1,"notes":3,"whatsapp":2}');
  await page.getByLabel('مالك النظام').check();
  await page.getByLabel('سارة أحمد').check();
  await page.getByLabel('قرار شركة النور 1').selectOption('update');
  await expect(page.locator('.row')).toContainText('المسؤول: مالك النظام');
  await page.getByRole('button', { name: /^جديدة/ }).click();
  await expect(page.locator('.row').last()).toContainText('المسؤول: سارة أحمد');
  await page.getByRole('button', { name: 'استيراد وتوزيع' }).click();
  await expect(page.getByText('تم الاستيراد: 2 جديدة، 1 محدّثة، 1 متجاهلة')).toBeVisible();
  expect(committed(calls)).toEqual([{ decisions: [{ rowNumber: 2, action: 'create' }, { rowNumber: 3, action: 'create' },
    { rowNumber: 4, action: 'update', matchCompanyId: saved[0]!._id }, { rowNumber: 5, action: 'ignore' }],
    assignment: { ownerUserIds: people.map(person => person._id) } }]);
});

test('an import stopped by a conflict can ignore that row and finish', async ({ page }) => {
  const calls = await open(page, { conflictOnce: true });
  await upload(page);
  await page.getByRole('button', { name: 'متابعة' }).click();
  await page.getByLabel('مالك النظام').check();
  await page.getByLabel('قرار شركة النور 1').selectOption('update');
  await page.getByRole('button', { name: /^جديدة/ }).click();
  await page.getByRole('button', { name: 'استيراد وتوزيع' }).click();
  await expect(page.locator('.stopped')).toContainText('شركة النور 1');
  await expect(page.getByLabel('قرار شركة جديدة 1')).toBeDisabled();
  await page.getByLabel('قرار شركة النور 1').selectOption('ignore');
  await page.getByRole('button', { name: 'إكمال الاستيراد' }).click();
  await expect(page.getByText('تم الاستيراد')).toBeVisible();
  expect(committed(calls)[1].decisions[2]).toEqual({ rowNumber: 4, action: 'ignore' });
});
