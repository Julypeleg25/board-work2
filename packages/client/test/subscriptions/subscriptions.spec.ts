import { describe, expect, it, vi } from 'vitest';
import { MAX_RETRY_DELAY_MS, NETWORK_RETRY_BASE_MS } from '../../src/subscriptions/retry-defaults';
import { getRetryDelayMs } from '../../src/subscriptions/retry-delay.utils';
import { isDefiniteWatchRejection, shouldRetryRequest } from '../../src/subscriptions/retry-policy';
import { SubscriptionSet, type SubscriptionRequest } from '../../src/subscriptions/subscription-set';
import { HerdGraphQLError, HerdSocketClosedError } from '../../src/transport/herd-socket';
import { isPermanentSocketClosure } from '../../src/transport/socket-close.codec';

describe('SubscriptionSet', () => {
  const createSet = () => {
    const closeByKey = new Map<string, ReturnType<typeof vi.fn>>();
    const open = vi.fn((request: SubscriptionRequest) => {
      const close = vi.fn();
      closeByKey.set(`${request.key}:${request.queryKey}`, close);

      return close;
    });
    const released = vi.fn();

    return { subscriptions: new SubscriptionSet(open, released), open, released, closeByKey };
  };

  it('opens a subscription for every new request', () => {
    const { subscriptions, open } = createSet();

    subscriptions.sync([
      { key: 'a', queryKey: 'q1' },
      { key: 'b', queryKey: 'q1' },
    ]);

    expect(open).toHaveBeenCalledTimes(2);
  });

  it('leaves a subscription alone while its request is unchanged', () => {
    const { subscriptions, open, closeByKey } = createSet();

    subscriptions.sync([{ key: 'a', queryKey: 'q1' }]);
    subscriptions.sync([{ key: 'a', queryKey: 'q1' }]);

    expect(open).toHaveBeenCalledTimes(1);
    expect(closeByKey.get('a:q1')).not.toHaveBeenCalled();
  });

  it('closes and reopens a subscription whose query changed, without releasing its key', () => {
    const { subscriptions, open, released, closeByKey } = createSet();

    subscriptions.sync([{ key: 'a', queryKey: 'q1' }]);
    subscriptions.sync([{ key: 'a', queryKey: 'q2' }]);

    expect(closeByKey.get('a:q1')).toHaveBeenCalledTimes(1);
    expect(open).toHaveBeenLastCalledWith({ key: 'a', queryKey: 'q2' });
    expect(released).not.toHaveBeenCalled();
  });

  it('closes the old subscription before it opens the new one', () => {
    const events: string[] = [];
    const subscriptions = new SubscriptionSet<SubscriptionRequest>(({ queryKey }) => {
      events.push(`open ${queryKey}`);

      return () => events.push(`close ${queryKey}`);
    });

    subscriptions.sync([{ key: 'a', queryKey: 'q1' }]);
    subscriptions.sync([{ key: 'a', queryKey: 'q2' }]);

    expect(events).toEqual(['open q1', 'close q1', 'open q2']);
  });

  it('closes and releases a subscription that is no longer requested', () => {
    const { subscriptions, released, closeByKey } = createSet();

    subscriptions.sync([
      { key: 'a', queryKey: 'q1' },
      { key: 'b', queryKey: 'q1' },
    ]);
    subscriptions.sync([{ key: 'b', queryKey: 'q1' }]);

    expect(closeByKey.get('a:q1')).toHaveBeenCalledTimes(1);
    expect(closeByKey.get('b:q1')).not.toHaveBeenCalled();
    expect(released).toHaveBeenCalledExactlyOnceWith('a');
  });

  it('closes every subscription on dispose, and can be used again afterwards', () => {
    const { subscriptions, open, closeByKey } = createSet();
    subscriptions.sync([{ key: 'a', queryKey: 'q1' }]);
    const closeFirstSubscription = closeByKey.get('a:q1');

    subscriptions.dispose();
    subscriptions.sync([{ key: 'a', queryKey: 'q1' }]);

    expect(closeFirstSubscription).toHaveBeenCalledTimes(1);
    expect(open).toHaveBeenCalledTimes(2);
  });
});

describe('getRetryDelayMs', () => {
  it('doubles the upper limit with every retry, up to the maximum', () => {
    const almostOne = () => 0.999999;

    expect(getRetryDelayMs(0, 500, 30_000, almostOne)).toBe(499);
    expect(getRetryDelayMs(1, 500, 30_000, almostOne)).toBe(999);
    expect(getRetryDelayMs(3, 500, 30_000, almostOne)).toBe(3999);
    expect(getRetryDelayMs(20, 500, 30_000, almostOne)).toBe(29_999);
  });

  it('picks a random delay below the limit, so clients do not all retry together', () => {
    expect(getRetryDelayMs(2, 500, 30_000, () => 0.5)).toBe(1000);
  });

  it('never returns less than one millisecond', () => {
    expect(getRetryDelayMs(0, 500, 30_000, () => 0)).toBe(1);
  });

  it('stays within the default limits with the default random source', () => {
    for (let retryIndex = 0; retryIndex < 12; retryIndex += 1) {
      const delayMs = getRetryDelayMs(retryIndex, NETWORK_RETRY_BASE_MS, MAX_RETRY_DELAY_MS);

      expect(delayMs).toBeGreaterThanOrEqual(1);
      expect(delayMs).toBeLessThan(MAX_RETRY_DELAY_MS);
    }
  });
});

describe('isPermanentSocketClosure', () => {
  it('treats protocol, policy and authorization closures as permanent', () => {
    for (const code of [1002, 1003, 1007, 1008, 1009, 1010, 4004, 4005, 4400, 4401, 4403, 4406, 4409, 4429]) {
      expect(isPermanentSocketClosure(code)).toBe(true);
    }
  });

  it('treats ordinary and server-side closures as temporary', () => {
    for (const code of [1000, 1001, 1006, 1011, 1012, 1013, 4408, 4499, 4500]) {
      expect(isPermanentSocketClosure(code)).toBe(false);
    }
  });
});

describe('shouldRetryRequest', () => {
  it('retries after a temporary socket closure and not after a permanent one', () => {
    expect(shouldRetryRequest(new HerdSocketClosedError(1001, 'Going away'))).toBe(true);
    expect(shouldRetryRequest(new HerdSocketClosedError(4401, 'Unauthorized'))).toBe(false);
  });

  it('does not retry a request the server rejected for its input or for access', () => {
    for (const code of ['BAD_USER_INPUT', 'GRAPHQL_VALIDATION_FAILED', 'UNAUTHENTICATED', 'FORBIDDEN']) {
      expect(shouldRetryRequest(new HerdGraphQLError('rejected', [code]))).toBe(false);
    }
    expect(shouldRetryRequest(new HerdGraphQLError('rejected', ['INTERNAL_SERVER_ERROR', 'FORBIDDEN']))).toBe(
      false,
    );
  });

  it('retries server failures, timeouts and unknown errors', () => {
    expect(shouldRetryRequest(new HerdGraphQLError('failed', ['INTERNAL_SERVER_ERROR']))).toBe(true);
    expect(shouldRetryRequest(new HerdGraphQLError('no answer', ['TIMEOUT']))).toBe(true);
    expect(shouldRetryRequest(new Error('network'))).toBe(true);
    expect(shouldRetryRequest('text')).toBe(true);
  });
});

describe('isDefiniteWatchRejection', () => {
  it('is true when every error code says the server did not apply the change', () => {
    expect(isDefiniteWatchRejection(new HerdGraphQLError('rejected', ['BAD_USER_INPUT']))).toBe(true);
    expect(
      isDefiniteWatchRejection(new HerdGraphQLError('rejected', ['ENTITY_VERSION_CHANGES_STREAM_REQUIRED'])),
    ).toBe(true);
  });

  it('is false when the server may have applied the change', () => {
    expect(isDefiniteWatchRejection(new HerdGraphQLError('failed', ['INTERNAL_SERVER_ERROR']))).toBe(false);
    expect(isDefiniteWatchRejection(new HerdGraphQLError('failed', ['BAD_USER_INPUT', 'TIMEOUT']))).toBe(
      false,
    );
    expect(isDefiniteWatchRejection(new HerdSocketClosedError(1006, ''))).toBe(false);
    expect(isDefiniteWatchRejection(new Error('network'))).toBe(false);
  });
});

describe('transport errors', () => {
  it('describes a socket closure by its code and reason', () => {
    expect(new HerdSocketClosedError(1001, 'Going away').message).toBe('socket closed (1001: Going away)');
    expect(new HerdSocketClosedError(1006, '').message).toBe('socket closed (1006)');
    expect(new HerdSocketClosedError(4401, '').permanent).toBe(true);
  });

  it('keeps the error codes of a GraphQL error', () => {
    const error = new HerdGraphQLError('rejected', ['BAD_USER_INPUT']);

    expect(error).toMatchObject({ name: 'HerdGraphQLError', message: 'rejected', codes: ['BAD_USER_INPUT'] });
  });
});
