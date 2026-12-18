/**
 * Escapes a display name before it goes into message text (embed or reply), so
 * Discord markdown in a name is shown as typed. Alt text is plain and does not use this.
 */
export function escapeMarkdown(text: string): string {
  // `<` too: a name like <@id> or <t:0:R> would otherwise render as a mention or a timestamp.
  const escaped = text.replace(/[\\*_~`|<>[\]()]/g, (char) => `\\${char}`);
  // A leading # or - would start a heading or a list item.
  return escaped.replace(/^[#-]/, (char) => `\\${char}`);
}
