import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { describe, it, expect } from 'vitest';
import { recordTrace, recordAll, type TraceFixture, type TraceCall } from './trace-harness';
import { secondLinePx } from './types';

const FIXTURE_PATH = path.join(__dirname, '__fixtures__/second-line-trace.json');
const BASELINE_PATH = path.join(__dirname, '__fixtures__/small-baseline-main.json');
const raw = fs.readFileSync(FIXTURE_PATH);
const fixture = JSON.parse(raw.toString('utf8')) as TraceFixture;
const baseline = JSON.parse(fs.readFileSync(BASELINE_PATH, 'utf8')) as Record<string, TraceCall[]>;

describe('second line size parity with the backend', () => {
  it('the shared fixture is the backend copy, byte for byte', () => {
    expect(crypto.createHash('sha256').update(raw).digest('hex')).toBe(
      'e5940e13173ae7c4fa4fed492510a07a0fcc7482f8678d42ac357fd5a5cc80c8',
    );
  });

  it('web renderers draw the same text, sizes and positions as the backend at small, medium and large', () => {
    const cases: Array<{ key: string; template: string; aspect: '4:5' | '1:1'; size: string; structured: Record<string, unknown> }> = [];
    for (const aspect of fixture.inputs.aspects) {
      for (const size of fixture.inputs.sizes) {
        for (const template of fixture.inputs.templates) {
          cases.push({ key: `${template}|${aspect}|${size}`, template, aspect, size, structured: {} });
        }
        for (const c of fixture.inputs.extraCases) {
          cases.push({ key: `${c.template}#${c.id}|${aspect}|${size}`, template: c.template, aspect, size, structured: c.structured });
        }
      }
    }
    expect(cases.length).toBe(Object.keys(fixture.trace).length);
    for (const c of cases) {
      const got = recordTrace(fixture, c.template, c.aspect, c.size, c.structured);
      expect({ key: c.key, calls: got }).toEqual({ key: c.key, calls: fixture.trace[c.key] });
    }
  });

  it('small and an unset size draw exactly what main drew before the setting existed', () => {
    // One named exception: the quote-card CTA spaced its letters with a plain
    // space, the backend uses a thin space (U+2009). The preview now matches the export.
    const thin = (all: Record<string, TraceCall[]>) =>
      Object.fromEntries(
        Object.entries(all).map(([k, v]) => [k, v.map(([t, f, x, y]) => [t.replace(/\u2009/g, ' '), f, x, y])]),
      );
    expect(thin(recordAll(fixture, undefined))).toEqual(baseline);
    expect(thin(recordAll(fixture, 'small'))).toEqual(baseline);
  });

  it('secondLinePx scales the base size like the backend table', () => {
    expect([28, 26].map((b) => ['small', 'medium', 'large'].map((s) => secondLinePx(b, s as 'small')))).toEqual([
      [28, 32, 36],
      [26, 30, 34],
    ]);
    expect(secondLinePx(28, undefined)).toBe(28);
  });
});
