import { Module } from '@nestjs/common';
import { DatabaseModule } from '../../database';
import { AttendanceRecord } from './entities/attendance-record.entity';
import { AttendanceService } from './attendance.service';
import { PresenceService } from './presence.service';
import { NotificationsModule } from '../notifications/notifications.module';
import { AttendanceController } from './attendance.controller';
import { Tenant } from '../tenants/entities/tenant.entity';
import { UserDevice } from '../user-devices/entities/user-device.entity';
import { User } from '../users/entities/user.entity';

@Module({
  imports: [
    DatabaseModule.forFeature([AttendanceRecord, Tenant, UserDevice, User]),
    NotificationsModule,
  ],
  controllers: [AttendanceController],
  providers: [AttendanceService, PresenceService],
  exports: [AttendanceService],
})
export class AttendanceModule {}
