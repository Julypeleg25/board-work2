import { describe, expect, it } from 'vitest';
import { HealthController } from '../../../src/api/http/health.controller';

describe('HealthController', () => {
  describe('liveness', () => {
    it('is ok', () => {
      expect(new HealthController().getLiveness()).toEqual({ status: 'ok' });
    });
  });

  describe('readiness', () => {
    it('is ok', () => {
      expect(new HealthController().getReadiness()).toEqual({ status: 'ok' });
    });
  });
});
