import ts from 'typescript';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// Reproducible coverage ledger, never a semantic/independent PASS generator.
const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
if (!process.argv[2]) throw new Error('Supply an output directory');
const output = resolve(process.argv[2]);
mkdirSync(output, { recursive: true });
const git = (...args) => execFileSync('git', args, { cwd: repo, encoding: 'utf8' });
const semanticPath = join(repo, 'docs/code-quality-review/semantic-review.json');
const semanticNotes = existsSync(semanticPath) ? JSON.parse(readFileSync(semanticPath, 'utf8')).files : {};
const functionNotesPath = join(repo, 'docs/code-quality-review/function-review.json');
const functionNotes = existsSync(functionNotesPath)
  ? JSON.parse(readFileSync(functionNotesPath, 'utf8')).functions
  : {};
const files = [...new Set(git('ls-files', '--cached', '--others', '--exclude-standard', '-z').split('\0'))]
  .filter(
    (path) =>
      path &&
      existsSync(join(repo, path)) &&
      !path.startsWith('docs/board-refactor/evidence/') &&
      !path.startsWith('docs/code-quality-review/evidence/'),
  )
  .sort();
const fileRows = [];
const functions = [];
const declarations = [];
const boundaries = [];
const sqlDefinitions = [];
const numericLiterals = [];
const comparisonOperators = new Set([
  ts.SyntaxKind.EqualsEqualsToken,
  ts.SyntaxKind.ExclamationEqualsToken,
  ts.SyntaxKind.EqualsEqualsEqualsToken,
  ts.SyntaxKind.ExclamationEqualsEqualsToken,
  ts.SyntaxKind.LessThanToken,
  ts.SyntaxKind.LessThanEqualsToken,
  ts.SyntaxKind.GreaterThanToken,
  ts.SyntaxKind.GreaterThanEqualsToken,
  ts.SyntaxKind.AmpersandAmpersandToken,
  ts.SyntaxKind.BarBarToken,
  ts.SyntaxKind.QuestionQuestionToken,
]);

const conditionalExpressions = [];
const functionStyles = [];
const conditionNotesPath = join(repo, 'docs/code-quality-review/condition-review.json');
const conditionNotes = existsSync(conditionNotesPath)
  ? JSON.parse(readFileSync(conditionNotesPath, 'utf8')).conditions
  : {};
let activeFiles = 0,
  testFiles = 0,
  parseErrors = 0;
for (const path of files) {
  const content = readFileSync(join(repo, path));
  const hash = createHash('sha256').update(content).digest('hex');
  const recorded = semanticNotes[path];
  const reviewed = recorded?.sourceSha256 === hash ? recorded : undefined;
  const review = {
    reviewStatus: reviewed?.status ?? 'PENDING',
    responsibility: reviewed?.responsibility ?? 'Not yet established by source inspection',
    inputsOutputs: reviewed?.inputsOutputs ?? '',
    dependencies: reviewed?.dependencies ?? '',
    sideEffectsAndFailures: reviewed?.sideEffectsAndFailures ?? '',
    reviewEvidence: reviewed
      ? 'docs/code-quality-review/semantic-review.json; matching source SHA256'
      : recorded
        ? 'Prior source inspection is stale after edits; re-review required'
        : 'Source review pending',
  };
  const testCode =
    /^herd-board\/packages\/(contract|service|client)\/test\/.*\.ts$/.test(path) ||
    /^herd-board\/packages\/web\/src\/.*\.spec\.ts$/.test(path);
  const active = !testCode && /^herd-board\/packages\/(contract|service|client|web)\/src\/.*\.ts$/.test(path);
  const supportingCode =
    /^herd-board\/(tools|scripts|loadtest)\/.*\.(mjs|cjs|js|sh)$/.test(path) ||
    /^herd-board\/[^/]+\.(ts|mjs|js)$/.test(path);
  const databaseSql = /^db\/(board|init|checks)\/.*\.sql$/.test(path);
  const repositoryCode = /^(apps|libs|seed|replicator|tools)\/.*\.(ts|mjs|cjs|js)$/.test(path);
  const configuration =
    /^herd-board\/(?:package\.json|tsconfig[^/]*\.json|packages\/[^/]+\/(?:package\.json|tsconfig[^/]*\.json|angular\.json|proxy\.conf\.json)|loadtest\/k6\/package\.json)$/.test(
      path,
    ) ||
    /^herd-board\/loadtest\/deploy\/.*\.(ya?ml|conf)$/.test(path) ||
    path === 'herd-board/loadtest/deploy/Dockerfile';
  const angularWeb = path.startsWith('herd-board/packages/web/');
  fileRows.push({
    path,
    bytes: content.length,
    sha256: hash,
    ...review,
    scope: testCode
      ? 'verification-test'
      : active
        ? angularWeb
          ? 'active-angular-ui'
          : 'active-library-service-contract'
        : databaseSql
          ? 'active-database'
          : supportingCode || repositoryCode
            ? 'supporting-code'
            : path.startsWith('herd-board/packages/web/src/')
              ? 'active-ui-template-or-style'
              : configuration
                ? 'active-configuration'
                : 'context-only',
  });
  const fileRow = fileRows.at(-1);
  if (fileRow.scope === 'context-only' && fileRow.reviewStatus === 'PENDING') {
    fileRow.reviewStatus = 'CONTEXT_ONLY';
    fileRow.responsibility =
      'Historical documents, evidence or unrelated legacy files; outside current implementation scope';
    fileRow.reviewEvidence = 'Scope classification only; no semantic clearance claimed';
  }
  if (databaseSql) {
    const sql = content.toString('utf8');
    const patterns = [
      ['routine', /CREATE\s+(?:OR\s+REPLACE\s+)?(?:FUNCTION|PROCEDURE)\s+([^\s(]+)/gi],
      ['trigger', /CREATE\s+(?:OR\s+REPLACE\s+)?(?:CONSTRAINT\s+)?TRIGGER\s+([^\s(]+)/gi],
      ['table', /CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?([^\s(]+)/gi],
      ['index', /CREATE\s+(?:UNIQUE\s+)?INDEX\s+(?:CONCURRENTLY\s+)?(?:IF\s+NOT\s+EXISTS\s+)?([^\s(]+)/gi],
      ['view', /CREATE\s+(?:OR\s+REPLACE\s+)?VIEW\s+([^\s(]+)/gi],
      ['anonymous-block', /\bDO\s+(\$\w*\$)/gi],
      [
        'cte-candidate',
        /(?:WITH\s+(?:RECURSIVE\s+)?|,)\s*(\w+)\s+AS\s+(?:MATERIALIZED\s+|NOT\s+MATERIALIZED\s+)?\(/gi,
      ],
    ];
    for (const [kind, pattern] of patterns)
      for (const match of sql.matchAll(pattern))
        sqlDefinitions.push({
          path,
          kind,
          name: match[1],
          line: sql.slice(0, match.index).split('\n').length,
          sourceSha256: hash,
          ...review,
          note: 'Lexical inventory candidate; verify inside full SQL review',
        });
  }
  if (path.endsWith('.sh') && supportingCode) {
    const shell = content.toString('utf8');
    for (const match of shell.matchAll(/^([A-Za-z_][A-Za-z0-9_]*)\s*\(\)\s*\{/gm)) {
      const start = shell.slice(0, match.index).split('\n').length;
      functions.push({
        path,
        name: match[1],
        kind: 'ShellFunction',
        start,
        end: '',
        sourceSha256: hash,
        bodySha256: '',
        parameters: 'Shell positional arguments',
        declaredReturn: 'Shell exit status',
        disposition: review.reviewStatus,
        responsibility: review.responsibility,
        inputsOutputs: review.inputsOutputs,
        dependencies: review.dependencies,
        sideEffectsAndFailures: review.sideEffectsAndFailures,
        manualLineByLineSignoff: reviewed ? 'LOCAL_FILE_SOURCE_REVIEW' : 'NOT_ESTABLISHED',
        reason: 'Lexical shell function declaration; full script owns command effects and failure behavior',
      });
    }
    continue;
  }
  if (!active && !supportingCode && !repositoryCode && !testCode && !configuration) continue;
  if (configuration && !path.endsWith('.json')) continue;
  if (active) activeFiles++;
  if (testCode) testFiles++;
  const source = ts.createSourceFile(
    path,
    content.toString('utf8'),
    ts.ScriptTarget.Latest,
    true,
    configuration ? ts.ScriptKind.JSON : undefined,
  );
  parseErrors += source.parseDiagnostics.length;
  const visit = (node) => {
    const line = source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;
    const isConditional =
      ts.isIfStatement(node) ||
      ts.isConditionalExpression(node) ||
      ts.isWhileStatement(node) ||
      ts.isDoStatement(node) ||
      (ts.isForStatement(node) && node.condition !== undefined) ||
      (ts.isBinaryExpression(node) && comparisonOperators.has(node.operatorToken.kind)) ||
      (ts.isPrefixUnaryExpression(node) && node.operator === ts.SyntaxKind.ExclamationToken) ||
      (ts.isCallExpression(node) && node.expression.getText(source) === 'Boolean') ||
      (node.flags & ts.NodeFlags.OptionalChain) !== 0;
    if (isConditional) {
      const expression =
        ts.isIfStatement(node) || ts.isWhileStatement(node) || ts.isDoStatement(node)
          ? node.expression
          : ts.isConditionalExpression(node) || ts.isForStatement(node)
            ? node.condition
            : node;
      const expressionHash = createHash('sha256').update(expression.getText(source)).digest('hex');
      const reviewKey = `${path}:${node.getStart(source)}:${node.end}`;
      const note = conditionNotes[reviewKey] ?? conditionNotes[`${path}:${node.getStart(source)}`];
      const reviewed =
        note?.status === 'REVIEWED' && note.sourceSha256 === hash && note.expressionSha256 === expressionHash;
      conditionalExpressions.push({
        reviewKey,
        path,
        line,
        kind: ts.SyntaxKind[node.kind],
        expression: expression.getText(source).replace(/\s+/g, ' '),
        sourceSha256: hash,
        expressionSha256: expressionHash,
        disposition: reviewed ? 'REVIEWED' : 'PENDING',
        semanticRequirement: reviewed ? note.semanticRequirement : 'Manual contract review required',
        boundaryVerification: reviewed ? note.boundaryVerification : 'Not established',
      });
    }
    if (ts.isFunctionDeclaration(node) && node.body) {
      functionStyles.push({
        path,
        line,
        name: node.name?.getText(source) ?? '<anonymous>',
        sourceSha256: hash,
        disposition: 'PENDING',
        exceptionReason:
          'Inspect hoisting, recursion, overloads, exports and callback binding before converting.',
      });
    }
    if (ts.isNumericLiteral(node))
      numericLiterals.push({
        path,
        line,
        value: node.getText(source),
        context: node.parent.getText(source).replace(/\s+/g, ' ').slice(0, 180),
        sourceSha256: hash,
        reviewStatus: review.reviewStatus,
        reviewEvidence: review.reviewEvidence,
      });
    if (ts.isStringLiteralLike(node) || ts.isTemplateExpression(node)) {
      const sql = node.getText(source).slice(1, -1);
      if (/^\s*(?:WITH|SELECT|INSERT|UPDATE|DELETE|CALL|CREATE|ALTER|SET|RESET)\b/i.test(sql)) {
        sqlDefinitions.push({
          path,
          kind: 'embedded-statement-candidate',
          name: sql.trim().slice(0, 100),
          line,
          sourceSha256: hash,
          ...review,
          note: 'Static SQL literal/template; interpolation and assembly remain owned by the enclosing function',
        });
        for (const match of sql.matchAll(
          /(?:WITH\s+(?:RECURSIVE\s+)?|,)\s*(\w+)\s+AS\s+(?:MATERIALIZED\s+|NOT\s+MATERIALIZED\s+)?\(/gi,
        ))
          sqlDefinitions.push({
            path,
            kind: 'embedded-cte-candidate',
            name: match[1],
            line: line + sql.slice(0, match.index).split('\n').length - 1,
            sourceSha256: hash,
            ...review,
            note: 'Lexical CTE inside TS SQL; dynamic generated names are reviewed with their enclosing builder',
          });
      }
    }
    if (
      ts.isInterfaceDeclaration(node) ||
      ts.isTypeAliasDeclaration(node) ||
      ts.isEnumDeclaration(node) ||
      ts.isVariableDeclaration(node) ||
      ts.isPropertyDeclaration(node) ||
      ts.isPropertySignature(node) ||
      ts.isPropertyAssignment(node) ||
      ts.isShorthandPropertyAssignment(node) ||
      ts.isEnumMember(node) ||
      ts.isParameter(node)
    )
      declarations.push({
        path,
        name: node.name.getText(source),
        kind: ts.SyntaxKind[node.kind],
        line,
        sourceSha256: hash,
        reviewStatus: review.reviewStatus,
        reviewEvidence: review.reviewEvidence,
        initializer: node.initializer?.getText(source).replace(/\s+/g, ' ').slice(0, 200) ?? '',
      });
    if (
      ts.isCatchClause(node) ||
      ts.isThrowStatement(node) ||
      (ts.isCallExpression(node) &&
        /(?:log|warn|error|debug|info|retry|setTimeout|setInterval|catch|raw|query)$/i.test(
          node.expression.getText(source),
        ))
    )
      boundaries.push({
        path,
        kind: ts.SyntaxKind[node.kind],
        line,
        expression: ts.isCallExpression(node) ? node.expression.getText(source) : ts.SyntaxKind[node.kind],
        sourceSha256: hash,
        ...review,
      });
    if (ts.isFunctionLike(node) && node.body) {
      const start = source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;
      const end = source.getLineAndCharacterOfPosition(node.end).line + 1;
      const parentName =
        ts.isVariableDeclaration(node.parent) || ts.isPropertyAssignment(node.parent)
          ? node.parent.name.getText(source)
          : undefined;
      const name =
        node.name?.getText(source) ??
        parentName ??
        (ts.isConstructorDeclaration(node) ? 'constructor' : `<callback@${start}>`);
      functions.push({
        path,
        name,
        kind: ts.SyntaxKind[node.kind],
        start,
        column: source.getLineAndCharacterOfPosition(node.getStart(source)).character + 1,
        end,
        sourceSha256: hash,
        bodySha256: createHash('sha256').update(node.getText(source)).digest('hex'),
        parameters: node.parameters.map((parameter) => parameter.getText(source)).join('; '),
        declaredReturn: node.type?.getText(source) ?? 'Inferred; inspect source',
        disposition: review.reviewStatus,
        responsibility: review.responsibility,
        inputsOutputs: review.inputsOutputs,
        dependencies: review.dependencies,
        sideEffectsAndFailures: review.sideEffectsAndFailures,
        manualLineByLineSignoff: reviewed ? 'LOCAL_FILE_SOURCE_REVIEW' : 'NOT_ESTABLISHED',
        reason: reviewed
          ? review.reviewEvidence
          : angularWeb
            ? 'UI edits authorized; independent function review and browser acceptance outstanding'
            : 'Independent function-level semantic/performance signoff outstanding; do not infer PASS from AST/build/tests',
      });
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
}
const csv = (rows) => {
  if (!rows.length) return '';
  const keys = Object.keys(rows[0]);
  const quote = (value) => `"${String(value).replaceAll('"', '""')}"`;
  return (
    [keys.map(quote).join(','), ...rows.map((row) => keys.map((key) => quote(row[key])).join(','))].join(
      '\n',
    ) + '\n'
  );
};
writeFileSync(join(output, 'files.csv'), csv(fileRows));
const functionRows = functions.map((implementation) => {
  const key = implementation.path + ':' + implementation.start + ':' + (implementation.column ?? 1);
  const note = functionNotes[key] ?? functionNotes[implementation.path + ':' + implementation.start];
  const review =
    note?.status === 'REVIEWED' &&
    note.bodySha256 === implementation.bodySha256 &&
    note.sourceSha256 === implementation.sourceSha256
      ? note
      : undefined;
  return {
    ...implementation,
    fileContext: implementation.responsibility,
    disposition: review ? 'REVIEWED' : 'PENDING',
    responsibility: review?.responsibility ?? 'Source review pending',
    inputsOutputs: review?.inputsOutputs ?? '',
    dependencies: review?.dependencies ?? '',
    sideEffectsAndFailures: review?.errorHandling ?? '',
    namingQuality: review?.namingQuality ?? 'Not reviewed',
    typeSafety: review?.typeSafety ?? 'Not reviewed',
    inlineTypeIssues: review?.inlineTypeIssues ?? 'Not reviewed',
    numericDomainCodes: review?.numericDomainCodes ?? 'Not reviewed',
    magicValues: review?.magicValues ?? 'Not reviewed',
    complexity: review?.complexity ?? 'Not reviewed',
    errorHandling: review?.errorHandling ?? 'Not reviewed',
    logging: review?.logging ?? 'Not reviewed',
    performance: review?.performance ?? 'Not reviewed',
    sqlOwnership: review?.sqlOwnership ?? 'Not reviewed',
    requiredChanges: review?.requiredChanges ?? 'Complete source review',
    tests: review?.tests ?? '',
    manualLineByLineSignoff: review ? 'FUNCTION_SOURCE_REVIEW' : 'NOT_ESTABLISHED',
    reason: review
      ? 'Explicit function note with matching file and function hashes'
      : 'Inventory and prior file-level notes do not establish function review',
  };
});
writeFileSync(join(output, 'functions.csv'), csv(functionRows));
writeFileSync(join(output, 'declarations.csv'), csv(declarations));
writeFileSync(join(output, 'boundaries.csv'), csv(boundaries));
writeFileSync(join(output, 'sql-definitions.csv'), csv(sqlDefinitions));
writeFileSync(join(output, 'numeric-literals.csv'), csv(numericLiterals));
if (new Set(conditionalExpressions.map((row) => row.reviewKey)).size !== conditionalExpressions.length)
  throw new Error('Conditional-expression review keys must identify distinct source nodes');
writeFileSync(join(output, 'conditional-expression-register.csv'), csv(conditionalExpressions));
writeFileSync(join(output, 'function-style-exception-register.csv'), csv(functionStyles));
const summary = {
  baselineHead: git('rev-parse', 'HEAD').trim(),
  candidateDirty: git('status', '--porcelain').trim().length > 0,
  enumeratedFiles: fileRows.length,
  activeTypeScriptFiles: activeFiles,
  testTypeScriptFiles: testFiles,
  functionBodies: functions.length,
  declarations: declarations.length,
  failureLoggingTimerDatabaseCandidates: boundaries.length,
  sqlDefinitionCandidates: sqlDefinitions.length,
  numericLiteralCandidates: numericLiterals.length,
  conditionalExpressionCandidates: conditionalExpressions.length,
  reviewedConditionalExpressions: conditionalExpressions.filter((row) => row.disposition === 'REVIEWED')
    .length,
  traditionalFunctionDeclarations: functionStyles.length,
  syntaxDiagnostics: parseErrors,
  independentlyCleared: 0,
  reviewedFunctionBodies: functionRows.filter((row) => row.disposition === 'REVIEWED').length,
  pendingFunctionBodies: functionRows.filter((row) => row.disposition === 'PENDING').length,
  locallyInspectedFiles: fileRows.filter((row) => row.reviewStatus.startsWith('INSPECTED')).length,
  functionBodiesInInspectedFiles: functions.filter((row) => row.disposition.startsWith('INSPECTED')).length,
  statement:
    'Coverage inventory only. PENDING means unreviewed, not externally blocked. AST and lexical candidates never establish semantic review or independent clearance.',
};
writeFileSync(join(output, 'inventory.json'), JSON.stringify(summary, null, 2) + '\n');
console.log(JSON.stringify(summary, null, 2));
