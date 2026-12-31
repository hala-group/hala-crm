import { Module } from '@nestjs/common';
import { DatabaseModule } from '../../database';
import { FilesController } from './files.controller';
import { FilesService } from './files.service';
import { UserFile } from './entities/user-file.entity';
import { User } from '../users/entities/user.entity';

@Module({
  imports: [DatabaseModule.forFeature([UserFile, User])],
  controllers: [FilesController],
  providers: [FilesService],
  exports: [FilesService],
})
export class FilesModule {}
