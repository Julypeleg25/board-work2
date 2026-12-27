export const omitAbsentFields = <Value extends object>(value: Value) => {
  const presentFields: { [Field in keyof Value]?: NonNullable<Value[Field]> } = {};

  for (const field in value) {
    const fieldValue = value[field];

    if (fieldValue != null) {
      presentFields[field] = fieldValue;
    }
  }

  return presentFields;
};
