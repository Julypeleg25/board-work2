import type { BoardCountQuery, BoardQuery, BoardRowLabels, Selection } from '@herd/contract';
import type { Knex } from 'knex';
import {
  buildBoardMembersStatement,
  buildBoardRowChunksStatement,
  buildBoardStatement,
  buildChangedBoardRowsStatement,
  buildCountStatement,
} from './board-query.sql';
import type {
  BoardCountQueryResult,
  BoardMemberRow,
  BoardMembersQueryResult,
  BoardRowChunk,
  BoardRowSnapshot,
  ChangedBoardRow,
  ChangedBoardRows,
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

  /** Every member's row in chunks, with the names of the selected wolves and hawks, for a client-built board. */
  async fetchBoardRowSnapshot(
    query: BoardQuery,
    transaction: Knex.Transaction,
    expandedPresetSelection: ExpandedPresetSelection,
  ): Promise<BoardRowSnapshot> {
    const statement = buildBoardRowChunksStatement(query, expandedPresetSelection);
    const { rows } = await transaction.raw<{ rows: BoardRowChunk[] }>(statement.sql, statement.bindings);
    const labels = await this.fetchSelectedLabels(query.selection, transaction);

    return {
      total: rows.reduce((total, chunk) => total + chunk.row_count, 0),
      chunks: rows.length ? rows.map((chunk) => chunk.rows) : ['[]'],
      labels,
    };
  }

  /**
   * The rows of those of the given eagles that are members of the board now, and with `includeLabels` the names of
   * the selected wolves and hawks in the same snapshot.
   */
  async fetchChangedBoardRows(
    query: BoardCountQuery,
    transaction: Knex.Transaction,
    expandedPresetSelection: ExpandedPresetSelection,
    eagleIds: readonly string[],
    includeLabels: boolean,
  ): Promise<ChangedBoardRows> {
    const labels = includeLabels ? await this.fetchSelectedLabels(query.selection, transaction) : undefined;

    if (!eagleIds.length) return { rows: [], labels };

    const statement = buildChangedBoardRowsStatement(query, expandedPresetSelection, eagleIds);
    const { rows } = await transaction.raw<{ rows: ChangedBoardRow[] }>(statement.sql, statement.bindings);

    return { rows, labels };
  }

  /** Names of the selected wolves and hawks: a client grouping by them cannot read the source rows itself. */
  private async fetchSelectedLabels(
    selection: Selection,
    transaction: Knex.Transaction,
  ): Promise<BoardRowLabels | undefined> {
    const fetchNames = async (
      sourceTable: 'herd.wolf' | 'herd.hawk',
      ids: readonly string[] | undefined,
    ): Promise<[string, string][] | undefined> => {
      if (!ids?.length) return undefined;

      const { rows } = await transaction.raw<{ rows: { id: string; name: string }[] }>(
        `SELECT source_row.id::text AS id, source_row.name FROM ${sourceTable} source_row WHERE source_row.id = ANY(?::text[])`,
        [ids as string[]],
      );

      return rows.map((row) => [row.id, row.name]);
    };
    const wolves = await fetchNames('herd.wolf', selection.wolfIds);
    const hawks = await fetchNames('herd.hawk', selection.hawkIds);

    return wolves || hawks ? { wolves, hawks } : undefined;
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
