import { describe, expect, it } from 'vitest';
import {
  classChanged,
  classify,
  isCountedMessage,
  isMuted,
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
  muted: false,
  ...over,
});

const OUT: Partial<VoiceSnapshot> = { channelId: null };
const MUTED: Partial<VoiceSnapshot> = { muted: true };

describe('isMuted', () => {
  it.each(['selfMute', 'selfDeaf', 'serverMute', 'serverDeaf'] as const)(
    'is true for %s alone, whoever set it',
    (flag) => {
      expect(isMuted({ [flag]: true })).toBe(true);
      expect(isMuted({ [flag]: false })).toBe(false);
    },
  );

  it('does not take an unknown flag for a mute', () => {
    expect(isMuted({})).toBe(false);
    expect(isMuted({ selfMute: null, selfDeaf: null, serverMute: null, serverDeaf: null })).toBe(
      false,
    );
  });

  it('makes no exception for camera or screen share, and does not take a stage listener for muted', () => {
    const sharing = { selfMute: true, selfVideo: true, streaming: true };
    const listener = { selfMute: false, suppress: true };
    expect(isMuted(sharing)).toBe(true);
    expect(isMuted(listener)).toBe(false);
  });
});

describe('classify', () => {
  it('is active in a normal voice channel, with or without an AFK channel in the guild', () => {
    expect(classify(state())).toBe('active');
    expect(classify(state({ afkChannelId: null }))).toBe('active');
  });

  it('is muted in a normal voice channel when muted', () => {
    expect(classify(state(MUTED))).toBe('muted');
    expect(classify(state({ ...MUTED, channelId: OTHER }))).toBe('muted');
  });

  it('is none outside voice, in the AFK channel and for bots, muted or not', () => {
    for (const muted of [false, true]) {
      expect(classify(state({ ...OUT, muted }))).toBe('none');
      expect(classify(state({ channelId: '', muted }))).toBe('none');
      expect(classify(state({ channelId: AFK, muted }))).toBe('none');
      expect(classify(state({ isBot: true, muted }))).toBe('none');
    }
  });
});

describe('classChanged', () => {
  const cases: [string, Partial<VoiceSnapshot>, Partial<VoiceSnapshot>, boolean][] = [
    ['joins a counting channel from outside', OUT, {}, true],
    ['joins already muted', OUT, MUTED, true],
    ['leaves a counting channel for outside', {}, OUT, true],
    ['mutes', {}, MUTED, true],
    ['unmutes', MUTED, {}, true],
    ['stays muted and changes channel', MUTED, { ...MUTED, channelId: OTHER }, false],
    ['stays in the same channel', {}, {}, false],
    ['stays outside', OUT, OUT, false],
    ['moves between two counting channels', { channelId: VOICE }, { channelId: OTHER }, false],
    ['joins the AFK channel from a counting channel', {}, { channelId: AFK }, true],
    ['leaves the AFK channel for a counting channel', { channelId: AFK }, {}, true],
    ['mutes in the AFK channel', { channelId: AFK }, { ...MUTED, channelId: AFK }, false],
    ['moves from the AFK channel to outside', { channelId: AFK }, OUT, false],
    ['a bot joins a channel', { ...OUT, isBot: true }, { isBot: true }, false],
  ];
  it.each(cases)('%s', (_name, before, after, expected) => {
    expect(classChanged(state(before), state(after))).toBe(expected);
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
