import { type AddressInfo, createServer, type Server, type Socket } from 'node:net';
import type { ImapFlowOptions } from 'imapflow';
import { type MailAccess, MailTransport } from '../../src/modules/emails/mail-transport';

/** Speaks to the servers below without encryption, which the real one always asks for. */
export class PlainMailTransport extends MailTransport {
  protected imapOptions(access: MailAccess): ImapFlowOptions {
    return { ...super.imapOptions(access), secure: false, doSTARTTLS: false };
  }
  protected smtpOptions(access: MailAccess): object {
    return { ...super.smtpOptions(access), secure: false, requireTLS: false, ignoreTLS: true };
  }
}

async function listen(serve: (socket: Socket) => void) {
  const sockets = new Set<Socket>();
  const server: Server = createServer((socket) => {
    sockets.add(socket);
    socket.on('error', () => undefined);
    serve(socket);
  });
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve); });
  return {
    port: (server.address() as AddressInfo).port,
    close: () => {
      sockets.forEach((socket) => socket.destroy());
      return new Promise((resolve) => { server.close(resolve); });
    },
  };
}

/** As much of an IMAP server as reading INBOX and keeping copies needs. */
export async function imapServer(password: string) {
  const inbox: { uid: number; source: string; date: string }[] = [];
  const state = { inbox, uidValidity: 7, appended: [] as { folder: string; source: string }[], commands: [] as string[] };
  const server = await listen((socket) => {
    const say = (text: string) => socket.write(`${text}\r\n`);
    let received = '';
    let append: { tag: string; folder: string; size: number } | null = null;
    say('* OK [CAPABILITY IMAP4rev1] ready');
    socket.on('data', (data) => {
      received += data.toString('latin1');
      for (;;) {
        if (append) {
          if (received.length < append.size + 2) return;
          state.appended.push({ folder: append.folder, source: received.slice(0, append.size) });
          received = received.slice(append.size + 2);
          say(`${append.tag} OK done`);
          append = null;
          continue;
        }
        const end = received.indexOf('\r\n');
        if (end < 0) return;
        const line = received.slice(0, end);
        received = received.slice(end + 2);
        const [tag, name, ...rest] = line.split(' ');
        const command = name.toUpperCase() === 'UID' ? `UID ${rest[0].toUpperCase()}` : name.toUpperCase();
        state.commands.push(command);
        const last = inbox.at(-1)?.uid ?? 0;
        if (command === 'LOGIN' && !line.includes(`"${password}"`) && rest.at(-1) !== password) say(`${tag} NO [AUTHENTICATIONFAILED] wrong`);
        else if (command === 'LIST' || command === 'LSUB') {
          if (line.includes('""') && !line.endsWith('""')) {
            say('* LIST (\\HasNoChildren) "/" "INBOX"');
            say('* LIST (\\HasNoChildren \\Sent) "/" "Sent Mail"');
          }
          say(`${tag} OK done`);
        } else if (command === 'SELECT' || command === 'EXAMINE') {
          say(`* ${inbox.length} EXISTS`);
          say('* FLAGS (\\Seen)');
          say(`* OK [UIDVALIDITY ${state.uidValidity}] valid`);
          say(`* OK [UIDNEXT ${last + 1}] next`);
          say(`${tag} OK [READ-ONLY] done`);
        } else if (command === 'UID FETCH') {
          const [from, to = from] = rest[1].split(':').map(Number);
          inbox.forEach(({ uid, source, date }, index) => {
            // A real server answers a range beyond its last message with that message.
            if (!(uid >= from && uid <= to) && !(uid === last && from > last)) return;
            const parts = [`UID ${uid}`];
            if (/RFC822\.SIZE/i.test(line)) parts.push(`RFC822.SIZE ${source.length}`);
            if (/INTERNALDATE/i.test(line)) parts.push(`INTERNALDATE "${date}"`);
            if (/BODY\.PEEK\[\]/i.test(line)) parts.push(`BODY[] {${source.length}}\r\n${source}`);
            if (/BODY\.PEEK\[HEADER\]/i.test(line)) {
              const headers = source.slice(0, source.indexOf('\r\n\r\n') + 4);
              parts.push(`BODY[HEADER] {${headers.length}}\r\n${headers}`);
            }
            say(`* ${index + 1} FETCH (${parts.join(' ')})`);
          });
          say(`${tag} OK done`);
        } else if (command === 'APPEND') {
          append = { tag, folder: /^\S+ APPEND ("[^"]*"|\S+)/i.exec(line)![1].replaceAll('"', ''), size: Number(/\{(\d+)\+?\}$/.exec(line)![1]) };
          say('+ go on');
        } else if (command === 'LOGOUT') {
          say('* BYE');
          say(`${tag} OK done`);
          socket.end();
        } else say(`${tag} OK done`);
      }
    });
  });
  return { ...server, state };
}

/** As much of an SMTP server as handing over a message needs. */
export async function smtpServer(password: string) {
  const state = {
    messages: [] as { from: string; to: string[]; source: string }[],
    /** The connection ends after the message, before the answer. */
    dropsAfterData: false,
  };
  const server = await listen((socket) => {
    const say = (text: string) => socket.write(`${text}\r\n`);
    let received = '';
    let isData = false;
    let message = { from: '', to: [] as string[], source: '' };
    say('220 ready');
    socket.on('data', (data) => {
      received += data.toString();
      for (;;) {
        const end = received.indexOf(isData ? '\r\n.\r\n' : '\r\n');
        if (end < 0) return;
        const line = received.slice(0, end);
        received = received.slice(end + (isData ? 5 : 2));
        if (isData) {
          isData = false;
          if (state.dropsAfterData) return void socket.destroy();
          state.messages.push({ ...message, source: line });
          message = { from: '', to: [], source: '' };
          say('250 taken');
        } else if (/^EHLO/i.test(line)) say('250-hello\r\n250 AUTH PLAIN');
        else if (/^AUTH PLAIN/i.test(line)) {
          const isRight = Buffer.from(line.split(' ')[2], 'base64').toString().endsWith(`\0${password}`);
          say(isRight ? '235 welcome' : '535 wrong');
        } else if (/^MAIL FROM/i.test(line)) {
          message.from = /<(.*?)>/.exec(line)![1];
          say('250 ok');
        } else if (/^RCPT TO/i.test(line)) {
          const to = /<(.*?)>/.exec(line)![1];
          if (to.startsWith('nobody')) say('550 no such user');
          else {
            message.to.push(to);
            say('250 ok');
          }
        } else if (/^DATA/i.test(line)) {
          isData = true;
          say('354 go on');
        } else if (/^QUIT/i.test(line)) {
          say('221 bye');
          socket.end();
        } else say('250 ok');
      }
    });
  });
  return { ...server, state };
}
