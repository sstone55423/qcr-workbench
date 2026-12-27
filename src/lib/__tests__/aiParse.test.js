import { describe, it, expect } from 'vitest';
import { parseResult, escapeControlCharsInJsonStrings } from '@/lib/ai';

// Text-based AI providers are asked for JSON in the prompt and their answer is
// parsed here. The one defect seen in practice — raw line breaks inside a
// string — is repaired; anything else still fails, with the original error.
const schema = { type: 'object' };

describe('parseResult', () => {
  it('returns plain text untouched when no structure was asked for', () => {
    expect(parseResult('OK', null)).toBe('OK');
    expect(parseResult('{"not":"parsed"}', null)).toBe('{"not":"parsed"}');
  });

  it('parses a well-formed answer, with or without prose or code fences around it', () => {
    expect(parseResult('{"a":1}', schema)).toEqual({ a: 1 });
    expect(parseResult('Here you go:\n```json\n{"a":1}\n```\nHope that helps.', schema)).toEqual({ a: 1 });
    expect(parseResult('{\n  "a": [1, 2],\n\t"b": "x"\n}', schema)).toEqual({ a: [1, 2], b: 'x' });
  });

  it('accepts raw line breaks and tabs inside a string, keeping them as text', () => {
    const answer = '{"narrative":"First paragraph.\n\nSecond paragraph.\tTabbed.\r\nThird.","key_risks":["One\ntwo"]}';
    expect(() => JSON.parse(answer)).toThrow(); // not valid JSON as it stands
    expect(parseResult(answer, schema)).toEqual({
      narrative: 'First paragraph.\n\nSecond paragraph.\tTabbed.\r\nThird.',
      key_risks: ['One\ntwo'],
    });
  });

  it('is not fooled by escaped quotes or backslashes next to a line break', () => {
    const answer = '{"a":"She said \\"stop\\"\nthen left","b":"ends with a backslash \\\\","c":"after\nit"}';
    expect(parseResult(answer, schema)).toEqual({
      a: 'She said "stop"\nthen left',
      b: 'ends with a backslash \\',
      c: 'after\nit',
    });
  });

  it('still fails on an answer that is broken some other way, reporting the original error', () => {
    const truncated = '{"narrative":"Cut off mid-sent';
    let strict;
    try { JSON.parse(truncated); } catch (e) { strict = e.message; }
    expect(() => parseResult(truncated, schema)).toThrow(strict);
    expect(() => parseResult('{"a": 1,}', schema)).toThrow();
    expect(() => parseResult('no json here', schema)).toThrow();
  });
});

describe('escapeControlCharsInJsonStrings', () => {
  it('leaves valid JSON exactly as it was', () => {
    for (const value of [{ a: 'x\ny', b: ['\t', '"', '\\'], c: { d: null } }, [], 'plain']) {
      const pretty = JSON.stringify(value, null, 2); // line breaks between tokens, none inside strings
      expect(escapeControlCharsInJsonStrings(pretty)).toBe(pretty);
    }
  });

  it('escapes only the control characters that sit inside strings', () => {
    expect(escapeControlCharsInJsonStrings('{\n"a":"x\ny"\n}')).toBe('{\n"a":"x\\ny"\n}');
    expect(escapeControlCharsInJsonStrings('{"a":"bell\u0007"}')).toBe('{"a":"bell\\u0007"}');
  });

  it('keeps characters outside the basic plane whole', () => {
    expect(JSON.parse(escapeControlCharsInJsonStrings('{"a":"😀\né"}'))).toEqual({ a: '😀\né' });
  });
});
