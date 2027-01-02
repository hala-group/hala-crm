import { openTestDatabase, type TestDatabase } from '../../../test/support/database';
import { UserRole } from '../users/entities/user.entity';
import { DeviceToken } from './entities/device-token.entity';
import { Notification } from './entities/notification.entity';
import { FcmService } from './fcm.service';
import { NotificationsService } from './notifications.service';

describe('notifications for administrators', () => {
  let db: TestDatabase;
  beforeAll(async () => {
    db = await openTestDatabase();
  });
  afterAll(() => db?.close());

  it('are hidden from someone who is no longer an administrator, and only those', async () => {
    const service = new NotificationsService(
      db.repository(Notification), db.repository(DeviceToken),
      { sendToUser: async () => undefined } as unknown as FcmService,
    );
    const tenantId = (await db.tenant()).id;
    const { id } = await db.user(tenantId, { role: UserRole.ADMIN });
    for (const reference_type of ['absence', 'device_request', 'user_device', 'task', undefined])
      await service.create(tenantId, { user_id: id, title: reference_type ?? 'plain', reference_type });
    const seenAs = async (role: UserRole) =>
      (await service.findForUser(tenantId, { id, role }, {})).map(({ title }) => title).sort();

    expect(await seenAs(UserRole.ADMIN)).toEqual(['absence', 'device_request', 'plain', 'task', 'user_device']);
    for (const role of [UserRole.SALES_REP, UserRole.SALES_SUPERVISOR])
      expect(await seenAs(role)).toEqual(['plain', 'task', 'user_device']);
  });
});
