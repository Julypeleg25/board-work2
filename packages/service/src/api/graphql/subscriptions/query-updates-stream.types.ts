import type { SharedQueryResultListener } from '../../../board/shared-queries/shared-query.types';

export type QuerySubscriber<TQueryResult> = (listener: SharedQueryResultListener<TQueryResult>) => () => void;
