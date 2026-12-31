import { Injectable } from '@nestjs/common';
import { ImapFlow, type ImapFlowOptions } from 'imapflow';
import * as nodemailer from 'nodemailer';

export interface MailAccess {
  imap_host: string;
  imap_port: number;
  smtp_host: string;
  smtp_port: number;
  username: string;
  password: string;
}

export interface ListedEmail {
  uid: number;
  size: number;
  receivedAt: Date;
}

/** The open INBOX of a mailbox. */
export interface Inbox {
  /** Changes when the server numbers its messages anew. */
  uidValidity: string;
  /** The ID that the next message will get. */
  nextUid: number;
  /** Messages in this range, both ends included, the oldest first. */
  list(from: number, to: number): Promise<ListedEmail[]>;
  /** The whole message or only its headers. Null when it is gone. */
  read(uid: number, headersOnly?: boolean): Promise<Buffer | null>;
}

export class MailLoginError extends Error {}

/** The server refused the message, or it never got that far. It was certainly not delivered. */
export class NotSentError extends Error {
  /** `temporary`: the server could not be reached or used, so a later try may succeed. */
  constructor(cause: unknown, readonly temporary: boolean) {
    super('The message was not sent', { cause });
  }
}

/** What to log about an error. The words of a mail server may name customers. */
export function mailErrorCode(error: any): string {
  const { responseCode, code, name } = error?.cause ?? error ?? {};
  return String(responseCode ?? code ?? name ?? 'unknown');
}

const CONNECT_MS = 15_000;
const SILENCE_MS = 45_000;
const tls = { minVersion: 'TLSv1.2' } as const;

/** Speaks to mail servers. Every connection is encrypted. */
@Injectable()
export class MailTransport {
  /** Reads INBOX without changing anything in it. */
  async readInbox<T>(access: MailAccess, work: (inbox: Inbox) => Promise<T>): Promise<T> {
    return this.withImap(access, async (client) => {
      const lock = await client.getMailboxLock('INBOX', { readOnly: true });
      try {
        const { mailbox } = client;
        if (!mailbox) throw new Error('INBOX could not be opened');
        return await work({
          uidValidity: String(mailbox.uidValidity),
          nextUid: mailbox.uidNext,
          list: async (from, to) => {
            const found: ListedEmail[] = [];
            for await (const { uid, size, internalDate } of client.fetch(`${from}:${to}`, { uid: true, size: true, internalDate: true }, { uid: true }))
              // Servers answer with their last message when there is none in the range.
              if (uid >= from && uid <= to) found.push({ uid, size: size ?? 0, receivedAt: internalDate ? new Date(internalDate) : new Date() });
            return found.sort((a, b) => a.uid - b.uid);
          },
          read: async (uid, headersOnly) => {
            const message = await client.fetchOne(String(uid), headersOnly ? { headers: true } : { source: true }, { uid: true });
            return (message && (headersOnly ? message.headers : message.source)) || null;
          },
        });
      } finally {
        lock.release();
      }
    });
  }

  /** Throws `NotSentError` when the message was certainly not delivered; after any other error nobody knows. */
  async send(access: MailAccess, message: { from: string; to: string[]; raw: Buffer }): Promise<void> {
    const transport = nodemailer.createTransport(this.smtpOptions(access));
    try {
      await transport.verify().catch((error) => {
        throw new NotSentError(error, true);
      });
      await transport.sendMail({ envelope: { from: message.from, to: message.to }, raw: message.raw }).catch((error) => {
        if (error.responseCode >= 400 || error.code === 'EENVELOPE') throw new NotSentError(error, false);
        throw error;
      });
    } finally {
      transport.close();
    }
  }

  /** Adds a copy to the folder for sent messages, as mail programs do. */
  async saveSent(access: MailAccess, raw: Buffer, date: Date): Promise<void> {
    await this.withImap(access, async (client) => {
      const folders = await client.list();
      const folder = folders.find(({ specialUse }) => specialUse?.toLowerCase() === '\\sent')?.path ?? 'Sent';
      if (!(await client.append(folder, raw, ['\\Seen'], date))) throw new Error('The copy was not accepted');
    });
  }

  protected imapOptions({ imap_host, imap_port, username, password }: MailAccess): ImapFlowOptions {
    return {
      host: imap_host, port: imap_port, auth: { user: username, pass: password },
      ...(imap_port === 143 ? { secure: false, doSTARTTLS: true } : { secure: true }),
      tls, logger: false, disableAutoIdle: true,
      connectionTimeout: CONNECT_MS, greetingTimeout: CONNECT_MS, socketTimeout: SILENCE_MS,
    };
  }

  protected smtpOptions({ smtp_host, smtp_port, username, password }: MailAccess): object {
    return {
      host: smtp_host, port: smtp_port, auth: { user: username, pass: password }, secure: smtp_port === 465, requireTLS: true, tls,
      connectionTimeout: CONNECT_MS, greetingTimeout: CONNECT_MS, socketTimeout: SILENCE_MS,
    };
  }

  private async withImap<T>(access: MailAccess, work: (client: ImapFlow) => Promise<T>): Promise<T> {
    const client = new ImapFlow(this.imapOptions(access));
    // The operation that is running reports the same error.
    client.on('error', () => undefined);
    try {
      await client.connect().catch((error) => {
        throw error.authenticationFailed ? new MailLoginError('The mail server refused the login') : error;
      });
      const result = await work(client);
      await client.logout().catch(() => undefined);
      return result;
    } finally {
      client.close();
    }
  }
}
