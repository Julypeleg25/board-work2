import { Catch, Logger, type ArgumentsHost } from '@nestjs/common';
import { BaseExceptionFilter } from '@nestjs/core';
import type { GqlContextType } from '@nestjs/graphql';
import { GraphQLError } from 'graphql';
import { getErrorInfo } from '../../common/logging/error-info.utils';
import { DATABASE_READ_ERROR_REASON, getDatabaseReadErrorReason } from '../../database/database-read.errors';

const logger = new Logger('GraphQLRequest');

@Catch()
export class GraphQLExceptionFilter extends BaseExceptionFilter {
  override catch(exception: unknown, host: ArgumentsHost): unknown {
    if (host.getType<GqlContextType>() !== 'graphql') {
      super.catch(exception, host);

      return undefined;
    }

    const isClientError =
      exception instanceof GraphQLError ||
      getDatabaseReadErrorReason(exception) === DATABASE_READ_ERROR_REASON.READ_CANCELLED;

    if (!isClientError) logger.error({ message: 'GraphQL request failed', error: getErrorInfo(exception) });

    return exception;
  }
}
