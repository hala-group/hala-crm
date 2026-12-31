// Runs the system on this computer, empty or with a trial copy of the current data. The current system is only read,
// and nothing is sent anywhere.
// Usage, in v2/api after "npm run build":
//   node scripts/trial.mjs start                                               opens an empty system at http://localhost:4400;
//                                                                              asks for its administrator the first time
//   node scripts/trial.mjs copy [host of the Atlas cluster] [read-only user]   copies and compares; can be repeated
//   node scripts/trial.mjs view                                                opens the copy at http://localhost:4400
// The copy holds data of real customers. It is kept outside the project; delete that folder after the trial.
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { askAddress, askAdministrator, assertReadOnly, fail, hiddenPrompt } from './old-database.mjs';

const API = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const WEB = path.join(path.dirname(API), 'web');
const [command, ...target] = process.argv.slice(2);
const FOLDER = process.env.TRIAL_FOLDER || path.resolve(API, '..', '..', '..', command === 'start' ? 'hala-local-data' : 'hala-trial-data');
/** Exists once the empty system has its administrator. */
const READY = path.join(FOLDER, 'ready');
const [DATABASE, UPLOADS] = [path.join(FOLDER, 'database'), path.join(FOLDER, 'uploads')];
const [MONGO_PORT, API_PORT, WEB_PORT] = [27118, 3200, 4400];

async function openDatabase() {
  mkdirSync(DATABASE, { recursive: true });
  mkdirSync(UPLOADS, { recursive: true });
  const server = await MongoMemoryReplSet.create({
    binary: { version: '8.2.6' },
    replSet: { count: 1, name: 'trial', storageEngine: 'wiredTiger' },
    instanceOpts: [{ dbPath: DATABASE, port: MONGO_PORT, storageEngine: 'wiredTiger', launchTimeout: 60_000 }],
  });
  return {
    settings: { MONGO_URI: server.getUri('hala_crm_v2_trial'), STORAGE_DRIVER: 'local', UPLOAD_DIR: UPLOADS },
    close: () => server.stop({ doCleanup: false }),
  };
}

/** Stays the same between starts, so that stored passwords and permissions can still be read. */
function encryptionKey() {
  const file = path.join(FOLDER, 'encryption.key');
  if (!existsSync(file)) writeFileSync(file, randomBytes(32).toString('base64'), { mode: 0o600 });
  return readFileSync(file, 'utf8').trim();
}

const exitOf = (child) => new Promise((resolve) => child.once('exit', (code) => resolve(code ?? 1)));

async function copy(target) {
  const choices = process.env.MIGRATION_CHOICES || path.join(API, 'migration-choices.json');
  if (!existsSync(choices)) throw new Error('Run "npm run migration:check" first and fill in migration-choices.json');
  const prompt = hiddenPrompt();
  let access;
  try {
    const OLD_MONGO_URI = await askAddress(prompt, target);
    const OLD_HOSTINGER_STORAGE_API_URL = await prompt.ask('Paste HOSTINGER_STORAGE_API_URL of the current system, or press Enter to leave the files out: ');
    access = OLD_HOSTINGER_STORAGE_API_URL
      ? { OLD_MONGO_URI, OLD_HOSTINGER_STORAGE_API_URL, OLD_HOSTINGER_STORAGE_API_KEY: await prompt.ask('Paste HOSTINGER_STORAGE_API_KEY (nothing is shown): ') }
      : { OLD_MONGO_URI, OLD_SKIP_FILES: 'true' };
  } finally {
    prompt.close();
  }
  console.log('Connecting…');
  await assertReadOnly(access.OLD_MONGO_URI);

  const database = await openDatabase();
  // Ctrl+C reaches the child too; this program stays to close the database properly.
  process.on('SIGINT', () => {});
  try {
    const env = { ...process.env, ...database.settings, OLD_ENCRYPTION_KEY: '', ...access };
    for (const mode of ['copy', 'verify']) {
      console.log(mode === 'copy' ? 'Copying…' : 'Comparing with the current system…');
      const code = await exitOf(spawn(process.execPath, [path.join(API, 'dist/migration/migrate.js'), mode, choices], { cwd: FOLDER, stdio: ['ignore', 'inherit', 'inherit'], env }));
      if (code) {
        process.exitCode = code;
        break;
      }
    }
    console.log(process.exitCode ? 'Finished with problems, see above' : 'Finished: the copy equals the current system');
  } finally {
    await database.close();
  }
}

async function start() {
  if (!existsSync(READY)) {
    const prompt = hiddenPrompt();
    const administrator = await askAdministrator(prompt).finally(() => prompt.close());
    console.log('Preparing an empty system…');
    const database = await openDatabase();
    try {
      const env = { ...process.env, ...database.settings, JWT_SECRET: randomBytes(32).toString('hex'), ...administrator };
      const code = await exitOf(spawn(process.execPath, [path.join(API, 'dist/database/seeds/seed.js')], { cwd: FOLDER, stdio: ['ignore', 'inherit', 'inherit'], env }));
      if (code) throw new Error('The administrator could not be created');
      writeFileSync(READY, '');
    } finally {
      await database.close();
    }
  }
  await view();
}

async function view() {
  if (!existsSync(DATABASE)) throw new Error('There is no copy yet. Run "node scripts/trial.mjs copy" first');
  const database = await openDatabase();
  const programs = [
    spawn(process.execPath, [path.join(API, 'dist/main.js')], {
      cwd: FOLDER,
      stdio: 'inherit',
      env: {
        ...process.env, ...database.settings, NODE_ENV: 'development', HOST: '127.0.0.1', PORT: String(API_PORT),
        CORS_ORIGINS: `http://localhost:${WEB_PORT}`, JWT_SECRET: randomBytes(32).toString('hex'), WHATSAPP_ENCRYPTION_KEY: encryptionKey(),
        // No e-mail, no maps, and no WhatsApp engine: nothing leaves this computer, except follow-ups to Google Calendar
        // once GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET are in the file .env of the data folder and an account is connected.
        SMTP_HOST: '', DISABLE_ONLINE_GEOCODING: 'true', GOOGLE_MAPS_API_KEY: '',
      },
    }),
    spawn(process.execPath, [path.join(WEB, 'node_modules/vite/bin/vite.js'), '--host', 'localhost', '--port', String(WEB_PORT), '--strictPort'], {
      cwd: WEB, stdio: 'inherit', env: { ...process.env, VITE_API_URL: `http://127.0.0.1:${API_PORT}/api` },
    }),
  ];
  console.log(`Open http://localhost:${WEB_PORT}. Press Ctrl+C to stop.`);
  const stop = () => programs.forEach((program) => program.kill());
  process.on('SIGINT', stop).on('SIGTERM', stop);
  await Promise.race(programs.map(exitOf));
  stop();
  await Promise.all(programs.map((program) => (program.exitCode === null && program.signalCode === null ? exitOf(program) : null)));
  await database.close();
}

const run = { copy: () => copy(target), start, view }[command];
if (run) run().catch(fail);
else fail(new Error('Usage: node scripts/trial.mjs start|copy|view'));
