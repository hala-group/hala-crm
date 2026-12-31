import { Module } from '@nestjs/common';
import { DatabaseModule } from '../../database';
import { UserDevice } from './entities/user-device.entity';
import { User } from '../users/entities/user.entity';
import { NotificationsModule } from '../notifications/notifications.module';
import { AuditLogModule } from '../audit-log/audit-log.module';
import { UserDevicesService } from './user-devices.service';
import { UserDevicesController } from './user-devices.controller';

@Module({
  imports: [
    DatabaseModule.forFeature([UserDevice, User]),
    NotificationsModule,
    AuditLogModule,
  ],
  controllers: [UserDevicesController],
  providers: [UserDevicesService],
  exports: [UserDevicesService],
})
export class UserDevicesModule {}
