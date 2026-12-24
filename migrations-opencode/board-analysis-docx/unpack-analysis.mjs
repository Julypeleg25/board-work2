// Board analysis kit unpacker. It writes the folder "board-analysis-kit" from the document
// BOARD_ANALYSIS_2_FILES.
//
//   node unpack.mjs BOARD_ANALYSIS_2_FILES.docx
//
// The document holds every file of the kit as text, each with a line count and a SHA-256
// checksum. This tool writes the files only when every checksum matches. It changes nothing
// else. It also accepts a .txt file that holds the plain text of the document.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { inflateRawSync } from 'node:zlib';

const BEGIN = '#####BOARD-KIT-FILE-BEGIN ';
const END = '#####BOARD-KIT-FILE-END ';
const TOTAL = '#####BOARD-KIT-TOTAL ';
const TARGET = 'board-analysis-kit';

function fail(message) {
  console.error('UNPACK FAILED: ' + message);
  console.error('Nothing was written. STOP and show this output to the owner.');
  process.exit(1);
}

// A .docx file is a zip archive. Its text is in the entry "word/document.xml".
function documentXml(zip) {
  let end = zip.length - 22;
  while (end >= 0 && zip.readUInt32LE(end) !== 0x06054b50) end -= 1;
  if (end < 0) fail('the file is not a .docx file');
  let at = zip.readUInt32LE(end + 16);
  for (let left = zip.readUInt16LE(end + 10); left > 0; left -= 1) {
    const nameLength = zip.readUInt16LE(at + 28);
    const name = zip.toString('utf8', at + 46, at + 46 + nameLength);
    if (name === 'word/document.xml') {
      const method = zip.readUInt16LE(at + 10);
      const size = zip.readUInt32LE(at + 20);
      const local = zip.readUInt32LE(at + 42);
      const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
      const data = zip.subarray(start, start + size);
      return (method === 0 ? data : inflateRawSync(data)).toString('utf8');
    }
    at += 46 + nameLength + zip.readUInt16LE(at + 30) + zip.readUInt16LE(at + 32);
  }
  return fail('the .docx file has no text part');
}

// One paragraph of the document is one line of text.
function linesOfDocument(xml) {
  const lines = [];
  for (const paragraph of xml.match(/<w:p[ >][\s\S]*?<\/w:p>|<w:p\/>/g) ?? []) {
    let line = '';
    for (const piece of paragraph.match(/<w:t(?: [^>]*)?>[^<]*<\/w:t>|<w:tab\/>/g) ?? []) {
      if (piece === '<w:tab/>') { line += '\t'; continue; }
      line += piece.replace(/<[^>]*>/g, '')
        .replaceAll('&lt;', '<').replaceAll('&gt;', '>')
        .replaceAll('&quot;', '"').replaceAll('&apos;', "'").replaceAll('&amp;', '&');
    }
    lines.push(line);
  }
  return lines;
}

// A text file may begin with a byte order mark. It is not part of the text.
const withoutMark = (text) => (text.charCodeAt(0) === 0xfeff ? text.slice(1) : text);

const source = process.argv[2];
if (process.argv.length !== 3) {
  fail('give exactly one argument: the path of BOARD_ANALYSIS_2_FILES.docx');
}
if (!existsSync(source)) fail('file not found: ' + source);
if (existsSync(TARGET)) {
  fail('the folder "' + TARGET + '" already exists. This tool never overwrites it');
}

const bytes = readFileSync(source);
const isDocx = bytes.length > 4 && bytes.readUInt32LE(0) === 0x04034b50;
const lines = isDocx
  ? linesOfDocument(documentXml(bytes))
  : withoutMark(bytes.toString('utf8')).split(/\r?\n/);

const files = [];
let expectedFiles = null;
let current = null;
for (const line of lines) {
  if (line.startsWith(BEGIN)) {
    if (current) fail('file ' + current.path + ' has no end line');
    current = { path: line.slice(BEGIN.length), lines: [] };
  } else if (line.startsWith(END)) {
    const match = /^(\S+) lines=(\d+) sha256=([0-9a-f]{64})$/.exec(line.slice(END.length));
    if (!current || !match || match[1] !== current.path) fail('unexpected end line: ' + line);
    const content = current.lines.join('\n') + '\n';
    const checksum = createHash('sha256').update(content, 'utf8').digest('hex');
    if (current.lines.length !== Number(match[2])) {
      fail(current.path + ': ' + current.lines.length + ' lines found, ' + match[2] + ' expected');
    }
    if (checksum !== match[3]) fail(current.path + ': the checksum does not match');
    if (!/^[A-Za-z0-9._\/-]+$/.test(current.path) || current.path.includes('..')
        || current.path.startsWith('/')) {
      fail('unsafe file path: ' + current.path);
    }
    files.push({ path: current.path, content });
    current = null;
  } else if (line.startsWith(TOTAL)) {
    expectedFiles = Number(/^files=(\d+)$/.exec(line.slice(TOTAL.length))?.[1]);
  } else if (current) {
    current.lines.push(line);
  }
}
if (current) fail('file ' + current.path + ' has no end line');
if (!Number.isInteger(expectedFiles)) fail('the total line is missing: the document is incomplete');
if (files.length !== expectedFiles) {
  fail(files.length + ' files found, ' + expectedFiles + ' expected');
}
if (new Set(files.map((file) => file.path)).size !== files.length) fail('a file occurs twice');

for (const file of files) {
  const target = join(TARGET, file.path);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, file.content, 'utf8');
}
for (const file of files) {
  const written = readFileSync(join(TARGET, file.path), 'utf8');
  if (written !== file.content) fail('written file differs from the document: ' + file.path);
}
console.log('BOARD ANALYSIS KIT UNPACKED: ' + files.length + ' files written to ' + TARGET
  + ', every checksum matches');
