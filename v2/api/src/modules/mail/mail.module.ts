import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { DatabaseModule } from '../../database';
import { EmailMailbox, EmailMessage } from '../emails/entities/email.entities';
import { MailTransport } from '../emails/mail-transport';
import { MailService } from './mail.service';
import { PdfModule } from '../pdf/pdf.module';

@Module({
  imports: [ConfigModule, DatabaseModule.forFeature([EmailMailbox, EmailMessage]), PdfModule],
  providers: [MailService, MailTransport],
  exports: [MailService],
})
export class MailModule {}
