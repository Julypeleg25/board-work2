import { GraphQLError } from 'graphql';
import type { ZodType } from 'zod';

export const parseGraphQLInput = <TOutput>(schema: ZodType<TOutput>, input: unknown): TOutput => {
  const parseResult = schema.safeParse(input);

  if (!parseResult.success) {
    throw new GraphQLError(
      parseResult.error.issues
        .map(({ path, message }) => (path.length ? `${path.join('.')}: ${message}` : message))
        .join('; '),
      {
        extensions: { code: 'BAD_USER_INPUT' },
        originalError: parseResult.error,
      },
    );
  }

  return parseResult.data;
};
