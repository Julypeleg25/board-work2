/** Compare logical catalog records; no OIDs or physical sizes are accepted as reference evidence. */
export function compareCatalog(observed, manifest) {
  // A source-owned equivalent GIN may satisfy this prerequisite without being renamed or adopted.
  // The anchored definition preserves method, operator class, columns, validity, readiness and predicate.
  const pattern =
    /^index herd\.\S+ on eagle valid=t ready=t comment=.* :: CREATE INDEX \S+ ON herd\.eagle USING gin \("elephantIds"\)$/;
  const normalize = (records) =>
    records.filter((record) => pattern.test(record)).length === 1
      ? records.map((record) =>
          record.replace(pattern, 'index herd.eagle elephantIds plain gin jsonb_ops valid=t ready=t'),
        )
      : records;
  const expected = new Set(normalize(manifest.records));
  const actual = new Set(normalize(observed));
  const missing = [...expected].filter((record) => !actual.has(record));
  const unexpected = [...actual].filter((record) => !expected.has(record));
  return {
    status: missing.length || unexpected.length ? 'LOCAL_MISMATCH' : 'LOCAL_CONSISTENT',
    externalFidelity: 'EVIDENCE_MISSING',
    missing,
    unexpected,
  };
}
