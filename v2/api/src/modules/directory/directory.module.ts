import { Module } from '@nestjs/common';
import { DatabaseModule } from '../../database';
import { AuditLogModule } from '../audit-log/audit-log.module';
import { User } from '../users/entities/user.entity';
import { DirectoryImportService } from './directory-import.service';
import { DirectoryController } from './directory.controller';
import { DirectoryService } from './directory.service';
import { DirectoryImport, DirectoryRecord } from './entities/directory-record.entity';

@Module({
  imports: [DatabaseModule.forFeature([DirectoryRecord, DirectoryImport, User]), AuditLogModule],
  controllers: [DirectoryController],
  providers: [DirectoryService, DirectoryImportService],
})
export class DirectoryModule {}
