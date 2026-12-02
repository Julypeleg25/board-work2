import type { FastifyReply, FastifyRequest } from 'fastify';
import type { GraphQLContext } from './graphql-context.types';

/** Cancels pending queries if the HTTP connection closes before the response completes. */
export const createHttpGraphQLContext = (request: FastifyRequest, reply: FastifyReply): GraphQLContext => {
  const abortController = new AbortController();
  // `reply.raw` is the Node response under Fastify's reply.
  const httpResponse = reply.raw;

  if (httpResponse.destroyed || request.raw.socket.destroyed) {
    abortController.abort();
  } else {
    httpResponse.once('close', () => {
      if (!httpResponse.writableFinished) {
        abortController.abort();
      }
    });
  }

  return {
    queryAbortSignal: abortController.signal,
  };
};
