import { defineConfig } from 'vitest/config';
import tsconfigPaths from 'vite-tsconfig-paths';

export default defineConfig({
  // Resolves the path aliases declared in tsconfig.json, including the ones
  // added by `nest g library`.
  plugins: [tsconfigPaths()],
  test: {
    globals: true,
    root: './',
    include: ['src/**/*.spec.ts'],
    globalSetup: './test/support/mongo-server.ts',
    // Creating the collections of a database takes a while on a busy computer.
    hookTimeout: 60_000,
    testTimeout: 20_000,
    maxWorkers: 3,
    // Loading the application is the slow part, so spec files share it.
    isolate: false,
  },
});
