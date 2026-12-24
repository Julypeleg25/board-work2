// Builds the two Word documents that carry the Board analysis kit where a zip cannot be sent.
//
//   node build-analysis-expected.mjs     first, whenever the Board kit changed
//   node build-analysis.mjs
//
// Reads ../board-analysis-kit, analysis-start.md and unpack.mjs. Writes ../board-analysis-docx/BOARD_ANALYSIS_1_START.docx
// (the task and the unpack tool) and ../board-analysis-docx/BOARD_ANALYSIS_2_FILES.docx (every kit file as text
// with a checksum). The unpack tool is unpack.mjs of the Board kit with the folder and document names replaced.
import { createHash } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { docx, paragraph } from './docx-writer.mjs';

const clean = (text) => (text.charCodeAt(0) === 0xfeff ? text.slice(1) : text).split(String.fromCharCode(13)).join('');
const here = dirname(fileURLToPath(import.meta.url));
const kitFolder = join(here, '..', 'board-analysis-kit');
const outputFolder = join(here, '..', 'board-analysis-docx');
const NOT_SENT = ['out', 'mask-allowed.json'];

const kitFiles = readdirSync(kitFolder, { withFileTypes: true })
  .filter((entry) => !NOT_SENT.includes(entry.name))
  .sort((a, b) => (a.name < b.name ? -1 : 1))
  .map((entry) => {
    if (entry.isDirectory()) throw new Error(`${entry.name}: the analysis kit has no folders`);
    const content = readFileSync(join(kitFolder, entry.name), 'utf8');
    if (content.includes('\r') || content.includes('\t') || !content.endsWith('\n') || content.endsWith('\n\n')) {
      throw new Error(`${entry.name}: must use LF line ends, no tabs, and end with exactly one line end`);
    }
    if (/[^\x20-\x7e\n]/.test(content) || content.includes('#####BOARD-KIT-')) {
      throw new Error(`${entry.name}: holds a character or marker that cannot be carried as text`);
    }
    const lines = content.slice(0, -1).split('\n');
    return { path: entry.name, lines, checksum: createHash('sha256').update(content, 'utf8').digest('hex') };
  });

const filesBody = [
  paragraph('Heading1', 'Board analysis kit: files'),
  paragraph('Normal', 'This document is not for reading and not for copying by hand. It holds every file of the Board analysis kit as text. '
    + 'The tool unpack.mjs from the document BOARD_ANALYSIS_1_START writes the folder board-analysis-kit from it and checks every file against its checksum. '
    + 'Do not edit this document. Follow BOARD_ANALYSIS_1_START.'),
  paragraph('Normal', `Files: ${kitFiles.length}. Lines that begin with ##### are markers for the tool.`),
  paragraph('Code', `#####BOARD-KIT-TOTAL files=${kitFiles.length}`),
];
for (const file of kitFiles) {
  filesBody.push(paragraph('Code', `#####BOARD-KIT-FILE-BEGIN ${file.path}`));
  for (const line of file.lines) filesBody.push(paragraph('Code', line));
  filesBody.push(paragraph('Code', `#####BOARD-KIT-FILE-END ${file.path} lines=${file.lines.length} sha256=${file.checksum}`));
}

// The unpack tool: the reviewed one, with only its names replaced.
const REPLACED = [
  ['// Board kit unpacker. It writes the folder "board-kit" from the document BOARD_KIT_2_FILES.',
   '// Board analysis kit unpacker. It writes the folder "board-analysis-kit" from the document\n// BOARD_ANALYSIS_2_FILES.'],
  ["'board-kit'", "'board-analysis-kit'"],
  ['BOARD_KIT_2_FILES', 'BOARD_ANALYSIS_2_FILES'],
  ['BOARD KIT UNPACKED', 'BOARD ANALYSIS KIT UNPACKED'],
];
let unpackSource = clean(readFileSync(join(here, 'unpack.mjs'), 'utf8'));
for (const [from, to] of REPLACED) {
  if (!unpackSource.includes(from)) throw new Error(`unpack.mjs no longer holds "${from}"`);
  unpackSource = unpackSource.replaceAll(from, to);
}
if (/board-kit\b(?!-)|BOARD_KIT_|BOARD KIT /.test(unpackSource.replaceAll('#####BOARD-KIT-', ''))) throw new Error('unpack.mjs: a Board kit name was not replaced');
if (/[^\x20-\x7e\n]/.test(unpackSource) || !unpackSource.endsWith('\n')) throw new Error('unpack.mjs: plain ASCII with LF line ends only');
const unpackLines = unpackSource.slice(0, -1).split('\n');
if (unpackLines.some((line) => line.length > 100 || line !== line.trimEnd())) throw new Error('unpack.mjs: a line is longer than 100 characters or ends with a space');
const successLine = `BOARD ANALYSIS KIT UNPACKED: ${kitFiles.length} files written to board-analysis-kit, every checksum matches`;

const startBody = [];
let inCode = false;
for (const line of clean(readFileSync(join(here, 'analysis-start.md'), 'utf8')).trimEnd().split('\n')) {
  if (line === '```') { inCode = !inCode; continue; }
  if (inCode && line === '{{UNPACK}}') { for (const codeLine of unpackLines) startBody.push(paragraph('Code', codeLine)); continue; }
  const text = line.replaceAll('{{UNPACK_LINES}}', String(unpackLines.length)).replaceAll('{{SUCCESS_LINE}}', successLine)
    .replaceAll('{{FILE_COUNT}}', String(kitFiles.length))
    .replaceAll('{{FILE_LIST}}', kitFiles.map((file) => '`' + file.path + '`').join(', '));
  if (text.includes('{{')) throw new Error(`analysis-start.md: unknown placeholder in: ${text}`);
  if (/[^\x20-\x7e]/.test(text)) throw new Error(`analysis-start.md: plain ASCII only: ${text}`);
  if (inCode) startBody.push(paragraph('Code', text));
  else if (text === '') continue;
  else if (text.startsWith('# ')) startBody.push(paragraph('Heading1', text.slice(2)));
  else if (text.startsWith('## ')) startBody.push(paragraph('Heading2', text.slice(3)));
  else if (/^ {3}\S/.test(text)) startBody.push(paragraph('SubItem', text.trim()));
  else if (/^(\d+\.|-) /.test(text)) startBody.push(paragraph('Item', text));
  else startBody.push(paragraph('Normal', text));
}
if (inCode) throw new Error('analysis-start.md: a code block is not closed');

rmSync(outputFolder, { recursive: true, force: true });
mkdirSync(outputFolder, { recursive: true });
writeFileSync(join(outputFolder, 'BOARD_ANALYSIS_1_START.docx'), docx(startBody, { landscape: false, codeSize: 16 }));
writeFileSync(join(outputFolder, 'BOARD_ANALYSIS_2_FILES.docx'), docx(filesBody, { landscape: true, codeSize: 12 }));
writeFileSync(join(outputFolder, 'unpack-analysis.mjs'), unpackSource);
console.log(`Wrote 2 documents to ${outputFolder}: ${kitFiles.length} kit files, ${kitFiles.reduce((sum, file) => sum + file.lines.length, 0)} lines, unpack.mjs ${unpackLines.length} lines`);
