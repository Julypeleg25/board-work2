import '@angular/compiler';
import { expect, it } from 'vitest';
import { BoardQuery } from '@herd/contract';
import { BoardsActions } from '../src/state/boards.actions';
import { boardsFeature } from '../src/state/boards.reducer';
import { savedBoardsFeature, SavedBoardsActions } from '../src/state/saved-boards.state';
import { selectBoard } from '../src/state/boards.selectors';
import {
  FilterOptionsPanelActions,
  filterOptionsPanelsFeature,
} from '../src/filter-options/filter-options.state';
import { MapActions, mapVisibilityFeature } from '../src/map/map-visibility.state';
const query: BoardQuery = {
  herdEnvironment: 'LOCAL',
  selection: { eagleIds: ['1'] },
  filters: {},
  groupBy: [],
  sort: { field: 'EAGLE_ID', direction: 'ASC' },
  limit: 500,
};
it.each(['constructor', '__proto__', 'toString'])(
  'treats %s as a board identity without inheriting dictionary members',
  (boardId) => {
    const open = BoardsActions.boardOpened({ boardId, rootLabel: 'Board', query });
    const boards = boardsFeature.reducer(undefined, open);
    expect(Object.hasOwn(boards.boards, boardId)).toBe(true);
    expect(selectBoard(boardId).projector({})).toBeUndefined();
    expect(selectBoard(boardId).projector(boards.boards)?.boardId).toBe(boardId);
    const saved = savedBoardsFeature.reducer(undefined, open);
    expect(saved.boards[boardId]?.open).toBe(true);
    const restored = savedBoardsFeature.reducer(
      undefined,
      SavedBoardsActions.restored({ boards: [{ boardId, rootLabel: 'Board', query, open: false }] }),
    );
    expect(Object.hasOwn(restored.boards, boardId)).toBe(true);
    const panel = filterOptionsPanelsFeature.reducer(
      undefined,
      FilterOptionsPanelActions.opened({ boardId }),
    );
    expect(Object.hasOwn(panel, boardId)).toBe(true);
    const map = mapVisibilityFeature.reducer(
      undefined,
      MapActions.folderToggled({ folderIds: [boardId], eagleIds: ['1'], show: true }),
    );
    expect(Object.hasOwn(map.showChildren, boardId)).toBe(true);
    expect(map.showChildren[boardId]).toBe(true);
  },
);
