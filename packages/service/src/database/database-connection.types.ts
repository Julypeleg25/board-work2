import type { Knex } from 'knex';
import type { Client } from 'pg';

export type DatabaseConnectionCallback<TResult> = (connection: Client) => Promise<TResult>;

export type DatabaseQueryCallback<TResult> = (transaction: Knex.Transaction) => Promise<TResult>;
