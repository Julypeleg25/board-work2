import { z } from 'zod';
import { LIMITS, MAX_SOURCE_ID_CHARACTERS } from './validation.constants';
import { omitAbsentFields } from '../query/optional-fields.utils';
import { BlockedState } from '../board-query.constants';
import {
  HerdMode,
  GroupOption,
  HerdEnvironment,
  SortDirection,
  SortOption,
} from '../board-options.constants';

const herdEnvironmentSchema = z.union([z.enum(HerdEnvironment), z.enum(HerdMode)]);

const ISO_WITH_OFFSET = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})$/;

const isoTimeWithOffset = z.string().regex(ISO_WITH_OFFSET);

const latestEventAtSchema = z.union(
  [
    z.tuple([]).transform(() => undefined),
    z.tuple([z.enum(['true', 'false'])]).transform(([isPresent]) => ({ isPresent: isPresent === 'true' })),
    z.tuple([isoTimeWithOffset, isoTimeWithOffset]).transform(([from, to]) => ({ from, to })),
  ],
  "filters.latestEventAt must be ['true'], ['false'] or two ISO times with an offset",
);

const postgresInteger = z.number().int().min(-2_147_483_648).max(2_147_483_647);

const groupOptionSchema = z.enum(GroupOption);

const groupBySchema = z
  .array(groupOptionSchema)
  .refine(
    (options) => new Set(options).size === options.length,
    'groupBy must not repeat a grouping dimension',
  );

export const idSchema = z
  .string()
  .min(1, 'source identifiers must not be empty')
  .max(MAX_SOURCE_ID_CHARACTERS, `source identifiers are longer than ${MAX_SOURCE_ID_CHARACTERS} characters`);
const text = (name: string) =>
  z.string().max(LIMITS.maxTextLength, `${name} is longer than ${LIMITS.maxTextLength} characters`);
const valueList = <ItemSchema extends z.ZodType>(itemSchema: ItemSchema) => z.array(itemSchema).nullish();
const textList = (name: string) => valueList(text(`filters.${name} has a value that`));
const nullableTextList = (name: string) => valueList(text(`filters.${name} has a value that`).nullable());
const searchText = (name: string) =>
  text(`filters.${name}`)
    .nullish()
    .transform((searchedText) => searchedText || undefined);
const searchTextList = (name: string) =>
  textList(name).transform((searchedTexts) => searchedTexts?.filter((searchedText) => searchedText !== ''));

const bankSelectionFields = {
  foxIds: valueList(idSchema),
  owlIds: valueList(idSchema),
  boarIds: valueList(idSchema),
  presetIds: valueList(idSchema),
  wolfIds: valueList(idSchema),
  hawkIds: valueList(idSchema),
};

export const selectionSchema = z
  .object({
    ...bankSelectionFields,
    eagleIds: valueList(idSchema),
    elephantIds: valueList(idSchema),
    campaignId: postgresInteger.nullish(),
  })
  .transform(omitAbsentFields);

export const eagleBankInputSchema = z
  .object({
    herdMode: z.enum(HerdMode),
    ...bankSelectionFields,
  })
  .transform(({ herdMode: _herdMode, ...selection }) => omitAbsentFields(selection));

export const polygonPointSchema = z.object({
  x: z.number().finite().min(-180).max(180),
  y: z.number().finite().min(-90).max(90),
  serialNumber: z
    .number()
    .int()
    .nullable()
    .transform((value) => value ?? undefined)
    .optional(),
});

export const filtersSchema = z
  .object({
    roleAndStep: textList('roleAndStep'),
    groveRankOptions: valueList(postgresInteger),
    isGrazingOptions: valueList(z.boolean()),
    tetherStatus: textList('tetherStatus'),
    chosenWolvesStatus: textList('chosenWolvesStatus'),
    otterId: valueList(idSchema),
    reserveRank: valueList(postgresInteger),
    fang: textList('fang'),
    tangle: textList('tangle'),
    tangleReason: textList('tangleReason'),
    isAlternative: z.boolean().nullish(),
    isTimeCritical: z.boolean().nullish(),
    latestEventAt: latestEventAtSchema.nullish(),
    remark: searchText('remark'),
    clan: searchText('clan'),
    policy: z.boolean().nullish(),
    hornet: valueList(idSchema),
    approvalA: nullableTextList('approvalA'),
    approvalB: nullableTextList('approvalB'),
    approvalC: nullableTextList('approvalC'),
    method: nullableTextList('method'),
    coordinationStatus: nullableTextList('coordinationStatus'),
    huntStatus: nullableTextList('huntStatus'),
    polygons: z
      .array(z.array(polygonPointSchema).min(3, 'every polygon needs at least 3 corners'))
      .max(LIMITS.maxPolygons, `filters.polygons has more than ${LIMITS.maxPolygons} polygons`)
      .nullish()
      .refine(
        (polygons) =>
          (polygons ?? []).reduce((total, polygon) => total + polygon.length, 0) <= LIMITS.maxPolygonCorners,
        `filters.polygons has more than ${LIMITS.maxPolygonCorners} corners`,
      ),
    onlyExistingSites: z.boolean().nullish(),
    mooseCodes: searchTextList('mooseCodes'),
    hasPartner: z.boolean().nullish(),
    isPrevented: valueList(z.enum(BlockedState)),
    wolfFilter: valueList(idSchema),
    hawkFilter: valueList(idSchema),
    boarFilter: valueList(idSchema),
  })
  .transform(omitAbsentFields);

export const sortSchema = z.object({
  field: z.enum(SortOption),
  direction: z.enum(SortDirection),
});

export const selectionQuerySchema = z.object({
  herdEnvironment: herdEnvironmentSchema,
  selection: selectionSchema,
});

export const boardQuerySchema = selectionQuerySchema.extend({
  filters: filtersSchema,
  groupBy: groupBySchema,
  sort: sortSchema,
});

export type EagleBankInput = z.input<typeof eagleBankInputSchema>;
export type EagleBankQuery = z.output<typeof eagleBankInputSchema>;
