import { beforeEach, describe, expect, it } from 'vitest';
import { clearLog, errorText, formatLog, logError, readLog, useLogStorage } from '../src/features/errorlog';

const fake = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
};

describe('error log', () => {
  beforeEach(() => useLogStorage(fake()));

  it('records and reads back', () => {
    logError('open', new Error('boom'));
    const l = readLog();
    expect(l).toHaveLength(1);
    expect(l[0].where).toBe('open');
    expect(l[0].msg).toBe('Error: boom');
  });

  it('keeps only the last 50', () => {
    for (let i = 0; i < 70; i++) logError('x', `e${i}`);
    const l = readLog();
    expect(l).toHaveLength(50);
    expect(l[0].msg).toBe('e20');
    expect(l[49].msg).toBe('e69');
  });

  it('works without storage and survives broken storage', () => {
    useLogStorage(null);
    logError('a', 'one');
    expect(readLog()).toHaveLength(1);
    const broken = fake();
    broken.setItem('pdf-reader-errorlog', '{not json');
    useLogStorage(broken);
    expect(readLog()).toEqual([]);
    logError('a', 'two');
    expect(readLog()).toHaveLength(1);
  });

  it('clear and format', () => {
    logError('open', 'x');
    expect(formatLog(readLog(), 'head')).toMatch(/^head\n.* \[open\] x$/);
    clearLog();
    expect(readLog()).toEqual([]);
  });

  it('turns odd values into text', () => {
    expect(errorText({ a: 1 })).toBe('{"a":1}');
    expect(errorText('s')).toBe('s');
    expect(errorText('z'.repeat(2000)).length).toBe(600);
  });
});
