import { BadRequestException } from '@nestjs/common';
import { MAX_DOC_CHARS, MAX_UPLOAD_BYTES, cleanName, extractText } from './extract-text.js';

const bytes = (s: string) => new TextEncoder().encode(s);

describe('extractText', () => {
  it('reads text formats, normalises line endings and strips control characters', async () => {
    expect(await extractText('notes.md', bytes('# Title\r\nline\u0007 two\r\n'))).toBe('# Title\nline two');
    expect(await extractText('data.JSON', bytes('{"a":1}'))).toBe('{"a":1}');
  });

  it('rejects an unknown type, a lookalike name, an empty file, binary data and an oversized file', async () => {
    await expect(extractText('run.exe', bytes('x'))).rejects.toBeInstanceOf(BadRequestException);
    await expect(extractText('notes.md.exe', bytes('x'))).rejects.toBeInstanceOf(BadRequestException);
    await expect(extractText('noext', bytes('x'))).rejects.toBeInstanceOf(BadRequestException);
    await expect(extractText('a.txt', new Uint8Array())).rejects.toThrow('empty');
    await expect(extractText('a.txt', new Uint8Array([65, 0, 66]))).rejects.toThrow('not text');
    await expect(extractText('a.txt', new Uint8Array(MAX_UPLOAD_BYTES + 1).fill(65))).rejects.toThrow('larger');
    await expect(extractText('a.txt', bytes('  \n '))).rejects.toThrow('no readable text');
  });

  it('checks the file signature: a text file named .pdf or .docx is refused, not parsed', async () => {
    await expect(extractText('fake.pdf', bytes('hello'))).rejects.toThrow('not a PDF');
    await expect(extractText('fake.docx', bytes('hello'))).rejects.toThrow('not a Word');
    await expect(extractText('broken.pdf', bytes('%PDF-1.7 garbage'))).rejects.toThrow('could not be read');
  });

  it('reads the text of a real PDF', async () => {
    const stream = 'BT /F1 18 Tf 20 100 Td (Hello Forger PDF) Tj ET';
    const pdf = `%PDF-1.4
1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj
2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj
3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 300 200]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>endobj
4 0 obj<</Length ${stream.length}>>stream
${stream}
endstream endobj
5 0 obj<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>endobj
trailer<</Root 1 0 R/Size 6>>
%%EOF`;
    expect(await extractText('brief.pdf', bytes(pdf))).toContain('Hello Forger PDF');
  });

  it('refuses a Word file whose central directory declares far more than the cap (a zip bomb), without unpacking it', async () => {
    const { default: JSZip } = await import('jszip');
    const zip = new JSZip();
    zip.file('word/document.xml', 'x');
    const bomb = await zip.generateAsync({ type: 'uint8array' });
    const view = new DataView(bomb.buffer, bomb.byteOffset, bomb.byteLength);
    for (let i = 0; i < bomb.length - 4; i++) if (view.getUint32(i, true) === 0x02014b50) view.setUint32(i + 24, 60 * 1024 * 1024, true); // declare 60 MB unpacked
    await expect(extractText('bomb.docx', bomb)).rejects.toThrow('too large when unpacked');
  });

  it('reads the text of a small real Word file', async () => {
    const { default: JSZip } = await import('jszip');
    const zip = new JSZip();
    zip.file('[Content_Types].xml', '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>');
    zip.file('_rels/.rels', '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>');
    zip.file('word/document.xml', '<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Hello Forger Word</w:t></w:r></w:p></w:body></w:document>');
    expect(await extractText('brief.docx', await zip.generateAsync({ type: 'uint8array' }))).toContain('Hello Forger Word');
  });

  it('caps the stored text', async () => {
    expect((await extractText('big.txt', bytes('a'.repeat(MAX_DOC_CHARS + 5000)))).length).toBe(MAX_DOC_CHARS);
  });
});

describe('cleanName', () => {
  it('drops the path and control characters and bounds the length', () => {
    expect(cleanName('C:\\docs\\..\\brief.md')).toBe('brief.md');
    expect(cleanName('/etc/passwd')).toBe('passwd');
    expect(cleanName('a\u0007b\n.md')).toBe('ab.md');
    expect(cleanName('x'.repeat(300)).length).toBe(120);
  });
});
