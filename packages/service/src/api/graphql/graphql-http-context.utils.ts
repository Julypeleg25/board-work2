import type { FastifyReply, FastifyRequest } from 'fastify';
import type { GraphQLContext } from './graphql-context.types';

export const createHttpGraphQLContext = (request: FastifyRequest, reply: FastifyReply): GraphQLContext => {
  const queryAbortController = new AbortController();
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
