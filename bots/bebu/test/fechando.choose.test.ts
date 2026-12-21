import { describe, expect, it } from 'vitest';
import {
  chooseChannel,
  type ChannelChoice,
  humansIn,
  isEligible,
  type BotPermissions,
  type ChannelFacts,
  type GuildSnapshot,
  type MemberFacts,
} from '../src/fechando/choose.js';

const ALL: BotPermissions = { view: true, connect: true, speak: true, moveMembers: false };
const WATCHED = new Set(['w1', 'w2', 'w3', 'w4']);

/** The chosen channel id, or undefined when the choice skipped. */
const pick = (choice: ChannelChoice): string | undefined =>
  'skip' in choice ? undefined : choice.channelId;

const human = (userId: string): MemberFacts => ({ userId, isBot: false });
const bot = (userId: string): MemberFacts => ({ userId, isBot: true });

/** A normal voice channel: in no category at position 0, with the given members and permissions. */
const channel = (id: string, over: Partial<ChannelFacts> = {}): ChannelFacts => ({
  id,
  kind: 'voice',
  isAfk: false,
  categoryPosition: null,
  position: 0,
  userLimit: 0,
  bot: ALL,
  members: [],
  ...over,
});

const guild = (
  channels: ChannelFacts[],
  botVoiceChannelId: string | null = null,
): GuildSnapshot => ({
  channels,
  botVoiceChannelId,
});

describe('chooseChannel: the brief scenarios', () => {
  it('chooses the only channel with a watched member', () => {
    const snap = guild([
      channel('c1', { members: [human('w1'), human('x')] }),
      channel('c2', { members: [human('x')] }),
    ]);
    expect(chooseChannel(snap, WATCHED)).toEqual({
      channelId: 'c1',
      watchedCount: 1,
      humanCount: 2,
    });
  });

  it('prefers the channel with more watched members, even with fewer humans overall', () => {
    const snap = guild([
      channel('c1', { members: [human('w1'), human('x1'), human('x2'), human('x3')] }),
      channel('c2', { members: [human('w2'), human('w3')] }),
    ]);
    expect(chooseChannel(snap, WATCHED)).toEqual({
      channelId: 'c2',
      watchedCount: 2,
      humanCount: 2,
    });
  });

  it('ignores unwatched members when counting the watched ones', () => {
    const snap = guild([
      channel('c1', { members: [human('x1'), human('x2'), human('x3')] }),
      channel('c2', { members: [human('w1')] }),
    ]);
    expect(pick(chooseChannel(snap, WATCHED))).toBe('c2');
  });

  it('counts muted and deafened members like any other member', () => {
    // A muted or deafened watched member is still a member in the channel.
    const snap = guild([channel('c1', { members: [human('w1')] })]);
    expect(chooseChannel(snap, WATCHED)).toMatchObject({ channelId: 'c1', watchedCount: 1 });
  });

  it('never counts a bot, watched or not, toward the watched or human numbers', () => {
    const snap = guild([
      channel('c1', { members: [bot('w1'), bot('w2'), bot('w3'), human('w4')] }),
      channel('c2', { members: [human('w1'), human('x1')] }),
    ]);
    expect(chooseChannel(snap, WATCHED)).toEqual({
      channelId: 'c2',
      watchedCount: 1,
      humanCount: 2,
    });
  });

  it('skips when no watched member is in any eligible voice channel', () => {
    const snap = guild([channel('c1', { members: [human('x1')] }), channel('c2')]);
    expect(chooseChannel(snap, WATCHED)).toEqual({ skip: 'no_watched_in_voice' });
  });

  it('skips when the watched list is empty', () => {
    const snap = guild([channel('c1', { members: [human('w1')] })]);
    expect(chooseChannel(snap, new Set())).toEqual({ skip: 'no_watched_in_voice' });
  });
});

describe('chooseChannel: tie-breaks', () => {
  it('breaks a tie on watched members by the number of humans', () => {
    const snap = guild([
      channel('c1', { members: [human('w1'), human('x1')] }),
      channel('c2', { members: [human('w2'), human('x1'), human('x2')] }),
    ]);
    expect(pick(chooseChannel(snap, WATCHED))).toBe('c2');
  });

  it('breaks a tie on watched and humans by the channel list: no category first', () => {
    const snap = guild([
      channel('c-cat', { categoryPosition: 0, position: 0, members: [human('w1')] }),
      channel('c-none', { categoryPosition: null, position: 5, members: [human('w2')] }),
    ]);
    expect(pick(chooseChannel(snap, WATCHED))).toBe('c-none');
  });

  it('breaks a tie by category position before channel position', () => {
    const snap = guild([
      channel('c-late-cat', { categoryPosition: 2, position: 0, members: [human('w1')] }),
      channel('c-early-cat', { categoryPosition: 1, position: 9, members: [human('w2')] }),
    ]);
    expect(pick(chooseChannel(snap, WATCHED))).toBe('c-early-cat');
  });

  it('breaks a tie within a category by channel position', () => {
    const snap = guild([
      channel('c-b', { categoryPosition: 1, position: 4, members: [human('w1')] }),
      channel('c-a', { categoryPosition: 1, position: 2, members: [human('w2')] }),
    ]);
    expect(pick(chooseChannel(snap, WATCHED))).toBe('c-a');
  });

  it('breaks the last tie by the lowest id, comparing snowflakes as numbers', () => {
    const snap = guild([
      channel('20000000000000000', { position: 1, members: [human('w1')] }),
      channel('100000000000000000', { position: 1, members: [human('w2')] }),
    ]);
    expect(pick(chooseChannel(snap, WATCHED))).toBe('20000000000000000');
  });

  it('gives the same answer whatever order the channels come in', () => {
    const channels = [
      channel('c1', { categoryPosition: 0, position: 1, members: [human('w1')] }),
      channel('c2', { categoryPosition: 0, position: 0, members: [human('w2')] }),
    ];
    expect(pick(chooseChannel(guild(channels), WATCHED))).toBe('c2');
    expect(pick(chooseChannel(guild([...channels].reverse()), WATCHED))).toBe('c2');
  });
});

describe('isEligible and chooseChannel: what bebu may use', () => {
  it('excludes stage channels', () => {
    const snap = guild([channel('stage', { kind: 'stage', members: [human('w1')] })]);
    expect(chooseChannel(snap, WATCHED)).toEqual({ skip: 'no_watched_in_voice' });
  });

  it('excludes the AFK channel', () => {
    const snap = guild([channel('afk', { isAfk: true, members: [human('w1')] })]);
    expect(chooseChannel(snap, WATCHED)).toEqual({ skip: 'no_watched_in_voice' });
  });

  it('excludes a channel bebu cannot view, connect to or speak in', () => {
    for (const missing of ['view', 'connect', 'speak'] as const) {
      const bot: BotPermissions = { ...ALL, [missing]: false };
      const c = channel('c1', { bot, members: [human('w1')] });
      expect(isEligible(c), missing).toBe(false);
      expect(chooseChannel(guild([c]), WATCHED), missing).toEqual({ skip: 'no_watched_in_voice' });
    }
  });

  it('keeps an eligible channel when another channel is not', () => {
    const snap = guild([
      channel('hidden', { bot: { ...ALL, view: false }, members: [human('w1'), human('w2')] }),
      channel('open', { members: [human('w3')] }),
    ]);
    expect(pick(chooseChannel(snap, WATCHED))).toBe('open');
  });

  it('excludes a full channel unless bebu can move members', () => {
    const full = channel('full', { userLimit: 2, members: [human('w1'), human('x1')] });
    expect(isEligible(full)).toBe(false);
    expect(chooseChannel(guild([full]), WATCHED)).toEqual({ skip: 'no_watched_in_voice' });

    const movable = channel('full', {
      userLimit: 2,
      bot: { ...ALL, moveMembers: true },
      members: [human('w1'), human('x1')],
    });
    expect(pick(chooseChannel(guild([movable]), WATCHED))).toBe('full');
  });

  it('counts bots toward the limit, as Discord does', () => {
    const c = channel('c1', { userLimit: 2, members: [bot('b1'), human('w1')] });
    expect(isEligible(c)).toBe(false);
    expect(isEligible(channel('c2', { userLimit: 3, members: [bot('b1'), human('w1')] }))).toBe(
      true,
    );
  });

  it('treats a limit of 0 as no limit', () => {
    const c = channel('c1', { userLimit: 0, members: [human('x1'), human('x2'), human('w1')] });
    expect(isEligible(c)).toBe(true);
  });
});

describe('humansIn', () => {
  it('counts the humans of one channel and nothing else', () => {
    const snap = guild([
      channel('c1', { members: [human('x1'), bot('b1'), human('w1')] }),
      channel('c2', { members: [bot('b2')] }),
    ]);
    expect(humansIn(snap, 'c1')).toBe(2);
    expect(humansIn(snap, 'c2')).toBe(0);
    expect(humansIn(snap, 'missing')).toBe(0);
  });
});
