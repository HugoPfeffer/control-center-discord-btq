import type * as React from 'react';
import { useContext, useState } from 'react';
import { EmbedDocumentContext } from './EmbedDocumentContext';
import { embedTextLength, fillPlaceholders, safeUrl } from './discordJson';
import { resolvePreviewValues } from './previewSamples';
import { renderMarkdown } from './markdown';
import { labelFor } from '../model';
import type { PropertySchema } from '../types';
import { EMBED_TOTAL_TEXT_LIMIT, type EmbedValue } from './shape';

/** The colour of the bar when the embed has none, Discord's grey. */
const DEFAULT_BAR = '#4e5058';

type EmbedFieldView = NonNullable<EmbedValue['fields']>[number];

interface EmbedPreviewProps {
  /** Prefix for the ids of this preview's controls. */
  idBase: string;
  /** The embed property schema, for previewValues and previewMessages. */
  schema: PropertySchema;
  /** The embed as edited, already restricted to the declared keys. */
  embed: EmbedValue;
  /** The time the preview is rendered for: "Today at HH:MM" and the footer timestamp. */
  now: Date;
  disabled: boolean;
}

function hhmm(now: Date): string {
  return `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
}

/**
 * Rows of the fields grid. An inline field sits next to the previous inline fields, up to three
 * per row; a non-inline field takes its own row. The same rule Discord uses.
 */
export function fieldRows(fields: readonly EmbedFieldView[]): EmbedFieldView[][] {
  const rows: EmbedFieldView[][] = [];
  let inline: EmbedFieldView[] = [];
  const flush = (): void => {
    if (inline.length > 0) {
      rows.push(inline);
      inline = [];
    }
  };
  for (const field of fields) {
    if (field.inline === true) {
      if (inline.length === 3) {
        flush();
      }
      inline.push(field);
    } else {
      flush();
      rows.push([field]);
    }
  }
  flush();
  return rows;
}

/** An image that disappears when it fails to load. The failure is remembered per URL. */
function SafeImage(props: {
  src: string;
  className: string;
  alt: string;
}): React.JSX.Element | null {
  const { src, className, alt } = props;
  const [failed, setFailed] = useState<string | null>(null);
  if (failed === src) {
    return null;
  }
  return (
    <img
      className={className}
      src={src}
      alt={alt}
      onError={() => {
        setFailed(src);
      }}
    />
  );
}

/**
 * The Discord-like message: the message above the embed (chosen from x-ui.previewMessages) and
 * the embed itself, with the character counter under it. Always dark, whatever the theme.
 */
export function EmbedPreview(props: EmbedPreviewProps): React.JSX.Element {
  const { idBase, schema, embed, now, disabled } = props;
  const documentValues = useContext(EmbedDocumentContext);
  const xui = schema['x-ui'];
  // The samples as they read now: conditional ones by their boolean, {field} from the document.
  const values = resolvePreviewValues(xui?.previewValues ?? {}, documentValues);
  const messages = xui?.previewMessages ?? [];
  const sampleKeys = Object.keys(values);
  const [choice, setChoice] = useState<string>(messages[0] ?? '');
  const selectId = `${idBase}-message`;

  const fill = (text: string | undefined): string => fillPlaceholders(text ?? '', values);
  const messageRaw = choice === '' ? undefined : documentValues[choice];
  const messageText = typeof messageRaw === 'string' ? fill(messageRaw) : '';

  const author = embed.author ?? {};
  const authorName = fill(author.name);
  const authorIcon = safeUrl(author.iconUrl);
  const authorLink = safeUrl(author.url);
  // Discord shows the author line only with a name; an icon or link alone shows nothing.
  const hasAuthor = authorName !== '';

  const title = fill(embed.title);
  const titleLink = safeUrl(embed.url);
  const description = fill(embed.description);

  const fields = embed.fields ?? [];
  const thumbnail = safeUrl(embed.thumbnailUrl);
  const image = safeUrl(embed.imageUrl);

  const footer = embed.footer ?? {};
  const footerText = fill(footer.text);
  const footerIcon = safeUrl(footer.iconUrl);
  // Discord needs footer text for the footer line; with the timestamp alone, only the time shows.
  const showFooter = footerText !== '' || embed.timestamp === true;

  const isEmpty =
    title === '' &&
    description === '' &&
    !hasAuthor &&
    fields.length === 0 &&
    thumbnail === undefined &&
    image === undefined &&
    !showFooter;

  const barColor =
    embed.color !== undefined && /^#[0-9a-fA-F]{6}$/.test(embed.color) ? embed.color : DEFAULT_BAR;
  const total = embedTextLength(embed, values);
  const over = total > EMBED_TOTAL_TEXT_LIMIT;
  const time = `Today at ${hhmm(now)}`;

  return (
    <section role="region" aria-label="Embed preview" className="embed-preview">
      <h3 className="embed-preview-heading">Preview in Discord</h3>
      {messages.length > 0 ? (
        <div className="row">
          <label htmlFor={selectId}>Message above the embed</label>
          <select
            id={selectId}
            className="control"
            disabled={disabled}
            value={choice}
            onChange={(event) => {
              setChoice(event.target.value);
            }}
          >
            <option value="">None</option>
            {messages.map((name) => (
              <option key={name} value={name}>
                {labelFor(name)}
              </option>
            ))}
          </select>
        </div>
      ) : null}
      <div className="discord">
        <div className="discord-head">
          <div className="discord-avatar" aria-hidden="true">
            B
          </div>
          <span className="discord-name">Bot</span>
          <span className="discord-badge">APP</span>
          <span className="discord-time">{time}</span>
        </div>
        <div className="discord-body">
          {messageText === '' ? null : (
            <div className="discord-message">{renderMarkdown(messageText, { block: true })}</div>
          )}
          {isEmpty ? (
            <p className="embed-empty muted">The embed is empty</p>
          ) : (
            <div className="embed" style={{ borderLeftColor: barColor }}>
              {thumbnail === undefined ? null : (
                <SafeImage src={thumbnail} className="embed-thumbnail" alt="Thumbnail" />
              )}
              {hasAuthor ? (
                <div className="embed-author">
                  {authorIcon === undefined ? null : (
                    <SafeImage src={authorIcon} className="embed-author-icon" alt="" />
                  )}
                  {authorLink === undefined ? (
                    <span className="embed-author-name">
                      {renderMarkdown(authorName, { block: false })}
                    </span>
                  ) : (
                    <a className="md-link" href={authorLink} target="_blank" rel="noreferrer">
                      {renderMarkdown(authorName, { block: false })}
                    </a>
                  )}
                </div>
              ) : null}
              {title === '' ? null : (
                <div className="embed-title">
                  {titleLink === undefined ? (
                    renderMarkdown(title, { block: false })
                  ) : (
                    <a className="md-link" href={titleLink} target="_blank" rel="noreferrer">
                      {renderMarkdown(title, { block: false })}
                    </a>
                  )}
                </div>
              )}
              {description === '' ? null : (
                <div className="embed-description">
                  {renderMarkdown(description, { block: true })}
                </div>
              )}
              {fields.length === 0 ? null : (
                <div className="embed-fields">
                  {fieldRows(fields).map((row, rowIndex) => (
                    <div
                      key={String(rowIndex)}
                      role="group"
                      aria-label={`Fields row ${String(rowIndex + 1)}`}
                      className="embed-fields-row"
                    >
                      {row.map((field, cell) => (
                        <div
                          key={String(cell)}
                          className={
                            field.inline === true
                              ? 'embed-field embed-field-inline'
                              : 'embed-field embed-field-block'
                          }
                        >
                          <div className="embed-field-name">
                            {renderMarkdown(fill(field.name), { block: false })}
                          </div>
                          <div className="embed-field-value">
                            {renderMarkdown(fill(field.value), { block: true })}
                          </div>
                        </div>
                      ))}
                    </div>
                  ))}
                </div>
              )}
              {image === undefined ? null : (
                <SafeImage src={image} className="embed-image" alt="Embed image" />
              )}
              {showFooter ? (
                <div className="embed-footer">
                  {footerText === '' || footerIcon === undefined ? null : (
                    <SafeImage src={footerIcon} className="embed-footer-icon" alt="" />
                  )}
                  {footerText === '' ? null : (
                    <span>{renderMarkdown(footerText, { block: false })}</span>
                  )}
                  {embed.timestamp === true ? (
                    <time className="embed-footer-time">
                      {footerText === '' ? time : ` • ${time}`}
                    </time>
                  ) : null}
                </div>
              ) : null}
            </div>
          )}
        </div>
      </div>
      <p className={over ? 'embed-count embed-count-over' : 'embed-count muted'}>
        {`${String(total)} / ${String(EMBED_TOTAL_TEXT_LIMIT)} characters across the embed`}
      </p>
      {over ? (
        <div className="notice notice-warn">Discord rejects embeds over 6000 characters.</div>
      ) : null}
      {sampleKeys.length === 0 ? null : (
        <p className="embed-placeholders muted">
          {`Placeholders are filled with sample values: ${sampleKeys.map((key) => `{${key}}`).join(', ')}. Where each one works is in the field's help.`}
        </p>
      )}
    </section>
  );
}
