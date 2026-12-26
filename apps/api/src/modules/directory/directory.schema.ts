import { Schema, Types } from 'mongoose';
import { tenantPlugin } from '../../common/tenant.plugin.js';
import { type DirectoryDefinition } from './directory.definition.js';

export type DirectoryImportStatus = 'new' | 'duplicate' | 'ambiguous' | 'invalid';
export type DirectoryImportAction = 'create' | 'update' | 'ignore';

/** Each directory stores one name and one detail field; its definition says which. */
export interface DirectoryValues {
  companyName?: string;
  fullName?: string;
  country?: string;
  sector?: string;
  service?: string;
  whatsapp?: string;
  email?: string;
  notes?: string;
}

interface NormalizedValues {
  normalizedName?: string;
  normalizedCountry?: string;
  normalizedWhatsApp?: string;
  normalizedEmail?: string;
}

export interface DirectoryRecord extends DirectoryValues, NormalizedValues {
  tenantId: Types.ObjectId;
  accountId: Types.ObjectId;
  ownerUserId?: Types.ObjectId;
  ownerName?: string;
  sourceName?: string;
  importBatchId: Types.ObjectId;
  importRowNumber: number;
  createdAt: Date;
  updatedAt: Date;
}

export interface DirectorySnapshotRecord extends DirectoryValues {
  companyId?: Types.ObjectId;
  individualId?: Types.ObjectId;
  updatedAt: Date;
}

export interface DirectoryImportRowRecord extends DirectoryValues, NormalizedValues {
  rowNumber: number;
  status: DirectoryImportStatus;
  reason?: string;
  duplicateRowNumber?: number;
  candidates: DirectorySnapshotRecord[];
  action?: DirectoryImportAction;
  matchCompanyId?: Types.ObjectId;
  matchIndividualId?: Types.ObjectId;
  ownerUserId?: Types.ObjectId;
  ownerName?: string;
}

export interface DirectoryImportResultRecord { created: number; updated: number; ignored: number; assigned: number }

export interface DirectoryImportBatchRecord {
  tenantId: Types.ObjectId;
  accountId: Types.ObjectId;
  fingerprint: string;
  sourceName: string;
  createdByUserId: Types.ObjectId;
  headers: string[];
  mapping: Record<string, number>;
  status: 'preview' | 'processing' | 'committed';
  rows: DirectoryImportRowRecord[];
  result?: DirectoryImportResultRecord;
  committedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

type SchemaKeys = Pick<DirectoryDefinition, 'nameKey' | 'detailKey' | 'idKey' | 'matchKey' | 'countryRequired'>;

export function createDirectorySchema(collection: string, { nameKey, detailKey, countryRequired }: SchemaKeys): Schema<DirectoryRecord> {
  const schema = new Schema<DirectoryRecord>({
    tenantId: { type: Schema.Types.ObjectId, required: true, index: true },
    accountId: { type: Schema.Types.ObjectId, required: true },
    [nameKey]: { type: String, required: true, maxlength: 160 },
    normalizedName: { type: String, required: true, index: true },
    country: { type: String, required: countryRequired, maxlength: 100 },
    normalizedCountry: { type: String, required: countryRequired, index: true },
    [detailKey]: { type: String, maxlength: 120 }, whatsapp: { type: String, maxlength: 50 },
    normalizedWhatsApp: String, email: { type: String, maxlength: 254 }, normalizedEmail: String,
    notes: { type: String, maxlength: 1000 }, ownerUserId: Schema.Types.ObjectId, ownerName: String,
    sourceName: { type: String, maxlength: 255 },
    importBatchId: { type: Schema.Types.ObjectId, required: true }, importRowNumber: { type: Number, required: true }
  }, { collection, timestamps: true });
  schema.index({ tenantId: 1, accountId: 1, normalizedWhatsApp: 1 });
  schema.index({ tenantId: 1, accountId: 1, normalizedEmail: 1 });
  schema.index({ tenantId: 1, accountId: 1, normalizedName: 1, normalizedCountry: 1 });
  schema.index({ tenantId: 1, accountId: 1, importBatchId: 1, importRowNumber: 1 }, { unique: true });
  schema.index({ tenantId: 1, accountId: 1, ownerUserId: 1, updatedAt: -1 });
  schema.plugin(tenantPlugin);
  return schema;
}

export function createDirectoryImportBatchSchema(collection: string,
  { nameKey, detailKey, idKey, matchKey, countryRequired }: SchemaKeys): Schema<DirectoryImportBatchRecord> {
  const candidateSchema = new Schema<DirectorySnapshotRecord>({
    [idKey]: { type: Schema.Types.ObjectId, required: true },
    updatedAt: { type: Date, required: true },
    [nameKey]: { type: String, required: true },
    country: { type: String, required: countryRequired },
    [detailKey]: String, whatsapp: String, email: String, notes: String
  }, { _id: false });
  const rowSchema = new Schema<DirectoryImportRowRecord>({
    rowNumber: { type: Number, required: true },
    [nameKey]: String, normalizedName: String, country: String, normalizedCountry: String,
    [detailKey]: String, whatsapp: String, normalizedWhatsApp: String, email: String, normalizedEmail: String, notes: String,
    status: { type: String, enum: ['new', 'duplicate', 'ambiguous', 'invalid'], required: true },
    reason: String, duplicateRowNumber: Number,
    candidates: { type: [candidateSchema], default: [] },
    action: { type: String, enum: ['create', 'update', 'ignore'] },
    [matchKey]: Schema.Types.ObjectId, ownerUserId: Schema.Types.ObjectId, ownerName: String
  }, { _id: false });
  const schema = new Schema<DirectoryImportBatchRecord>({
    tenantId: { type: Schema.Types.ObjectId, required: true, index: true },
    accountId: { type: Schema.Types.ObjectId, required: true },
    fingerprint: { type: String, required: true }, sourceName: { type: String, required: true, maxlength: 255 },
    createdByUserId: { type: Schema.Types.ObjectId, required: true },
    headers: { type: [String], required: true }, mapping: { type: Schema.Types.Mixed, required: true },
    status: { type: String, enum: ['preview', 'processing', 'committed'], default: 'preview', required: true },
    rows: { type: [rowSchema], required: true },
    result: { type: new Schema({ created: Number, updated: Number, ignored: Number, assigned: Number }, { _id: false }) },
    committedAt: Date
  }, { collection, timestamps: true });
  schema.index({ tenantId: 1, accountId: 1, fingerprint: 1 }, { unique: true });
  schema.index({ tenantId: 1, accountId: 1, createdByUserId: 1, createdAt: -1 });
  schema.plugin(tenantPlugin);
  return schema;
}
