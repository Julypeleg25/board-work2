export const MAX_SOURCE_ID_CHARACTERS = 255;

export const LIMITS = {
  maxPolygonCorners: 10_000,
  maxPolygons: 50,
  maxTextLength: 200,
  maxIdLength: MAX_SOURCE_ID_CHARACTERS,
} as const;
