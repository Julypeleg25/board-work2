import type { BoardCountQuery, BoardQuery } from '@herd/contract';
import { Injectable } from '@nestjs/common';
import type { Knex } from 'knex';
import { buildBoardStatement, buildCountStatement } from './board-query.sql';
import type { BoardCountRow, BoardRowsResult, ExpandedPresetSelection } from './board-query.types';
import type { SingleQueryRow } from '../../database/sql.types';

@Injectable()
export class BoardQueryRepository {
  async fetchBoardRows(
    query: BoardQuery,
    transaction: Knex.Transaction,
    expandedPresetSelection: ExpandedPresetSelection,
  ): Promise<BoardRowsResult> {
    const statement = buildBoardStatement(query, expandedPresetSelection);
    const {
      rows: [boardRows],
    } = await transaction.raw<SingleQueryRow<BoardRowsResult>>(statement.sql, statement.bindings);

    return boardRows;
  }

  async fetchBoardCount(
    query: BoardCountQuery,
    transaction: Knex.Transaction,
    expandedPresetSelection: ExpandedPresetSelection,
  ): Promise<number> {
    const statement = buildCountStatement(query, expandedPresetSelection);
    const {
      rows: [boardCount],
    } = await transaction.raw<SingleQueryRow<BoardCountRow>>(statement.sql, statement.bindings);

    return boardCount.total;
  }
}
