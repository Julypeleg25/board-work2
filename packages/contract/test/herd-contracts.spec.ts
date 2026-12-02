import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { buildSchema, GraphQLEnumType, parse, validate } from 'graphql';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { HerdEnvironment, HerdMode } from '../src/board-options.constants';
import { eagleBankInputSchema, selectionQuerySchema } from '../src/validation/board-query.schemas';

const schema = buildSchema(readFileSync(resolve('packages/service/src/api/graphql/schema.graphql'), 'utf8'));

describe('Herd request contracts', () => {
  it('keeps GraphQL and runtime context values aligned', () => {
    const environments = [...Object.values(HerdEnvironment), ...Object.values(HerdMode)];
    const values = (name: string) =>
      (schema.getType(name) as GraphQLEnumType).getValues().map(({ name }) => name);
    expect(values('HerdEnvironment').sort()).toEqual([...environments].sort());
    expect(values('HerdMode').sort()).toEqual(Object.values(HerdMode).sort());
    for (const herdEnvironment of environments) {
      expect(selectionQuerySchema.parse({ herdEnvironment, selection: {} }).herdEnvironment).toBe(
        herdEnvironment,
      );
    }
  });

  it('retains all six finder families while keeping context out of selection predicates', () => {
    const selection = {
      foxIds: ['fox-1'],
      owlIds: ['owl-1'],
      boarIds: ['boar-1'],
      presetIds: ['preset-1'],
      hawkIds: ['hawk-1'],
      wolfIds: ['wolf-1'],
    };
    expect(
      eagleBankInputSchema.parse({ ...selection, herdMode: HerdMode.ACTIVE, elephantIds: ['order-1'] }),
    ).toEqual(selection);
    expect(eagleBankInputSchema.parse({ herdMode: HerdMode.ACTIVE, elephantIds: ['order-1'] })).toEqual({});
  });

  it.each(['packages/client/src/transport/herd-api.ts', 'loadtest/k6/lib/herd-documents.js'])(
    'validates shipped operations in %s against the service schema',
    (file) => {
      const source = ts.createSourceFile(
        file,
        readFileSync(resolve(file), 'utf8'),
        ts.ScriptTarget.Latest,
        true,
      );
      let operations = 0;
      const inspect = (node: ts.Node): void => {
        if (
          ts.isNoSubstitutionTemplateLiteral(node) &&
          /^\s*(query|mutation|subscription)\b/.test(node.text)
        ) {
          expect(validate(schema, parse(node.text)).map(({ message }) => message)).toEqual([]);
          operations += 1;
        }
        ts.forEachChild(node, inspect);
      };
      inspect(source);
      expect(operations).toBeGreaterThan(0);
    },
  );
});
