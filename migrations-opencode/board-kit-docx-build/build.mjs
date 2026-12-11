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
import { docx, paragraph } from './docx-writer.mjs';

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
