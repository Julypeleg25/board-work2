import { GraphQLError } from 'graphql';
import type { ZodType } from 'zod';

/** Validates an external GraphQL value and returns the schema's (possibly transformed) output. */
export const parseGraphQLInput = <Output>(schema: ZodType<Output>, input: unknown): Output => {
  const validationResult = schema.safeParse(input);

  if (!validationResult.success) {
    throw new GraphQLError(
      validationResult.error.issues
        .map(({ path, message }) => (path.length ? `${path.join('.')}: ${message}` : message))
        .join('; '),
      {
        extensions: { code: 'BAD_USER_INPUT' },
        originalError: validationResult.error,
      },
    );
  }

  return validationResult.data;
};
