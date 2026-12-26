import { InjectionToken } from '@angular/core';
import { type FeatureKey, type Permission } from '@hala/shared';

export interface DirectoryField { key: string; label: string; required: boolean; names: readonly string[] }

/** Everything that differs between the companies and individuals screens. */
export interface Directory {
  api: string;
  feature: FeatureKey;
  permissions: Record<'import' | 'assign' | 'update' | 'delete', Permission>;
  /** The API's field names for values the shared screens call name, detail, ids, matchId and record. */
  keys: { name: string; detail: string; ids: string; matchId: string; record: string };
  fields: readonly DirectoryField[];
  /** Returns the problem to show, or an empty text when the chosen columns are enough. */
  columnsProblem(mapping: Partial<Record<string, number>>): string;
  text: {
    title: string; subtitle: string; unit: string; listLabel: string; pagesLabel: string; bulkLabel: string;
    mine: string; unassigned: string; noOwner: string; none: string; noneFiltered: string; noneAvailable: string; loading: string;
    disabled: string; noAccounts: string; openFailed: string; loadFailed: string; listFailed: string;
    deleteChanged: string; deleteDenied: string; deletedNotRefreshed: string; deleteOne(name: string): string; deletedOne(name: string): string; deleteQuestion(count: number): string;
    previewFailed: string; noOwners: string; importTitle: string; importOwners: string; importShared: string; importCountry: string;
    importReview: string; importNeeds: string; createSeparate: string; imported: string;
  };
}

export const DIRECTORY = new InjectionToken<Directory>('DIRECTORY');

export interface DirectoryItem {
  _id: string; accountId: string; name: string; detail?: string; country?: string; whatsapp?: string; email?: string;
  ownerName?: string; canStartChat: boolean;
}
export interface DirectoryImportRow {
  rowNumber: number; name?: string; country?: string; whatsapp?: string; email?: string;
  status: 'new' | 'duplicate' | 'ambiguous' | 'invalid'; reason?: string;
  candidates: Array<{ record: DirectoryItem; differences: Array<{ field: string; current?: string; imported?: string }> }>;
}
export interface DirectoryImportPreview {
  batchId: string; status: 'preview' | 'processing' | 'committed'; rows: DirectoryImportRow[];
  result?: { created: number; updated: number; ignored: number; assigned: number };
}
export interface DirectoryCommit {
  decisions: Array<{ rowNumber: number; action: 'create' | 'update' | 'ignore'; matchId?: string }>;
  assignment: { ownerUserIds: string[]; country?: string };
}
