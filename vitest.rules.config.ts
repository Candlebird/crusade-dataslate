import { defineConfig } from 'vitest/config';

// `npm run test:rules`: firestore.rules against the Firestore emulator (needs Java). Never the live project: the
// emulator runs under a `demo-` project id, which can't reach one.
export default defineConfig({
  test: { include: ['rules-tests/**/*.test.ts'], environment: 'node', fileParallelism: false, testTimeout: 20000, hookTimeout: 30000 },
});
