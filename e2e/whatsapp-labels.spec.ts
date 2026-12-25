import { expect, test } from '@playwright/test';

test.use({ serviceWorkers: 'block' });

const accountId = '507f1f77bcf86cd799439011';
const tenantId = '507f1f77bcf86cd799439014';
const conversation = { _id: '607f1f77bcf86cd799439001', tenantId, accountId, contactId: '707f1f77bcf86cd799439011', contactName: 'أحمد محمد',
  contactWaId: '201000000000@s.whatsapp.net', status: 'open', lastMessageAt: '2026-12-20T08:00:00Z', lastMessagePreview: 'مرحبًا',
  lastMessageType: 'text', lastMessageDirection: 'in', unreadCount: 0, tags: ['عميل VIP'], waLabelIds: ['1', '2'] };

const labels = [
  { _id: '907f1f77bcf86cd799439001', accountId, labelId: '1', name: 'عملاء جدد', color: 1 },
  { _id: '907f1f77bcf86cd799439002', accountId, labelId: '2', name: 'بانتظار الدفع', color: 13 },
  { _id: '907f1f77bcf86cd799439003', accountId, labelId: '3', name: 'موردون', color: 15 }];

for (const width of [320, 1280]) {
  test(`WhatsApp lists are shown apart from team tags and filter conversations at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    const filters: (string | null)[] = [];
    await page.route('**/socket.io/**', route => route.abort());
    await page.route('**/api/v1/**', async route => {
      const url = new URL(route.request().url());
      const path = url.pathname.replace('/api/v1', '');
      let body: unknown = {};
      if (path === '/auth/refresh') body = { accessToken: 'isolated-layout-test', expiresIn: 900 };
      else if (path === '/me') body = { id: '507f1f77bcf86cd799439013', tenantId, name: 'مالك النظام', email: 'layout@example.test', status: 'active',
        role: { id: '507f1f77bcf86cd799439015', name: 'Owner', permissions: ['conversations:read_all', 'conversations:read', 'accounts:access_all', 'accounts:read', 'contacts:read', 'messages:send'] },
        accountMemberships: [{ accountId, level: 'manage' }] };
      else if (path === '/whatsapp/accounts') body = [{ _id: accountId, label: 'رقم المبيعات', phoneNumber: '201000000001', status: 'connected', capabilities: ['text', 'reply'] }];
      else if (path === '/users' || path === '/calls') body = [];
      else if (path === '/tags') body = { tags: ['عميل VIP'] };
      else if (path === '/whatsapp-labels') body = { items: labels };
      else if (path === '/message-push/config') body = { enabled: false };
      else if (path === '/conversations') { filters.push(url.searchParams.get('waLabel')); body = { nextCursor: null, items: [conversation] }; }
      else if (path.endsWith('/messages')) body = { nextCursor: null, items: [] };
      else if (path.endsWith('/profile/refresh')) body = conversation;
      else if (path.includes('/avatar')) { await route.fulfill({ status: 404 }); return; }
      await route.fulfill({ json: body });
    });
    await page.goto('/inbox');
    await expect(page.getByRole('img', { name: 'قوائم واتساب: عملاء جدد، بانتظار الدفع' })).toBeVisible();
    await page.locator('summary', { hasText: 'قوائم واتساب' }).click();
    const choice = page.getByRole('button', { name: 'بانتظار الدفع', exact: true });
    await expect(choice).toBeInViewport({ ratio: 1 });
    await page.screenshot({ path: `.tmp/labels-menu-${width}.png` });
    await choice.click();
    await expect(page.getByText('قائمة واتساب: بانتظار الدفع')).toBeVisible();
    expect(filters.at(-1)).toBe(labels[1]!._id);
    await page.getByRole('button', { name: 'إلغاء التصفية بقائمة واتساب' }).click();
    await expect.poll(() => filters.at(-1)).toBeNull();
    await page.locator('.conversation').first().click();
    await page.getByLabel('خيارات المحادثة').click();
    await page.getByRole('button', { name: 'بيانات جهة الاتصال', exact: true }).click();
    const section = page.locator('.details-section', { has: page.getByRole('heading', { name: 'قوائم واتساب' }) });
    await expect(section.getByText('عملاء جدد')).toBeVisible();
    await expect(section.getByText('موردون')).toHaveCount(0);
    await expect(section.getByRole('button')).toHaveCount(0);
    await page.screenshot({ path: `.tmp/labels-details-${width}.png` });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  });
}
