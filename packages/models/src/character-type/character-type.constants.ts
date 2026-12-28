export const CharacterType = {
  OPERATIONAL: 'OPERATIONAL',
  FLYING_DRILL: 'FLYING_DRILL',
  NOT_FLYING: 'NOT_FLYING',
  EMPLOYMENT: 'EMPLOYMENT',
  TRAINING: 'TRAINING',
} as const;
export type CharacterType = (typeof CharacterType)[keyof typeof CharacterType];
