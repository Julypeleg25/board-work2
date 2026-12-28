export const stringifyWithSortedKeys = (value: unknown): string => {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${Array.from(value, stringifyWithSortedKeys).join(',')}]`;
  }

  const objectProperties: [string, unknown][] = Object.entries(value);
  const serializedProperties = objectProperties
    .filter(([, propertyValue]) => propertyValue !== undefined)
    .sort(([leftKey], [rightKey]) => (leftKey < rightKey ? -1 : leftKey > rightKey ? 1 : 0))
    .map(([key, propertyValue]) => `${JSON.stringify(key)}:${stringifyWithSortedKeys(propertyValue)}`);

  return `{${serializedProperties.join(',')}}`;
};
