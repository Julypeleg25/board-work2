import { CharacterType } from '@herd/models';
import { characterType, serviceUrl } from './app.config';

describe('characterType', () => {
  it('takes each of the five character types from the page address', () => {
    for (const value of Object.values(CharacterType)) {
      expect(characterType({ search: `?characterType=${value}` })).toBe(value);
    }
  });

  it('does not start without a character type and does not fall back to one', () => {
    for (const search of [
      '',
      '?characterType=',
      '?characterType=ACTIVE',
      '?characterType=LOCAL',
      '?characterType=0',
    ]) {
      expect(() => characterType({ search })).toThrow(/characterType/);
    }
  });
});

describe('serviceUrl (WEB-01, WEB-02)', () => {
  const page = (protocol: string, search = '') => ({ protocol, host: 'boards.example:8443', search });

  it('uses the page origin, with wss under https', () => {
    expect(serviceUrl(page('https:'), false)).toBe('wss://boards.example:8443/graphql');
    expect(serviceUrl(page('http:'), false)).toBe('ws://boards.example:8443/graphql');
  });

  it('ignores a ?service= override outside development', () => {
    expect(serviceUrl(page('https:', '?service=wss://elsewhere/graphql'), false)).toBe(
      'wss://boards.example:8443/graphql',
    );
  });

  it('honours a WebSocket override in development only', () => {
    expect(serviceUrl(page('http:', '?service=ws://127.0.0.1:3999/graphql'), true)).toBe(
      'ws://127.0.0.1:3999/graphql',
    );
    expect(serviceUrl(page('http:', '?service=javascript:alert(1)'), true)).toBe(
      'ws://boards.example:8443/graphql',
    );
  });
});
