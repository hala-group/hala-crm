import { createDirectoryImportBatchSchema, createDirectorySchema } from '../directory/directory.schema.js';
import { COMPANY_DIRECTORY } from './company.directory.js';

export const companySchema = createDirectorySchema('companies', COMPANY_DIRECTORY);
export const companyImportBatchSchema = createDirectoryImportBatchSchema('company_import_batches', COMPANY_DIRECTORY);
