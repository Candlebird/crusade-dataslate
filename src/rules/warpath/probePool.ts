import { mkdtempSync, rmSync } from 'node:fs';
import { availableParallelism, tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Worker } from 'node:worker_threads';
import { buildSync } from 'esbuild';
import type { ProbeJob, ProbeOut } from './probeJobs';

// Test-only: plays the live-forces probe's Warpath runs on worker threads, a core each. Each run is seeded, so the
// results are the same as playing them one by one. Never imported by the app.

let bundle: string | undefined;

function workerFile(): string {
  if (bundle) return bundle;
  const dir = mkdtempSync(join(tmpdir(), 'opr-warpath-'));
  const file = join(dir, 'probeWorker.mjs');
  buildSync({
    entryPoints: [fileURLToPath(new URL('./probeWorker.ts', import.meta.url))],
    bundle: true, platform: 'node', format: 'esm', target: 'node18', outfile: file, logLevel: 'error',
  });
  process.once('exit', () => rmSync(dir, { recursive: true, force: true }));
  return (bundle = file);
}

/** Play every run, a core each (less one); the results in the jobs' order. */
export async function runProbes(jobs: ProbeJob[], threads = Math.max(1, availableParallelism() - 1)): Promise<ProbeOut[]> {
  const out: ProbeOut[] = new Array(jobs.length);
  if (!jobs.length) return out;
  const file = workerFile();
  let next = 0;
  const one = () => new Promise<void>((resolve, reject) => {
    const w = new Worker(file);
    const feed = () => {
      if (next >= jobs.length) { void w.terminate().then(() => resolve()); return; }
      const i = next++;
      w.postMessage({ i, job: jobs[i] });
    };
    w.on('message', (m: { i: number; out?: ProbeOut; error?: string }) => {
      if (m.error) { void w.terminate(); reject(new Error(m.error)); return; }
      out[m.i] = m.out!;
      feed();
    });
    w.on('error', reject);
    feed();
  });
  await Promise.all(Array.from({ length: Math.min(threads, jobs.length) }, one));
  return out;
}
