import { Module } from '@nestjs/common';
import { DatabaseModule } from '../../database';
import { AuditLogModule } from '../audit-log/audit-log.module';
import { User } from '../users/entities/user.entity';
import { DriveConnectionService } from './drive-connection.service';
import { DriveSyncService } from './drive-sync.service';
import { DriveController } from './drive.controller';
import { DriveService } from './drive.service';
import { DriveAccess, DriveConnection, DriveItem } from './entities/drive.entities';
import { GoogleDriveClient } from './google-drive.client';

@Module({
  imports: [DatabaseModule.forFeature([DriveAccess, DriveConnection, DriveItem, User]), AuditLogModule],
  controllers: [DriveController],
  providers: [DriveConnectionService, DriveService, DriveSyncService, GoogleDriveClient],
})
export class DriveModule {}
