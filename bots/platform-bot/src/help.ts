/** Discord rejects message content longer than this. */
export const MAX_MESSAGE_LENGTH = 2000;

const ELLIPSIS = '…';
const NOT_CONFIGURED = 'Dashboard: not configured yet.';

/**
 * Builds the /help reply: the guild's help text, a blank line, then the dashboard line.
 * If the result would exceed MAX_MESSAGE_LENGTH, the help text is cut and ends with an
 * ellipsis; the dashboard line is never cut.
 */
export function buildHelpMessage(input: { helpText: string; dashboardUrl: string | null }): string {
  const dashboardLine =
    typeof input.dashboardUrl === 'string' && input.dashboardUrl !== ''
      ? `Dashboard: ${input.dashboardUrl}`
      : NOT_CONFIGURED;
  const suffix = `\n\n${dashboardLine}`;
  const room = MAX_MESSAGE_LENGTH - suffix.length;
  if (input.helpText.length <= room) {
    return `${input.helpText}${suffix}`;
  }
  const keep = Math.max(0, room - ELLIPSIS.length);
  return `${input.helpText.slice(0, keep)}${ELLIPSIS}${suffix}`;
}
