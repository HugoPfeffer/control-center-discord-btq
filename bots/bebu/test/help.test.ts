import { MessageFlags } from '@platform/sdk';
import { describe, expect, it, vi } from 'vitest';
import { help, helpEmbed } from '../src/help.js';
import { BRAND_COLOR, HELP_FIELDS } from '../src/replies.js';

function fakeInteraction() {
  const reply = vi.fn((_payload: unknown) => Promise.resolve(undefined));
  return { interaction: { reply }, reply };
}

describe('/btq-help', () => {
  it('replies with one ephemeral embed and no mentions', async () => {
    const { interaction, reply } = fakeInteraction();
    await help(interaction, { config: { global: { controlCenterUrl: '' } } });
    expect(reply).toHaveBeenCalledTimes(1);
    const payload = reply.mock.calls[0]?.[0] as {
      embeds: { color: number; description: string }[];
      flags: number;
      allowedMentions: { parse: string[] };
    };
    expect(payload.flags).toBe(MessageFlags.Ephemeral);
    expect(payload.allowedMentions).toEqual({ parse: [] });
    expect(payload.embeds).toHaveLength(1);
    expect(payload.embeds[0]?.color).toBe(BRAND_COLOR);
    expect(BRAND_COLOR).toBe(0xe09a2b);
  });

  it('says what is counted, that no content is kept, and names the three commands', () => {
    const embed = helpEmbed('');
    expect(embed.description).toContain('tempo');
    expect(embed.description).toContain('mensagens');
    expect(embed.description).toContain('nunca leio');
    expect(embed.fields?.map((f) => f.name)).toEqual([
      '/btq-leaderboard',
      '/btq-profile',
      '/btq-help',
    ]);
    expect(embed.fields?.length).toBe(HELP_FIELDS.length);
  });

  it('says where muted time goes, and that the AFK channel does not count', () => {
    const { description } = helpEmbed('');
    expect(description).toContain('Tempo mutado');
    expect(description).toContain('por um moderador');
    expect(description).toContain('AFK');
  });

  it('shows no Control Center line when the address is empty', () => {
    const embed = helpEmbed('');
    expect(embed.description).not.toContain('Control Center');
  });

  it('shows the Control Center line when the address is set', () => {
    const embed = helpEmbed('https://203.0.113.10');
    expect(embed.description).toContain('Control Center: https://203.0.113.10');
  });

  it('shows no settings', () => {
    const embed = helpEmbed('https://203.0.113.10');
    const text = [embed.description, ...(embed.fields ?? []).map((f) => f.value)].join(' ');
    expect(text).not.toMatch(/rankBy|cooldown|timezone|fuso|ranking por/i);
  });
});
