// Builds the Word document with the questions for the agent in the actual repository.
//
//   node build-questions.mjs
//
// Reads questions.md. Writes ../BOARD_QUESTIONS.docx.
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { docx, paragraph } from './docx-writer.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const source = readFileSync(join(here, 'questions.md'), 'utf8').split(String.fromCharCode(13)).join('');
if (/[^\x20-\x7e\n]/.test(source)) throw new Error('questions.md: plain ASCII with LF line ends only');

const body = [];
let inCode = false;
for (const line of source.trimEnd().split('\n')) {
  if (line === '```') { inCode = !inCode; continue; }
  if (inCode) body.push(paragraph('Code', line));
  else if (line === '') continue;
  else if (line.startsWith('# ')) body.push(paragraph('Heading1', line.slice(2)));
  else if (line.startsWith('## ')) body.push(paragraph('Heading2', line.slice(3)));
  else if (/^ {3}\S/.test(line)) body.push(paragraph('SubItem', line.trim()));
  else if (/^(\d+\.|-) /.test(line)) body.push(paragraph('Item', line));
  else body.push(paragraph('Normal', line));
}
if (inCode) throw new Error('questions.md: a code block is not closed');

const output = join(here, '..', 'BOARD_QUESTIONS.docx');
writeFileSync(output, docx(body, { landscape: false, codeSize: 18 }));
console.log(`Wrote ${output}: ${body.length} paragraphs`);
