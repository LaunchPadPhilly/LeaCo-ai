import { XMLParser } from 'fast-xml-parser';
import { strFromU8, unzipSync } from 'fflate';
import type { CellObject } from 'xlsx';

/**
 * Text extraction for the document source. Pure functions over bytes: no network, no
 * database, so they are unit-testable and safe to run on any file. Nothing here logs file
 * contents.
 */

export type DocumentKindName = 'PDF' | 'DOCX' | 'MSG' | 'KMZ' | 'SPREADSHEET' | 'PRESENTATION' | 'OTHER';

export type Place = {
	name: string | null;
	description: string | null;
	kmlFolder: string | null;
	geometryType: string;
	latitude: number;
	longitude: number;
	coordinates: [number, number][] | null;
};

export type EmailMeta = {
	subject: string | null;
	from: string | null;
	to: string[];
	cc: string[];
	sentAt: string | null;
};

export type Extracted = {
	status: 'OK' | 'NO_TEXT' | 'UNSUPPORTED';
	/** Page texts, 1-based in storage. Non-PDF kinds produce a single page. */
	pages: string[];
	note?: string;
	meta?: EmailMeta;
	places?: Place[];
	/** Readable attachments of an email, extracted as their own documents by the caller. */
	attachments?: { name: string; bytes: Uint8Array }[];
};

export function kindOf(fileName: string): DocumentKindName {
	const ext = fileName.toLowerCase().split('.').pop() ?? '';
	if (ext === 'pdf') return 'PDF';
	// Kinds are what a file is to a reader: .doc is Word, .eml is an email, .xls is Excel.
	if (ext === 'docx' || ext === 'doc') return 'DOCX';
	if (ext === 'msg' || ext === 'eml') return 'MSG';
	if (ext === 'kmz' || ext === 'kml') return 'KMZ';
	if (ext === 'xlsx' || ext === 'xlsm' || ext === 'csv' || ext === 'xls' || ext === 'xlsb') return 'SPREADSHEET';
	if (ext === 'pptx') return 'PRESENTATION';
	return 'OTHER';
}

/** Postgres text cannot hold NUL; collapse runs of blank space so pages stay compact. */
export function cleanText(text: string): string {
	return text
		.replace(/\u0000/g, '')
		.replace(/\r\n?/g, '\n')
		.replace(/[ \t\f\v]+/g, ' ')
		.replace(/ *\n */g, '\n')
		.replace(/\n{3,}/g, '\n\n')
		.trim();
}

export function stripHtml(html: string): string {
	return html
		.replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ')
		.replace(/<br\s*\/?>|<\/(p|div|tr|li|h\d)>/gi, '\n')
		.replace(/<[^>]+>/g, ' ')
		.replace(/&nbsp;/gi, ' ')
		.replace(/&amp;/gi, '&')
		.replace(/&lt;/gi, '<')
		.replace(/&gt;/gi, '>')
		.replace(/&quot;/gi, '"')
		.replace(/&#39;/gi, "'");
}

export async function extract(kind: DocumentKindName, fileName: string, bytes: Uint8Array): Promise<Extracted> {
	switch (kind) {
		case 'PDF':
			return extractPdf(bytes);
		case 'DOCX':
			return extensionOf(fileName) === 'doc' ? extractDoc(bytes) : extractDocx(bytes);
		case 'MSG':
			return extensionOf(fileName) === 'eml' ? extractEml(bytes) : extractMsg(bytes);
		case 'KMZ':
			return extractKmz(fileName, bytes);
		case 'SPREADSHEET':
			return extractSpreadsheet(fileName, bytes);
		case 'PRESENTATION':
			return extractPptx(bytes);
		default:
			return { status: 'UNSUPPORTED', pages: [], note: 'File type is not read.' };
	}
}

const extensionOf = (fileName: string) => fileName.toLowerCase().split('.').pop() ?? '';

// --- PDF ---------------------------------------------------------------------------

async function extractPdf(bytes: Uint8Array): Promise<Extracted> {
	const { extractText, getDocumentProxy } = await import('unpdf');
	// pdf.js takes ownership of the buffer it is given; pass a copy.
	// verbosity 0 silences pdf.js font warnings ("TT: undefined function"), which are noise.
	const pdf = await getDocumentProxy(new Uint8Array(bytes), { verbosity: 0 });
	try {
		const { text } = await extractText(pdf, { mergePages: false });
		const pages = text.map(cleanText);
		if (pages.every((page) => page === '')) {
			return { status: 'NO_TEXT', pages, note: `No text layer on ${pages.length} page(s); scanned PDF, needs OCR.` };
		}
		return { status: 'OK', pages };
	} finally {
		await (pdf as unknown as { destroy?: () => Promise<void> }).destroy?.();
	}
}

// --- DOCX --------------------------------------------------------------------------

async function extractDocx(bytes: Uint8Array): Promise<Extracted> {
	const mammoth = (await import('mammoth')).default;
	const { value } = await mammoth.extractRawText({ buffer: Buffer.from(bytes) });
	const text = cleanText(value);
	return text ? { status: 'OK', pages: [text] } : { status: 'NO_TEXT', pages: [''], note: 'The document has no text.' };
}

// --- DOC (Word 97-2003) -------------------------------------------------------------

async function extractDoc(bytes: Uint8Array): Promise<Extracted> {
	const WordExtractor = (await import('word-extractor')).default;
	const doc = await new WordExtractor().extract(Buffer.from(bytes));
	// Forms such as the NMOCD C-103 keep much of their text in text boxes, headers and footnotes.
	const parts = [doc.getBody(), doc.getTextboxes({ includeHeadersAndFooters: false, includeBody: true }), doc.getHeaders({ includeFooters: true }), doc.getFootnotes(), doc.getEndnotes()];
	const text = cleanText(parts.filter((part) => part && part.trim()).join('\n\n'));
	return text ? { status: 'OK', pages: [text] } : { status: 'NO_TEXT', pages: [''], note: 'The document has no text.' };
}

// --- MSG (Outlook email) -------------------------------------------------------------

type MsgFields = {
	subject?: string;
	senderName?: string;
	senderEmail?: string;
	body?: string;
	bodyHtml?: string;
	clientSubmitTime?: string;
	messageDeliveryTime?: string;
	creationTime?: string;
	recipients?: { name?: string; email?: string; smtpAddress?: string; recipType?: 'to' | 'cc' | 'bcc' }[];
	attachments?: { fileName?: string; innerMsgContent?: true }[];
	error?: string;
};

const ATTACHMENT_KINDS = new Set<DocumentKindName>(['PDF', 'DOCX', 'KMZ', 'MSG', 'SPREADSHEET', 'PRESENTATION']);

function person(name?: string, email?: string) {
	if (name && email && name !== email) return `${name} <${email}>`;
	return name || email || null;
}

async function extractMsg(bytes: Uint8Array): Promise<Extracted> {
	const module = (await import('@kenjiuno/msgreader')) as unknown as { default: unknown };
	// CommonJS default export: under ESM it may arrive wrapped once more.
	const MsgReader = ((module.default as { default?: unknown }).default ?? module.default) as new (buffer: ArrayBuffer) => {
		getFileData(): MsgFields;
		getAttachment(attachment: MsgFields['attachments'] extends (infer A)[] | undefined ? A : never): { fileName: string; content: Uint8Array };
	};
	const copy = bytes.slice().buffer as ArrayBuffer;
	const reader = new MsgReader(copy);
	const data = reader.getFileData();
	if (data.error) return { status: 'NO_TEXT', pages: [''], note: 'Not a readable Outlook message.' };

	const recipients = data.recipients ?? [];
	const list = (type: 'to' | 'cc') =>
		recipients.filter((r) => (r.recipType ?? 'to') === type).map((r) => person(r.name, r.smtpAddress ?? r.email)).filter((v): v is string => Boolean(v));
	const sent = data.clientSubmitTime ?? data.messageDeliveryTime ?? data.creationTime ?? null;
	const sentAt = sent && !Number.isNaN(Date.parse(sent)) ? new Date(sent).toISOString() : null;
	const meta: EmailMeta = {
		subject: data.subject ?? null,
		from: person(data.senderName, data.senderEmail),
		to: list('to'),
		cc: list('cc'),
		sentAt
	};

	const body = data.body || (data.bodyHtml ? stripHtml(data.bodyHtml) : '');
	const attachmentNames = (data.attachments ?? []).map((a) => a.fileName).filter((n): n is string => Boolean(n));

	const attachments: { name: string; bytes: Uint8Array }[] = [];
	const skipped: string[] = [];
	for (const attachment of data.attachments ?? []) {
		if (attachment.innerMsgContent) {
			skipped.push(`${attachment.fileName ?? 'embedded message'} (embedded email)`);
			continue;
		}
		const name = attachment.fileName ?? '';
		if (!ATTACHMENT_KINDS.has(kindOf(name))) continue;
		try {
			const { content } = reader.getAttachment(attachment);
			attachments.push({ name, bytes: content });
		} catch {
			skipped.push(name);
		}
	}

	return {
		status: 'OK',
		pages: [emailPage(meta, body, attachmentNames)],
		meta,
		attachments,
		note: skipped.length ? `Attachments not read: ${skipped.join('; ')}.` : undefined
	};
}

/** One email as stored text: a short header (subject, people, date, attachment names), then the body. */
function emailPage(meta: EmailMeta, body: string, attachmentNames: string[]): string {
	const header = [
		meta.subject && `Subject: ${meta.subject}`,
		meta.from && `From: ${meta.from}`,
		meta.to.length && `To: ${meta.to.join('; ')}`,
		meta.cc.length && `Cc: ${meta.cc.join('; ')}`,
		meta.sentAt && `Sent: ${meta.sentAt}`,
		attachmentNames.length && `Attachments: ${attachmentNames.join('; ')}`
	]
		.filter(Boolean)
		.join('\n');
	return cleanText(`${header}\n\n${body}`);
}

// --- EML (standard email file) --------------------------------------------------------

type MailAddress = { name?: string; address?: string; group?: { name?: string; address?: string }[] };

function addresses(list: MailAddress[] | MailAddress | undefined): string[] {
	const flat = (Array.isArray(list) ? list : list ? [list] : []).flatMap((a) => (a.group ? a.group : [a]));
	return flat.map((a) => person(a.name || undefined, a.address || undefined)).filter((v): v is string => Boolean(v));
}

async function extractEml(bytes: Uint8Array): Promise<Extracted> {
	const PostalMime = (await import('postal-mime')).default;
	const email = await PostalMime.parse(bytes, { attachmentEncoding: 'arraybuffer', maxPartCount: 500 });
	const sentAt = email.date && !Number.isNaN(Date.parse(email.date)) ? new Date(email.date).toISOString() : null;
	const meta: EmailMeta = {
		subject: email.subject ?? null,
		from: addresses(email.from as MailAddress | undefined)[0] ?? null,
		to: addresses(email.to as MailAddress[] | undefined),
		cc: addresses(email.cc as MailAddress[] | undefined),
		sentAt
	};
	const body = email.text || (email.html ? stripHtml(email.html) : '');
	const named = email.attachments.filter((a) => a.filename);
	const attachments: { name: string; bytes: Uint8Array }[] = [];
	for (const attachment of named) {
		const name = attachment.filename!;
		if (!ATTACHMENT_KINDS.has(kindOf(name)) || typeof attachment.content === 'string') continue;
		attachments.push({ name, bytes: attachment.content instanceof Uint8Array ? attachment.content : new Uint8Array(attachment.content) });
	}
	if (!meta.subject && !meta.from && !body.trim()) return { status: 'NO_TEXT', pages: [''], note: 'Not a readable email file.' };
	return { status: 'OK', pages: [emailPage(meta, body, named.map((a) => a.filename!))], meta, attachments };
}
// --- Spreadsheets (XLSX, XLSM, CSV) ----------------------------------------------------

/** Text per stored page of a spreadsheet; each page is one sheet or a run of its rows. */
const SHEET_PAGE_CHARS = 20_000;
/** Largest sheet XML parsed; a bigger sheet is listed as not read (same reasoning as KML_MAX_BYTES). */
export const SHEET_MAX_BYTES = 32 * 1_048_576;
/** Text kept from one workbook; the rest is noted as left out. */
const WORKBOOK_MAX_CHARS = 2_000_000;

type SheetRef = { name: string; path: string; hidden: boolean };

/** "B12" → 1 (zero-based column index). */
export function columnIndex(ref: string): number {
	const letters = /^[A-Z]+/i.exec(ref)?.[0].toUpperCase() ?? '';
	let n = 0;
	for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64);
	return n - 1;
}

/** Text of a shared or inline string: plain <t>, or rich text runs <r><t>. */
function richText(node: unknown): string {
	if (node === undefined || node === null) return '';
	if (typeof node !== 'object') return String(node);
	const n = node as XmlNode;
	if (n.t !== undefined) return [n.t].flat().map((t) => (typeof t === 'object' ? String((t as XmlNode)['#text'] ?? '') : String(t))).join('');
	if (n.r !== undefined) return ([n.r].flat() as XmlNode[]).map((run) => richText(run)).join('');
	return String(n['#text'] ?? '');
}

const SHEET_ARRAYS = new Set(['si', 'r', 'row', 'c', 'sheet', 'Relationship', 'xf', 'numFmt']);
const sheetParser = () => new XMLParser({ ignoreAttributes: false, removeNSPrefix: true, parseTagValue: false, trimValues: false, isArray: (name, _path, _leaf, isAttribute) => !isAttribute && SHEET_ARRAYS.has(name) });

/** Excel's built-in date and time number formats (ECMA-376 18.8.30). */
const BUILTIN_DATE_FORMATS = new Set([14, 15, 16, 17, 18, 19, 20, 21, 22, 45, 46, 47]);

/** Whether a custom number format shows a date: has d, m or y outside quotes and brackets. */
export function isDateFormat(code: string): boolean {
	const bare = code.replace(/"[^"]*"|\[[^\]]*\]|\\./g, '');
	return /[dy]/i.test(bare) || /m/i.test(bare.replace(/[hs]:?m+|m+:?s/gi, ''));
}

/** Indexes of the cell styles (cellXfs) that format numbers as dates, from xl/styles.xml. */
export function dateStyleIndexes(stylesXml: string): Set<number> {
	const root = sheetParser().parse(stylesXml) as XmlNode;
	const styles = root.styleSheet as XmlNode | undefined;
	const custom = new Map<number, string>();
	for (const fmt of ((styles?.numFmts as XmlNode | undefined)?.numFmt as XmlNode[] | undefined) ?? []) custom.set(Number(fmt['@_numFmtId']), String(fmt['@_formatCode'] ?? ''));
	const dates = new Set<number>();
	(((styles?.cellXfs as XmlNode | undefined)?.xf as XmlNode[] | undefined) ?? []).forEach((xf, index) => {
		const id = Number(xf['@_numFmtId'] ?? 0);
		if (BUILTIN_DATE_FORMATS.has(id) || (custom.has(id) && isDateFormat(custom.get(id)!))) dates.add(index);
	});
	return dates;
}

/** Excel serial date (1900 system) to "YYYY-MM-DD", or "YYYY-MM-DD HH:MM" when it has a time. */
export function excelDate(serial: number): string | null {
	if (!Number.isFinite(serial) || serial < 1 || serial > 2_958_465) return null;
	const ms = Math.round((serial - 25_569) * 86_400_000); // 25569 = days from 1899-12-30 to 1970-01-01
	const iso = new Date(ms).toISOString();
	return serial % 1 === 0 ? iso.slice(0, 10) : `${iso.slice(0, 10)} ${iso.slice(11, 16)}`;
}

/** A wide gap of empty columns is shown as one empty cell, so a stray far-right value stays readable. */
const MAX_EMPTY_COLUMNS = 20;

/** Rows of one worksheet as text lines: cells in column order joined by " | ", empty rows dropped. */
export function sheetRows(sheetXml: string, shared: string[], dateStyles: Set<number> = new Set()): string[] {
	const root = sheetParser().parse(sheetXml) as XmlNode;
	const rows = (((root.worksheet as XmlNode | undefined)?.sheetData as XmlNode | undefined)?.row as XmlNode[] | undefined) ?? [];
	const lines: string[] = [];
	for (const row of rows) {
		const cells: string[] = [];
		for (const cell of (row.c as XmlNode[] | undefined) ?? []) {
			const type = cell['@_t'];
			const raw = cell.v === undefined ? '' : String(typeof cell.v === 'object' ? ((cell.v as XmlNode)['#text'] ?? '') : cell.v);
			let value: string;
			if (type === 's') value = shared[Number(raw)] ?? '';
			else if (type === 'inlineStr') value = richText(cell.is);
			else if (type === 'b') value = raw === '1' ? 'TRUE' : raw === '0' ? 'FALSE' : raw;
			else if ((type === undefined || type === 'n') && raw && dateStyles.has(Number(cell['@_s']))) value = excelDate(Number(raw)) ?? raw;
			else value = raw;
			value = value.replace(/\s+/g, ' ').trim();
			if (!value) continue;
			const ref = typeof cell['@_r'] === 'string' ? cell['@_r'] : '';
			const column = ref ? columnIndex(ref) : cells.length;
			cells[Math.min(column, cells.length + MAX_EMPTY_COLUMNS)] = value;
		}
		if (cells.length) lines.push(Array.from(cells, (v) => v ?? '').join(' | '));
	}
	return lines;
}

/** Splits a sheet's lines into pages headed with the sheet name and row numbers. */
export function sheetPages(name: string, lines: string[], size = SHEET_PAGE_CHARS): string[] {
	if (!lines.length) return [];
	const pages: string[] = [];
	let start = 0;
	let chunk: string[] = [];
	let length = 0;
	const flush = (end: number) => {
		const label = start === 0 && end === lines.length ? `[Sheet: ${name}]` : `[Sheet: ${name}, rows ${start + 1}–${end}]`;
		pages.push(`${label}\n${chunk.join('\n')}`);
	};
	lines.forEach((line, i) => {
		const clipped = line.length > size ? `${line.slice(0, size)} …` : line;
		if (chunk.length && length + clipped.length + 1 > size) {
			flush(i);
			start = i;
			chunk = [];
			length = 0;
		}
		chunk.push(clipped);
		length += clipped.length + 1;
	});
	flush(lines.length);
	return pages;
}

function zipPath(target: string): string {
	// Targets in workbook.xml.rels are relative to xl/ ("worksheets/sheet1.xml") or absolute ("/xl/...").
	return target.startsWith('/') ? target.slice(1) : `xl/${target.replace(/^\.\//, '')}`;
}

async function extractXlsx(bytes: Uint8Array): Promise<Extracted> {
	const head = unzipSync(bytes, { filter: (f) => ['xl/workbook.xml', 'xl/_rels/workbook.xml.rels', 'xl/sharedStrings.xml', 'xl/styles.xml'].includes(f.name) && f.originalSize <= SHEET_MAX_BYTES });
	const workbookXml = head['xl/workbook.xml'];
	if (!workbookXml) return { status: 'NO_TEXT', pages: [''], note: 'Not a readable Excel workbook.' };

	const parser = sheetParser();
	const rels = new Map<string, string>();
	const relsXml = head['xl/_rels/workbook.xml.rels'];
	if (relsXml) {
		for (const rel of ((parser.parse(strFromU8(relsXml)) as XmlNode).Relationships as XmlNode | undefined)?.Relationship as XmlNode[] | undefined ?? []) {
			if (String(rel['@_Type'] ?? '').endsWith('/worksheet')) rels.set(String(rel['@_Id']), zipPath(String(rel['@_Target'])));
		}
	}
	const sheets: SheetRef[] = [];
	const sheetNodes = (((parser.parse(strFromU8(workbookXml)) as XmlNode).workbook as XmlNode | undefined)?.sheets as XmlNode | undefined)?.sheet as XmlNode[] | undefined;
	for (const sheet of sheetNodes ?? []) {
		const path = rels.get(String(sheet['@_id']));
		if (path) sheets.push({ name: String(sheet['@_name'] ?? 'Sheet'), path, hidden: sheet['@_state'] === 'hidden' || sheet['@_state'] === 'veryHidden' });
	}

	const stylesXml = head['xl/styles.xml'];
	const dateStyles = stylesXml ? dateStyleIndexes(strFromU8(stylesXml)) : new Set<number>();
	const shared: string[] = [];
	const sharedXml = head['xl/sharedStrings.xml'];
	if (sharedXml) {
		for (const si of ((parser.parse(strFromU8(sharedXml)) as XmlNode).sst as XmlNode | undefined)?.si as XmlNode[] | undefined ?? []) shared.push(richText(si));
	}

	const pages: string[] = [];
	const skipped: string[] = [];
	let total = 0;
	let cut = false;
	for (const sheet of sheets) {
		if (cut) {
			skipped.push(`${sheet.name} (workbook text limit reached)`);
			continue;
		}
		let oversize = false;
		const entry = unzipSync(bytes, {
			filter: (f) => {
				if (f.name !== sheet.path) return false;
				if (f.originalSize > SHEET_MAX_BYTES) oversize = true;
				return !oversize;
			}
		})[sheet.path];
		if (oversize || !entry) {
			skipped.push(`${sheet.name} (${oversize ? 'too large to read' : 'missing'})`);
			continue;
		}
		const label = sheet.hidden ? `${sheet.name} (hidden)` : sheet.name;
		for (const page of sheetPages(label, sheetRows(strFromU8(entry), shared, dateStyles))) {
			if (total + page.length > WORKBOOK_MAX_CHARS) {
				cut = true;
				skipped.push(`the rest of ${sheet.name} (workbook text limit reached)`);
				break;
			}
			pages.push(page);
			total += page.length;
		}
	}
	const note = skipped.length ? `Sheets not read: ${skipped.join('; ')}.` : undefined;
	if (!pages.length) return { status: 'NO_TEXT', pages: [''], note: note ?? 'The workbook has no cell values.' };
	return { status: 'OK', pages, note };
}

function extractCsv(bytes: Uint8Array): Extracted {
	const text = strFromU8(bytes)
		.replace(/^﻿/, '')
		.split(/\r?\n/)
		.map((line) => line.replace(/\s+/g, ' ').trim())
		.filter(Boolean);
	const pages = sheetPages('CSV', text);
	return pages.length ? { status: 'OK', pages } : { status: 'NO_TEXT', pages: [''], note: 'The file has no text.' };
}

/** A row of cell texts as one line: trailing blanks dropped, long gaps squeezed as in sheetRows. */
function rowLine(cells: unknown[]): string {
	const values = cells.map((cell) => String(cell ?? '').replace(/\s+/g, ' ').trim());
	while (values.length && !values.at(-1)) values.pop();
	const out: string[] = [];
	let empty = 0;
	for (const value of values) {
		empty = value ? 0 : empty + 1;
		if (empty <= MAX_EMPTY_COLUMNS) out.push(value);
	}
	return out.join(' | ');
}

/** Excel 97-2003 (.xls) and binary (.xlsb) workbooks, read with SheetJS. */
async function extractLegacyWorkbook(bytes: Uint8Array): Promise<Extracted> {
	const XLSX = await import('xlsx');
	const workbook = XLSX.read(bytes, { type: 'array', cellNF: true, cellFormula: false, cellHTML: false, cellStyles: false, dense: true });
	const pages: string[] = [];
	const skipped: string[] = [];
	let total = 0;
	for (const [index, name] of workbook.SheetNames.entries()) {
		const sheet = workbook.Sheets[name];
		if (!sheet) continue;
		// Date cells as ISO dates, as the .xlsx reader stores them (cells are serial day numbers).
		for (const row of (sheet['!data'] ?? []) as (CellObject | undefined)[][]) {
			for (const cell of row ?? []) {
				if (cell?.t === 'n' && typeof cell.v === 'number' && typeof cell.z === 'string' && isDateFormat(cell.z)) cell.w = excelDate(cell.v) ?? cell.w;
			}
		}
		const rows = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, raw: false, blankrows: false, defval: '', dateNF: 'yyyy-mm-dd' });
		const hidden = Boolean(workbook.Workbook?.Sheets?.[index]?.Hidden);
		const lines = rows.map(rowLine).filter(Boolean);
		for (const page of sheetPages(hidden ? `${name} (hidden)` : name, lines)) {
			if (total + page.length > WORKBOOK_MAX_CHARS) {
				skipped.push(`the rest of ${name} (workbook text limit reached)`);
				break;
			}
			pages.push(page);
			total += page.length;
		}
		if (total >= WORKBOOK_MAX_CHARS) break;
	}
	const note = skipped.length ? `Sheets not read: ${skipped.join('; ')}.` : undefined;
	if (!pages.length) return { status: 'NO_TEXT', pages: [''], note: note ?? 'The workbook has no cell values.' };
	return { status: 'OK', pages, note };
}

async function extractSpreadsheet(fileName: string, bytes: Uint8Array): Promise<Extracted> {
	const ext = extensionOf(fileName);
	if (ext === 'csv') return extractCsv(bytes);
	if (ext === 'xls' || ext === 'xlsb') return extractLegacyWorkbook(bytes);
	return extractXlsx(bytes);
}

// --- PPTX (PowerPoint) ------------------------------------------------------------------

/** Largest slide or notes XML read; slides are small, so anything bigger is not a normal slide. */
const SLIDE_MAX_BYTES = 8 * 1_048_576;

export function decodeXml(text: string): string {
	return text
		.replace(/&lt;/g, '<')
		.replace(/&gt;/g, '>')
		.replace(/&quot;/g, '"')
		.replace(/&apos;/g, "'")
		.replace(/&#x([0-9a-f]+);/gi, (_, hex: string) => String.fromCodePoint(parseInt(hex, 16)))
		.replace(/&#(\d+);/g, (_, dec: string) => String.fromCodePoint(Number(dec)))
		.replace(/&amp;/g, '&');
}

/** Text of one slide (or notes page): one line per paragraph, fields such as slide numbers left out. */
export function slideText(xml: string): string {
	const withoutFields = xml.replace(/<a:fld\b[\s\S]*?<\/a:fld>/g, '');
	return withoutFields
		.split(/<\/a:p>/)
		.map((paragraph) => decodeXml([...paragraph.matchAll(/<a:t>([^<]*)<\/a:t>/g)].map((m) => m[1]).join('')).trim())
		.filter(Boolean)
		.join('\n');
}

const slideNumber = (path: string) => Number(path.match(/(\d+)\.xml$/)?.[1] ?? 0);

/** Slides in presentation order (presentation.xml), falling back to their file numbers. */
function slideOrder(entries: Record<string, Uint8Array>): string[] {
	const files = Object.keys(entries).filter((name) => /^ppt\/slides\/slide\d+\.xml$/.test(name));
	const presentation = entries['ppt/presentation.xml'];
	const rels = entries['ppt/_rels/presentation.xml.rels'];
	if (presentation && rels) {
		const targets = new Map([...strFromU8(rels).matchAll(/<Relationship\b[^>]*>/g)].map((m) => [m[0].match(/\bId="([^"]+)"/)?.[1], m[0].match(/\bTarget="([^"]+)"/)?.[1]]));
		const ordered = [...strFromU8(presentation).matchAll(/<p:sldId\b[^>]*\br:id="([^"]+)"/g)]
			.map((m) => targets.get(m[1]))
			.filter((t): t is string => Boolean(t))
			.map((t) => (t.startsWith('/') ? t.slice(1) : `ppt/${t.replace(/^\.\//, '')}`))
			.filter((path) => files.includes(path));
		if (ordered.length) return ordered;
	}
	return files.sort((a, b) => slideNumber(a) - slideNumber(b));
}

async function extractPptx(bytes: Uint8Array): Promise<Extracted> {
	const wanted = (name: string) =>
		name === 'ppt/presentation.xml' ||
		name === 'ppt/_rels/presentation.xml.rels' ||
		/^ppt\/slides\/(_rels\/)?slide\d+\.xml(\.rels)?$/.test(name) ||
		/^ppt\/notesSlides\/notesSlide\d+\.xml$/.test(name);
	const skipped: string[] = [];
	const entries = unzipSync(bytes, {
		filter: (file) => {
			if (!wanted(file.name)) return false;
			if (file.originalSize > SLIDE_MAX_BYTES) {
				skipped.push(file.name);
				return false;
			}
			return true;
		}
	});
	const slides = slideOrder(entries);
	if (!slides.length) return { status: 'NO_TEXT', pages: [''], note: 'Not a readable PowerPoint file.' };

	const pages = slides.map((path, index) => {
		const text = slideText(strFromU8(entries[path]));
		const relsXml = entries[path.replace('ppt/slides/', 'ppt/slides/_rels/') + '.rels'];
		const notesTarget = relsXml && strFromU8(relsXml).match(/Target="([^"]*notesSlide\d+\.xml)"/)?.[1];
		const notesPath = notesTarget ? `ppt/notesSlides/${notesTarget.split('/').pop()}` : null;
		const notes = notesPath && entries[notesPath] ? slideText(strFromU8(entries[notesPath])) : '';
		return cleanText([`[Slide ${index + 1}]`, text, notes && `Notes:\n${notes}`].filter(Boolean).join('\n'));
	});
	const note = skipped.length ? `${skipped.length} slide part(s) too large to read.` : undefined;
	if (pages.every((page) => /^\[Slide \d+\]$/.test(page))) return { status: 'NO_TEXT', pages: [''], note: note ?? 'The slides have no text (pictures only).' };
	return { status: 'OK', pages, note };
}

// --- KMZ / KML -----------------------------------------------------------------------

/**
 * Largest KML text the sync parses. A KMZ is compressed, so a map of a few MB (county parcel
 * layers, for example) can hold hundreds of MB of KML, and parsing that takes several times its
 * size in memory: enough to kill the task without a log line. Such a map is recorded as not read.
 */
export const KML_MAX_BYTES = 32 * 1_048_576;

const tooLargeKml = (bytes: number): Extracted => ({
	status: 'UNSUPPORTED',
	pages: [],
	note: `The map holds ${Math.round(bytes / 1_048_576)} MB of KML, more than the ${KML_MAX_BYTES / 1_048_576} MB the sync reads.`
});

async function extractKmz(fileName: string, bytes: Uint8Array): Promise<Extracted> {
	let kml: string | undefined;
	if (fileName.toLowerCase().endsWith('.kml')) {
		if (bytes.length > KML_MAX_BYTES) return tooLargeKml(bytes.length);
		kml = strFromU8(bytes);
	} else {
		// The filter sees each entry's uncompressed size before anything is inflated.
		let oversize = 0;
		const files = unzipSync(bytes, {
			filter: (file) => {
				if (!file.name.toLowerCase().endsWith('.kml')) return false;
				if (file.originalSize > KML_MAX_BYTES) {
					oversize = Math.max(oversize, file.originalSize);
					return false;
				}
				return true;
			}
		});
		if (oversize && !Object.keys(files).length) return tooLargeKml(oversize);
		// The main document is doc.kml by convention; otherwise the first KML in the archive.
		const names = Object.keys(files).sort((a, b) => Number(b.toLowerCase().endsWith('doc.kml')) - Number(a.toLowerCase().endsWith('doc.kml')));
		if (names.length) kml = strFromU8(files[names[0]]);
	}
	if (!kml) return { status: 'NO_TEXT', pages: [''], note: 'No KML document inside the KMZ.' };

	const places = parseKml(kml);
	if (!places.length) return { status: 'NO_TEXT', pages: [''], places, note: 'The map has no placemarks.' };
	const lines = places.map((p) =>
		[p.name ?? '(unnamed)', p.kmlFolder && `[${p.kmlFolder}]`, `${p.geometryType} at ${p.latitude.toFixed(6)}, ${p.longitude.toFixed(6)}`, p.description]
			.filter(Boolean)
			.join(' — ')
	);
	return { status: 'OK', pages: [cleanText(lines.join('\n'))], places };
}

type XmlNode = Record<string, unknown>;

const ARRAY_TAGS = new Set(['Document', 'Folder', 'Placemark', 'Data', 'SimpleData', 'Point', 'LineString', 'Polygon', 'LinearRing']);

function text(value: unknown): string | null {
	if (value === undefined || value === null) return null;
	if (typeof value === 'object') {
		const inner = (value as XmlNode)['#text'];
		return inner === undefined ? null : String(inner);
	}
	const s = String(value).trim();
	return s === '' ? null : s;
}

function parseCoordinates(raw: unknown): [number, number][] {
	const value = text(raw);
	if (!value) return [];
	const out: [number, number][] = [];
	for (const tuple of value.trim().split(/\s+/)) {
		const [lon, lat] = tuple.split(',').map(Number);
		if (Number.isFinite(lon) && Number.isFinite(lat) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180) out.push([lon, lat]);
	}
	return out;
}

type Geometry = { type: string; coords: [number, number][] };

/**
 * Every geometry in a placemark (or MultiGeometry), points first, then lines, then polygons
 * (outer ring only). A MultiGeometry placemark, such as a pad drawn as a point plus its outline,
 * yields one entry per part; empty parts are dropped.
 */
function geometriesOf(node: XmlNode): Geometry[] {
	const all = (key: string) => (node[key] as XmlNode[] | undefined) ?? [];
	const out: Geometry[] = [
		...all('Point').map((p) => ({ type: 'Point', coords: parseCoordinates(p.coordinates) })),
		...all('LineString').map((l) => ({ type: 'LineString', coords: parseCoordinates(l.coordinates) })),
		...all('Polygon').map((polygon) => {
			const ring = ((polygon.outerBoundaryIs as XmlNode | undefined)?.LinearRing as XmlNode[] | undefined)?.[0];
			return { type: 'Polygon', coords: parseCoordinates(ring?.coordinates) };
		})
	];
	for (const multi of [node.MultiGeometry ?? []].flat() as XmlNode[]) out.push(...geometriesOf(multi));
	return out.filter((g) => g.coords.length);
}

function extendedData(node: XmlNode): string | null {
	const ext = node.ExtendedData as XmlNode | undefined;
	if (!ext) return null;
	const pairs: string[] = [];
	for (const d of (ext.Data as XmlNode[] | undefined) ?? []) {
		const name = text(d['@_name']);
		const value = text(d.value);
		if (name && value) pairs.push(`${name}: ${value}`);
	}
	for (const schema of ((ext.SchemaData as XmlNode | XmlNode[] | undefined) ? [ext.SchemaData].flat() : []) as XmlNode[]) {
		for (const d of (schema.SimpleData as XmlNode[] | undefined) ?? []) {
			const name = text(d['@_name']);
			const value = text(d);
			if (name && value) pairs.push(`${name}: ${value}`);
		}
	}
	return pairs.length ? pairs.join('; ') : null;
}

/** Every placemark with usable coordinates: each container's own pins, then its folders' pins. */
export function parseKml(kml: string): Place[] {
	const parser = new XMLParser({
		ignoreAttributes: false,
		removeNSPrefix: true,
		isArray: (name) => ARRAY_TAGS.has(name)
	});
	const root = parser.parse(kml) as XmlNode;
	const places: Place[] = [];

	const walk = (node: XmlNode, folderPath: string[]) => {
		for (const placemark of (node.Placemark as XmlNode[] | undefined) ?? []) {
			const geometries = geometriesOf(placemark);
			if (!geometries.length) continue;
			const description = [text(placemark.description), extendedData(placemark)].filter(Boolean).map((d) => cleanText(stripHtml(d!))).join(' — ');
			for (const geometry of geometries) {
				const [lon, lat] = geometry.coords[0];
				places.push({
					name: text(placemark.name),
					description: description || null,
					kmlFolder: folderPath.length ? folderPath.join('/') : null,
					geometryType: geometry.type,
					latitude: lat,
					longitude: lon,
					coordinates: geometry.type === 'Point' ? null : geometry.coords
				});
			}
		}
		for (const key of ['Document', 'Folder'] as const) {
			for (const child of (node[key] as XmlNode[] | undefined) ?? []) {
				const name = key === 'Folder' ? text(child.name) : null;
				walk(child, name ? [...folderPath, name] : folderPath);
			}
		}
	};

	walk((root.kml as XmlNode | undefined) ?? root, []);
	return places;
}
