import { z as zod } from 'zod';
import { isSourceEntityId } from './source-id.utils';
import { LIMITS } from './validation.constants';
import { BlockedState } from '../board-query.constants';
import { HerdMode, GroupOption, HerdEnvironment, SortDirection, SortOption } from '../board-options.constants';

/**
 * Runtime schemas shared by the service's GraphQL input boundary and the client's saved-board boundary. One
 * definition per shape.
 *
 * Nullable object fields become absent at validation. Null array members retain their filter meaning.
 */

const herdEnvironmentSchema = zod.union([zod.enum(HerdEnvironment), zod.enum(HerdMode)]);

const ISO_WITH_OFFSET = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})$/;

/** PostgreSQL int4 fields are bound with explicit ::int casts by the flat-query builder. */
const postgresInteger = zod.number().int().min(-2_147_483_648).max(2_147_483_647);

const isPostgresTimestamp = (value: string): boolean => {
  if (!ISO_WITH_OFFSET.test(value) || Number.isNaN(Date.parse(value))) {
    return false;
  }
  const [year, month, day] = value.slice(0, 10).split('-').map(Number);
  // Date.parse normalizes February 30; PostgreSQL rejects it. setUTCFullYear also handles years 1–99.
  const calendar = new Date(0);
  calendar.setUTCFullYear(year, month - 1, day);
  return year > 0 && calendar.getUTCMonth() === month - 1 && calendar.getUTCDate() === day;
};

const groupOptionSchema = zod.enum(GroupOption);

/** At most one entry per grouping dimension, so never more entries than group options. */
const groupBySchema = zod
  .array(groupOptionSchema)
  .refine(
    (options) => new Set(options).size === options.length,
    'groupBy must not repeat a grouping dimension',
  );

export const idSchema = zod
  .string()
  .refine(
    isSourceEntityId,
    'source identifiers must contain 1 to 255 Unicode characters, with no NUL or unpaired surrogates',
  );
const text = (name: string) =>
  zod.string().max(LIMITS.maxTextLength, `${name} is longer than ${LIMITS.maxTextLength} characters`);
const valueList = <ItemSchema extends zod.ZodType>(itemSchema: ItemSchema) => zod.array(itemSchema).nullish();
const textList = (name: string) => valueList(text(`filters.${name} has a value that`));
const nullableTextList = (name: string) => valueList(text(`filters.${name} has a value that`).nullable());

/** Only schema-validated object fields are normalized; arrays and nested objects remain intact. */
const normalizeOptionalFields = <Value extends object>(value: Value) => {
  const normalized: { [Field in keyof Value]?: NonNullable<Value[Field]> } = {};
  for (const field in value) {
    const fieldValue = value[field];
    if (fieldValue != null) {
      normalized[field] = fieldValue;
    }
  }
  return normalized;
};

export const selectionSchema = zod
  .object({
    /** Foxes, owls and boars, directly or through presets. */
    foxIds: valueList(idSchema),
    owlIds: valueList(idSchema),
    boarIds: valueList(idSchema),
    presetIds: valueList(idSchema),
    /** Campaign family: wolves and the wolves carrying these hawks. */
    wolfIds: valueList(idSchema),
    hawkIds: valueList(idSchema),
    /** Explicit IDs and campaignId restrict the selected families. */
    eagleIds: valueList(idSchema),
    elephantIds: valueList(idSchema),
    campaignId: postgresInteger.nullish(),
  })
  .transform(normalizeOptionalFields);

/**
 * Kept here, not in the service's GraphQL input module, because its transformation uses the private
 * normalizeOptionalFields/valueList helpers above; moving it would expose or duplicate them.
 */
export const eagleBankInputSchema = zod
  .object({
    herdMode: zod.enum(HerdMode),
    owlIds: valueList(idSchema),
    foxIds: valueList(idSchema),
    boarIds: valueList(idSchema),
    presetIds: valueList(idSchema),
    hawkIds: valueList(idSchema),
    wolfIds: valueList(idSchema),
    elephantIds: valueList(idSchema),
  })
  .transform((input) => {
    // Herd mode and elephant IDs are context only; selection requires at least one finder list.
    return normalizeOptionalFields({
      owlIds: input.owlIds,
      foxIds: input.foxIds,
      boarIds: input.boarIds,
      presetIds: input.presetIds,
      hawkIds: input.hawkIds,
      wolfIds: input.wolfIds,
    });
  });

export const polygonPointSchema = zod.object({
  x: zod.number().finite().min(-180).max(180),
  y: zod.number().finite().min(-90).max(90),
  serialNumber: zod
    .number()
    .int()
    .nullable()
    .transform((value) => value ?? undefined)
    .optional(),
});

export const filtersSchema = zod
  .object({
    roleAndStep: textList('roleAndStep'),
    groveRankOptions: valueList(postgresInteger),
    isGrazingOptions: valueList(zod.boolean()),
    tetherStatus: textList('tetherStatus'),
    chosenWolvesStatus: textList('chosenWolvesStatus'),
    otterId: valueList(idSchema),
    reserveRank: valueList(postgresInteger),
    fang: textList('fang'),
    tangle: textList('tangle'),
    tangleReason: textList('tangleReason'),
    isAlternative: zod.boolean().nullish(),
    /** This flag alone does not activate the source filter block. */
    isTimeCritical: zod.boolean().nullish(),
    latestEventAt: zod
      .array(zod.string())
      .nullish()
      .refine(
        (value) =>
          !value?.length ||
          (value.length === 1 && (value[0] === 'true' || value[0] === 'false')) ||
          (value.length === 2 && value.every(isPostgresTimestamp)),
        "filters.latestEventAt must be ['true'], ['false'] or two ISO times with an offset",
      ),
    /** Match source LIKE semantics, including empty text and wildcard characters. */
    remark: text('filters.remark').nullish(),
    clan: text('filters.clan').nullish(),
    policy: zod.boolean().nullish(),
    hornet: valueList(idSchema),
    /** Null members explicitly include rows without a value. */
    approvalA: nullableTextList('approvalA'),
    approvalB: nullableTextList('approvalB'),
    approvalC: nullableTextList('approvalC'),
    method: nullableTextList('method'),
    coordinationStatus: nullableTextList('coordinationStatus'),
    huntStatus: nullableTextList('huntStatus'),
    polygons: zod
      .array(zod.array(polygonPointSchema).min(3, 'every polygon needs at least 3 corners'))
      .max(LIMITS.maxPolygons, `filters.polygons has more than ${LIMITS.maxPolygons} polygons`)
      .nullish()
      .refine(
        (polygons) =>
          (polygons ?? []).reduce((total, polygon) => total + polygon.length, 0) <= LIMITS.maxPolygonCorners,
        `filters.polygons has more than ${LIMITS.maxPolygonCorners} corners`,
      ),
    onlyExistingSites: zod.boolean().nullish(),
    mooseCode: textList('mooseCode'),
    mooseCodes: textList('mooseCodes'),
    hasPartner: zod.boolean().nullish(),
    isBlocked: valueList(zod.enum(BlockedState)),
    wolfFilter: valueList(idSchema),
    hawkFilter: valueList(idSchema),
    boarFilter: valueList(idSchema),
  })
  .transform(normalizeOptionalFields);

export const sortSchema = zod.object({
  field: zod.enum(SortOption),
  direction: zod.enum(SortDirection),
});

/** The herdEnvironment and selection that every filter-options, count and board query has. */
export const selectionQuerySchema = zod.object({
  herdEnvironment: herdEnvironmentSchema,
  selection: selectionSchema,
});

/**
 * A complete `BoardQuery` as the client keeps it (a saved board read back from storage): every part present, the
 * selection inline. Same structural field rules as the GraphQL input, without its defaults.
 */
export const boardQuerySchema = selectionQuerySchema.extend({
  filters: filtersSchema,
  groupBy: groupBySchema,
  sort: sortSchema,
});

export type EagleBankInput = zod.input<typeof eagleBankInputSchema>;
export type EagleBankQuery = zod.output<typeof eagleBankInputSchema>;
