export function parseMetrics(text) {
  return text.split(/\r?\n/).flatMap((line) => {
    const match = /^([a-zA-Z_:][\w:]*)(\{.*\})?\s+(\S+)(?:\s+\S+)?$/.exec(line);
    if (!match) return [];
    const labels = Object.fromEntries(
      [...(match[2] ?? '').matchAll(/(\w+)="((?:\\.|[^"\\])*)"/g)].map((item) => [
        item[1],
        JSON.parse(`"${item[2]}"`),
      ]),
    );
    const value = Number(match[3]);
    return Number.isNaN(value) ? [] : [{ name: match[1], labels, value }];
  });
}

export function peak(samples, name) {
  const values = samples
    .flatMap((sample) => parseMetrics(sample.metrics))
    .filter((row) => row.name === name)
    .map((row) => row.value);
  return values.length ? Math.max(...values) : null;
}

export function counterDelta(before, after, name, accept = () => true) {
  const index = (text) =>
    new Map(
      parseMetrics(text)
        .filter((row) => row.name === name && accept(row.labels))
        .map((row) => [JSON.stringify(Object.entries(row.labels).sort()), row.value]),
    );
  const start = index(before),
    end = index(after);
  if (!end.size) return null;
  if ([...start].some(([key, value]) => (end.get(key) ?? 0) < value)) return null;
  return [...end].reduce((total, [key, value]) => total + value - (start.get(key) ?? 0), 0);
}

/** A bucket upper bound, not an invented exact percentile. Counter resets make the result unavailable. */
export function histogramP95Bound(before, after, stem, accept = () => true) {
  const count = counterDelta(before, after, `${stem}_count`, accept);
  if (!count) return null;
  const bounds = [
    ...new Set(
      parseMetrics(after)
        .filter((row) => row.name === `${stem}_bucket` && accept(row.labels))
        .map((row) => row.labels.le),
    ),
  ].sort(
    (leftBound, rightBound) =>
      Number(leftBound.replace('+Inf', 'Infinity')) - Number(rightBound.replace('+Inf', 'Infinity')),
  );
  for (const bound of bounds) {
    const cumulative = counterDelta(
      before,
      after,
      `${stem}_bucket`,
      (labels) => accept(labels) && labels.le === bound,
    );
    if (cumulative === null) return null;
    if (cumulative >= count * 0.95) return bound === '+Inf' ? Infinity : Number(bound);
  }
  return null;
}

export function heapTroughs(samples) {
  const stable = samples.slice(Math.floor(samples.length * 0.2));
  if (stable.length < 6) return null;
  return [0, 1, 2].map((part) => {
    const values = stable
      .slice(Math.floor((stable.length * part) / 3), Math.floor((stable.length * (part + 1)) / 3))
      .flatMap((sample) => parseMetrics(sample.metrics))
      .filter((row) => row.name === 'nodejs_heap_size_used_bytes')
      .map((row) => row.value);
    return values.length ? Math.min(...values) / 1048576 : null;
  });
}

export function eligibleResult(manifest, expected) {
  if (!manifest) return 'NOT MEASURED';
  if (
    manifest.memoryMiB !== expected.memoryMiB ||
    manifest.expectedPods !== 4 ||
    manifest.cpuLimit !== expected.cpuLimit
  )
    return 'WRONG RESOURCES';
  if (manifest.status !== 'COMPLETED') return manifest.status === 'RUNNING' ? 'CENSORED' : manifest.status;
  if (
    manifest.plannedBoards !== expected.plannedBoards ||
    manifest.opened !== expected.plannedBoards ||
    manifest.painted !== expected.plannedBoards
  )
    return 'INCOMPLETE';
  const elapsed = Date.parse(manifest.loadEndedAt) - Date.parse(manifest.loadStartedAt);
  const minimumSeconds = expected.soak ? 900 : 90;
  if (manifest.durationS < minimumSeconds || !Number.isFinite(elapsed) || elapsed < minimumSeconds * 1000)
    return 'SHORT RUN';
  return 'COMPLETED';
}
