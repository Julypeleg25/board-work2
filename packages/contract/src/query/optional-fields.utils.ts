import type { PresentFields } from '../models/board-query';

export const omitAbsentFields = <Value extends object>(value: Value): PresentFields<Value> => {
  const presentFields: PresentFields<Value> = {};

  for (const field in value) {
    const fieldValue = value[field];

    if (fieldValue != null) {
      presentFields[field] = fieldValue;
    }
  }

  return presentFields;
};
