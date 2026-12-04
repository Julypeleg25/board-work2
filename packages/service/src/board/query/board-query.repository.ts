import type { BoardCountQuery, BoardQuery } from '@herd/contract';
import type { Knex } from 'knex';
import { buildBoardMembersStatement, buildBoardStatement, buildCountStatement } from './board-query.sql';
import type {
  BoardCountQueryResult,
  BoardMemberRow,
  BoardMembersQueryResult,
  BoardRowsQueryResult,
  BoardRowsResult,
  ExpandedPresetSelection,
} from './board-query.types';

/**
 * Runs the board and count statements over the flat read model inside the caller's read transaction, the same
 * database transaction in which presets were expanded.
 */
export class BoardQueryRepository {
  /**
   * The exact total and the displayed rows as the database returns them, so the tree is built from them after the
   * connection is released. The statement's outer SELECT has no FROM: it always returns exactly one row.
   */
  async fetchBoardRows(
    query: BoardQuery,
    transaction: Knex.Transaction,
    expandedPresetSelection: ExpandedPresetSelection,
  ): Promise<BoardRowsResult> {
    const boardStatement = buildBoardStatement(query, expandedPresetSelection);
    const { rows } = await transaction.raw<BoardRowsQueryResult>(boardStatement.sql, boardStatement.bindings);

    return rows[0];
  }

  /** Every member of the board, or with `eagleIds` only those of them that are members now. */
  async fetchBoardMembers(
    query: BoardQuery,
    transaction: Knex.Transaction,
    expandedPresetSelection: ExpandedPresetSelection,
    eagleIds?: readonly string[],
  ): Promise<BoardMemberRow[]> {
    const statement = buildBoardMembersStatement(query, expandedPresetSelection, eagleIds);
    const { rows } = await transaction.raw<BoardMembersQueryResult>(statement.sql, statement.bindings);

    return rows[0].members;
  }

  /** The exact number of matching eagles; PostgreSQL still evaluates them, but returns no eagle rows. */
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
