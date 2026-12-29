# The names file

`names.json` is the only file you edit. It gives, for every table and column the Board reads, its name in the
actual database. The left side of each line is a fixed key of the reference (do not change it). The right side is
the actual name, written exactly as PostgreSQL stores it, with upper and lower case as in the catalog and without
quotes.

`names.herd.json` is the same file filled for the reference database. Use it as an example of the format.

The actual names are usually camelCase (`realTrayIds`, `updatedAt`). Write them exactly so. A name in lower
case or in snake_case that the catalog does not show is a wrong name, and the check before the install will stop on it.

## Format

```json
{
  "firstMigrationVersion": 1796300000000,
  "hasuraDatabase": "default",
  "maintenanceTimerFile": "src/board/board-maintenance.ts",
  "maintenanceTimerSwitch": "BOARD_MAINTENANCE_ENABLED",
  "source": {
    "eagle": {
      "schema": "actual_schema",
      "table": "actualTable",
      "columns": { "id": "id", "featherCode": "actualColumn", "attackableIds": "actualArrayColumn" },
      "arrayTypes": { "attackableIds": "varchar[]" }
    },
    "mooseEssence": null
  },
  "board": { "words": {}, "identifiers": {} }
}
```

- `firstMigrationVersion`: a 13-digit number. The fourteen migrations get this number, this number + 1, and so on.
- `hasuraDatabase`: the name Hasura gives the database the migrations belong to (the folder name under the
  Hasura migrations folder, and the value of `--database-name`).
- `maintenanceTimerFile`: the path, from the repository root, where the maintenance timer file is placed in the
  replicator. `maintenanceTimerSwitch`: the name of the configuration switch that starts the timer; it has one
  value for each reality. Both
  are written into the documents only; the owner gives them (step 4 of `INSTRUCTIONS.md`).
- A column value of `null` means "this column does not exist in the actual table". The tool accepts `null` only
  for columns marked **may be null** below. For any other column it stops with an error.
- `"mooseEssence": null` means "this table does not exist". It is the only table that may be `null`.
- `arrayTypes`: the exact type of each array column, because PostgreSQL does not compare a `text[]` with a
  `varchar[]`. There are four array columns: `eagle.attackableIds`, `wolf.preyIds`, `wolf.hawkIds` and
  `elephant.eagleIds`. Each needs one entry, under the same key as the column, in the `arrayTypes` object of its
  table. The value is one of exactly two strings. Take it from the type the catalog shows
  for the column (`format_type` of `pg_attribute`):

  | Type in the catalog | Write |
  |---|---|
  | `character varying[]` or `character varying(N)[]` (any number N) | `"varchar[]"` |
  | `text[]` | `"text[]"` |
  | anything else | nothing: STOP and ask the owner |

  The tool stops if an entry is missing or is another string, and the check before the install stops if the entry does not
  match the actual column.
- **A value kept inside a JSON document.** Two keys, `moose.name` and `badger.name`, may be a value inside a
  `jsonb` column instead of a column of its own (a column of type `json` is not accepted: STOP and ask). Then write an object instead of a name:
  `"name": { "jsonColumn": "actualJsonColumn", "path": ["key", "innerKey"] }`. `jsonColumn` is the actual column;
  `path` is the list of keys that leads to the value, outermost first (one key if the value is at the top of the
  document). The tool accepts this form for these two keys only.
- `board`: leave both objects empty unless the owner gives you their content. See the end of this file.

## Tables

| Key | What it is | Must be |
|---|---|---|
| `eagle` | The main entity. The Board keeps one flat row for each row of this table | an ordinary table |
| `moose` | The entity an eagle points to through `eagle.mooseId`; has the location | an ordinary table |
| `mooseEssence` | The lookup that `moose.essenceId` points to, holding a name. In this repository it is read through a materialized view | the **base table** that holds the id and the name. Never a view or a materialized view. Or `null` if the owner says there is none |
| `otter` | The entity an eagle points to through `eagle.otterId`; has a name | an ordinary table |
| `fox` | The entity an eagle points to through `eagle.foxId`; points on to one owl and one boar | an ordinary table |
| `owl` | Pointed to by `fox.owlId` | an ordinary table |
| `boar` | Pointed to by `fox.boarId`; has a name | an ordinary table |
| `wolf` | Lists eagles in an array of feather codes; lists hawks in an array of ids | an ordinary table |
| `hawk` | Listed by wolves; has a name | an ordinary table |
| `elephant` | Lists eagles in an array of eagle ids; has a call sign | an ordinary table |
| `hornet` | The catalog whose ids an eagle lists and whose display name the Board shows | the **base table** that holds the name. Never a view or a materialized view |
| `preset` | A saved selection of fox, owl and boar ids | an ordinary table |
| `eaglePolicy` | One row per eagle that has a policy | an ordinary table |
| `eagleScore` | Rows that give an eagle a campaign id | an ordinary table |
| `badger` | A component, found from an eagle through a reference value | an ordinary table |

## Columns

The Board uses a source column in one of two ways, and the "Meaning" column of the tables below says which:

- **Copied to the flat row.** The Board filters, groups or sorts by it. A change computes the flat row again.
- **Compared only.** Only the entity shows it. It is not in the flat row: the service reads it from the source
  table when an entity is opened. The Board compares its old and new value, and a change writes one
  "entity data changed" row to the change log, so open entities are read again.

"Type" is what the check before the install accepts. "text" means `varchar` or `text`. "text array" means `varchar[]` or
`text[]`, and the column also needs its `arrayTypes` entry (see Format). "any" means any type except `json` and
`xml`: PostgreSQL cannot compare two values of those types, so the Board could not notice a change. If such a
column has type `json` or `xml`: STOP and ask the owner; do not write `null` to get past it.

Uniqueness: the Board joins one flat row to at most one row of these columns, so each must hold no value twice:
`eagle.id`, `moose.id`, `otter.id`, `fox.denId`, `boar.id`, `hornet.id`. The
check before the install tests this on the actual data. You do not test it yourself; a row it returns is a
STOP.

### eagle

| Key | Meaning | Type |
|---|---|---|
| `id` | Primary key | text |
| `featherCode` | The code that `wolf.preyIds` lists. It is not the id | text |
| `mooseId` | Equals `moose.id` | text |
| `foxId` | Equals `fox.denId` (not `fox.id`) | text |
| `otterId` | Equals `otter.id` | text |
| `elephantIds` | JSON array of elephant ids | jsonb |
| `hornetIds` | JSON array of hornet ids | jsonb |
| `attackableIds` | Array of `badger.ref` values: the badgers of the eagle. Compared only; also used to find the eagles of a changed badger | text array |
| `isGrazing`, `isTimeCritical` | Flags; must not contain NULL | boolean |
| `isAlternative` | Flag; may contain NULL | boolean |
| `trailStepNumber` | Copied to the flat row | text |
| `groveRank`, `reserveRank` | Copied to the flat row | integer |
| `latestEventAt` | Copied to the flat row as a timestamp | timestamp, or text holding a timestamp |
| `trailStep`, `roleAndStep`, `tetherStatus`, `tangleReason`, `clan`, `chosenWolvesStatus`, `fang`, `tangle`, `huntStatus`, `approvalA`, `approvalB`, `approvalC`, `method`, `coordinationStatus`, `remark` | Each is copied to the flat column of the same name | text |
| `pelt` | The entity document | any |
| `reducedEntity`, `connectedPlans`, `linkStatus` | Compared only, to notice a document change. **May be null** | any |

### moose

| Key | Meaning | Type |
|---|---|---|
| `id` | Primary key | text |
| `meadow`, `biteCause`, `code` | Copied to the flat row | text |
| `hasPartner` | Copied to the flat row | boolean |
| `isPrevented` | Copied to the flat row as text | boolean or text |
| `location` | Copied to the flat row | PostGIS geometry |
| `pelt` | The entity document | any |
| `isRestricted` | Compared only. **May be null** | any |
| `name` | The name of the moose. Compared only. A column, or a JSON path (see Format). **May be null** | any |
| `essenceId` | Equals `mooseEssence.id`. Compared only; also used to find the mooses of a changed essence. **May be null**, and must be null when `mooseEssence` is null | text |

### Other tables

| Key | Meaning | Type |
|---|---|---|
| `mooseEssence.id` | Primary key | text |
| `mooseEssence.name` | The essence name. Compared only | any |
| `otter.id` | Primary key | text |
| `otter.name` | Copied to the flat row | text |
| `fox.id` | Primary key | text |
| `fox.denId` | The value `eagle.foxId` holds. Must be unique | text |
| `fox.name`, `fox.owlCall` | Copied to the flat row | text |
| `fox.owlId` | Equals `owl.id` | text |
| `fox.boarId` | Equals `boar.id` | text |
| `fox.number` | The number of the fox. Compared only. **May be null** | any |
| `owl.id`, `boar.id` | Primary keys. The two columns must have the same name | text |
| `owl.name`, `boar.name` | Names. `boar.name` is copied to the flat row; `owl.name` is compared only. The two columns must have the same name | text |
| `owl.number`, `boar.number` | Numbers. Compared only. The two columns must have the same name. **May be null**, and then both must be null | any |
| `wolf.id`, `hawk.id` | Primary keys. The two columns must have the same name | text |
| `wolf.name`, `hawk.name` | Copied to the flat row. The two columns must have the same name | text |
| `wolf.preyIds` | Array of `eagle.featherCode` values | text array |
| `wolf.hawkIds` | Array of `hawk.id` values | text array |
| `elephant.id` | Primary key | text |
| `elephant.callSign` | Copied to the flat row | text |
| `elephant.eagleIds` | Array of `eagle.id` values | text array |
| `hornet.id` | The value `eagle.hornetIds` lists. Must be unique | text |
| `hornet.trumpet` | The display name copied to the flat row | text |
| `preset.id` | Primary key | text |
| `preset.foxIds`, `preset.owlIds`, `preset.boarIds` | The saved selections | any |
| `eaglePolicy.id` | Primary key | text |
| `eaglePolicy.eagleId` | Equals `eagle.id` | text |
| `eagleScore.id` | Primary key | text |
| `eagleScore.eagleId` | Equals `eagle.id` | text |
| `eagleScore.campaignId` | Copied to the flat row | integer |
| `badger.id` | Primary key | text |
| `badger.ref` | The value `eagle.attackableIds` lists | text |
| `badger.pelt` | The entity document. Compared only | any |
| `badger.name` | The display name of the badger. Compared only. A column, or a JSON path (see Format). **May be null** | any |

## Board names (`board`)

The Board's own tables, columns, functions and change-log key prefixes use the reference words (`eagle_row`,
`wolf_ids`, `'wolf:'` and so on). They are private to the `board` schema. The owner may replace them:

- `words`: replaces a reference word wherever it is a part of a Board identifier or a key prefix. Example:
  `{"eagle": "tray", "eagles": "trays"}` turns `board.eagle_row` into `board.tray_row` and the key `eagle:5`
  into `tray:5`. Allowed words: eagle, eagles, moose, fox, owl, boar, otter, wolf, wolves, hawk, hawks, elephant,
  elephants, hornet, hornets, badger, preset, essence, den, feather, prey, trumpet, trumpets.
- `identifiers`: replaces one whole identifier. Example: `{"clan": "family"}` renames the flat column `clan`.

The tool stops if two different identifiers would get the same name. Only the owner decides these names. If the
owner gave none, leave both objects empty.
