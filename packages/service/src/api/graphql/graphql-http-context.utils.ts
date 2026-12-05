import type { FastifyReply, FastifyRequest } from 'fastify';
import type { GraphQLContext } from './graphql-context.types';

/** Cancels pending queries if the HTTP connection closes before the response completes. */
export const createHttpGraphQLContext = (request: FastifyRequest, reply: FastifyReply): GraphQLContext => {
  const queryAbortController = new AbortController();
  // `reply.raw` is the Node response under Fastify's reply.
  const httpResponse = reply.raw;

  if (httpResponse.destroyed || request.raw.socket.destroyed) {
    queryAbortController.abort();
  } else {
    httpResponse.once('close', () => {
      if (!httpResponse.writableFinished) {
        queryAbortController.abort();
      }
    });
  }

  return {
    queryCancellationSignal: queryAbortController.signal,
  };
};
