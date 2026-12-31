import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { MailService } from './mail.service';
import { PdfModule } from '../pdf/pdf.module';

@Module({
  imports: [ConfigModule, PdfModule],
  providers: [MailService],
  exports: [MailService],
})
export class MailModule {}
