import { type FeatureKey, type Permission } from '@hala/shared';

export interface DirectoryField {
  key: 'companyName' | 'fullName' | 'country' | 'sector' | 'service' | 'whatsapp' | 'email' | 'notes';
  label: string;
  max: number;
  /** The reason shown for a row without this value; fields without it are optional. */
  missing?: string;
}

/** Everything that differs between the companies and individuals directories. */
export interface DirectoryDefinition {
  subject: 'Company' | 'Individual';
  batchSubject: 'CompanyImportBatch' | 'IndividualImportBatch';
  feature: FeatureKey;
  readPermissions: readonly [Permission, Permission];
  auditPrefix: 'company' | 'individual';
  nameKey: 'companyName' | 'fullName';
  detailKey: 'sector' | 'service';
  idKey: 'companyId' | 'individualId';
  matchKey: 'matchCompanyId' | 'matchIndividualId';
  viewKey: 'company' | 'individual';
  auditNamesKey: 'companyNames' | 'individualNames';
  countryRequired: boolean;
  /** Set when a row must have a WhatsApp number or an email. */
  missingContact?: string;
  matchByNameAndCountry: boolean;
  fields: readonly DirectoryField[];
  text: {
    disabled: string;
    bulkLimit: string;
    selectionMissing: string;
    listChanged: string;
    ambiguous: string;
    duplicate: string;
    ownerNotAllowed: string;
    repeatedMatch: string;
  };
}
