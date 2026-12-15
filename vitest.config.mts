import { fileURLToPath } from 'node:url';
import { configDefaults, defineConfig } from 'vitest/config';

// Tests import app modules that use the "@/..." path alias from tsconfig. tests-manual/ talks to
// the real public brokers, so it runs only on purpose: `npx vitest run tests-manual`.
export default defineConfig({
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  // Import-heavy pass suites (remoteStoragePass23/27 among them) take
  // ~1s per test alone and blew the 5s default under full-suite
  // parallel load on this box, failing tests that pass in isolation;
  // the timeout is for a hung test, not for a slow import (pass 50D).
  test: { exclude: [...configDefaults.exclude, 'tests-manual/**'], testTimeout: 20_000, hookTimeout: 20_000 },
});
