import { Module } from '@nestjs/common';
import { DatabaseModule } from '../../database';
import { AuditLogModule } from '../audit-log/audit-log.module';
import { Lead } from '../leads/entities/lead.entity';
import { Task } from '../tasks/entities/task.entity';
import { Tenant } from '../tenants/entities/tenant.entity';
import { User } from '../users/entities/user.entity';
import { CalendarSyncService } from './calendar-sync.service';
import { GoogleCalendarConnection, GoogleCalendarEvent, GoogleTaskEvent } from './entities/google-calendar.entities';
import { GoogleCalendarClient } from './google-calendar.client';
import { GoogleCalendarController } from './google-calendar.controller';
import { GoogleCalendarService } from './google-calendar.service';
import { TaskSyncService } from './task-sync.service';

@Module({
  imports: [DatabaseModule.forFeature([GoogleCalendarConnection, GoogleCalendarEvent, GoogleTaskEvent, Lead, Task, Tenant, User]), AuditLogModule],
  controllers: [GoogleCalendarController],
  providers: [CalendarSyncService, GoogleCalendarClient, GoogleCalendarService, TaskSyncService],
})
export class CalendarModule {}
