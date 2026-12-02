// Copies non-TypeScript runtime assets (GraphQL schema files) next to the compiled service.
import { cpSync, mkdirSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const from = join(root, 'packages/service/src/api/graphql');
const to = join(root, 'packages/service/dist/api/graphql');

mkdirSync(to, { recursive: true });
for (const file of readdirSync(from).filter((name) => name.endsWith('.graphql'))) {
  cpSync(join(from, file), join(to, file));
}
