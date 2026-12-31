// Asks for access to the current database without showing or keeping it.
import { createInterface } from 'node:readline';
import { Writable } from 'node:stream';
import mongoose from 'mongoose';

const WRITES = ['insert', 'update', 'remove', 'dropCollection', 'dropDatabase'];

/** Questions whose answers are not shown. */
export function hiddenPrompt() {
  const silent = new Writable({ write: (_text, _encoding, done) => done() });
  const lines = createInterface({ input: process.stdin, output: silent, terminal: Boolean(process.stdin.isTTY) });
  const answers = lines[Symbol.asyncIterator]();
  lines.on('SIGINT', () => lines.close());
  return {
    async ask(question) {
      process.stdout.write(question);
      const { value, done } = await answers.next();
      process.stdout.write('\n');
      if (done) throw new Error('Stopped');
      return value.trim();
    },
    close: () => lines.close(),
  };
}

export async function askAddress({ ask }, [host, user]) {
  if (!host || !user) return addressFrom(await ask('Paste the address of the current database and press Enter (nothing is shown): '));
  const password = await ask(`Paste the password of ${user} and press Enter (nothing is shown): `);
  if (!password) throw new Error('No password was given');
  return addressFrom(`mongodb+srv://${encodeURIComponent(user)}:${encodeURIComponent(password)}@${host}/`);
}

function addressFrom(text) {
  if (!/^mongodb(\+srv)?:\/\//.test(text)) throw new Error('The address must start with mongodb+srv:// or mongodb://');
  if (/[<>]/.test(text)) throw new Error('Replace <db_password>, with its brackets, by the password of the read-only user');
  const [, start, name, options = ''] = /^(mongodb(?:\+srv)?:\/\/[^/?]+)(?:\/([^?]*))?(\?.*)?$/.exec(text) ?? [];
  if (!start) throw new Error('The address cannot be read');
  return `${start}/${name || 'hala-crm'}${options}`;
}

export async function askAdministrator({ ask }) {
  const email = await ask('E-mail of the administrator (not shown while you type): ');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error('This is not an e-mail address. Run the command again');
  const password = await ask('New password, at least 12 characters (not shown): ');
  if (password.length < 12) throw new Error('The password needs at least 12 characters. Run the command again');
  if ((await ask('The same password again: ')) !== password) throw new Error('The two passwords differ. Run the command again');
  console.log(`Administrator: ${email}`);
  return { BOOTSTRAP_ADMIN_EMAIL: email, BOOTSTRAP_ADMIN_PASSWORD: password, BOOTSTRAP_TENANT_NAME: 'Hala Group' };
}

/** The move only reads, but a user that cannot write makes that certain. */
export async function assertReadOnly(address) {
  const connection = await mongoose.createConnection(address, { autoIndex: false, autoCreate: false, serverSelectionTimeoutMS: 20_000 }).asPromise();
  try {
    const { authInfo } = await connection.db.command({ connectionStatus: 1, showPrivileges: true });
    const allowed = authInfo.authenticatedUserPrivileges.flatMap(({ actions }) => actions);
    if (WRITES.some((action) => allowed.includes(action))) throw new Error('This user can change data. Use one that can only read hala-crm');
  } finally {
    await connection.close();
  }
}

/** Prints a fault without the password that an address contains. */
export function fail(error) {
  console.error(String(error.message).replace(/mongodb(\+srv)?:\/\/\S+/g, 'mongodb://…'));
  process.exitCode = 1;
}
