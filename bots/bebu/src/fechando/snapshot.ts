/**
 * Reads one guild from the gateway cache into the plain GuildSnapshot the pure modules use.
 * Together with voice.ts, the only module that touches discord.js objects for Fechando Bar.
 * Reads only: no REST call, so no member lookup and no name is ever needed.
 */
import { ChannelType, PermissionFlagsBits, type Guild } from '@platform/sdk';
import type { BotPermissions, ChannelFacts, GuildSnapshot, MemberFacts } from './choose.js';

function has(permissions: { has(flag: bigint): boolean } | null, flag: bigint): boolean {
  return permissions?.has(flag) ?? false;
}

/** The voice and stage channels of a guild, with who is in them and what bebu may do there. */
export function snapshotGuild(guild: Guild): GuildSnapshot {
  const membersByChannel = new Map<string, MemberFacts[]>();
  for (const state of guild.voiceStates.cache.values()) {
    if (state.channelId === null) continue;
    const list = membersByChannel.get(state.channelId) ?? [];
    list.push({ userId: state.id, isBot: state.member?.user.bot ?? false });
    membersByChannel.set(state.channelId, list);
  }

  const me = guild.members.me;
  const channels: ChannelFacts[] = [];
  for (const channel of guild.channels.cache.values()) {
    if (!channel.isVoiceBased()) continue;
    const permissions = me ? channel.permissionsFor(me) : null;
    const bot: BotPermissions = {
      view: has(permissions, PermissionFlagsBits.ViewChannel),
      connect: has(permissions, PermissionFlagsBits.Connect),
      speak: has(permissions, PermissionFlagsBits.Speak),
      moveMembers: has(permissions, PermissionFlagsBits.MoveMembers),
    };
    channels.push({
      id: channel.id,
      kind: channel.type === ChannelType.GuildVoice ? 'voice' : 'stage',
      isAfk: channel.id === guild.afkChannelId,
      categoryPosition: channel.parent?.position ?? null,
      position: channel.position,
      userLimit: channel.userLimit,
      bot,
      members: membersByChannel.get(channel.id) ?? [],
    });
  }

  return { channels, botVoiceChannelId: me?.voice.channelId ?? null };
}
