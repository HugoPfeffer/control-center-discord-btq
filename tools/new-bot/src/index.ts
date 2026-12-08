/**
 * Bot generator. Bot identifiers and Postgres names.
 * See docs/08-stage-1-plan.md and docs/11-coding-assistants.md.
 */
const BOT_ID_PATTERN = /^[a-z0-9-]{2,32}$/;

/** A bot id drives folder, compose service, label, schema and role names. */
export function isValidBotId(id: string): boolean {
  return BOT_ID_PATTERN.test(id) && !id.startsWith('-') && !id.endsWith('-');
}

/** Postgres identifiers cannot contain hyphens. */
export function schemaNameFor(id: string): string {
  return `bot_${id.replaceAll('-', '_')}`;
}
