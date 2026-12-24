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
    const boardStatement = buildBoardStatement(query, expandedPresetSelection);
    const { rows } = await transaction.raw<BoardRowsQueryResult>(boardStatement.sql, boardStatement.bindings);

    return rows[0];
  }

  async fetchBoardCount(
    query: BoardCountQuery,
    transaction: Knex.Transaction,
    expandedPresetSelection: ExpandedPresetSelection,
  ): Promise<number> {
    const countStatement = buildCountStatement(query, expandedPresetSelection);
    const { rows } = await transaction.raw<BoardCountQueryResult>(
      countStatement.sql,
      countStatement.bindings,
    );

    return rows[0].total;
  }
}
