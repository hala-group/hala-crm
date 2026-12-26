import { expect, test, type Page } from '@playwright/test';

test.use({ serviceWorkers: 'block' });

const accountId = '507f1f77bcf86cd799439011';
const userId = '507f1f77bcf86cd799439013';
const person = (index: number, extra: object = {}) => ({ _id: `707f1f77bcf86cd79943900${index}`, accountId, fullName: `أحمد علي ${index}`,
  country: 'مصر', service: 'تأشيرة عمل', whatsapp: `+20100000000${index}`, canStartChat: true, createdAt: '', updatedAt: '', ...extra });
const saved = [person(1, { ownerUserId: userId, ownerName: 'سارة أحمد' }), person(2, { fullName: 'عبد الرحمن محمد عبد العزيز السيد', country: undefined }),
  person(3, { country: undefined, service: undefined, whatsapp: undefined, email: 'mona@example.test', canStartChat: false })];
const rows = [
  { rowNumber: 2, fullName: 'منى سالم', whatsapp: '+201000000010', status: 'new', candidates: [] },
  { rowNumber: 3, fullName: 'أحمد ع.', whatsapp: '+201000000001', status: 'duplicate', reason: 'الفرد موجود مسبقًا؛ راجع الفروق قبل التحديث',
    candidates: [{ individual: saved[0], differences: [{ field: 'الاسم', current: 'أحمد علي 1', imported: 'أحمد ع.' }] }] },
  { rowNumber: 4, fullName: 'بلا رقم', status: 'invalid', reason: 'يلزم رقم واتساب أو بريد إلكتروني', candidates: [] }];

async function open(page: Page, options: { items?: object[]; feature?: boolean } = {}) {
  const calls: { path: string; body: string }[] = [];
  const preview = { batchId: '807f1f77bcf86cd799439011', accountId, fingerprint: 'abc', status: 'preview', headers: [],
    counts: { total: 3, new: 1, duplicate: 1, ambiguous: 0, invalid: 1 }, rows };
  await page.route('**/socket.io/**', route => route.abort());
  await page.route('**/api/v1/**', async route => {
    const path = new URL(route.request().url()).pathname.replace('/api/v1', '');
    if (/^\/(individuals|companies)/.test(path)) calls.push({ path, body: route.request().postDataBuffer()?.toString('utf8') ?? '' });
    let body: unknown = {};
    if (path === '/auth/refresh') body = { accessToken: 'isolated-layout-test', expiresIn: 900 };
    else if (path === '/me') body = { id: userId, tenantId: '507f1f77bcf86cd799439014', name: 'مالك النظام', email: 'layout@example.test', status: 'active',
      features: options.feature === false ? ['companies-import'] : ['companies-import', 'individuals-import'], accountMemberships: [{ accountId, level: 'manage' }],
      role: { id: '507f1f77bcf86cd799439015', name: 'Owner', permissions: ['accounts:access_all', 'accounts:read', 'messages:send', 'companies:read_all',
        'individuals:read_all', 'individuals:import', 'individuals:assign', 'individuals:update', 'individuals:delete'] } };
    else if (path === '/whatsapp/accounts') body = [{ _id: accountId, label: 'رقم المبيعات', phoneNumber: '+201000000001', status: 'connected' }];
    else if (path === '/message-push/config') body = { enabled: false };
    else if (path === '/calls') body = [];
    else if (path === '/individuals/capabilities') body = { enabled: true };
    else if (path === '/individuals/assignees') body = [{ _id: userId, name: 'سارة أحمد' }];
    else if (path === '/individuals/delete') body = { deleted: 1 };
    else if (path === '/individuals/imports/preview') body = calls.at(-1)!.body.includes('name="mapping"') ? preview
      : { headers: ['الاسم', 'رقم الجوال', 'نوع التأشيرة'], sampleRows: [{ rowNumber: 2, cells: ['منى سالم', '+201000000010', 'سياحية'] }] };
    else if (path.endsWith('/commit')) body = { ...preview, status: 'committed', result: { created: 1, updated: 1, ignored: 1, assigned: 2 } };
    else if (path === '/individuals') { const items = options.items ?? saved; body = { items, total: items.length, page: 1, pageSize: 50, countries: ['مصر'] }; }
    await route.fulfill({ json: body });
  });
  await page.goto('/individuals');
  return calls;
}

const fits = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
const upload = async (page: Page) => {
  await page.getByRole('button', { name: 'استيراد ملف' }).click();
  await page.locator('input[type=file]').setInputFiles({ name: 'people.csv', mimeType: 'text/csv', buffer: Buffer.from('name,phone') });
};

for (const width of [320, 390, 1440]) {
  test(`individuals stay readable at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await open(page);
    await expect(page.locator('.list li')).toHaveCount(3);
    await expect(page.locator('.list li').first()).toContainText('مصر · تأشيرة عمل');
    await expect(page.locator('.list .owner').last()).toHaveText('غير مسند');
    await fits(page);
    await page.screenshot({ path: `.tmp/individuals-${width}.png`, fullPage: true });
    await upload(page);
    await expect(page.locator('.mapping select').first()).toHaveValue('0');
    await fits(page);
    await page.getByRole('button', { name: 'متابعة' }).click();
    await page.getByText('مقارنة مع المحفوظ').click();
    await fits(page);
    await page.screenshot({ path: `.tmp/individuals-review-${width}.png`, fullPage: true });
  });
}

test('an import asks for a way to reach people and sends the reviewed decisions', async ({ page }) => {
  const calls = await open(page, { items: [] });
  await expect(page.getByText('لا يوجد أفراد بعد')).toBeVisible();
  await upload(page);
  await page.getByLabel('واتساب').selectOption('');
  await page.getByRole('button', { name: 'متابعة' }).click();
  await expect(page.getByRole('alert')).toContainText('واتساب أو البريد');
  await page.getByLabel('واتساب').selectOption({ label: 'رقم الجوال' });
  await page.getByRole('button', { name: 'متابعة' }).click();
  await page.getByLabel('سارة أحمد').check();
  await page.getByLabel('قرار أحمد ع.').selectOption('update');
  await page.getByRole('button', { name: 'استيراد وتوزيع' }).click();
  await expect(page.getByText('تم الاستيراد: 1 جديدة، 1 محدّثة، 1 متجاهلة')).toBeVisible();
  expect(calls.find(call => call.body.includes('name="mapping"'))!.body).toContain('{"fullName":0,"service":2,"whatsapp":1}');
  expect(JSON.parse(calls.find(call => call.path.endsWith('/commit'))!.body)).toEqual({ decisions: [{ rowNumber: 2, action: 'create' },
    { rowNumber: 3, action: 'update', matchIndividualId: saved[0]!._id }, { rowNumber: 4, action: 'ignore' }], assignment: { ownerUserIds: [userId] } });
  expect(calls.every(call => call.path.startsWith('/individuals'))).toBe(true);
});

test('deleting a person confirms by name and sends only that person', async ({ page }) => {
  const calls = await open(page);
  page.on('dialog', dialog => { expect(dialog.message()).toContain('سيُحذف «أحمد علي 1» نهائيًا'); return dialog.accept(); });
  await page.getByLabel('تحديد أحمد علي 1').check();
  await page.getByRole('button', { name: 'حذف', exact: true }).click();
  await expect(page.getByText('حُذف «أحمد علي 1».')).toBeVisible();
  expect(JSON.parse(calls.find(call => call.path === '/individuals/delete')!.body)).toEqual({ accountId, expectedCount: 1, individualIds: [saved[0]!._id] });
});

test('the menu opens each directory, and hides individuals while the feature is off', async ({ page }) => {
  await open(page);
  const menu = page.getByRole('navigation', { name: 'التنقل الرئيسي' }).first();
  await expect(menu.getByRole('link', { name: 'الأفراد' })).toHaveAttribute('aria-current', 'page');
  await expect(menu.getByRole('link', { name: 'الشركات' })).toBeVisible();
  await page.unroute('**/api/v1/**');
  await open(page, { feature: false });
  await expect(page).toHaveURL(/access-denied/);
  await expect(menu.getByRole('link', { name: 'الأفراد' })).toHaveCount(0);
});
