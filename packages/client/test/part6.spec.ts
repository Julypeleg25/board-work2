import { describe, expect, it } from 'vitest';
import { NEVER, of } from 'rxjs';
import { HerdApi } from '../src/transport/herd-api';
import { HerdSocket } from '../src/transport/herd-socket';
function api(raw): HerdApi {
  const socket: HerdSocket = {
    reconnected$: NEVER,
    state$: of('connected'),
    dispose: async () => undefined,
    subscribe: () => NEVER,
    execute: async <T>() => raw as T,
  };
  return new HerdApi(socket);
}
describe('Part 6 item response identity', () => {
  it.each(
    [
      [{ eagleId: 'other', view: 'ROW', token: 't', data: {} }],
      [{ eagleId: '1', view: 'CARD', token: 't', data: {} }],
      [
        { eagleId: '1', view: 'ROW', token: 't', data: {} },
        { eagleId: '1', view: 'ROW', token: 't', data: {} },
      ],
      [{ eagleId: '1', view: 'ROW', token: 't', data: null }],
    ].map((rows) => [rows]),
  )('quarantines invalid response chunks as failed IDs: %j', async (rows) => {
    const client = api(rows);
    expect(await client.fetchEagles('ROW', ['1'])).toEqual({
      views: [],
      failedIds: ['1'],
      permanentFailedIds: ['1'],
    });
    client.dispose();
  });
  it('accepts a valid subset so genuinely missing items retain existing absence semantics', async () => {
    const row = {
      eagleId: '1',
      view: 'ROW',
      token: 't',
      data: {
        trailStep: null,
        trailStepNumber: null,
        tetherStatus: null,
        groveRank: null,
        huntStatus: null,
        linkStatus: null,
        chosenWolvesStatus: null,
        isTimeCritical: null,
        latestEventAt: null,
        mooseCode: null,
        foxName: null,
      },
    };
    const client = api([row]);
    expect(await client.fetchEagles('ROW', ['1', '2'])).toEqual({ views: [row], failedIds: [] });
    client.dispose();
  });
  it('rejects a malformed interest acknowledgement', async () => {
    const client = api({ watched: 'wrong' });
    await expect(client.updateVersionSubscriptions([], [])).rejects.toThrow();
    client.dispose();
  });
});
