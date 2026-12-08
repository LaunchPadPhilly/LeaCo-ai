import { randomUUID } from 'node:crypto';

/**
 * Text recognition for scanned PDFs with AWS Textract (asynchronous text detection).
 *
 * Textract reads multi-page PDFs only from S3, so the file is put in a private bucket that only
 * holds files being read (OCR_BUCKET, infra/modules/environment/ocr.tf: lifecycle-expired after a
 * day), read, and deleted at once. The task role has Textract and that bucket only. Nothing here
 * logs file contents or names.
 */

export type OcrConfig = { bucket: string; maxPages: number; region?: string };

/** Pages per file above which OCR is skipped: cost control (Textract charges per page). */
export const DEFAULT_OCR_MAX_PAGES = 200;
const POLL_MS = 5_000;
const JOB_TIMEOUT_MS = 15 * 60_000;

/** OCR is on when OCR_BUCKET is set (the scheduled sync passes it). */
export function ocrConfig(env: Record<string, string | undefined> = process.env): OcrConfig | null {
	const bucket = env.OCR_BUCKET?.trim();
	if (!bucket) return null;
	const max = Number(env.OCR_MAX_PAGES);
	return { bucket, maxPages: Number.isInteger(max) && max > 0 ? max : DEFAULT_OCR_MAX_PAGES, region: env.AWS_REGION || env.AWS_DEFAULT_REGION || undefined };
}

export const OCR_NOTE = 'Text read by OCR (AWS Textract) from a scanned PDF; it may contain recognition errors.';

type Block = { BlockType?: string; Page?: number; Text?: string };

/** LINE blocks in reading order, grouped by page (1-based); pages with no lines stay empty. */
export function linesToPages(blocks: Block[], pageCount: number): string[] {
	const pages: string[][] = Array.from({ length: Math.max(pageCount, 0) }, () => []);
	for (const block of blocks) {
		if (block.BlockType !== 'LINE' || !block.Text) continue;
		const index = (block.Page ?? 1) - 1;
		while (pages.length <= index) pages.push([]);
		pages[index].push(block.Text);
	}
	return pages.map((lines) => lines.join('\n'));
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Reads a scanned PDF. Returns one text per page; throws a short, safe message on failure. */
export async function ocrPdf(bytes: Uint8Array, pageCount: number, config: OcrConfig): Promise<{ pages: string[]; partial: boolean }> {
	const [{ S3Client, PutObjectCommand, DeleteObjectCommand }, { TextractClient, StartDocumentTextDetectionCommand, GetDocumentTextDetectionCommand }] =
		await Promise.all([import('@aws-sdk/client-s3'), import('@aws-sdk/client-textract')]);
	const options = config.region ? { region: config.region } : {};
	const s3 = new S3Client(options);
	const textract = new TextractClient(options);
	const key = `ocr/${randomUUID()}.pdf`;

	await s3.send(new PutObjectCommand({ Bucket: config.bucket, Key: key, Body: bytes, ContentType: 'application/pdf' }));
	try {
		const { JobId } = await textract.send(new StartDocumentTextDetectionCommand({ DocumentLocation: { S3Object: { Bucket: config.bucket, Name: key } } }));
		if (!JobId) throw new Error('Textract did not start a job.');

		const deadline = Date.now() + JOB_TIMEOUT_MS;
		let first = await textract.send(new GetDocumentTextDetectionCommand({ JobId }));
		while (first.JobStatus === 'IN_PROGRESS') {
			if (Date.now() > deadline) throw new Error('OCR took longer than 15 minutes.');
			await sleep(POLL_MS);
			first = await textract.send(new GetDocumentTextDetectionCommand({ JobId }));
		}
		if (first.JobStatus === 'FAILED') throw new Error(`OCR failed: ${(first.StatusMessage ?? 'Textract reported a failure').slice(0, 120)}`);

		const blocks: Block[] = [...(first.Blocks ?? [])];
		let next = first.NextToken;
		while (next) {
			const page = await textract.send(new GetDocumentTextDetectionCommand({ JobId, NextToken: next }));
			blocks.push(...(page.Blocks ?? []));
			next = page.NextToken;
		}
		return { pages: linesToPages(blocks, first.DocumentMetadata?.Pages ?? pageCount), partial: first.JobStatus === 'PARTIAL_SUCCESS' };
	} finally {
		await s3.send(new DeleteObjectCommand({ Bucket: config.bucket, Key: key })).catch(() => undefined);
	}
}
