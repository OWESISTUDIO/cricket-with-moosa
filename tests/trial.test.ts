import { describe, expect, it } from 'vitest';
import {
  TRIAL_MS,
  earliestTrial,
  fetchServerTime,
  parseTrialRecord,
  trialActiveAt,
  trialTopic,
  trialUntil,
} from '../src/pro/trial';

const DEVICE = 'AB12-CD34-EF';
const START = Date.UTC(2026, 11, 15, 10, 0, 0);

describe('3-day free trial', () => {
  it('topic is keyed by the phone code, dashes out', () => {
    expect(trialTopic(DEVICE)).toBe('cricketwithmoosa/v1/trial/AB12CD34EF');
    expect(trialTopic(' ab12-cd34-ef ')).toBe('cricketwithmoosa/v1/trial/AB12CD34EF');
  });

  it('expiry is exactly 3 days after the server start', () => {
    expect(trialUntil(START)).toBe(START + TRIAL_MS);
    expect(trialActiveAt({ device: DEVICE, startedAt: START }, START)).toBe(true);
    expect(trialActiveAt({ device: DEVICE, startedAt: START }, START + TRIAL_MS - 1)).toBe(true);
    expect(trialActiveAt({ device: DEVICE, startedAt: START }, START + TRIAL_MS)).toBe(false);
    expect(trialActiveAt(null, START)).toBe(false);
  });

  it('a record for another phone, or a nonsense start, is refused', () => {
    const wire = (v: unknown) => JSON.stringify(v);
    expect(parseTrialRecord(wire({ v: 1, device: DEVICE, startedAt: START }), DEVICE))
      .toEqual({ device: DEVICE, startedAt: START });
    expect(parseTrialRecord(wire({ v: 1, device: 'ZZ99-YY88-XX', startedAt: START }), DEVICE)).toBeNull();
    expect(parseTrialRecord(wire({ v: 1, device: DEVICE, startedAt: 'now' }), DEVICE)).toBeNull();
    expect(parseTrialRecord(wire({ v: 1, device: DEVICE, startedAt: Date.UTC(2020, 0, 1) }), DEVICE)).toBeNull();
    expect(parseTrialRecord('not json', DEVICE)).toBeNull();
    expect(parseTrialRecord('', DEVICE)).toBeNull();
  });

  it('the earliest start wins, so a later record never extends a trial', () => {
    const early = { device: DEVICE, startedAt: START };
    const late = { device: DEVICE, startedAt: START + 2 * 24 * 3600_000 };
    expect(earliestTrial([late, early])).toEqual(early);
    expect(earliestTrial([null, late])).toEqual(late);
    expect(earliestTrial([null, null])).toBeNull();
  });

  it('server time comes from the site Date header, never the phone clock', async () => {
    const ok = (async () => ({
      headers: { get: (n: string) => (n === 'date' ? new Date(START).toUTCString() : null) },
    })) as unknown as typeof fetch;
    expect(await fetchServerTime(ok)).toBe(START);
    const offline = (async () => {
      throw new Error('offline');
    }) as unknown as typeof fetch;
    expect(await fetchServerTime(offline)).toBeNull();
    const noDate = (async () => ({ headers: { get: () => null } })) as unknown as typeof fetch;
    expect(await fetchServerTime(noDate)).toBeNull();
  });
});
