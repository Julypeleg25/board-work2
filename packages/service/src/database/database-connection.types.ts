import type { Client } from 'pg';

export type DatabaseConnectionCallback<TResult> = (connection: Client) => Promise<TResult>;
