import { createDirectoryImportBatchSchema, createDirectorySchema } from '../directory/directory.schema.js';
import { INDIVIDUAL_DIRECTORY } from './individual.directory.js';

export const individualSchema = createDirectorySchema('individuals', INDIVIDUAL_DIRECTORY);
export const individualImportBatchSchema = createDirectoryImportBatchSchema('individual_import_batches', INDIVIDUAL_DIRECTORY);
