// Builds the two Word documents that carry the Board kit where a zip cannot be sent.
//
//   node build.mjs
//
// Reads ../board-kit, start.md and unpack.mjs. Writes ../board-kit-docx/BOARD_KIT_1_START.docx (the task and the
// unpack tool) and ../board-kit-docx/BOARD_KIT_2_FILES.docx (every kit file as text with a checksum).
import { createHash } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateRawSync } from 'node:zlib';

const clean = (text) => (text.charCodeAt(0) === 0xfeff ? text.slice(1) : text).split(String.fromCharCode(13)).join('');
const here = dirname(fileURLToPath(import.meta.url));
const kitFolder = join(here, '..', 'board-kit');
const outputFolder = join(here, '..', 'board-kit-docx');

// ---- the kit files ------------------------------------------------------------------------------------------
function filesUnder(folder, prefix = '') {
  return readdirSync(folder, { withFileTypes: true })
    .sort((a, b) => (a.name < b.name ? -1 : 1))
    .flatMap((entry) => (entry.isDirectory()
      ? filesUnder(join(folder, entry.name), prefix + entry.name + '/')
      : [prefix + entry.name]));
}

const kitFiles = filesUnder(kitFolder).map((path) => {
  const content = readFileSync(join(kitFolder, path), 'utf8');
  if (content.includes('\r') || content.includes('\t') || !content.endsWith('\n') || content.endsWith('\n\n')) {
    throw new Error(`${path}: must use LF line ends, no tabs, and end with exactly one line end`);
  }
  if (/[\x00-\x09\x0b-\x1f]/.test(content) || content.includes('#####BOARD-KIT-')) {
    throw new Error(`${path}: holds a character or marker that cannot be carried as text`);
  }
  const lines = content.slice(0, -1).split('\n');
  return { path, lines, checksum: createHash('sha256').update(content, 'utf8').digest('hex') };
});
const templateFolders = new Set(kitFiles.filter((file) => file.path.startsWith('templates/'))
  .map((file) => file.path.split('/')[1])).size;

// ---- a minimal .docx writer ---------------------------------------------------------------------------------
const xmlText = (text) => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
const run = (text, properties = '') => `<w:r>${properties ? `<w:rPr>${properties}</w:rPr>` : ''}`
  + `<w:t xml:space="preserve">${xmlText(text)}</w:t></w:r>`;
const paragraph = (style, text, properties = '') => (text === ''
  ? `<w:p><w:pPr><w:pStyle w:val="${style}"/></w:pPr></w:p>`
  : `<w:p><w:pPr><w:pStyle w:val="${style}"/></w:pPr>${run(text, properties)}</w:p>`);

const CRC_TABLE = Array.from({ length: 256 }, (_, index) => {
  let value = index;
  for (let bit = 0; bit < 8; bit += 1) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
  return value >>> 0;
});
function crc32(buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function zip(entries) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;
  for (const [name, text] of entries) {
    const nameBytes = Buffer.from(name, 'utf8');
    const data = Buffer.from(text, 'utf8');
    const packed = deflateRawSync(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(8, 8); local.writeUInt16LE(0, 10); local.writeUInt16LE(0x21, 12);
    local.writeUInt32LE(crc32(data), 14); local.writeUInt32LE(packed.length, 18);
    local.writeUInt32LE(data.length, 22); local.writeUInt16LE(nameBytes.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(20, 4); central.writeUInt16LE(20, 6);
    local.copy(central, 8, 6, 30);
    central.writeUInt32LE(offset, 42);
    localParts.push(local, nameBytes, packed);
    centralParts.push(central, nameBytes);
    offset += 30 + nameBytes.length + packed.length;
  }
  const centralSize = centralParts.reduce((sum, part) => sum + part.length, 0);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(centralSize, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...localParts, ...centralParts, end]);
}

const NAMESPACE = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
const style = (id, name, paragraphProperties, runProperties) => `<w:style w:type="paragraph" w:styleId="${id}">`
  + `<w:name w:val="${name}"/><w:pPr>${paragraphProperties}</w:pPr><w:rPr>${runProperties}</w:rPr></w:style>`;
const font = (name) => `<w:rFonts w:ascii="${name}" w:hAnsi="${name}" w:cs="${name}"/>`;

function docx(body, { landscape, codeSize }) {
  const page = landscape
    ? '<w:pgSz w:w="16838" w:h="11906" w:orient="landscape"/><w:pgMar w:top="567" w:right="567" w:bottom="567" w:left="567" w:header="284" w:footer="284" w:gutter="0"/>'
    : '<w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1134" w:header="567" w:footer="567" w:gutter="0"/>';
  const styles = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:styles ${NAMESPACE}>`
    + style('Normal', 'Normal', '<w:spacing w:after="120"/>', `${font('Calibri')}<w:sz w:val="22"/>`)
    + style('Heading1', 'heading 1', '<w:keepNext/><w:spacing w:before="240" w:after="160"/><w:outlineLvl w:val="0"/>', `${font('Calibri')}<w:b/><w:sz w:val="36"/>`)
    + style('Heading2', 'heading 2', '<w:keepNext/><w:spacing w:before="280" w:after="120"/><w:outlineLvl w:val="1"/>', `${font('Calibri')}<w:b/><w:sz w:val="28"/>`)
    + style('Item', 'Item', '<w:spacing w:after="80"/><w:ind w:left="360"/>', `${font('Calibri')}<w:sz w:val="22"/>`)
    + style('SubItem', 'Sub Item', '<w:spacing w:after="80"/><w:ind w:left="720"/>', `${font('Calibri')}<w:sz w:val="22"/>`)
    + style('Code', 'Code', '<w:spacing w:after="0" w:line="240" w:lineRule="auto"/>', `${font('Consolas')}<w:noProof/><w:sz w:val="${codeSize}"/>`)
    + '</w:styles>';
  return zip([
    ['[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/></Types>'],
    ['_rels/.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>'],
    ['word/_rels/document.xml.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>'],
    ['word/styles.xml', styles],
    ['word/document.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document ${NAMESPACE}><w:body>${body.join('')}<w:sectPr>${page}</w:sectPr></w:body></w:document>`],
  ]);
}

// ---- document 2: the files ----------------------------------------------------------------------------------
const filesBody = [
  paragraph('Heading1', 'Board kit: files'),
  paragraph('Normal', 'This document is not for reading and not for copying by hand. It holds every file of the Board kit as text. '
    + 'The tool unpack.mjs from the document BOARD_KIT_1_START writes the folder board-kit from it and checks every file against its checksum. '
    + 'Do not edit this document. Follow BOARD_KIT_1_START.'),
  paragraph('Normal', `Files: ${kitFiles.length}. Lines that begin with ##### are markers for the tool.`),
  paragraph('Code', `#####BOARD-KIT-TOTAL files=${kitFiles.length}`),
];
for (const file of kitFiles) {
  filesBody.push(paragraph('Code', `#####BOARD-KIT-FILE-BEGIN ${file.path}`));
  for (const line of file.lines) filesBody.push(paragraph('Code', line));
  filesBody.push(paragraph('Code', `#####BOARD-KIT-FILE-END ${file.path} lines=${file.lines.length} sha256=${file.checksum}`));
}

// ---- document 1: the task and the unpack tool ---------------------------------------------------------------
const unpackSource = clean(readFileSync(join(here, 'unpack.mjs'), 'utf8'));
if (/[^\x20-\x7e\n]/.test(unpackSource) || !unpackSource.endsWith('\n')) throw new Error('unpack.mjs: plain ASCII with LF line ends only');
const unpackLines = unpackSource.slice(0, -1).split('\n');
if (unpackLines.some((line) => line.length > 100 || line !== line.trimEnd())) throw new Error('unpack.mjs: a line is longer than 100 characters or ends with a space');
const successLine = `BOARD KIT UNPACKED: ${kitFiles.length} files written to board-kit, every checksum matches`;

const startBody = [];
let inCode = false;
for (const line of clean(readFileSync(join(here, 'start.md'), 'utf8')).trimEnd().split('\n')) {
  if (line === '```') { inCode = !inCode; continue; }
  if (inCode && line === '{{UNPACK}}') { for (const codeLine of unpackLines) startBody.push(paragraph('Code', codeLine)); continue; }
  const text = line.replaceAll('{{UNPACK_LINES}}', String(unpackLines.length)).replaceAll('{{SUCCESS_LINE}}', successLine)
    .replaceAll('{{TEMPLATE_FOLDERS}}', String(templateFolders));
  if (text.includes('{{')) throw new Error(`start.md: unknown placeholder in: ${text}`);
  if (inCode) startBody.push(paragraph('Code', text));
  else if (text === '') continue;
  else if (text.startsWith('# ')) startBody.push(paragraph('Heading1', text.slice(2)));
  else if (text.startsWith('## ')) startBody.push(paragraph('Heading2', text.slice(3)));
  else if (/^ {3}\S/.test(text)) startBody.push(paragraph('SubItem', text.trim()));
  else if (/^(\d+\.|-) /.test(text)) startBody.push(paragraph('Item', text));
  else startBody.push(paragraph('Normal', text));
}

rmSync(outputFolder, { recursive: true, force: true });
mkdirSync(outputFolder, { recursive: true });
writeFileSync(join(outputFolder, 'BOARD_KIT_1_START.docx'), docx(startBody, { landscape: false, codeSize: 16 }));
writeFileSync(join(outputFolder, 'BOARD_KIT_2_FILES.docx'), docx(filesBody, { landscape: true, codeSize: 12 }));
console.log(`Wrote 2 documents to ${outputFolder}: ${kitFiles.length} kit files, ${kitFiles.reduce((sum, file) => sum + file.lines.length, 0)} lines, unpack.mjs ${unpackLines.length} lines`);
