import { describe, expect, it } from 'vitest';
import { buildCommands } from '../src/commands.js';

// The payload as Discord receives it: JSON, so an unset key is absent rather than undefined.
const json = () =>
  buildCommands().map(
    (command) =>
      JSON.parse(JSON.stringify(command.toJSON())) as {
        name: string;
        description: string;
        options?: { name: string; description: string; type: number; required?: boolean }[];
        default_member_permissions?: unknown;
      },
  );

describe('buildCommands', () => {
  it('builds the three member commands, in order', () => {
    expect(json().map((c) => c.name)).toEqual(['btq-leaderboard', 'btq-profile', 'btq-help']);
  });

  it('gives every description in pt-BR within 100 characters', () => {
    for (const command of json()) {
      expect(command.description.length).toBeGreaterThan(0);
      expect(command.description.length).toBeLessThanOrEqual(100);
    }
  });

  it('sets no default member permissions and no operator option', () => {
    for (const command of json()) {
      expect(command).not.toHaveProperty('default_member_permissions');
      expect(command.default_member_permissions).toBeUndefined();
    }
  });

  it('gives /btq-profile one optional user option named membro', () => {
    const profile = json().find((c) => c.name === 'btq-profile');
    expect(profile?.options).toHaveLength(1);
    const option = profile?.options?.[0];
    expect(option).toMatchObject({ name: 'membro', type: 6, required: false });
    expect((option?.description ?? '').length).toBeLessThanOrEqual(100);
  });

  it('gives the other commands no options', () => {
    for (const command of json().filter((c) => c.name !== 'btq-profile')) {
      expect(command.options ?? []).toHaveLength(0);
    }
  });
});
