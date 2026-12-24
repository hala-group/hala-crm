import { fetchLatestWaWebVersion } from '@whiskeysockets/baileys';

type WebVersion = Awaited<ReturnType<typeof fetchLatestWaWebVersion>>['version'];

export class WhatsAppWebVersion {
  private cached?: WebVersion;
  private expiresAt = 0;
  private pending?: Promise<WebVersion | undefined>;

  constructor(private readonly fetchVersion: () => ReturnType<typeof fetchLatestWaWebVersion> =
    () => fetchLatestWaWebVersion({ signal: AbortSignal.timeout(5000) })) {}

  resolve(): Promise<WebVersion | undefined> {
    if (Date.now() < this.expiresAt) return Promise.resolve(this.cached);
    this.pending ??= this.refresh().finally(() => { this.pending = undefined; });
    return this.pending;
  }

  private async refresh(): Promise<WebVersion | undefined> {
    try {
      const result = await this.fetchVersion();
      if (result.isLatest) {
        this.cached = result.version;
        this.expiresAt = Date.now() + 60 * 60 * 1000;
        return this.cached;
      }
    } catch { /* The library default remains available when the lookup fails. */ }
    this.expiresAt = Date.now() + 30_000;
    return this.cached;
  }
}
