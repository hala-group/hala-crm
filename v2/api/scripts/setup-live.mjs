// Prepares an empty v2 for the live services: its secrets, its first administrator and the storage folder for Hostinger.
// Nothing of the current system is read or changed; v2 gets a database of its own on the same cluster.
// Usage, in v2/api after "npm run build":  node scripts/setup-live.mjs https://<site>/api-v2
// Can be run again: it keeps the secrets it made before.
import { execFileSync, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseEnv } from 'node:util';
import mongoose from 'mongoose';
import { askAdministrator, fail, hiddenPrompt } from './old-database.mjs';

const API = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const PROJECTS = path.resolve(API, '..', '..', '..');
const FOLDER = process.env.LIVE_FOLDER || path.join(PROJECTS, 'hala-live-data');
const [ENV_FILE, PHP_FOLDER, ZIP] = [path.join(FOLDER, 'northflank.env'), path.join(FOLDER, 'api-v2'), path.join(FOLDER, 'api-v2.zip')];
const DATABASE = 'hala_crm_v2';
const SITE = 'https://crm.halagr.com';

const readEnv = (file) => (existsSync(file) ? parseEnv(readFileSync(file, 'utf8')) : {});

/** The same cluster and user, but always the database of v2. */
export function liveAddress(text) {
  if (/[<>]/.test(text)) throw new Error('Replace <db_password>, with its brackets, by the password');
  const [, start, options = ''] = /^(mongodb(?:\+srv)?:\/\/[^/?\s]+)(?:\/[^?\s]*)?(\?\S*)?$/.exec(text) ?? [];
  if (!start) throw new Error('The address must start with mongodb+srv:// or mongodb://');
  return `${start}/${DATABASE}${options}`;
}

/** Refuses a database that already holds something that is not v2. */
async function hasAdministrator(address) {
  const connection = await mongoose.createConnection(address, { autoIndex: false, autoCreate: false, serverSelectionTimeoutMS: 20_000 }).asPromise();
  try {
    if (await connection.db.collection('users').findOne({ role: 'admin' })) return true;
    for (const { name } of await connection.db.listCollections().toArray())
      if (name !== 'tenants' && (await connection.db.collection(name).findOne({})))
        throw new Error(`The database ${DATABASE} is not empty (${name}). Nothing was changed`);
    return false;
  } finally {
    await connection.close();
  }
}

async function setup(storageUrl) {
  if (!/^https:\/\/[^\s/]+\/api-v2$/.test(storageUrl ?? '')) throw new Error('Usage: node scripts/setup-live.mjs https://<site>/api-v2');
  const prompt = hiddenPrompt();
  let address, administrator;
  try {
    address = liveAddress(await prompt.ask('Paste MONGO_URI of the current system and press Enter (nothing is shown): '));
    console.log('Connecting…');
    if (await hasAdministrator(address)) console.log('The administrator exists already');
    else administrator = await askAdministrator(prompt);
  } finally {
    prompt.close();
  }

  const before = readEnv(ENV_FILE);
  const google = readEnv(path.join(PROJECTS, 'hala-local-data', '.env'));
  const settings = {
    MONGO_URI: address,
    JWT_SECRET: before.JWT_SECRET || randomBytes(48).toString('hex'),
    WHATSAPP_ENCRYPTION_KEY: before.WHATSAPP_ENCRYPTION_KEY || randomBytes(32).toString('base64'),
    STORAGE_DRIVER: 'hostinger',
    HOSTINGER_STORAGE_API_URL: storageUrl,
    HOSTINGER_STORAGE_API_KEY: before.HOSTINGER_STORAGE_API_KEY || randomBytes(32).toString('hex'),
    CORS_ORIGINS: SITE,
    APP_URL: SITE,
    TRUST_PROXY: '2',
    // The calendar and Drive have an OAuth client each, and only whole pairs are of use.
    ...Object.fromEntries(
      ['GOOGLE', 'GOOGLE_DRIVE']
        .map((name) => [`${name}_CLIENT_ID`, `${name}_CLIENT_SECRET`])
        .filter((pair) => pair.every((name) => google[name]))
        .flatMap((pair) => pair.map((name) => [name, google[name]])),
    ),
  };

  mkdirSync(FOLDER, { recursive: true });
  // First the secrets: whatever fails afterwards, running this again uses the same ones.
  writeFileSync(ENV_FILE, Object.entries(settings).map(([name, value]) => `${name}=${value}\n`).join(''), { mode: 0o600 });

  rmSync(PHP_FOLDER, { recursive: true, force: true });
  cpSync(path.join(API, '..', 'deploy', 'hostinger', 'api-v2'), PHP_FOLDER, { recursive: true });
  const example = readFileSync(path.join(PHP_FOLDER, 'config.php.example'), 'utf8');
  writeFileSync(path.join(PHP_FOLDER, 'config.php'), example.replace(/'api_key' => '[^']*'/, () => `'api_key' => '${settings.HOSTINGER_STORAGE_API_KEY}'`));
  rmSync(ZIP, { force: true });
  // The tar of Windows writes zip files; the one of Git Bash does not.
  const tar = process.platform === 'win32' ? path.join(process.env.SystemRoot, 'System32', 'tar.exe') : 'tar';
  execFileSync(tar, ['-a', '-c', '-f', 'api-v2.zip', 'api-v2'], { cwd: FOLDER });

  if (administrator) {
    console.log('Creating the administrator…');
    const { status, stderr } = spawnSync(process.execPath, [path.join(API, 'dist/database/seeds/seed.js')], {
      cwd: FOLDER, encoding: 'utf8', env: { ...process.env, ...settings, ...administrator },
    });
    if (status) throw new Error(`The administrator could not be created. ${stderr.slice(-600)}`);
  }
  console.log(`Ready. The settings for Northflank: ${ENV_FILE}\nThe storage folder for Hostinger: ${ZIP}\nBoth hold secrets: do not send them to anyone, and keep a copy in a safe place.`);
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) setup(process.argv[2]).catch(fail);
