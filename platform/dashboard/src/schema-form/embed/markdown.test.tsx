import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { renderMarkdown } from './markdown';

function view(text: string, block = false): ReturnType<typeof render> {
  return render(<div>{renderMarkdown(text, { block })}</div>);
}

describe('inline markup', () => {
  it('renders bold, italic, underline and strikethrough', () => {
    view('**bold** *it* _also_ __under__ ~~gone~~');
    expect(screen.getByText('bold').tagName).toBe('STRONG');
    expect(screen.getByText('it').tagName).toBe('EM');
    expect(screen.getByText('also').tagName).toBe('EM');
    expect(screen.getByText('under').tagName).toBe('U');
    expect(screen.getByText('gone').tagName).toBe('S');
  });

  it('nests markup', () => {
    const { container } = view('**bold _italic_**');
    const italic = screen.getByText('italic');
    expect(italic.tagName).toBe('EM');
    expect(italic.closest('strong')).not.toBeNull();
    expect(container.querySelector('strong')?.textContent).toBe('bold italic');
  });

  it('treats a backslash as an escape for the next markup character', () => {
    const { container } = view('\\*not italic\\* and \\\\');
    expect(screen.getByText('*not italic* and \\')).toBeInTheDocument();
    expect(container.querySelector('em')).toBeNull();
  });

  it('does not italicise underscores inside a word', () => {
    const { container } = view('snake_case_name');
    expect(container.querySelector('em')).toBeNull();
    expect(screen.getByText('snake_case_name')).toBeInTheDocument();
  });

  it('renders inline code without parsing its contents', () => {
    view('use `x*y*` here');
    expect(screen.getByText('x*y*').tagName).toBe('CODE');
  });

  it('leaves unclosed markers as plain text', () => {
    const { container } = view('**open and *lone and ||none');
    expect(screen.getByText('**open and *lone and ||none')).toBeInTheDocument();
    expect(container.querySelector('strong, em, button')).toBeNull();
  });

  it('keeps newlines as line breaks in inline mode', () => {
    const { container } = view('first\nsecond');
    expect(container.querySelector('br')).not.toBeNull();
    expect(container.textContent).toBe('firstsecond');
  });

  it('does not parse block syntax in inline mode', () => {
    view('# not a heading\n- not a list', false);
    expect(screen.queryByRole('heading')).toBeNull();
    expect(screen.queryByRole('list')).toBeNull();
    expect(screen.getByText(/# not a heading/)).toBeInTheDocument();
  });

  it('shows HTML as text', () => {
    const { container } = view('<script>alert(1)</script> <b>x</b>');
    expect(container.querySelector('script, b')).toBeNull();
    expect(screen.getByText(/<script>alert\(1\)<\/script>/)).toBeInTheDocument();
  });
});

describe('links', () => {
  it('renders masked http links in a new tab', () => {
    view('[the site](https://example.com/path)');
    const link = screen.getByRole('link', { name: 'the site' });
    expect(link).toHaveAttribute('href', 'https://example.com/path');
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noreferrer');
  });

  it('renders bare https links', () => {
    view('see https://example.com/x.');
    expect(screen.getByRole('link', { name: 'https://example.com/x' })).toHaveAttribute(
      'href',
      'https://example.com/x',
    );
  });

  it('rejects javascript: links and leaves them as plain text', () => {
    view('[bad](javascript:alert(1))');
    expect(screen.queryByRole('link')).toBeNull();
    expect(screen.getByText('[bad](javascript:alert(1))')).toBeInTheDocument();
  });
});

describe('mentions and timestamps', () => {
  it('shows user, role and channel mentions as chips', () => {
    view('<@123> and <@!456> ping <@&789> in <#42>');
    expect(screen.getAllByText('@user')).toHaveLength(2);
    expect(screen.getByText('@role')).toBeInTheDocument();
    expect(screen.getByText('#channel')).toBeInTheDocument();
  });

  it('formats a date timestamp with its ISO value', () => {
    const { container } = view('<t:1700000000:d>');
    const time = container.querySelector('time');
    expect(time?.getAttribute('datetime')).toBe(new Date(1700000000000).toISOString());
    expect(time?.textContent).toBe(
      new Date(1700000000000).toLocaleDateString(undefined, { dateStyle: 'short' }),
    );
  });

  it('formats a relative timestamp in words', () => {
    const inTwoHours = Math.floor(Date.now() / 1000) + 7200;
    const { container } = view(`<t:${String(inTwoHours)}:R>`);
    const expected = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' }).format(2, 'hour');
    expect(container.querySelector('time')?.textContent).toBe(expected);
  });

  it('shows an out-of-range timestamp as text', () => {
    const { container } = view('<t:999999999999999>');
    expect(container.querySelector('time')).toBeNull();
    expect(screen.getByText('<t:999999999999999>')).toBeInTheDocument();
  });
});

describe('spoilers', () => {
  it('hides the text until it is clicked', () => {
    view('||secret||');
    const button = screen.getByRole('button', { name: 'Spoiler' });
    expect(button).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByText('secret')).toBeNull();
    fireEvent.click(button);
    expect(screen.getByText('secret')).toBeInTheDocument();
    expect(screen.getByRole('button')).toHaveAttribute('aria-expanded', 'true');
  });
});

describe('block markup', () => {
  it('renders headings', () => {
    view('# Big\n## Mid\n### Small', true);
    expect(screen.getByRole('heading', { level: 1, name: 'Big' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 2, name: 'Mid' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 3, name: 'Small' })).toBeInTheDocument();
  });

  it('renders list items', () => {
    view('- one\n* **two**', true);
    const items = screen.getAllByRole('listitem');
    expect(items).toHaveLength(2);
    expect(items[0]).toHaveTextContent('one');
    expect(items[1]?.querySelector('strong')?.textContent).toBe('two');
  });

  it('renders quotes, including the rest of the message after >>>', () => {
    const first = view('> quoted line\n> second\nafter', true);
    const quote = first.container.querySelector('blockquote');
    expect(quote).toHaveTextContent('quoted line');
    expect(quote).toHaveTextContent('second');
    expect(quote).not.toHaveTextContent('after');
    first.unmount();
    const second = view('>>> all of\nthe rest', true);
    expect(second.container.querySelector('blockquote')).toHaveTextContent('the rest');
  });

  it('renders subtext', () => {
    view('-# small print', true);
    expect(screen.getByText('small print')).toHaveClass('md-subtext');
  });

  it('renders fenced code blocks without markup inside them', () => {
    const { container } = view('```\nconst a = **1**;\n```\nafter', true);
    expect(container.querySelector('pre code')?.textContent).toBe('const a = **1**;');
    expect(container.querySelector('pre strong')).toBeNull();
    expect(screen.getByText('after')).toBeInTheDocument();
  });

  it('treats an unclosed fence as plain text', () => {
    view('```\nno close', true);
    expect(screen.getByText(/no close/)).toBeInTheDocument();
  });
});

function viewMode(text: string, mode: 'full' | 'emphasis' | 'plain'): ReturnType<typeof render> {
  return render(<div>{renderMarkdown(text, { block: false, mode })}</div>);
}

describe('timestamp styles s and S', () => {
  const seconds = 1700000000;
  const iso = new Date(seconds * 1000).toISOString();

  it('shows s as a short date and a short time', () => {
    const { container } = view(`<t:${String(seconds)}:s>`);
    expect(container.querySelector('time')?.getAttribute('datetime')).toBe(iso);
    expect(container.querySelector('time')?.textContent).toBe(
      new Date(seconds * 1000).toLocaleString(undefined, {
        dateStyle: 'short',
        timeStyle: 'short',
      }),
    );
  });

  it('shows S as a short date and a medium time', () => {
    const { container } = view(`<t:${String(seconds)}:S>`);
    expect(container.querySelector('time')?.textContent).toBe(
      new Date(seconds * 1000).toLocaleString(undefined, {
        dateStyle: 'short',
        timeStyle: 'medium',
      }),
    );
  });
});

describe('custom emoji', () => {
  it('renders a static emoji as a png image, sized as an emoji', () => {
    const { container } = view('hi <:wave:123456> there');
    const img = container.querySelector('img');
    expect(img).toHaveClass('md-emoji');
    expect(img).toHaveAttribute('src', 'https://cdn.discordapp.com/emojis/123456.png');
    expect(img).toHaveAttribute('alt', ':wave:');
  });

  it('renders an animated emoji as a gif image', () => {
    const { container } = view('<a:spin:987654>');
    const img = container.querySelector('img');
    expect(img).toHaveAttribute('src', 'https://cdn.discordapp.com/emojis/987654.gif');
    expect(img).toHaveAttribute('alt', ':spin:');
  });

  it('leaves an emoji whose id is not digits as raw text', () => {
    const { container } = view('<:e:abc>');
    expect(container.querySelector('img')).toBeNull();
    expect(screen.getByText('<:e:abc>')).toBeInTheDocument();
  });
});

describe('per-part modes', () => {
  const raw = '<@1>, <@&2>, <#3>, <t:1700000000:R>, [a](https://x.y), <:e:4>';

  it('emphasis mode leaves mentions, timestamps, links and emoji raw and keeps bold', () => {
    const { container } = viewMode(`${raw} **b**`, 'emphasis');
    expect(container.querySelector('.md-mention, .md-time, .md-link, img')).toBeNull();
    expect(container.textContent).toBe(`${raw} b`);
    expect(screen.getByText('b').tagName).toBe('STRONG');
  });

  it('emphasis mode keeps italic, underline and strike', () => {
    const { container } = viewMode('*i* __u__ ~~s~~', 'emphasis');
    expect(container.querySelector('em')?.textContent).toBe('i');
    expect(container.querySelector('u')?.textContent).toBe('u');
    expect(container.querySelector('s')?.textContent).toBe('s');
  });

  it('plain mode leaves every markup as written', () => {
    const { container } = viewMode(`${raw} **b**`, 'plain');
    expect(container.querySelector('strong, em, u, s, img, a, time')).toBeNull();
    expect(container.textContent).toBe(`${raw} **b**`);
  });
});
