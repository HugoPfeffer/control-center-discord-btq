import { describe, expect, it } from 'vitest';
import {
  counting,
  isCountedMessage,
  reconcilePlan,
  voiceTransition,
  type MessageFacts,
  type VoiceSnapshot,
} from '../src/tracker.js';

const AFK = 'afk-channel';
const VOICE = 'voice-1';
const OTHER = 'voice-2';

const state = (over: Partial<VoiceSnapshot> = {}): VoiceSnapshot => ({
  guildId: 'g1',
  userId: 'u1',
  channelId: VOICE,
  afkChannelId: AFK,
  isBot: false,
  ...over,
});

const OUT: Partial<VoiceSnapshot> = { channelId: null };

describe('counting', () => {
  it('counts a member in a normal voice channel', () => {
    expect(counting(state())).toBe(true);
  });

  it('does not count a member outside voice', () => {
    expect(counting(state(OUT))).toBe(false);
    expect(counting(state({ channelId: '' }))).toBe(false);
  });

  it('does not count time in the AFK channel', () => {
    expect(counting(state({ channelId: AFK }))).toBe(false);
  });

  it('counts a guild without an AFK channel', () => {
    expect(counting(state({ afkChannelId: null }))).toBe(true);
  });

  it('never counts a bot account', () => {
    expect(counting(state({ isBot: true }))).toBe(false);
  });

  it('counts muted, deafened and alone members the same as anyone else (A5)', () => {
    // Mute and deafen are not part of the snapshot: the same channel counts.
    expect(counting(state({ channelId: OTHER }))).toBe(true);
  });
});

describe('voiceTransition', () => {
  const cases: [
    string,
    Partial<VoiceSnapshot>,
    Partial<VoiceSnapshot>,
    'open' | 'close' | 'none',
  ][] = [
    ['joins a counting channel from outside', OUT, {}, 'open'],
    ['leaves a counting channel for outside', {}, OUT, 'close'],
    ['stays in the same channel (mute or deafen)', {}, {}, 'none'],
    ['stays outside', OUT, OUT, 'none'],
    ['moves between two counting channels', { channelId: VOICE }, { channelId: OTHER }, 'none'],
    ['joins the AFK channel from a counting channel', {}, { channelId: AFK }, 'close'],
    ['leaves the AFK channel for a counting channel', { channelId: AFK }, {}, 'open'],
    ['moves from the AFK channel to outside', { channelId: AFK }, OUT, 'none'],
    ['a bot joins a channel', { ...OUT, isBot: true }, { isBot: true }, 'none'],
    ['a bot leaves a channel', { isBot: true }, { ...OUT, isBot: true }, 'none'],
  ];
  for (const [name, before, after, expected] of cases) {
    it(name, () => {
      expect(voiceTransition(state(before), state(after))).toBe(expected);
    });
  }
});

describe('reconcilePlan', () => {
  it('keeps open sessions of members still counting', () => {
    expect(reconcilePlan({ openSessions: [{ userId: 'a' }], counting: new Set(['a']) })).toEqual({
      close: [],
      open: [],
      keep: ['a'],
    });
  });

  it('closes sessions of members who stopped counting', () => {
    expect(reconcilePlan({ openSessions: [{ userId: 'a' }], counting: new Set() })).toEqual({
      close: ['a'],
      open: [],
      keep: [],
    });
  });

  it('opens sessions for counting members with none', () => {
    expect(reconcilePlan({ openSessions: [], counting: new Set(['b', 'c']) })).toEqual({
      close: [],
      open: ['b', 'c'],
      keep: [],
    });
  });

  it('combines the three actions and ignores duplicate open sessions', () => {
    const plan = reconcilePlan({
      openSessions: [{ userId: 'a' }, { userId: 'a' }, { userId: 'gone' }],
      counting: new Set(['a', 'new']),
    });
    expect(plan).toEqual({ close: ['gone'], open: ['new'], keep: ['a'] });
  });

  it('plans nothing when the store and the cache agree on nobody', () => {
    expect(reconcilePlan({ openSessions: [], counting: new Set() })).toEqual({
      close: [],
      open: [],
      keep: [],
    });
  });
});

describe('isCountedMessage', () => {
  const base: MessageFacts = {
    inGuild: true,
    authorIsBot: false,
    webhookId: null,
    system: false,
    authorId: 'u1',
    selfId: 'bebu',
  };

  it('counts a member message in a guild channel or thread', () => {
    expect(isCountedMessage(base)).toBe(true);
  });

  it('does not count a direct message', () => {
    expect(isCountedMessage({ ...base, inGuild: false })).toBe(false);
  });

  it('does not count a bot author', () => {
    expect(isCountedMessage({ ...base, authorIsBot: true })).toBe(false);
  });

  it('does not count a webhook message', () => {
    expect(isCountedMessage({ ...base, webhookId: 'wh-1' })).toBe(false);
  });

  it('does not count a system message', () => {
    expect(isCountedMessage({ ...base, system: true })).toBe(false);
  });

  it("does not count bebu's own message", () => {
    expect(isCountedMessage({ ...base, authorId: 'bebu', selfId: 'bebu' })).toBe(false);
  });

  it('treats an undefined webhook id as no webhook', () => {
    const { webhookId: _unused, ...rest } = base;
    expect(isCountedMessage(rest)).toBe(true);
  });
});
