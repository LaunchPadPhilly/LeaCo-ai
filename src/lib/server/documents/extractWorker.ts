import { parentPort, workerData } from 'node:worker_threads';
import { extract, type DocumentKindName } from './extract.ts';

/**
 * Reads one file in a worker thread (see extractIsolated in isolated.ts). The thread ends with the
 * file, so everything the reader allocated is released with it. Posts the result or a message
 * only; never file contents in an error.
 */
const { kind, fileName, bytes } = workerData as { kind: DocumentKindName; fileName: string; bytes: Uint8Array };

extract(kind, fileName, bytes).then(
	(result) => parentPort!.postMessage({ ok: true, result }),
	(error: unknown) => parentPort!.postMessage({ ok: false, error: error instanceof Error ? error.message : String(error) })
);
