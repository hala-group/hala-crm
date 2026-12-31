// Runs "migrate.js check" on the current database. The address is asked for here, so that it is neither shown nor kept.
// Usage, in v2/api after "npm run build": npm run migration:check [host of the Atlas cluster] [read-only user]
// With both, only the password is asked for.
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { askAddress, assertReadOnly, fail, hiddenPrompt } from './old-database.mjs';

const API = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const PROGRAM = path.join(API, 'dist', 'migration', 'migrate.js');

async function run() {
  if (!existsSync(PROGRAM)) throw new Error('Run "npm run build" first');
  const prompt = hiddenPrompt();
  const address = await askAddress(prompt, process.argv.slice(2)).finally(prompt.close);
  console.log('Connecting…');
  await assertReadOnly(address);

  // The check compares with v2, which is still empty.
  const empty = await MongoMemoryReplSet.create({ binary: { version: '8.2.6' }, replSet: { count: 1 } });
  try {
    const child = spawn(process.execPath, [PROGRAM, 'check'], {
      cwd: API,
      stdio: ['ignore', 'inherit', 'inherit'],
      env: {
        ...process.env, OLD_MONGO_URI: address, MONGO_URI: empty.getUri('hala_crm_v2_check'),
        STORAGE_DRIVER: 'local', UPLOAD_DIR: path.join(tmpdir(), 'hala-check-unused'), OLD_ENCRYPTION_KEY: '',
      },
    });
    // Ctrl+C reaches the child too; this program stays to remove the temporary database.
    process.on('SIGINT', () => {});
    process.exitCode = await new Promise((resolve) => child.once('exit', (code) => resolve(code ?? 1)));
  } finally {
    await empty.stop({ doCleanup: true, force: true });
  }
}

run().catch(fail);
