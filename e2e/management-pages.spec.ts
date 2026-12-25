import { expect, test, type Page } from '@playwright/test';

// Keep the production service worker from bypassing Playwright's mocked API.
test.use({ serviceWorkers: 'block' });

const accountId = '507f1f77bcf86cd799439011';
const userId = '507f1f77bcf86cd799439013';
const figures = { conversations: 19, inboundMessages: 74, outboundMessages: 43, answeredCycles: 8, unansweredCycles: 11,
  averageFirstReplyMinutes: 0, lateReplies: 0, overdueFollowUps: 2, missedCalls: 0 };
const weeklyHours = Array.from({ length: 7 }, (_, day) => ({ day, enabled: day < 5, start: '09:00', end: '17:00' }));
const followUp = { _id: '607f1f77bcf86cd799439001', tenantId: '507f1f77bcf86cd799439014', accountId, contactId: '707f1f77bcf86cd799439011',
  contactName: 'أحمد محمد', contactPhone: '+201000000000', ownerUserId: userId, ownerName: 'مالك النظام', createdByUserId: userId,
  dueAt: '2026-12-24T08:13:00Z', note: 'إرسال عرض السعر المحدّث والتأكد من موعد التسليم', status: 'open',
  createdAt: '2026-12-23T08:00:00Z', updatedAt: '2026-12-23T08:00:00Z',
  changes: [{ action: 'created', actorUserId: userId, actorName: 'مالك النظام', at: '2026-12-23T08:00:00Z' }] };

async function mockApi(page: Page, accountCount = 1) {
  const calls: { method: string; path: string; query: URLSearchParams; body: unknown }[] = [];
  let settings = { timeZone: 'Africa/Cairo', confirmed: false, weeklyHours, holidays: ['2026-01-07'] };
  await page.route('**/socket.io/**', route => route.abort());
  await page.route('**/api/v1/**', async route => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname.replace('/api/v1', '');
    calls.push({ method: request.method(), path, query: url.searchParams, body: request.postData() ? request.postDataJSON() : null });
    let body: unknown = {};
    if (path === '/auth/refresh') body = { accessToken: 'isolated-layout-test', expiresIn: 900 };
    else if (path === '/me') body = { id: userId, tenantId: '507f1f77bcf86cd799439014', name: 'مالك النظام', email: 'layout@example.test', status: 'active',
      features: ['follow-ups', 'reports'], accountMemberships: [{ accountId, level: 'manage' }],
      role: { id: '507f1f77bcf86cd799439015', name: 'Owner', permissions: ['conversations:read', 'accounts:access_all', 'accounts:read', 'users:read',
        'reports:read', 'reports:export', 'reports:manage_settings', 'followups:read_all', 'followups:manage_all', 'followups:assign'] } };
    else if (path === '/whatsapp/accounts') body = [{ _id: accountId, label: 'رقم المبيعات', phoneNumber: '+201000000001', status: 'connected' }];
    else if (path === '/users') body = [{ _id: userId, name: 'مالك النظام', status: 'active' }];
    else if (path === '/message-push/config') body = { enabled: false };
    else if (path === '/calls') body = [];
    else if (path === '/reports/capabilities') body = { enabled: true };
    else if (path === '/reports/accounts') body = [{ _id: accountId, label: 'رقم المبيعات', phoneNumber: '+201000000001' }];
    else if (path === '/reports/users') body = [{ _id: userId, name: 'مالك النظام' }];
    else if (path === '/reports/settings') {
      if (request.method() === 'PATCH') settings = { ...settings, ...request.postDataJSON(), confirmed: true };
      body = settings;
    } else if (path === '/reports') body = { from: '', to: '', timeZone: 'Africa/Cairo', lateThresholdMinutes: 30,
      settingsConfirmed: settings.confirmed, settings, totals: figures,
      accounts: Array.from({ length: accountCount }, (_, index) => ({ ...figures, accountId: `${accountId}${index}`, accountLabel: `رقم العمل ${index + 1}`, phoneNumber: `+20100000000${index}` })) };
    else if (path === '/follow-ups') body = url.searchParams.get('bucket') === 'overdue' ? [followUp] : [];
    else if (path === '/follow-ups/summary') body = { date: '2026-12-25', todayCount: 0, overdueCount: 1 };
    else if (path === '/follow-ups/notifications') body = [
      { _id: 'n1', kind: 'daily_summary', title: 'ملخص المتابعات اليوم', body: 'لديك 0 متابعة اليوم و1 متأخرة.', createdAt: '2026-12-25T07:00:00Z' },
      { _id: 'n2', kind: 'overdue', title: 'متابعة متأخرة', body: 'إرسال عرض السعر', createdAt: '2026-12-24T08:13:00Z' },
      { _id: 'n3', kind: 'overdue', title: 'متابعة متأخرة', body: 'تأكيد الموعد', createdAt: '2026-12-24T09:13:00Z' }];
    await route.fulfill({ json: body });
  });
  return calls;
}

const fits = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

for (const width of [320, 390, 1440]) {
  test(`reports stay readable at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await mockApi(page, 3);
    await page.goto('/reports');
    await expect(page.locator('.metrics article')).toHaveCount(8);
    // A zero average must read as a number, and only figures above zero are red.
    await expect(page.locator('.metrics article').last()).toContainText('0 دقيقة');
    await expect(page.locator('.metrics .alert span')).toHaveText(['بانتظار الرد', 'متابعات متأخرة']);
    await expect(page.locator('.account-row')).toHaveCount(3);
    for (const row of await page.locator('.account-row').all()) {
      expect(await row.evaluate(element => element.scrollHeight <= element.clientHeight + 1)).toBe(true);
    }
    await fits(page);
    await page.screenshot({ path: `.tmp/reports-${width}.png`, fullPage: true });
    await page.getByRole('button', { name: 'مراجعة ساعات العمل' }).click();
    await expect(page.locator('.day-row')).toHaveCount(7);
    await expect(page.locator('.day-row input[type=time]')).toHaveCount(10);
    await fits(page);
    await page.screenshot({ path: `.tmp/reports-hours-${width}.png`, fullPage: true });
  });

  test(`follow-ups stay readable at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await mockApi(page);
    await page.goto('/follow-ups');
    await expect(page.getByText('لا توجد متابعات اليوم')).toBeVisible();
    await expect(page.locator('.alerts article')).toHaveCount(2);
    await fits(page);
    await page.screenshot({ path: `.tmp/followups-${width}.png`, fullPage: true });
    await page.getByRole('button', { name: /^متأخرة/ }).click();
    await expect(page.locator('.followup-card')).toHaveCount(1);
    await page.getByText('تعديل المتابعة').click();
    await expect(page.getByLabel('الموعد', { exact: true })).toBeVisible();
    await fits(page);
    await page.screenshot({ path: `.tmp/followups-card-${width}.png`, fullPage: true });
  });
}

test('report periods, holidays and working hours are sent correctly', async ({ page }) => {
  const calls = await mockApi(page);
  await page.goto('/reports');
  await expect(page.locator('.metrics article')).toHaveCount(8);
  // One number repeats the totals, so the breakdown is not shown.
  await expect(page.locator('.account-row')).toHaveCount(0);
  await expect(page.getByRole('button', { name: '30 يومًا' })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('button', { name: 'تطبيق' })).toHaveCount(0);

  await page.getByRole('button', { name: '7 أيام' }).click();
  await expect(page.getByRole('button', { name: '7 أيام' })).toHaveAttribute('aria-pressed', 'true');
  const reports = calls.filter(call => call.path === '/reports');
  const days = (Date.parse(reports.at(-1)!.query.get('to')!) - Date.parse(reports.at(-1)!.query.get('from')!)) / 86_400_000;
  expect(Math.round(days)).toBe(7);
  const count = reports.length;
  await page.getByLabel('من', { exact: true }).fill('2026-01-01');
  await page.getByLabel('إلى', { exact: true }).fill('2026-01-31');
  await page.getByRole('button', { name: 'تطبيق' }).click();
  await expect.poll(() => calls.filter(call => call.path === '/reports').length).toBe(count + 1);
  await expect(page.locator('.periods [aria-pressed=true]')).toHaveCount(0);

  await page.getByRole('button', { name: 'مراجعة ساعات العمل' }).click();
  await page.getByLabel('الخميس', { exact: true }).uncheck();
  await page.getByRole('button', { name: 'حذف عطلة 2026-01-07' }).click();
  await page.getByLabel('إضافة عطلة رسمية').fill('2026-04-25');
  await page.getByRole('button', { name: 'إضافة', exact: true }).click();
  await page.getByRole('button', { name: 'حفظ واعتماد' }).click();
  await expect(page.getByText('تم الحفظ')).toBeVisible();
  const saved = calls.find(call => call.method === 'PATCH')!.body as { weeklyHours: { day: number; enabled: boolean }[]; holidays: string[] };
  expect(saved.holidays).toEqual(['2026-04-25']);
  expect(saved.weeklyHours.filter(day => day.enabled).map(day => day.day)).toEqual([0, 1, 2, 3]);
  await expect(page.getByText('أوقات الرد محسوبة على ساعات عمل افتراضية')).toHaveCount(0);
  await page.getByLabel('الجمعة', { exact: true }).check();
  await expect(page.getByText('تم الحفظ')).toHaveCount(0);
});

test('follow-up alerts, edits and closing reach the API', async ({ page }) => {
  const calls = await mockApi(page);
  await page.goto('/follow-ups');
  await page.getByRole('button', { name: 'تحديد الكل كمقروء' }).click();
  await expect(page.locator('.alerts')).toHaveCount(0);
  expect(calls.filter(call => call.path.endsWith('/read')).map(call => call.path.split('/')[3]).sort()).toEqual(['n2', 'n3']);

  await page.getByRole('button', { name: 'عرض المتابعات المتأخرة' }).click();
  await page.getByText('تعديل المتابعة').click();
  await page.getByLabel('الموعد', { exact: true }).fill('2026-12-30T10:00');
  await page.getByRole('button', { name: 'حفظ الموعد' }).click();
  await expect.poll(() => calls.find(call => call.method === 'PATCH' && call.path === `/follow-ups/${followUp._id}`)?.body)
    .toEqual({ dueAt: '2026-12-30T08:00:00.000Z' });
  await page.getByRole('button', { name: 'تم التواصل' }).click();
  await expect.poll(() => calls.find(call => call.path.endsWith('/close'))?.body).toEqual({ outcome: 'contacted' });
});
