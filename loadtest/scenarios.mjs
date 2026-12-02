/** One catalog for planning and execution; long cases expose sustained pressure, not just ramp-up. */
export const scenarios = [
  { name: 's01-baseline', users: 10, boards: 5 },
  { name: 's02-users50', users: 50, boards: 10 },
  { name: 's03-users200', users: 200, boards: 10 },
  { name: 's04-users500', users: 500, boards: 10, soak: true },
  { name: 's05-boards10k', users: 500, boards: 20, soak: true, env: { RAMP_S: '60' } },
  { name: 's06-boards15k', users: 750, boards: 20, env: { RAMP_S: '90' } },
  { name: 's07-limit5000', users: 200, boards: 10, env: { LIMIT: '5000' } },
  { name: 's08-group-none', users: 200, boards: 10, env: { GROUPING: 'none' } },
  { name: 's09-group-two', users: 200, boards: 10, env: { GROUPING: 'two' } },
  { name: 's10-plain', users: 200, boards: 10, env: { GROUPING: 'none', SORT: 'default', FILTERS: 'none' } },
  { name: 's11-overlap', users: 500, boards: 20, env: { CATALOG: 'overlap', RAMP_S: '60' } },
  { name: 's12-large5000', users: 200, boards: 10, env: { CATALOG: 'large', LIMIT: '5000' } },
  {
    name: 's13-full-client',
    users: 200,
    boards: 10,
    soak: true,
    env: { DETAILS: '1', MAP: '1', SEARCH: '1' },
  },
  { name: 's14-stations2000', users: 2000, boards: 1, soak: true, env: { RAMP_S: '60' } },
  { name: 's15-wide-tabs', users: 20, boards: 100 },
];

export function plan(system, profile, filter = '.', env = process.env) {
  if (!['before', 'after'].includes(system)) throw new Error('System must be before or after');
  if (!['floor', 'burst'].includes(profile)) throw new Error('PERF_PROFILE must be floor or burst');
  const memoryMiB = Number(env.PERF_MEMORY_MIB ?? 500);
  if (!Number.isSafeInteger(memoryMiB) || memoryMiB < 128) throw new Error('Invalid PERF_MEMORY_MIB');
  const selected = scenarios.filter((scenario) => new RegExp(filter).test(scenario.name));
  if (!selected.length) throw new Error('No matching scenarios');
  return selected.map((scenario) => {
    const durationS = Number(env.DURATION_S ?? (scenario.soak ? (env.SOAK_S ?? 900) : 90));
    if (!Number.isSafeInteger(durationS) || durationS < 1) throw new Error('Invalid duration');
    return {
      ...scenario,
      system,
      profile,
      durationS,
      memoryMiB,
      cpuLimit: profile === 'floor' ? 0.2 : 0,
      plannedBoards: scenario.users * scenario.boards,
      acceptanceEligible: durationS >= (scenario.soak ? 900 : 90),
    };
  });
}
