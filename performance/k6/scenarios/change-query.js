// What does a user cost who keeps changing the grouping, the sort and the filters of a board?
//
// Each client opens one socket, the filter panel of its board and the board. Every THINK_MS it changes the board's
// query: the old subscription is ended and the new one started, with the same board id, as the real client does.
// Every third change is followed after ABANDON_AFTER_MS by another one, before its result can be used: a user
// who clicks through options. The service must drop the work of an abandoned query.
//
//   board_first_result_ms            from a change of the query to its result
//   filter_options_first_result_ms   the filter panel
//   query_changes_abandoned          changes that were replaced before their result arrived
//
// Map: stages A1 to A3, then B6, B7 and B9 of docs/09-latency-stages-and-measurement.md.
import { Counter } from 'k6/metrics';
import { setTimeout } from 'k6/timers';
import { boardQuery, boardQueryOfSelection } from '../lib/boards.js';
import {
  CORRECTNESS_THRESHOLDS,
  openSocket,
  subscribeToBoard,
  subscribeToFilterOptions,
} from '../lib/client.js';
import { settings } from '../lib/settings.js';

const thinkMs = Number(__ENV.THINK_MS || 2000);
const abandonAfterMs = Number(__ENV.ABANDON_AFTER_MS || 10);
const holdMs = (settings.rampSeconds + settings.durationSeconds) * 1000;
const queryChanges = new Counter('query_changes');
const queryChangesAbandoned = new Counter('query_changes_abandoned');

export const options = {
  scenarios: {
    clients: {
      executor: 'per-vu-iterations',
      vus: settings.users,
      iterations: 1,
      maxDuration: settings.rampSeconds + settings.durationSeconds + 60 + 's',
    },
  },
  thresholds: CORRECTNESS_THRESHOLDS,
};

export default function () {
  const startDelayMs = ((__VU - 1) / settings.users) * settings.rampSeconds * 1000;
  const { selection } = boardQuery(__VU);

  setTimeout(() => {
    openSocket((socket) => {
      let changeNumber = 0;
      let endBoardSubscription = () => {};
      let hasResult = true;

      const changeQuery = () => {
        if (socket.closed) return;
        if (!hasResult) queryChangesAbandoned.add(1);
        endBoardSubscription();
        hasResult = false;
        changeNumber++;
        queryChanges.add(1);
        endBoardSubscription = subscribeToBoard(
          socket,
          'board-' + __VU,
          boardQueryOfSelection(selection, __VU + changeNumber),
          () => (hasResult = true),
        );
        setTimeout(changeQuery, changeNumber % 3 === 0 ? abandonAfterMs : thinkMs);
      };

      subscribeToFilterOptions(socket, { characterType: settings.characterType, selection });
      changeQuery();
      setTimeout(() => socket.close(), holdMs - startDelayMs);
    });
  }, startDelayMs);
}
