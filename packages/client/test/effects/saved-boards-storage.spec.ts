import '@angular/compiler';
import { CharacterType } from '@herd/models';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { localSavedBoardsStorage } from '../../src/effects/herd-streams';
import { createBoardQuery } from '../helpers/test-data';

const loadSavedBoards = (savedBoards: unknown[], characterType: CharacterType) => {
  const logClientFailure = vi.fn();
  vi.stubGlobal('localStorage', { getItem: () => JSON.stringify(savedBoards), setItem: vi.fn() });

  return { boards: localSavedBoardsStorage(characterType, logClientFailure).load(), logClientFailure };
};

describe('the character type of saved boards', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('keeps the character type a board was saved with', () => {
    const query = createBoardQuery({ characterType: CharacterType.EMPLOYMENT });
    const { boards, logClientFailure } = loadSavedBoards(
      [{ boardId: 'b1', rootLabel: 'Board', query }],
      CharacterType.OPERATIONAL,
    );

    expect(boards.map((board) => board.query.characterType)).toEqual([CharacterType.EMPLOYMENT]);
    expect(logClientFailure).not.toHaveBeenCalled();
  });

  it('gives a board saved without a character type the configured one instead of dropping it', () => {
    const { characterType: _characterType, ...queryWithoutCharacterType } = createBoardQuery();
    const { boards, logClientFailure } = loadSavedBoards(
      [{ boardId: 'b1', rootLabel: 'Board', query: queryWithoutCharacterType }],
      CharacterType.NOT_FLYING,
    );

    expect(boards.map((board) => board.query.characterType)).toEqual([CharacterType.NOT_FLYING]);
    expect(logClientFailure).not.toHaveBeenCalled();
  });

  it('reports a board saved with an unknown character type and does not replace the value', () => {
    const { boards, logClientFailure } = loadSavedBoards(
      [{ boardId: 'b1', rootLabel: 'Board', query: { ...createBoardQuery(), characterType: 'ACTIVE' } }],
      CharacterType.OPERATIONAL,
    );

    expect(boards).toEqual([]);
    expect(logClientFailure).toHaveBeenCalledExactlyOnceWith('storage_read_failed');
  });
});
