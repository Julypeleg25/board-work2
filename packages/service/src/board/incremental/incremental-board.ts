import equal from 'fast-deep-equal';
import { Logger } from '@nestjs/common';
import type { BoardQuery, BoardResult } from '@herd/contract';
import {
  incrementalBoardDeltaEagles,
  incrementalBoardFetches,
  incrementalBoardMembers,
  incrementalBoardShadowChecks,
} from '../../common/metrics/metrics';
import { CHANGE_KIND } from '../../database/change-log/change-event.constants';
import type { ChangeEvent } from '../../database/change-log/change-event.types';
import type { WalPosition } from '../../database/wal/wal-position.types';
import type { BoardQueryFetcher } from '../query/board-query-fetcher';
import { MAX_BOARD_ITEMS } from '../query/board-query.constants';
import type { ExpandedPresetSelection } from '../query/board-query.types';
import { buildBoardTree } from '../query/tree-assembler';
import type { SharedQueryFetchResult } from '../shared-queries/shared-query.types';
import { MAX_DELTA_EAGLES, MAX_LOGGED_SHADOW_MISMATCHES } from './incremental-board.constants';
import type { IncrementalBoardOptions } from './incremental-board.types';
import { IncrementalBoardState } from './incremental-board-state';

const logger = new Logger('IncrementalBoard');
let loggedShadowMismatches = 0;

/**
 * One shared board kept up to date from eagle changes instead of being queried again in full. The first fetch reads
 * every member; afterwards each fetch asks the database only about the eagles that changed since the last one
 * (which of them match now, with their group keys and sort value) and applies the answer to the membership in
 * memory. Changes are coalesced by eagle while they wait. Anything that is not a change to named eagles (a preset
 * or label change, missed changes, new dependency keys, a different preset expansion, too many eagles at once)
 * reads the board in full again.
 */
export class IncrementalBoard {
  private readonly state: IncrementalBoardState;
  private readonly pendingEagleIds = new Set<string>();
  private isFullReadRequired = true;
  private expandedPresetSelection?: ExpandedPresetSelection;

  constructor(
    private readonly query: BoardQuery,
    private readonly boardQueryFetcher: BoardQueryFetcher,
    private readonly options: IncrementalBoardOptions,
  ) {
    this.state = new IncrementalBoardState(query.groupBy, query.sort);
  }

  /** Whether changes noted since the last fetch started still wait to be read. */
  get hasPendingWork(): boolean {
    return this.isFullReadRequired || this.pendingEagleIds.size > 0;
  }

  /** Records what the next fetch must read; without named changes, everything. */
  noteInvalidation(changes: readonly ChangeEvent[] | undefined): void {
    if (!changes) {
      this.isFullReadRequired = true;
      return;
    }

    for (const change of changes) {
      if (change.kind === CHANGE_KIND.EAGLE) this.pendingEagleIds.add(change.entityId);
      else this.isFullReadRequired = true;
    }
  }

  /** Releases the membership; the board is not used again. */
  dispose(): void {
    incrementalBoardMembers.dec(this.state.memberCount);
    this.state.replaceAll([]);
  }

  /**
   * Takes the pending work, reads it and applies it. Changes arriving meanwhile stay pending for the next fetch; a
   * failed read puts its work back, and applying the same answer twice changes nothing.
   */
  async fetchBoardResult(
    requiredWalPosition: WalPosition | undefined,
    cancellationSignal: AbortSignal,
  ): Promise<SharedQueryFetchResult<BoardResult>> {
    const isFullRead = this.isFullReadRequired || this.pendingEagleIds.size > MAX_DELTA_EAGLES;
    const changedEagleIds = [...this.pendingEagleIds];
    this.pendingEagleIds.clear();
    this.isFullReadRequired = false;

    try {
      const deltaResult = isFullRead
        ? undefined
        : await this.readAndApply(changedEagleIds, requiredWalPosition, cancellationSignal);

      // Eagles that changed during the delta read stay pending: this full read may not include their changes yet.
      return deltaResult ?? (await this.readAndApply(undefined, requiredWalPosition, cancellationSignal))!;
    } catch (error) {
      for (const eagleId of changedEagleIds) this.pendingEagleIds.add(eagleId);
      if (isFullRead) this.isFullReadRequired = true;
      throw error;
    }
  }

  /**
   * One read, of every member or of the changed eagles only, applied to the membership. Undefined when a delta was
   * matched with another preset expansion than the membership was built with: it cannot be applied, and the caller
   * reads the board in full.
   */
  private async readAndApply(
    changedEagleIds: readonly string[] | undefined,
    requiredWalPosition: WalPosition | undefined,
    cancellationSignal: AbortSignal,
  ): Promise<SharedQueryFetchResult<BoardResult> | undefined> {
    const fetchResult = await this.boardQueryFetcher.fetchBoardMembers(
      this.query,
      changedEagleIds,
      this.options.isShadowCheckEnabled,
      requiredWalPosition,
      cancellationSignal,
    );
    const { members, expandedPresetSelection, shadowRows } = fetchResult.queryResult;

    if (changedEagleIds && !equal(expandedPresetSelection, this.expandedPresetSelection)) return undefined;

    const previousMemberCount = this.state.memberCount;

    if (changedEagleIds) this.state.applyChanges(changedEagleIds, members);
    else this.state.replaceAll(members);

    this.expandedPresetSelection = expandedPresetSelection;
    incrementalBoardMembers.inc(this.state.memberCount - previousMemberCount);
    incrementalBoardFetches.inc({ mode: changedEagleIds ? 'delta' : 'full' });
    if (changedEagleIds) incrementalBoardDeltaEagles.inc(changedEagleIds.length);

    const queryResult = this.state.buildResult(MAX_BOARD_ITEMS);

    if (shadowRows) {
      this.compareWithFullStatement(
        queryResult,
        buildBoardTree({ ...shadowRows, groupBy: this.query.groupBy, limit: MAX_BOARD_ITEMS }),
        !changedEagleIds,
      );
    }

    return { ...fetchResult, queryResult };
  }

  private compareWithFullStatement(incremental: BoardResult, full: BoardResult, isFullRead: boolean): void {
    const isMatch = equal(incremental, full);
    incrementalBoardShadowChecks.inc({ outcome: isMatch ? 'match' : 'mismatch' });

    if (isMatch || loggedShadowMismatches >= MAX_LOGGED_SHADOW_MISMATCHES) return;

    loggedShadowMismatches += 1;
    const incrementalGroupIds = Object.keys(incremental.groups);
    const fullGroupIds = Object.keys(full.groups);
    logger.warn(
      `Shadow mismatch (${isFullRead ? 'full' : 'delta'} read): ${JSON.stringify({
        groupBy: this.query.groupBy,
        sort: this.query.sort,
        totals: [incremental.total, full.total],
        groupCounts: [incrementalGroupIds.length, fullGroupIds.length],
        sameRootOrder: equal(incremental.rootGroupIds, full.rootGroupIds),
        sameUngroupedOrder: equal(incremental.eagleIds, full.eagleIds),
        firstDifferentGroup: fullGroupIds.find(
          (groupId) => !equal(incremental.groups[groupId], full.groups[groupId]),
        ),
      })}`,
    );
  }
}
