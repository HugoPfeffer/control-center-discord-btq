import { describe, expect, it } from 'vitest';
import { greet } from '../src/greet.js';

describe('greet', () => {
  it('uses the configured greeting word', () => {
    expect(greet('Hello', 'Hugo')).toBe('Hello, Hugo!');
    expect(greet('Oi', 'Hugo')).toBe('Oi, Hugo!');
  });
});
