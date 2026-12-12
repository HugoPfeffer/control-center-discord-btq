/**
 * The Discord markup that renders inside an embed, listed under the embed builder. Static: the same
 * for every bot, so it is not manifest data. The rows are the verified set of
 * docs/16-pago-embed-plan.md section 4; a row is added only after that section lists it.
 */

export interface FormattingRow {
  /** The syntax as typed, one code element each. */
  readonly syntax: readonly string[];
  /** One line: what it does, with an example where one helps. */
  readonly note: string;
}

export const DISCORD_FORMATTING: readonly FormattingRow[] = [
  {
    syntax: ['<@USER_ID>'],
    note: 'Mentions a member. Never notifies them inside an embed.',
  },
  {
    syntax: ['<@&ROLE_ID>'],
    note: "Mentions a role, in the role's colour. Never notifies.",
  },
  {
    syntax: ['<#CHANNEL_ID>'],
    note: 'Links a channel.',
  },
  {
    syntax: ['<t:UNIX>', '<t:UNIX:STYLE>'],
    note: "A date shown in each reader's own timezone. UNIX is in seconds.",
  },
  {
    syntax: ['t T d D f F s S R'],
    note: 't 16:20 · T 16:20:30 · d 20/04/2021 · D 20 April 2021 · f 20 April 2021 16:20 (default) · F with weekday · s 20/04/2021 16:20 · S with seconds · R "4 years ago", live',
  },
  {
    syntax: ['<:NAME:ID>', '<a:NAME:ID>'],
    note: 'A custom emoji of the server, static or animated.',
  },
];
