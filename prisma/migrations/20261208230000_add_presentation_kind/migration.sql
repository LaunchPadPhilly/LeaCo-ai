-- PowerPoint decks (.pptx) are read as their own kind, one page per slide. Old Word (.doc),
-- email (.eml) and Excel (.xls, .xlsb) files reuse the DOCX, MSG and SPREADSHEET kinds. Files
-- already stored as OTHER are read again by the next sync, which sees their kind change.
ALTER TYPE "DocumentKind" ADD VALUE 'PRESENTATION' BEFORE 'OTHER';
