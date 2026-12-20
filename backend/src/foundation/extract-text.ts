import { BadRequestException } from '@nestjs/common';

export const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;
/** Extracted text kept per document: enough for a long spec, bounded so one file cannot fill the database or a prompt. */
export const MAX_DOC_CHARS = 200_000;
export const ALLOWED_EXTENSIONS = ['md', 'markdown', 'txt', 'csv', 'json', 'pdf', 'docx'] as const;

const MAX_UNZIPPED_BYTES = 50 * 1024 * 1024;
const MAX_ZIP_ENTRIES = 2000;
const MAX_PDF_PAGES = 300;

/** Declared sizes from the zip's central directory, read without unpacking anything: a small docx must not unpack to gigabytes. */
function zipSizes(b: Uint8Array): { entries: number; unpacked: number } | null {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let eocd = -1;
  for (let i = b.length - 22; i >= Math.max(0, b.length - 22 - 65535); i--) {
    if (v.getUint32(i, true) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) return null;
  const entries = v.getUint16(eocd + 10, true);
  let offset = v.getUint32(eocd + 16, true);
  let unpacked = 0;
  for (let n = 0; n < entries && n <= MAX_ZIP_ENTRIES; n++) {
    if (offset + 46 > b.length || v.getUint32(offset, true) !== 0x02014b50) return null;
    unpacked += v.getUint32(offset + 24, true); // 0xFFFFFFFF (zip64) adds 4 GB, which is over the cap
    offset += 46 + v.getUint16(offset + 28, true) + v.getUint16(offset + 30, true) + v.getUint16(offset + 32, true);
  }
  return { entries, unpacked };
}

const extensionOf = (name: string) => /\.([a-z0-9]{1,8})$/i.exec(name.trim())?.[1]?.toLowerCase() ?? '';
const startsWith = (b: Uint8Array, ...bytes: number[]) => bytes.every((v, i) => b[i] === v);

/** A file name safe to store and show: no path, no control characters, bounded. */
export function cleanName(raw: string): string {
  const base = raw.split(/[\\/]/).pop() ?? '';
  // eslint-disable-next-line no-control-regex
  return base.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 120);
}

/** The text of an uploaded file, as untrusted data. Checks the extension and the file's own signature, never trusts a content type. */
export async function extractText(name: string, bytes: Uint8Array): Promise<string> {
  const ext = extensionOf(name);
  if (!ALLOWED_EXTENSIONS.includes(ext as (typeof ALLOWED_EXTENSIONS)[number])) throw new BadRequestException(`Unsupported file type. Allowed: ${ALLOWED_EXTENSIONS.join(', ')}.`);
  if (bytes.length === 0) throw new BadRequestException('The file is empty.');
  if (bytes.length > MAX_UPLOAD_BYTES) throw new BadRequestException(`The file is larger than ${MAX_UPLOAD_BYTES / 1024 / 1024} MB.`);

  let text: string;
  try {
    if (ext === 'pdf') {
      if (!startsWith(bytes, 0x25, 0x50, 0x44, 0x46, 0x2d)) throw new BadRequestException('This file is not a PDF.');
      const { extractText: pdfText, getDocumentProxy } = await import('unpdf');
      const pdf = await getDocumentProxy(new Uint8Array(bytes));
      if (pdf.numPages > MAX_PDF_PAGES) throw new BadRequestException(`The PDF has more than ${MAX_PDF_PAGES} pages. Upload the relevant part.`);
      text = (await pdfText(pdf, { mergePages: true })).text;
    } else if (ext === 'docx') {
      if (!startsWith(bytes, 0x50, 0x4b, 0x03, 0x04)) throw new BadRequestException('This file is not a Word document.');
      const zip = zipSizes(bytes);
      if (!zip || zip.entries > MAX_ZIP_ENTRIES || zip.unpacked > MAX_UNZIPPED_BYTES) throw new BadRequestException('This Word document is too large when unpacked.');
      const mammoth = await import('mammoth');
      text = (await mammoth.extractRawText({ buffer: Buffer.from(bytes) })).value;
    } else {
      if (bytes.includes(0)) throw new BadRequestException('This file is not text.');
      text = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
    }
  } catch (error) {
    if (error instanceof BadRequestException) throw error;
    throw new BadRequestException('The text of this file could not be read.');
  }
  // eslint-disable-next-line no-control-regex
  text = text.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim();
  if (!text) throw new BadRequestException('The file has no readable text.');
  return text.slice(0, MAX_DOC_CHARS);
}
