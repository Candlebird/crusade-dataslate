import { mkdtempSync, rmSync } from 'node:fs';
import { availableParallelism, tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Worker } from 'node:worker_threads';
import { buildSync } from 'esbuild';
import type { SortieJob, SortieOut } from './sortieBot';

// Test-only: sortieBot's runs on worker threads, one a core (like training/botPool.ts). Never imported by the app.

/** Play every job on worker threads; the results in the jobs' order. */
export async function runSortieBots(jobs: SortieJob[], threads = Math.max(1, availableParallelism() - 1)): Promise<SortieOut[]> {
  const out: SortieOut[] = new Array(jobs.length);
  if (!jobs.length) return out;
  const dir = mkdtempSync(join(tmpdir(), 'opr-sortie-'));
  try {
    const file = join(dir, 'worker.mjs');
    // The worker's few lines are written here, so the bundle needs no file of its own.
    buildSync({
      stdin: {
        contents: `import { parentPort } from 'node:worker_threads';
import { playSortieJob } from './sortieBot.ts';
parentPort.on('message', ({ i, job }) => {
  try { parentPort.postMessage({ i, out: playSortieJob(job) }); } catch (e) { parentPort.postMessage({ i, error: String(e && e.stack || e) }); }
});`,
        resolveDir: fileURLToPath(new URL('.', import.meta.url)), loader: 'js',
      },
      bundle: true, platform: 'node', format: 'esm', target: 'node18', outfile: file, logLevel: 'error',
    });
    let next = 0;
    const one = () => new Promise<void>((resolve, reject) => {
      const w = new Worker(file);
      const feed = () => {
        if (next >= jobs.length) return void w.terminate().then(() => resolve());
        const i = next++;
        w.postMessage({ i, job: jobs[i] });
      };
      w.on('message', (m: { i: number; out?: SortieOut; error?: string }) => {
        if (m.error) { void w.terminate(); return reject(new Error(m.error)); }
        out[m.i] = m.out!;
        feed();
      });
      w.on('error', reject);
      feed();
    });
    await Promise.all(Array.from({ length: Math.min(threads, jobs.length) }, one));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  return out;
}
