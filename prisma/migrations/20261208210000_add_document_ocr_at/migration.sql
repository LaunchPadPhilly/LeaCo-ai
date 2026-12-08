-- Scanned PDFs read by OCR (AWS Textract) record when it finished, so the sync reads each
-- scanned PDF once (src/lib/server/documents/ocr.ts; planChanges retryScanned).
ALTER TABLE "Document" ADD COLUMN "ocrAt" TIMESTAMP(3);
