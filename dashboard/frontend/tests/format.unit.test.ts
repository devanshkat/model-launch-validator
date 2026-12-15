import { describe, it, expect } from 'vitest';
import { duration, percent, money, tone, human, describeError } from '../src/lib/format';

describe('display helpers', () => {
  it('handles missing, zero, and virtual duration values', () => {
    expect(duration(null)).toBe('—');
    expect(duration(0)).toBe('0.00 ms');
    expect(duration(17000)).toBe('17.00 s');
  });
  it('does not substitute zero for missing data', () => {
    expect(percent(null)).toBe('—');
    expect(percent(.75)).toBe('75%');
    expect(money(undefined)).toBe('—');
    expect(money('0')).toBe('$0');
  });
  it('distinguishes verdict tones', () => {
    expect(tone('INCONCLUSIVE')).toBe('warn');
    expect(tone('REGRESSION')).toBe('bad');
    expect(tone('PASS')).toBe('good');
  });
  it('formats identifiers and errors', () => {
    expect(human('tool_argument_schema')).toBe('tool argument schema');
    expect(describeError(new Error('bounded failure'))).toBe('bounded failure');
  });
});
