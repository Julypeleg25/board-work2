/** A value bound to one `?` placeholder; an array is one PostgreSQL array parameter, not several placeholders. */
export type SqlParameter =
  | string
  | number
  | boolean
  | null
  | readonly (string | null)[]
  | readonly number[]
  | readonly boolean[];
