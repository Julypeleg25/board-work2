/** WebSocket/GraphQL close codes after which retrying the same connection or request cannot succeed. */
const permanentCloseCodes: ReadonlySet<number> = new Set([
  1002, 1003, 1007, 1008, 1009, 1010, 4004, 4005, 4400, 4401, 4403, 4406, 4409, 4429,
]);

/** Unknown extension codes keep the reconnect behavior, for forward compatibility. */
export const isPermanentSocketClosure = (code: number): boolean => permanentCloseCodes.has(code);
