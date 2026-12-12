/**
 * Discord markdown rendered to React elements. No HTML strings and no dangerouslySetInnerHTML:
 * every piece of text stays a text node. Block mode handles headings, lists, quotes and code
 * blocks, one line at a time. Inline mode handles the emphasis, code, link, mention and timestamp
 * markup. Anything not recognised is plain text.
 */
import { Fragment, useState, type ReactElement, type ReactNode } from 'react';

interface Match {
  node: ReactNode;
  length: number;
}

/** Characters a backslash can escape. */
const ESCAPABLE: ReadonlySet<string> = new Set([
  '\\',
  '*',
  '_',
  '~',
  '|',
  '`',
  '[',
  ']',
  '(',
  ')',
  '<',
  '>',
  '#',
  '-',
  '.',
  '!',
  '{',
  '}',
  '+',
]);

/** Longest delimiters first, so `**` is tried before `*`. */
const EMPHASIS_DELIMS = ['**', '__', '~~', '||', '*', '_'] as const;

/**
 * What a text part of an embed shows. `full`: everything Discord renders in a description or a
 * field value. `emphasis`: bold, italic, underline and strike only (titles and field names); the
 * rest stays raw text. `plain`: the text as written (author names and footers).
 */
export type MarkdownMode = 'full' | 'emphasis' | 'plain';

/** Block mode is always `full`: its lines hold whole messages, where `mode` does not apply. */
export function renderMarkdown(
  text: string,
  options: { block: boolean; mode?: MarkdownMode },
): ReactNode {
  const mode = options.mode ?? 'full';
  if (mode === 'plain' && !options.block) {
    return text;
  }
  return options.block ? parseBlocks(text) : parseInline(text, mode);
}

function isHttpUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function linkNode(url: string, children: ReactNode): ReactNode {
  return (
    <a className="md-link" href={url} target="_blank" rel="noreferrer">
      {children}
    </a>
  );
}

function Spoiler({ children }: { children: ReactNode }): ReactElement {
  const [revealed, setRevealed] = useState(false);
  return (
    <button
      type="button"
      className="md-spoiler"
      aria-expanded={revealed}
      onClick={() => {
        setRevealed(true);
      }}
    >
      {revealed ? children : 'Spoiler'}
    </button>
  );
}

function wrapEmphasis(delim: string, children: ReactNode[]): ReactNode {
  switch (delim) {
    case '**':
      return <strong>{children}</strong>;
    case '__':
      return <u>{children}</u>;
    case '~~':
      return <s>{children}</s>;
    case '||':
      return <Spoiler>{children}</Spoiler>;
    default:
      return <em>{children}</em>;
  }
}

/**
 * The index of the delimiter that closes one opened at `from - delim.length`, or -1. Skips
 * escaped characters and code spans. A single-character closer must not touch another copy of
 * itself, so `*a **b** c*` closes at the last `*`. A `_` closer must not be followed by a word
 * character.
 */
function findClosing(text: string, delim: string, from: number, mode: MarkdownMode): number {
  let j = from;
  while (j < text.length) {
    const ch = text.charAt(j);
    if (ch === '\\') {
      j += 2;
      continue;
    }
    // Code spans are markup of the full mode only; in the other modes a backtick is plain text.
    if (ch === '`' && mode === 'full') {
      const end = text.indexOf('`', j + 1);
      if (end === -1) {
        return -1;
      }
      j = end + 1;
      continue;
    }
    if (text.startsWith(delim, j) && j > from && closerFits(text, delim, j)) {
      return j;
    }
    j++;
  }
  return -1;
}

function closerFits(text: string, delim: string, j: number): boolean {
  if (delim.length > 1) {
    return true;
  }
  if (text.charAt(j - 1) === delim || text.charAt(j + 1) === delim) {
    return false;
  }
  return delim !== '_' || !/\w/.test(text.charAt(j + 1));
}

function emphasis(text: string, i: number, mode: MarkdownMode): Match | null {
  for (const delim of EMPHASIS_DELIMS) {
    if (!text.startsWith(delim, i)) {
      continue;
    }
    // Spoilers are markup of the full mode only.
    if (delim === '||' && mode !== 'full') {
      continue;
    }
    const start = i + delim.length;
    if (start >= text.length || /\s/.test(text.charAt(start))) {
      continue;
    }
    // A single marker inside a longer run (the second `*` of an unclosed `**`) is not a marker.
    if (delim.length === 1 && (text.charAt(start) === delim || text.charAt(i - 1) === delim)) {
      continue;
    }
    if (delim === '_' && /\w/.test(text.charAt(i - 1))) {
      continue;
    }
    const close = findClosing(text, delim, start, mode);
    if (close === -1) {
      continue;
    }
    const inner = parseInline(text.slice(start, close), mode);
    return { node: wrapEmphasis(delim, inner), length: close + delim.length - i };
  }
  return null;
}

function codeSpan(text: string, i: number): Match | null {
  const end = text.indexOf('`', i + 1);
  if (end <= i + 1) {
    return null;
  }
  return { node: <code className="md-code">{text.slice(i + 1, end)}</code>, length: end - i + 1 };
}

function maskedLink(text: string, i: number, mode: MarkdownMode): Match | null {
  const close = text.indexOf(']', i + 1);
  if (close <= i + 1 || text.charAt(close + 1) !== '(') {
    return null;
  }
  const end = text.indexOf(')', close + 2);
  if (end === -1) {
    return null;
  }
  const url = text.slice(close + 2, end);
  if (/\s/.test(url)) {
    return null;
  }
  const length = end - i + 1;
  if (!isHttpUrl(url)) {
    // Not a link: the whole source stays as plain text.
    return { node: text.slice(i, end + 1), length };
  }
  return { node: linkNode(url, parseInline(text.slice(i + 1, close), mode)), length };
}

function bareLink(text: string, i: number): Match | null {
  if (!text.startsWith('http://', i) && !text.startsWith('https://', i)) {
    return null;
  }
  const raw = /^https?:\/\/\S+/.exec(text.slice(i));
  if (raw === null) {
    return null;
  }
  const url = groupText(raw, 0).replace(/[.,!?;:)\]>'"]+$/, '');
  if (!isHttpUrl(url)) {
    return null;
  }
  return { node: linkNode(url, url), length: url.length };
}

function groupText(match: RegExpExecArray | null, index: number): string {
  return match?.[index] ?? '';
}

/** A Discord timestamp: `<t:unix>` or `<t:unix:style>`. Null when the value is not a date. */
function timestampNode(text: string, i: number): Match | null {
  const match = /^<t:(-?\d{1,15})(?::([a-zA-Z]))?>/.exec(text.slice(i, i + 40));
  if (match === null) {
    return null;
  }
  const formatted = formatTimestamp(Number(groupText(match, 1)), groupText(match, 2) || 'f');
  if (formatted === null) {
    return null;
  }
  return {
    node: (
      <time className="md-time" dateTime={formatted.iso}>
        {formatted.text}
      </time>
    ),
    length: groupText(match, 0).length,
  };
}

/** A custom emoji, `<:name:id>` or `<a:name:id>`. Only a numeric id is an emoji; anything else is text. */
function emojiNode(text: string, i: number): Match | null {
  const match = /^<(a?):(\w+):(\d+)>/.exec(text.slice(i, i + 80));
  if (match === null) {
    return null;
  }
  const animated = groupText(match, 1) === 'a';
  const src = `https://cdn.discordapp.com/emojis/${groupText(match, 3)}.${animated ? 'gif' : 'png'}`;
  return {
    node: <img className="md-emoji" src={src} alt={`:${groupText(match, 2)}:`} />,
    length: groupText(match, 0).length,
  };
}

function angle(text: string, i: number): Match | null {
  const window = text.slice(i, i + 40);
  const user = /^<@!?\d+>/.exec(window);
  if (user !== null) {
    return { node: <span className="md-mention">@user</span>, length: groupText(user, 0).length };
  }
  const role = /^<@&\d+>/.exec(window);
  if (role !== null) {
    return { node: <span className="md-mention">@role</span>, length: groupText(role, 0).length };
  }
  const channel = /^<#\d+>/.exec(window);
  if (channel !== null) {
    return {
      node: <span className="md-mention">#channel</span>,
      length: groupText(channel, 0).length,
    };
  }
  return emojiNode(text, i) ?? timestampNode(text, i);
}

function matchMarkup(text: string, i: number, mode: MarkdownMode): Match | null {
  const ch = text.charAt(i);
  if (ch === '*' || ch === '_' || ch === '~' || ch === '|') {
    return emphasis(text, i, mode);
  }
  if (mode !== 'full') {
    return null;
  }
  switch (ch) {
    case '`':
      return codeSpan(text, i);
    case '[':
      return maskedLink(text, i, mode);
    case '<':
      return angle(text, i);
    case 'h':
      return bareLink(text, i);
    default:
      return null;
  }
}

/** Inline markup, in the given mode. Newlines become line breaks. */
function parseInline(text: string, mode: MarkdownMode = 'full'): ReactNode[] {
  const nodes: ReactNode[] = [];
  let buffer = '';
  const flush = (): void => {
    if (buffer !== '') {
      nodes.push(buffer);
      buffer = '';
    }
  };
  const push = (node: ReactNode): void => {
    nodes.push(<Fragment key={nodes.length}>{node}</Fragment>);
  };
  let i = 0;
  while (i < text.length) {
    const ch = text.charAt(i);
    if (ch === '\\' && ESCAPABLE.has(text.charAt(i + 1))) {
      buffer += text.charAt(i + 1);
      i += 2;
      continue;
    }
    if (ch === '\n') {
      flush();
      push(<br />);
      i++;
      continue;
    }
    const match = matchMarkup(text, i, mode);
    if (match !== null) {
      flush();
      push(match.node);
      i += match.length;
      continue;
    }
    buffer += ch;
    i++;
  }
  flush();
  return nodes;
}

function formatTimestamp(seconds: number, style: string): { text: string; iso: string } | null {
  const date = new Date(seconds * 1000);
  if (Number.isNaN(date.getTime())) {
    return null;
  }
  const iso = date.toISOString();
  switch (style) {
    case 't':
      return { text: date.toLocaleTimeString(undefined, { timeStyle: 'short' }), iso };
    case 's':
      return {
        text: date.toLocaleString(undefined, { dateStyle: 'short', timeStyle: 'short' }),
        iso,
      };
    case 'S':
      return {
        text: date.toLocaleString(undefined, { dateStyle: 'short', timeStyle: 'medium' }),
        iso,
      };
    case 'T':
      return { text: date.toLocaleTimeString(undefined, { timeStyle: 'medium' }), iso };
    case 'd':
      return { text: date.toLocaleDateString(undefined, { dateStyle: 'short' }), iso };
    case 'D':
      return { text: date.toLocaleDateString(undefined, { dateStyle: 'long' }), iso };
    case 'F':
      return {
        text: date.toLocaleString(undefined, { dateStyle: 'full', timeStyle: 'short' }),
        iso,
      };
    case 'R':
      return { text: formatRelative(seconds - Date.now() / 1000), iso };
    default:
      return {
        text: date.toLocaleString(undefined, { dateStyle: 'long', timeStyle: 'short' }),
        iso,
      };
  }
}

/** "in 2 hours", "3 days ago", "now", from a difference in seconds. */
function formatRelative(diffSeconds: number): string {
  const units: readonly [Intl.RelativeTimeFormatUnit, number][] = [
    ['year', 31536000],
    ['month', 2592000],
    ['day', 86400],
    ['hour', 3600],
    ['minute', 60],
    ['second', 1],
  ];
  const magnitude = Math.abs(diffSeconds);
  const fallback: [Intl.RelativeTimeFormatUnit, number] = ['second', 1];
  const [unit, size] = units.find(([, unitSize]) => magnitude >= unitSize) ?? fallback;
  const format = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' });
  return format.format(Math.round(diffSeconds / size), unit);
}

/** Block mode: one line at a time, with the inline markup inside each. */
const HEADING = /^(#{1,3}) (.*)$/;
const SUBTEXT = /^-# (.*)$/;
const QUOTE = /^> (.*)$/;
const QUOTE_ALL = /^>>> (.*)$/;
const LIST_ITEM = /^[-*] (.*)$/;

function isBlockStart(line: string): boolean {
  return (
    line.startsWith('```') ||
    HEADING.test(line) ||
    SUBTEXT.test(line) ||
    QUOTE.test(line) ||
    QUOTE_ALL.test(line) ||
    LIST_ITEM.test(line)
  );
}

function heading(level: number, children: ReactNode): ReactNode {
  switch (level) {
    case 1:
      return <h1 className="md-h1">{children}</h1>;
    case 2:
      return <h2 className="md-h2">{children}</h2>;
    default:
      return <h3 className="md-h3">{children}</h3>;
  }
}

function parseBlocks(text: string): ReactNode[] {
  const lines = text.split('\n');
  const nodes: ReactNode[] = [];
  const push = (node: ReactNode): void => {
    nodes.push(<Fragment key={nodes.length}>{node}</Fragment>);
  };
  let i = 0;
  while (i < lines.length) {
    const line = lines[i] ?? '';

    if (line.startsWith('```')) {
      const close = findFenceClose(lines, i + 1);
      if (close !== -1) {
        const code = lines.slice(i + 1, close).join('\n');
        push(
          <pre className="md-codeblock">
            <code>{code}</code>
          </pre>,
        );
        i = close + 1;
        continue;
      }
    }

    const headingMatch = HEADING.exec(line);
    if (headingMatch !== null) {
      push(heading(headingMatch[1]?.length ?? 1, parseInline(groupText(headingMatch, 2))));
      i++;
      continue;
    }

    const subtext = SUBTEXT.exec(line);
    if (subtext !== null) {
      push(<div className="md-subtext">{parseInline(groupText(subtext, 1))}</div>);
      i++;
      continue;
    }

    const quoteAll = QUOTE_ALL.exec(line);
    if (quoteAll !== null) {
      const rest = [groupText(quoteAll, 1), ...lines.slice(i + 1)].join('\n');
      push(<blockquote className="md-quote">{parseInline(rest)}</blockquote>);
      break;
    }

    if (QUOTE.test(line)) {
      const quoted: string[] = [];
      while (i < lines.length && QUOTE.test(lines[i] ?? '')) {
        quoted.push(groupText(QUOTE.exec(lines[i] ?? ''), 1));
        i++;
      }
      push(<blockquote className="md-quote">{parseInline(quoted.join('\n'))}</blockquote>);
      continue;
    }

    if (LIST_ITEM.test(line)) {
      const items: ReactNode[] = [];
      while (i < lines.length && LIST_ITEM.test(lines[i] ?? '')) {
        const item = groupText(LIST_ITEM.exec(lines[i] ?? ''), 1);
        items.push(<li key={items.length}>{parseInline(item)}</li>);
        i++;
      }
      push(<ul className="md-list">{items}</ul>);
      continue;
    }

    // Plain lines up to the next block start. The first line is always taken, so an unclosed
    // fence (which is not a block) cannot stall the loop.
    const plain = [line];
    i++;
    while (i < lines.length && !isBlockStart(lines[i] ?? '')) {
      plain.push(lines[i] ?? '');
      i++;
    }
    push(parseInline(plain.join('\n')));
  }
  return nodes;
}

/** The line index of the closing fence, searching from `from`, or -1. */
function findFenceClose(lines: readonly string[], from: number): number {
  for (let k = from; k < lines.length; k++) {
    if ((lines[k] ?? '').trimEnd() === '```') {
      return k;
    }
  }
  return -1;
}
