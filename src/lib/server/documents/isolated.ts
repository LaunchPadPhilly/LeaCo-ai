import { Worker } from 'node:worker_threads';
import type { DocumentKindName, Extracted } from './extract.ts';

/**
 * Heap limit for one file's reader thread. The sync task has 2 GB; the main thread stays small, so
 * this leaves room for buffers outside the heap.
 */
export const READER_HEAP_MB = 1024;

/**
 * Runs extract() for one file in its own worker thread. Reading PDFs one after another in the
 * main thread left memory behind until the container was killed (exit 137, no log line), and a
 * timed-out read kept running in the background. Here a file that needs too much memory ends only
 * its own thread (reported as an error, so the file is recorded as FAILED), a timeout terminates
 * the thread, and the thread's memory is released after every file either way.
 */
export function extractIsolated(kind: DocumentKindName, fileName: string, bytes: Uint8Array, timeoutMs: number): Promise<Extracted> {
	return new Promise((resolve, reject) => {
		let settled = false;
		const worker = new Worker(new URL('./extractWorker.ts', import.meta.url), {
			workerData: { kind, fileName, bytes },
			resourceLimits: { maxOldGenerationSizeMb: READER_HEAP_MB },
			stdout: true, // the readers' own console noise is dropped, never logged
			stderr: true
		});
		worker.stdout.resume();
		worker.stderr.resume();
		const finish = (outcome: () => void) => {
			if (settled) return;
			settled = true;
			clearTimeout(timer);
			void worker.terminate();
			outcome();
		};
		const timer = setTimeout(
			() => finish(() => reject(new Error(`Reading the file took longer than ${Math.round(timeoutMs / 60_000)} minutes.`))),
			timeoutMs
		);
		worker.once('message', (message: { ok: true; result: Extracted } | { ok: false; error: string }) =>
			finish(() => (message.ok ? resolve(message.result) : reject(new Error(message.error))))
		);
		worker.once('error', (error: Error & { code?: string }) =>
			finish(() =>
				reject(error.code === 'ERR_WORKER_OUT_OF_MEMORY' ? new Error(`Too large to read: needed more than ${READER_HEAP_MB} MB.`) : error)
			)
		);
		worker.once('exit', (code) => finish(() => reject(new Error(`The reader stopped (exit ${code}).`))));
	});
}
