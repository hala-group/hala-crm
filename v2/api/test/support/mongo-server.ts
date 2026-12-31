import { MongoMemoryReplSet } from 'mongodb-memory-server';
import type { TestProject } from 'vitest/node';

declare module 'vitest' {
  export interface ProvidedContext {
    mongoUri: string;
  }
}

/** One temporary MongoDB for the whole test run. Every spec file uses its own database on it. */
export default async function setup({ provide }: TestProject) {
  const server = await MongoMemoryReplSet.create({
    binary: { version: '8.2.6' },
    replSet: { count: 1 },
    // The first start can be slow while the system checks the program.
    instanceOpts: [{ launchTimeout: 60_000 }],
  });
  provide('mongoUri', server.getUri());
  return () => server.stop();
}
