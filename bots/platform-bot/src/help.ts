/** Discord rejects message content longer than this. */
export const MAX_MESSAGE_LENGTH = 2000;

const ELLIPSIS = '…';
const NOT_CONFIGURED = 'Dashboard: not configured yet.';
const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;

/** Replaces lone surrogates with U+FFFD. Both are one UTF-16 unit, so lengths do not change. */
function wellFormed(text: string): string {
  return text.replace(LONE_SURROGATE, '�');
}

/**
 * Builds the /help reply: the guild's help text, a blank line, then the dashboard line.
 * If the result would exceed MAX_MESSAGE_LENGTH, the help text is cut at a code point
 * boundary and ends with an ellipsis; the dashboard line is never cut. Lengths are
 * counted in UTF-16 units, the unit Discord's limit uses.
 */
export function buildHelpMessage(input: { helpText: string; dashboardUrl: string | null }): string {
  const dashboardLine = input.dashboardUrl ? `Dashboard: ${input.dashboardUrl}` : NOT_CONFIGURED;
  const suffix = `\n\n${dashboardLine}`;
  const text = wellFormed(input.helpText);
  const room = MAX_MESSAGE_LENGTH - suffix.length;
  if (text.length <= room) {
    return `${text}${suffix}`;
  }
  const budget = room - ELLIPSIS.length;
  let kept = '';
  let used = 0;
  for (const codePoint of text) {
    if (used + codePoint.length > budget) {
      break;
    }
    kept += codePoint;
    used += codePoint.length;
  }
  return `${kept}${ELLIPSIS}${suffix}`;
}
