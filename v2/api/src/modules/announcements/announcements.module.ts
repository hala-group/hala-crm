import { Module } from '@nestjs/common';
import { AudienceModule } from '../../common/audience/audience.service';
import { DatabaseModule } from '../../database';
import { AuditLogModule } from '../audit-log/audit-log.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { AnnouncementsController } from './announcements.controller';
import { AnnouncementsService } from './announcements.service';
import { Announcement, AnnouncementRead } from './entities/announcement.entity';

@Module({
  imports: [DatabaseModule.forFeature([Announcement, AnnouncementRead]), AudienceModule, AuditLogModule, NotificationsModule],
  controllers: [AnnouncementsController],
  providers: [AnnouncementsService],
})
export class AnnouncementsModule {}
