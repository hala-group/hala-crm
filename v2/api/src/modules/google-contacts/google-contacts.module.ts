import { Module } from '@nestjs/common';
import { DatabaseModule } from '../../database';
import { Customer } from '../customers/entities/customer.entity';
import { Domain } from '../domains/entities/domain.entity';
import { DriveConnection } from '../drive/entities/drive.entities';
import { ContactSyncService } from './contact-sync.service';
import { GoogleContact, GoogleContactLabel } from './google-contact.entities';
import { GoogleContactsClient } from './google-contacts.client';

/** Turned on and off together with the Drive connection, whose Google account it uses. */
@Module({
  imports: [DatabaseModule.forFeature([Customer, Domain, DriveConnection, GoogleContact, GoogleContactLabel])],
  providers: [ContactSyncService, GoogleContactsClient],
})
export class GoogleContactsModule {}
