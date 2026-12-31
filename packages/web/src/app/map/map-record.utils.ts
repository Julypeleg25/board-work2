export const setMapRecordValue = <Value>(record: Record<string, Value>, key: string, value: Value): void => {
  Object.defineProperty(record, key, {
    value,
    enumerable: true,
    writable: true,
    configurable: true,
  });
};
