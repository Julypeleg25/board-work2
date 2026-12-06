import { MAX_SOURCE_ID_CHARACTERS } from './validation.constants';

export const isSourceEntityId = (id: string): boolean => {
  let characters = 0;
  for (const character of id) {
    const codePoint = character.codePointAt(0);
    if (
      codePoint === undefined ||
      codePoint === 0 ||
      (codePoint >= 0xd800 && codePoint <= 0xdfff) ||
      ++characters > MAX_SOURCE_ID_CHARACTERS
    ) {
      return false;
    }
  }
  return characters > 0;
};
