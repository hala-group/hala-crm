import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { DatabaseModule } from './database';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { TenantsModule } from './modules/tenants/tenants.module';
import { UsersModule } from './modules/users/users.module';
import { RetiredRolesModule } from './modules/users/retired-roles.service';
import { AuthModule } from './modules/auth/auth.module';
import { CustomersModule } from './modules/customers/customers.module';
import { LeadsModule } from './modules/leads/leads.module';
import { OrdersModule } from './modules/orders/orders.module';
import { PaymentsModule } from './modules/payments/payments.module';
import { NotificationsModule } from './modules/notifications/notifications.module';
import { PerformanceModule } from './modules/performance/performance.module';
import { ServiceReportsModule } from './modules/service-reports/service-reports.module';
import { AuditLogModule } from './modules/audit-log/audit-log.module';
import { DashboardModule } from './modules/dashboard/dashboard.module';
import { HealthModule } from './modules/health/health.module';
import { ThrottlerModule } from '@nestjs/throttler';
import { APP_FILTER, APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { GlobalExceptionFilter } from './common/filters/global-exception.filter';
import { LoggingInterceptor } from './common/interceptors/logging.interceptor';
import { TenantScopeInterceptor } from './common/interceptors/tenant-scope.interceptor';
import { JwtAuthGuard } from './common/guards/jwt-auth.guard';
import { SessionModule } from './modules/session/session.module';
import databaseConfig from './config/database.config';
import jwtConfig from './config/jwt.config';
import appConfig from './config/app.config';
import { GeoModule } from './modules/geo/geo.module';
import { InboxModule } from './modules/inbox/inbox.module';
import { WhatsappModule } from './modules/whatsapp/whatsapp.module';
import { FilesModule } from './modules/files/files.module';
import { DriveModule } from './modules/drive/drive.module';
import { GoogleContactsModule } from './modules/google-contacts/google-contacts.module';
import { TeamChatModule } from './modules/team-chat/team-chat.module';
import { MailModule } from './modules/mail/mail.module';
import { UserDevicesModule } from './modules/user-devices/user-devices.module';
import { DomainsModule } from './modules/domains/domains.module';
import { DirectoryModule } from './modules/directory/directory.module';
import { EmailsModule } from './modules/emails/emails.module';
import { AttendanceModule } from './modules/attendance/attendance.module';
import { CalendarModule } from './modules/calendar/calendar.module';
import { AnnouncementsModule } from './modules/announcements/announcements.module';
import { PasswordsModule } from './modules/passwords/passwords.module';
import { TasksModule } from './modules/tasks/tasks.module';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      load: [databaseConfig, jwtConfig, appConfig],
    }),
    ThrottlerModule.forRoot([{
      ttl: 60000,
      limit: 100, // 100 requests per minute per IP
    }]),
    DatabaseModule.forRoot(),
    SessionModule,
    DomainsModule,
    TenantsModule,
    UsersModule,
    RetiredRolesModule,
    AuthModule,
    CustomersModule,
    LeadsModule,
    OrdersModule,
    PaymentsModule,
    NotificationsModule,
    PerformanceModule,
    ServiceReportsModule,
    AuditLogModule,
    DashboardModule,
    HealthModule,
    InboxModule,
    WhatsappModule,
    FilesModule,
    DriveModule,
    GoogleContactsModule,
    TeamChatModule,
    MailModule,
    UserDevicesModule,
    AttendanceModule,
    DirectoryModule,
    EmailsModule,
    CalendarModule,
    TasksModule,
    AnnouncementsModule,
    PasswordsModule,
    GeoModule,
  ],
  controllers: [AppController],
  providers: [
    AppService,
    {
      // Every route needs a session unless it is marked @Public().
      provide: APP_GUARD,
      useClass: JwtAuthGuard,
    },
    {
      provide: APP_FILTER,
      useClass: GlobalExceptionFilter,
    },
    {
      provide: APP_INTERCEPTOR,
      useClass: LoggingInterceptor,
    },
    {
      provide: APP_INTERCEPTOR,
      useClass: TenantScopeInterceptor,
    },
  ],
})
export class AppModule { }
