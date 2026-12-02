import ts from 'typescript';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// Inventory only: an assertion is not automatically unsafe, and an inline callback type need not be extracted.
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const findings = [];
const counts = { files: 0, inlineObjectTypes: 0, assertions: 0, nonNullAssertions: 0 };
const visitDirectory = (directory) => {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) {
      visitDirectory(path);
      continue;
    }
    if (!entry.name.endsWith('.ts')) continue;
    counts.files++;
    const source = ts.createSourceFile(path, readFileSync(path, 'utf8'), ts.ScriptTarget.Latest, true);
    const visit = (node) => {
      const kind = ts.isTypeLiteralNode(node)
        ? 'inlineObjectTypes'
        : ts.isAsExpression(node) || ts.isTypeAssertionExpression(node)
          ? 'assertions'
          : ts.isNonNullExpression(node)
            ? 'nonNullAssertions'
            : undefined;
      if (kind) {
        counts[kind]++;
        findings.push({
          file: relative(root, path).replaceAll('\\', '/'),
          line: source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1,
          kind,
          text: node.getText(source).replace(/\s+/g, ' ').slice(0, 180),
        });
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
  }
};
for (const name of ['contract', 'service', 'client', 'web'])
  visitDirectory(join(root, 'packages', name, 'src'));
const report = { scope: 'contract/service/client/web source; candidate inventory only', counts, findings };
if (process.argv[2]) writeFileSync(resolve(process.argv[2]), JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify({ scope: report.scope, counts }, null, 2));
