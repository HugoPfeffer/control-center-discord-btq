import { describe, expect, it } from 'vitest';
import { changedKeys, pointerKey, rebaseDraft, valueAtPointer } from './configDraft';

describe('rebaseDraft', () => {
  it('takes the server value for a key the user did not edit', () => {
    expect(rebaseDraft({ a: 1, b: 'x' }, { a: 1, b: 'x' }, { a: 2, b: 'x' })).toEqual({
      draft: { a: 2, b: 'x' },
      conflict: false,
    });
  });

  it('keeps the draft value for a key the user edited', () => {
    expect(rebaseDraft({ a: 1, b: 'x' }, { a: 1, b: 'mine' }, { a: 2, b: 'x' })).toEqual({
      draft: { a: 2, b: 'mine' },
      conflict: false,
    });
  });

  it('adds a key that appeared on the server', () => {
    expect(rebaseDraft({ a: 1 }, { a: 1 }, { a: 1, c: 3 })).toEqual({
      draft: { a: 1, c: 3 },
      conflict: false,
    });
  });

  it('removes a key that disappeared on the server when the user did not edit it', () => {
    expect(rebaseDraft({ a: 1, b: 2 }, { a: 1, b: 2 }, { a: 1 })).toEqual({
      draft: { a: 1 },
      conflict: false,
    });
  });

  it('keeps a key the user edited even though the server removed it, and reports a conflict', () => {
    expect(rebaseDraft({ a: 1, b: 2 }, { a: 1, b: 5 }, { a: 1 })).toEqual({
      draft: { a: 1, b: 5 },
      conflict: true,
    });
  });

  it('keeps a key the user added and reports a conflict when the server added the same key', () => {
    expect(rebaseDraft({}, { n: 'new' }, { n: 'other' })).toEqual({
      draft: { n: 'new' },
      conflict: true,
    });
  });

  it('reports a conflict when an edited key also changed on the server', () => {
    expect(rebaseDraft({ a: 1, b: 1 }, { a: 'mine', b: 1 }, { a: 2, b: 1 })).toEqual({
      draft: { a: 'mine', b: 1 },
      conflict: true,
    });
  });

  it('makes the draft equal the server and reports no conflict when nothing was edited', () => {
    const server = { a: 2, b: { c: [2] }, d: true };
    const result = rebaseDraft({ a: 1, b: { c: [1] } }, { a: 1, b: { c: [1] } }, server);
    expect(result).toEqual({ draft: server, conflict: false });
  });
});

describe('changedKeys', () => {
  it('lists the top-level keys whose value differs, including keys added or removed', () => {
    expect(changedKeys({ a: 1, b: { x: 1 }, c: 3 }, { a: 1, b: { x: 2 }, d: 4 }).sort()).toEqual([
      'b',
      'c',
      'd',
    ]);
  });

  it('is empty for equal documents', () => {
    expect(changedKeys({ a: [1, 2] }, { a: [1, 2] })).toEqual([]);
  });
});

describe('pointerKey', () => {
  it('returns the top-level key a JSON pointer starts in', () => {
    expect(pointerKey('/greeting')).toBe('greeting');
    expect(pointerKey('/mode/0/name')).toBe('mode');
    expect(pointerKey('/a~1b')).toBe('a/b');
    expect(pointerKey('')).toBe('');
  });
});

describe('valueAtPointer', () => {
  const doc = {
    embed: { title: 'Hi', url: 'https://a' },
    adjustments: [{ reason: 'a' }, { reason: 'b/c' }],
  };

  it('reaches nested objects and array items', () => {
    expect(valueAtPointer(doc, '/embed/title')).toBe('Hi');
    expect(valueAtPointer(doc, '/adjustments/1/reason')).toBe('b/c');
  });

  it('unescapes pointer segments', () => {
    expect(valueAtPointer({ 'a/b': 1, 'c~d': 2 }, '/a~1b')).toBe(1);
    expect(valueAtPointer({ 'a/b': 1, 'c~d': 2 }, '/c~0d')).toBe(2);
  });

  it('is undefined for a missing path and the document for the empty pointer', () => {
    expect(valueAtPointer(doc, '/embed/missing/deeper')).toBeUndefined();
    expect(valueAtPointer(doc, '')).toBe(doc);
  });
});
