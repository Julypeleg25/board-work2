/** More distinct strings than this and the table starts again; boards keep the strings they already hold. */
const MAX_SHARED_STRINGS = 2_000_000;

const sharedStrings = new Map<string, string>();

/**
 * One string instance per distinct eagle ID or text sort value for the whole pod. Every board parses its own copies
 * from the database's JSON; holding the shared instance instead lets those copies be collected, so an eagle that is
 * on fifty boards costs one string, not fifty. Prototype: the table is not reference-counted, only bounded.
 */
export const toSharedString = (value: string): string => {
  const shared = sharedStrings.get(value);

  if (shared !== undefined) return shared;
  if (sharedStrings.size >= MAX_SHARED_STRINGS) sharedStrings.clear();

  sharedStrings.set(value, value);

  return value;
};
