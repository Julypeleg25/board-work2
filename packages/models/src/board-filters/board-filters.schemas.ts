import { z } from 'zod';
import { BlockedState } from './board-filters.constants';

const ISO_TIME_WITH_OFFSET_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})$/;

const isoTimeWithOffsetSchema = z.string().regex(ISO_TIME_WITH_OFFSET_PATTERN);

const latestEventAtSchema = z.union(
  [
    z.tuple([]).transform(() => undefined),
    z.tuple([z.enum(['true', 'false'])]).transform(([isPresent]) => ({ isPresent: isPresent === 'true' })),
    z.tuple([isoTimeWithOffsetSchema, isoTimeWithOffsetSchema]).transform(([from, to]) => ({ from, to })),
  ],
  "filters.latestEventAt must be ['true'], ['false'] or two ISO times with an offset",
);

const searchTextSchema = z
  .string()
  .transform((searchedText) => searchedText || undefined)
  .optional();

const searchTextListSchema = z
  .array(z.string())
  .transform((searchedTexts) => searchedTexts.filter((searchedText) => searchedText !== ''))
  .optional();

export const polygonPointSchema = z.object({
  x: z.number().min(-180).max(180),
  y: z.number().min(-90).max(90),
  serialNumber: z.number().int().optional(),
});

export const boardFiltersSchema = z.object({
  roleAndStep: z.array(z.string()).optional(),
  groveRankOptions: z.array(z.number().int()).optional(),
  isGrazingOptions: z.array(z.boolean()).optional(),
  tetherStatus: z.array(z.string()).optional(),
  chosenWolvesStatus: z.array(z.string()).optional(),
  otterId: z.array(z.string()).optional(),
  reserveRank: z.array(z.number().int()).optional(),
  fang: z.array(z.string()).optional(),
  tangle: z.array(z.string()).optional(),
  tangleReason: z.array(z.string()).optional(),
  isAlternative: z.boolean().optional(),
  isTimeCritical: z.boolean().optional(),
  latestEventAt: latestEventAtSchema.optional(),
  remark: searchTextSchema,
  clan: searchTextSchema,
  policy: z.boolean().optional(),
  hornet: z.array(z.string()).optional(),
  approvalA: z.array(z.string().nullable()).optional(),
  approvalB: z.array(z.string().nullable()).optional(),
  approvalC: z.array(z.string().nullable()).optional(),
  method: z.array(z.string().nullable()).optional(),
  coordinationStatus: z.array(z.string().nullable()).optional(),
  huntStatus: z.array(z.string().nullable()).optional(),
  polygons: z.array(z.array(polygonPointSchema).min(3, 'every polygon needs at least 3 corners')).optional(),
  onlyExistingSites: z.boolean().optional(),
  mooseCodes: searchTextListSchema,
  hasPartner: z.boolean().optional(),
  isPrevented: z.array(z.enum(BlockedState)).optional(),
  wolfFilter: z.array(z.string()).optional(),
  hawkFilter: z.array(z.string()).optional(),
  boarFilter: z.array(z.string()).optional(),
});
