import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import mongoose from 'mongoose';
import { createStore } from '../common/storage';
import { SecretBox } from '../common/utils/secret-box.util';
import databaseConfig from '../config/database.config';
import { Database } from '../database';
import { legacyFiles } from './legacy-files';
import { Migration, type Mode } from './migration';
import { Source } from './source';

/** Moves the data of the current system. See "Moving the data" in v2/deploy/README.md. */
async function run(): Promise<void> {
  if (existsSync('.env')) process.loadEnvFile('.env');
  const mode = process.argv[2] as Mode;
  const choicesFile = process.argv[3] ?? 'migration-choices.json';
  if (!['check', 'copy', 'verify'].includes(mode)) throw new Error('Usage: node dist/migration/migrate.js check|copy|verify [choices.json]');
  const { env } = process;
  if (!env.OLD_MONGO_URI) throw new Error('OLD_MONGO_URI is needed: the current database, with a user that can only read');
  const { uri } = databaseConfig();

  const old = await mongoose.createConnection(env.OLD_MONGO_URI, { autoIndex: false, autoCreate: false, readPreference: 'secondaryPreferred' }).asPromise();
  const target = await mongoose.createConnection(uri, { ignoreUndefined: true, autoIndex: false, autoCreate: false }).asPromise();
  try {
    if (old.name === target.name) throw new Error('The old and the new database must have different names');
    const database = new Database(target);
    if (mode === 'copy') await database.prepare();
    const report = await new Migration({
      source: new Source(old.db!),
      database,
      choices: existsSync(choicesFile) ? JSON.parse(readFileSync(choicesFile, 'utf8')) : {},
      company: env.OLD_TENANT_SLUG,
      onlyUsersAndNumbers: env.OLD_ONLY_USERS_AND_NUMBERS === 'true',
      files: env.OLD_SKIP_FILES === 'true' ? null : legacyFiles(env),
      store: createStore(env),
      ...(env.OLD_ENCRYPTION_KEY && { oldSecrets: new SecretBox(env.OLD_ENCRYPTION_KEY), newSecrets: new SecretBox(env.WHATSAPP_ENCRYPTION_KEY) }),
      log: (line) => console.error(line),
    }, mode).run();
    const { choices, ...shown } = report;
    if (mode === 'check') writeFileSync(choicesFile, `${JSON.stringify(choices, null, 2)}\n`);
    console.log(JSON.stringify(shown, null, 2));
    if (report.questions.length) console.error(`Fill in the empty places of ${choicesFile} first`);
    if (report.questions.length || Object.keys(report.problems).length) process.exitCode = 1;
  } finally {
    await Promise.all([old.close(), target.close()]);
  }
}

run().catch((error: Error) => {
  // Addresses of databases contain passwords.
  console.error(error.message.replace(/mongodb(\+srv)?:\/\/\S+/g, 'mongodb://…'));
  process.exitCode = 1;
});
