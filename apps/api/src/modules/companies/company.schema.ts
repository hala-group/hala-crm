import { Schema, Types } from 'mongoose';
import { tenantPlugin } from '../../common/tenant.plugin.js';

export type CompanyImportStatus = 'new' | 'duplicate' | 'ambiguous' | 'invalid';
export type CompanyImportAction = 'create' | 'update' | 'ignore';

export interface CompanyRecord {
  tenantId: Types.ObjectId;
  accountId: Types.ObjectId;
  companyName: string;
  normalizedName: string;
  country: string;
  normalizedCountry: string;
  sector?: string;
  whatsapp?: string;
  normalizedWhatsApp?: string;
  email?: string;
  normalizedEmail?: string;
  notes?: string;
  ownerUserId?: Types.ObjectId;
  ownerName?: string;
  sourceName?: string;
  importBatchId: Types.ObjectId;
  importRowNumber: number;
  createdAt: Date;
  updatedAt: Date;
}

export interface CompanySnapshotRecord {
  companyId: Types.ObjectId;
  updatedAt: Date;
  companyName: string;
  country: string;
  sector?: string;
  whatsapp?: string;
  email?: string;
  notes?: string;
}

export interface CompanyImportRowRecord {
  rowNumber: number;
  companyName?: string;
  normalizedName?: string;
  country?: string;
  normalizedCountry?: string;
  sector?: string;
  whatsapp?: string;
  normalizedWhatsApp?: string;
  email?: string;
  normalizedEmail?: string;
  notes?: string;
  status: CompanyImportStatus;
  reason?: string;
  duplicateRowNumber?: number;
  candidates: CompanySnapshotRecord[];
  action?: CompanyImportAction;
  matchCompanyId?: Types.ObjectId;
  ownerUserId?: Types.ObjectId;
  ownerName?: string;
}

export interface CompanyImportResultRecord { created: number; updated: number; ignored: number; assigned: number }

export interface CompanyImportBatchRecord {
  tenantId: Types.ObjectId;
  accountId: Types.ObjectId;
  fingerprint: string;
  sourceName: string;
  createdByUserId: Types.ObjectId;
  headers: string[];
  mapping: Record<string, number>;
  status: 'preview' | 'processing' | 'committed';
  rows: CompanyImportRowRecord[];
  result?: CompanyImportResultRecord;
  committedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const companyCandidateSchema = new Schema<CompanySnapshotRecord>({
  companyId: { type: Schema.Types.ObjectId, required: true },
  updatedAt: { type: Date, required: true },
  companyName: { type: String, required: true },
  country: { type: String, required: true },
  sector: String, whatsapp: String, email: String, notes: String
}, { _id: false });

const importRowSchema = new Schema<CompanyImportRowRecord>({
  rowNumber: { type: Number, required: true },
  companyName: String, normalizedName: String, country: String, normalizedCountry: String,
  sector: String, whatsapp: String, normalizedWhatsApp: String, email: String, normalizedEmail: String, notes: String,
  status: { type: String, enum: ['new', 'duplicate', 'ambiguous', 'invalid'], required: true },
  reason: String, duplicateRowNumber: Number,
  candidates: { type: [companyCandidateSchema], default: [] },
  action: { type: String, enum: ['create', 'update', 'ignore'] },
  matchCompanyId: Schema.Types.ObjectId, ownerUserId: Schema.Types.ObjectId, ownerName: String
}, { _id: false });

export const companySchema = new Schema<CompanyRecord>({
  tenantId: { type: Schema.Types.ObjectId, required: true, index: true },
  accountId: { type: Schema.Types.ObjectId, required: true },
  companyName: { type: String, required: true, maxlength: 160 },
  normalizedName: { type: String, required: true, index: true },
  country: { type: String, required: true, maxlength: 100 },
  normalizedCountry: { type: String, required: true, index: true },
  sector: { type: String, maxlength: 120 }, whatsapp: { type: String, maxlength: 50 },
  normalizedWhatsApp: String, email: { type: String, maxlength: 254 }, normalizedEmail: String,
  notes: { type: String, maxlength: 1000 }, ownerUserId: Schema.Types.ObjectId, ownerName: String,
  sourceName: { type: String, maxlength: 255 },
  importBatchId: { type: Schema.Types.ObjectId, required: true }, importRowNumber: { type: Number, required: true }
}, { collection: 'companies', timestamps: true });
companySchema.index({ tenantId: 1, accountId: 1, normalizedWhatsApp: 1 });
companySchema.index({ tenantId: 1, accountId: 1, normalizedEmail: 1 });
companySchema.index({ tenantId: 1, accountId: 1, normalizedName: 1, normalizedCountry: 1 });
companySchema.index({ tenantId: 1, accountId: 1, importBatchId: 1, importRowNumber: 1 }, { unique: true });
companySchema.index({ tenantId: 1, accountId: 1, ownerUserId: 1, updatedAt: -1 });
companySchema.plugin(tenantPlugin);

export const companyImportBatchSchema = new Schema<CompanyImportBatchRecord>({
  tenantId: { type: Schema.Types.ObjectId, required: true, index: true },
  accountId: { type: Schema.Types.ObjectId, required: true },
  fingerprint: { type: String, required: true }, sourceName: { type: String, required: true, maxlength: 255 },
  createdByUserId: { type: Schema.Types.ObjectId, required: true },
  headers: { type: [String], required: true }, mapping: { type: Schema.Types.Mixed, required: true },
  status: { type: String, enum: ['preview', 'processing', 'committed'], default: 'preview', required: true },
  rows: { type: [importRowSchema], required: true },
  result: { type: new Schema({ created: Number, updated: Number, ignored: Number, assigned: Number }, { _id: false }) },
  committedAt: Date
}, { collection: 'company_import_batches', timestamps: true });
companyImportBatchSchema.index({ tenantId: 1, accountId: 1, fingerprint: 1 }, { unique: true });
companyImportBatchSchema.index({ tenantId: 1, accountId: 1, createdByUserId: 1, createdAt: -1 });
companyImportBatchSchema.plugin(tenantPlugin);
