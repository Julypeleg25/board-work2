// Replaces real names with herd names, and checks that the answer file holds no real name.
//
//   node mask.mjs --self-test
//   node mask.mjs <names.json> mask <file>           prints the text of <file> with every real name replaced
//   node mask.mjs <names.json> check <answer file>   fails when a real name is left, or a question has no answer
//
// It knows only the names of the names file. A real word that is not in the names file (a business word in a
// comment, a file name, a role, a host) is yours to replace: this tool cannot see it.
//
// "check" also reads mask-allowed.json of this folder when it exists: a JSON list of words that are
// real names and also ordinary words (for example "status"). Add a word only after the owner said yes to it.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { kitFolder, leaks, mask, readNamesFile, realNames, selfTestModel, stop } from './lib.mjs';

const STATUSES = ['ANSWERED', 'NOT FOUND', 'NEEDS OWNER'];
const questionIds = () => readFileSync(join(kitFolder, 'ANALYSIS.md'), 'utf8').split('\r').join('').split('\n')
  .map((line) => /^([A-Z]\d+)\. /.exec(line)?.[1]).filter(Boolean);

// The sections of the answer file and what is wrong with them.
function checkAnswers(text, ids) {
  const problems = [];
  const counts = Object.fromEntries(STATUSES.map((status) => [status, 0]));
  const sections = new Map();
  let current = null;
  for (const line of text.split('\n')) {
    const heading = /^## (\S+)\s*$/.exec(line);
    if (heading) {
      current = heading[1];
      if (sections.has(current)) problems.push(`section ${current} occurs twice`);
      sections.set(current, []);
    } else if (current) sections.get(current).push(line);
  }
  for (const id of ids) {
    if (!sections.has(id)) { problems.push(`question ${id} has no section`); continue; }
    const lines = sections.get(id);
    const status = lines.map((line) => /^Status:\s*(.*?)\s*$/.exec(line)?.[1]).find((value) => value !== undefined);
    if (!STATUSES.includes(status)) problems.push(`question ${id}: Status must be one of ${STATUSES.join(', ')}`);
    else counts[status] += 1;
    for (const part of ['Answer:', 'Evidence:', 'Notes:']) {
      const at = lines.findIndex((line) => line.startsWith(part));
      if (at < 0) { problems.push(`question ${id}: the part "${part}" is missing`); continue; }
      const next = lines.findIndex((line, index) => index > at && /^(Status|Answer|Evidence|Notes):/.test(line));
      const body = [lines[at].slice(part.length), ...lines.slice(at + 1, next < 0 ? lines.length : next)].join('').trim();
      if (body === '') problems.push(`question ${id}: the part "${part}" is empty (write "none" when there is nothing)`);
    }
  }
  if (!/^Checked: no real names/m.test(text)) problems.push('the line "Checked: no real names" is missing');
  return { problems, counts };
}

const [, , namesFile, action, file] = process.argv;

if (namesFile === '--self-test') {
  const real = realNames(selfTestModel());
  const sample = 'SELECT "QzeagleelephantIds" FROM "qzSchema"."QzeagleTable"; -- board.qzbird_row, board_QzeagleTable_Qzeagleid';
  const masked = mask(sample, real);
  const problems = [];
  if (masked !== 'SELECT "<eagle.elephantIds>" FROM "<SCHEMA>"."<eagle>"; -- board.eagle_row, board_QzeagleTable_Qzeagleid') {
    problems.push('masking gave: ' + masked);
  }
  if (leaks(masked, real).length !== 2) problems.push('a real name inside a longer word was not reported');
  if (leaks('SELECT 1 FROM "<eagle>"', real).length !== 0) problems.push('a clean line was reported');
  const ids = questionIds();
  const good = ids.map((id) => `## ${id}\n\nStatus: ANSWERED\nAnswer: yes\nEvidence: query\nNotes: none\n`).join('\n') + '\nChecked: no real names.\n';
  if (checkAnswers(good, ids).problems.length) problems.push('a complete answer file was refused');
  if (checkAnswers(good.replace('Status: ANSWERED', 'Status: maybe'), ids).problems.length !== 1) problems.push('a wrong status was accepted');
  if (ids.length < 50) problems.push('ANALYSIS.md holds fewer questions than expected');
  if (problems.length) { console.error('SELF-TEST FAILED\n  - ' + problems.join('\n  - ')); process.exit(1); }
  console.log(`SELF-TEST PASSED: ${real.names.length} real names, ${ids.length} questions`);
  process.exit(0);
}

if (!namesFile || !['mask', 'check'].includes(action) || !file) stop('usage: node mask.mjs <names.json> mask|check <file>');
if (!existsSync(file)) stop('file not found: ' + file);
const real = realNames(readNamesFile(namesFile));
const text = readFileSync(file, 'utf8').split('\r').join('');

if (action === 'mask') {
  const masked = mask(text, real);
  process.stdout.write(masked);
  const left = leaks(masked, real);
  if (left.length) {
    console.error(`\nNOT CLEAN: ${left.length} places still hold a real name inside a longer word. Replace each by hand:`);
    for (const place of left) console.error(`  line ${place.line}: ${place.name}`);
    process.exit(1);
  }
  process.exit(0);
}

const allowedFile = join(kitFolder, 'mask-allowed.json');
const allowed = new Set(existsSync(allowedFile) ? JSON.parse(readFileSync(allowedFile, 'utf8')).map((word) => String(word).toLowerCase()) : []);
const left = leaks(text, real, allowed);
const { problems, counts } = checkAnswers(text, questionIds());
if (left.length || problems.length) {
  console.error('CHECK FAILED');
  for (const place of left) console.error(`  line ${place.line}: the real name "${place.name}" is in the file`);
  for (const problem of problems) console.error('  ' + problem);
  console.error('The real names above are shown on this screen only. Never copy this output into the answer file.');
  process.exit(1);
}
console.log(`CHECK PASSED: no real name of the names file, ${allowed.size} allowed words. `
  + STATUSES.map((status) => `${status}: ${counts[status]}`).join(', '));
