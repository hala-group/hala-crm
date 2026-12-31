import { fetchLatestWaWebVersion } from '@whiskeysockets/baileys';

type WebVersion = Awaited<ReturnType<typeof fetchLatestWaWebVersion>>['version'];

/** WhatsApp refuses old versions of its web client, so the current one is looked up and kept for an hour. */
export class WhatsAppWebVersion {
  private cached?: WebVersion;
  private expiresAt = 0;
  private pending?: Promise<WebVersion | undefined>;

  resolve(): Promise<WebVersion | undefined> {
    if (Date.now() < this.expiresAt) return Promise.resolve(this.cached);
    this.pending ??= this.refresh().finally(() => (this.pending = undefined));
    return this.pending;
  }

  private async refresh(): Promise<WebVersion | undefined> {
    try {
      const { version, isLatest } = await fetchLatestWaWebVersion({ signal: AbortSignal.timeout(5000) });
      if (isLatest) {
        this.cached = version;
        this.expiresAt = Date.now() + 60 * 60 * 1000;
        return version;
      }
    } catch {
      // The version that came with the library still works for a long time.
    }
    this.expiresAt = Date.now() + 30_000;
    return this.cached;
  }
}
