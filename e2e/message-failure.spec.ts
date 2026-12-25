import { expect, test, type Page } from '@playwright/test';

test.use({ serviceWorkers: 'block' });

const accountId = '507f1f77bcf86cd799439011';
const tenantId = '507f1f77bcf86cd799439014';
const storedId = '807f1f77bcf86cd799439009';
const conversation = { _id: '607f1f77bcf86cd799439001', tenantId, accountId, contactId: '707f1f77bcf86cd799439011', contactName: 'أحمد محمد',
  contactWaId: '201000000000@s.whatsapp.net', status: 'open', lastMessageAt: '2026-12-20T08:00:00Z', lastMessagePreview: 'مرحبًا',
  lastMessageType: 'text', lastMessageDirection: 'in', unreadCount: 0 };

interface Reply { status: number; json: unknown }
async function open(page: Page, replies: (Reply | 'offline')[]) {
  const posts: { path: string; body: { clientMessageId?: string; text?: string } }[] = [];
  await page.route('**/socket.io/**', route => route.abort());
  await page.route('**/api/v1/**', async route => {
    const request = route.request();
    const path = new URL(request.url()).pathname.replace('/api/v1', '');
    if (request.method() === 'POST' && /^\/messages(\/|$)/.test(path)) {
      posts.push({ path, body: request.postDataJSON() });
      const reply = replies.shift()!;
      if (reply === 'offline') await route.abort(); else await route.fulfill(reply);
      return;
    }
    let body: unknown = {};
    if (path === '/auth/refresh') body = { accessToken: 'isolated-layout-test', expiresIn: 900 };
    else if (path === '/me') body = { id: '507f1f77bcf86cd799439013', tenantId, name: 'مالك النظام', email: 'layout@example.test', status: 'active',
      role: { id: '507f1f77bcf86cd799439015', name: 'Owner', permissions: ['conversations:read_all', 'conversations:read', 'accounts:access_all', 'accounts:read', 'messages:send'] },
      accountMemberships: [{ accountId, level: 'manage' }] };
    else if (path === '/whatsapp/accounts') body = [{ _id: accountId, label: 'رقم المبيعات', phoneNumber: '201000000001', status: 'connected', capabilities: ['text', 'reply'] }];
    else if (path === '/users' || path === '/calls') body = [];
    else if (path === '/tags') body = { tags: [] };
    else if (path === '/message-push/config') body = { enabled: false };
    else if (path === '/conversations') body = { nextCursor: null, items: [conversation] };
    else if (path.endsWith('/messages')) body = { nextCursor: null, items: [] };
    else if (path.endsWith('/profile/refresh')) body = conversation;
    else if (path.includes('/avatar')) { await route.fulfill({ status: 404 }); return; }
    await route.fulfill({ json: body });
  });
  await page.goto('/inbox');
  await page.locator('.conversation').first().click();
  const draft = page.getByLabel('نص الرسالة');
  await draft.fill('أهلًا بك');
  await draft.press('Enter');
  return { posts, draft };
}

test('a message stopped by a disconnected number explains why and can be retried', async ({ page }) => {
  const { posts, draft } = await open(page, [
    { status: 503, json: { code: 'ACCOUNT_NOT_RUNNING', messageId: storedId } }, { status: 201, json: { accepted: true } }]);
  await expect(page.getByText('رقم واتساب غير متصل. أعد المحاولة بعد عودة الاتصال.')).toBeVisible();
  await expect(draft).toHaveValue('');
  await page.screenshot({ path: '.tmp/message-failure.png' });
  await page.getByRole('button', { name: 'إعادة المحاولة' }).click();
  await expect(page.getByText('رقم واتساب غير متصل')).toHaveCount(0);
  expect(posts.map(post => post.path)).toEqual(['/messages', `/messages/${storedId}/retry`]);
});

test('a dropped connection keeps the text and resends it under the same identifier', async ({ page }) => {
  const { posts, draft } = await open(page, ['offline', { status: 429, json: { message: 'Message rate limit exceeded' } }]);
  await expect(page.getByText('تعذر الاتصال بالخادم')).toBeVisible();
  await expect(draft).toHaveValue('أهلًا بك');
  await draft.press('Enter');
  await expect(page.getByText('أرسلت رسائل كثيرة بسرعة')).toBeVisible();
  await expect(draft).toHaveValue('أهلًا بك');
  expect(posts[1]!.body.clientMessageId).toBe(posts[0]!.body.clientMessageId);
});
