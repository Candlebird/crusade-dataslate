import { parentPort } from 'node:worker_threads';
import { playProbe, type ProbeJob } from './probeJobs';

// Test-only: probePool's worker thread (bundled by esbuild). Plays each run it is sent and posts back what it did.

parentPort?.on('message', ({ i, job }: { i: number; job: ProbeJob }) => {
  try {
    parentPort!.postMessage({ i, out: playProbe(job) });
  } catch (e) {
    parentPort!.postMessage({ i, error: e instanceof Error ? e.stack ?? e.message : String(e) });
  }
});
