import type { BoardCountQuery, BoardQuery } from '@herd/contract';
import { Injectable } from '@nestjs/common';
import type { Knex } from 'knex';
import { buildBoardStatement, buildCountStatement } from './board-query.sql';
import type {
  BoardCountQueryResult,
  BoardRowsQueryResult,
  BoardRowsResult,
  ExpandedPresetSelection,
} from './board-query.types';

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
    } = await transaction.raw<BoardRowsQueryResult>(statement.sql, statement.bindings);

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
    } = await transaction.raw<BoardCountQueryResult>(statement.sql, statement.bindings);

    return boardCount.total;
  }
}
