import { Module } from '@nestjs/common';
import { AudienceModule } from '../../common/audience/audience.service';
import { DatabaseModule } from '../../database';
import { AuditLogModule } from '../audit-log/audit-log.module';
import { User } from '../users/entities/user.entity';
import { PasswordView, SharedPassword } from './entities/password.entities';
import { PasswordsController } from './passwords.controller';
import { PasswordsService } from './passwords.service';

@Module({
  imports: [DatabaseModule.forFeature([SharedPassword, PasswordView, User]), AudienceModule, AuditLogModule],
  controllers: [PasswordsController],
  providers: [PasswordsService],
})
export class PasswordsModule {}
