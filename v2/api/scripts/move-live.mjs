// Moves the users and the numbers, with their links to the phones, from the current system to the empty v2 of setup-live.mjs.
// The current database is only read.
// Usage, in v2/api after "npm run build":  node scripts/move-live.mjs
// It asks for two secrets of the current system, checks, and then waits: stop the engine of the current system,
// and create the file "engine-stopped" in the folder hala-live-data. Only then does it copy and compare.
import { spawn } from 'node:child_process';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';
import mongoose from 'mongoose';
import { askAddress, fail, hiddenPrompt } from './old-database.mjs';

const API = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const FOLDER = process.env.LIVE_FOLDER || path.resolve(API, '..', '..', '..', 'hala-live-data');
const [SETTINGS, CHOICES, SIGNAL] = ['northflank.env', 'choices.json', 'engine-stopped'].map((name) => path.join(FOLDER, name));
/** Nothing may be written to the sessions for this long. */
const QUIET_MS = Number(process.env.QUIET_MS) || 30_000;

const lastWrite = async (address) => {
  const connection = await mongoose.createConnection(address, { autoIndex: false, autoCreate: false, serverSelectionTimeoutMS: 20_000 }).asPromise();
  try {
    const [found] = await connection.db.collection('wa_auth_states').aggregate([{ $group: { _id: null, at: { $max: '$updatedAt' }, count: { $sum: 1 } } }]).toArray();
    return `${found?.at?.getTime()}/${found?.count}`;
  } finally {
    await connection.close();
  }
};

async function move() {
  if (!existsSync(SETTINGS)) throw new Error('Run scripts/setup-live.mjs first');
  const prompt = hiddenPrompt();
  let OLD_MONGO_URI, OLD_ENCRYPTION_KEY;
  try {
    OLD_MONGO_URI = await askAddress(prompt, []);
    OLD_ENCRYPTION_KEY = await prompt.ask('Paste ENCRYPTION_KEY_BASE64 of the current system and press Enter (nothing is shown): ');
    if (Buffer.from(OLD_ENCRYPTION_KEY, 'base64').length !== 32) throw new Error('This is not ENCRYPTION_KEY_BASE64. Run the command again');
  } finally {
    prompt.close();
  }
  const env = {
    ...process.env, ...parseEnv(readFileSync(SETTINGS, 'utf8')), OLD_MONGO_URI, OLD_ENCRYPTION_KEY, OLD_SKIP_FILES: 'true', OLD_ONLY_USERS_AND_NUMBERS: 'true',
  };
  const run = async (mode) => {
    console.log(`\n${mode}…`);
    const code = await new Promise((resolve) =>
      spawn(process.execPath, [path.join(API, 'dist/migration/migrate.js'), mode, CHOICES], { cwd: FOLDER, stdio: ['ignore', 'inherit', 'inherit'], env })
        .once('exit', (exit) => resolve(exit ?? 1)));
    if (code) throw new Error(`"${mode}" ended with problems, see above`);
  };

  rmSync(SIGNAL, { force: true });
  await run('check');
  console.log(`\nREADY. Waiting until the engine of the current system is stopped (${SIGNAL})`);
  while (!existsSync(SIGNAL)) await delay(1000);
  rmSync(SIGNAL, { force: true });
  const before = await lastWrite(OLD_MONGO_URI);
  await delay(QUIET_MS);
  if ((await lastWrite(OLD_MONGO_URI)) !== before) throw new Error('The engine of the current system is still writing. Nothing was copied');
  await run('copy');
  await run('verify');
  writeFileSync(path.join(FOLDER, 'moved'), '');
  console.log('\nDONE. The engine of the current system must not start again: two engines would break the links.');
}

move().catch(fail);
