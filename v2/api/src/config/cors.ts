/** Browser origins allowed to call the API and open sockets. */
export function corsOrigins(): string[] {
  return (process.env.CORS_ORIGINS || 'http://localhost:4300')
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);
}

type OriginCallback = (error: Error | null, allow?: boolean) => void;

/** Read per request, because gateway decorators run before the .env file is loaded. */
export function allowOrigin(origin: string | undefined, callback: OriginCallback): void {
  callback(null, !origin || corsOrigins().includes(origin));
}
