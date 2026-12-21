import type * as React from 'react';
import { useEffect, useState } from 'react';
import { fetchMedia } from '../api/client';
import type { StoredMedia } from '../api/types';
import { MediaUpload } from './MediaUpload';

/**
 * The `audio` widget (D-58): a read-only URL, an upload button that stores a clip through
 * `POST /api/v1/media` (D-57), a preview player and the clip's duration. The stored value is the
 * URL the upload returned, so nothing else in the form knows about uploads.
 */

/** The largest clip the upload accepts before conversion: 10 MiB (D-57). */
export const AUDIO_MAX_BYTES = 10_485_760;

/** The picker's `accept` list: the formats the control plane converts (D-57). */
export const AUDIO_ACCEPT = '.mp3,.mpeg,.ogg,.oga,.opus,.wav,audio/*';

/** Extensions the client check accepts; the server reads the bytes and has the last word. */
const AUDIO_EXTENSIONS: readonly string[] = ['.mp3', '.mpeg', '.ogg', '.oga', '.opus', '.wav'];

export const AUDIO_WRONG_TYPE = 'Choose an MP3, OGG, Opus or WAV audio file.';
export const AUDIO_TOO_LARGE = 'The audio is larger than 10 MiB.';
export const AUDIO_UPLOAD_FAILED = 'The upload failed. Try again.';
export const AUDIO_CONVERTING = 'Converting…';
export const AUDIO_PREVIEW_UNAVAILABLE = 'Preview unavailable.';

/**
 * The statuses whose server message is shown: 413 too large, 415 not audio, 422 a clip the converter
 * refuses (for example one over five minutes), 503 the converter is unavailable.
 */
export const AUDIO_REFUSED_STATUSES: readonly number[] = [413, 415, 422, 503];

/**
 * Loose by design: a file counts when its name ends in an audio extension or its type starts with
 * `audio/`. The type alone is not enough, since `.mpeg` files often arrive as `video/mpeg`.
 */
export function isAudioFile(file: File): boolean {
  const name = file.name.toLowerCase();
  if (AUDIO_EXTENSIONS.some((extension) => name.endsWith(extension))) {
    return true;
  }
  return file.type.startsWith('audio/');
}

/** The client check for an audio file: its kind first, then its size. Refused files are not sent. */
export function audioRefusal(file: File): string | undefined {
  if (!isAudioFile(file)) {
    return AUDIO_WRONG_TYPE;
  }
  if (file.size > AUDIO_MAX_BYTES) {
    return AUDIO_TOO_LARGE;
  }
  return undefined;
}

/** `m:ss`, rounded to the second: 1.02 -> "0:01", 75 -> "1:15". */
export function formatDuration(seconds: number): string {
  const total = Math.max(0, Math.round(seconds));
  const minutes = Math.floor(total / 60);
  return `${String(minutes)}:${String(total % 60).padStart(2, '0')}`;
}

/**
 * The same-origin path of a stored URL. The URL carries the control plane's public host, which in
 * development is not the dashboard's origin, so the preview asks for the path on the dashboard's
 * origin (the dashboard proxies `/media`).
 */
export function mediaPath(url: string): string {
  return new URL(url, window.location.href).pathname;
}

/** The path of a stored clip, and nothing else: the only shape the preview ever fetches (D-57). */
const STORED_CLIP_PATH = /^\/media\/[0-9a-f]{64}\.ogg$/;

/**
 * A value the preview may load: a URL whose path is a stored clip. Anything else (a typed word, an
 * SPA route) is not fetched, since it would answer with HTML that the audio element cannot play.
 */
export function isPreviewable(url: string): boolean {
  return (
    url !== '' && URL.canParse(url, window.location.href) && STORED_CLIP_PATH.test(mediaPath(url))
  );
}

interface PreviewState {
  /** The stored URL this state belongs to; a state for another URL is ignored. */
  url: string;
  /** The object URL of the fetched bytes, when the fetch worked. */
  src?: string;
  /** True when the fetch failed. */
  failed?: boolean;
}

/**
 * Fetches the stored clip into a Blob and plays it from an object URL, since `/media` has no Range
 * support for a `src` URL. Nothing is fetched while `url` is undefined. The object URL is revoked
 * when the url changes to undefined or another value, or the control unmounts.
 */
function useAudioPreview(url: string | undefined): PreviewState | undefined {
  const [state, setState] = useState<PreviewState | undefined>(undefined);
  useEffect(() => {
    if (url === undefined) {
      return undefined;
    }
    const controller = new AbortController();
    let cancelled = false;
    let objectUrl: string | undefined;
    void fetchMedia(mediaPath(url), controller.signal).then(
      (blob) => {
        if (cancelled) {
          return;
        }
        objectUrl = URL.createObjectURL(blob);
        setState({ url, src: objectUrl });
      },
      () => {
        if (!cancelled) {
          setState({ url, failed: true });
        }
      },
    );
    return (): void => {
      cancelled = true;
      controller.abort();
      if (objectUrl !== undefined) {
        URL.revokeObjectURL(objectUrl);
      }
      // A revoked object URL must not reach the player again, even if the URL comes back.
      setState(undefined);
    };
  }, [url]);
  return state?.url === url ? state : undefined;
}

interface AudioControlProps {
  id: string;
  label: string;
  /** The stored URL, or "" when none is set. */
  value: string;
  disabled: boolean;
  describedBy: string | undefined;
  invalid: boolean;
  onChange: (next: string) => void;
}

/** The duration of the clip at one URL, from the upload's answer or the loaded preview. */
interface KnownDuration {
  url: string;
  seconds: number;
}

/** The duration a stored file's answer carries, when it is a finite number. */
function answeredSeconds(stored: StoredMedia): number | undefined {
  const seconds = stored.durationSeconds;
  return typeof seconds === 'number' && Number.isFinite(seconds) ? seconds : undefined;
}

export function AudioControl(props: AudioControlProps): React.JSX.Element {
  const { id, label, value, disabled, describedBy, invalid, onChange } = props;
  const [known, setKnown] = useState<KnownDuration | undefined>(undefined);
  // A clip is fetched only when the operator asks, since a library can hold many clips. A new value
  // starts unasked; the draft-tracking pattern below is the one NumberControl uses.
  const [asked, setAsked] = useState(false);
  const [askedFor, setAskedFor] = useState(value);
  if (value !== askedFor) {
    setAskedFor(value);
    setAsked(false);
  }
  // The object URL that failed to decode in the player; the message replaces the player for it.
  const [failedSrc, setFailedSrc] = useState<string | undefined>(undefined);
  const previewable = isPreviewable(value);
  const preview = useAudioPreview(asked && previewable ? value : undefined);
  const seconds = known?.url === value ? known.seconds : undefined;
  const src = preview?.src;
  const undecodable = src !== undefined && src === failedSrc;
  const unavailable = !previewable || preview?.failed === true || undecodable;

  return (
    <>
      <div className="row">
        <input
          id={id}
          type="text"
          readOnly
          disabled={disabled}
          value={value}
          aria-describedby={describedBy}
          aria-invalid={invalid ? true : undefined}
        />
      </div>
      <MediaUpload
        id={id}
        label={label}
        buttonText="Upload audio"
        pickerText="Audio file"
        accept={AUDIO_ACCEPT}
        busyText={AUDIO_CONVERTING}
        disabled={disabled}
        refuse={audioRefusal}
        refusedStatuses={AUDIO_REFUSED_STATUSES}
        failedText={AUDIO_UPLOAD_FAILED}
        onUploaded={(stored) => {
          const answered = answeredSeconds(stored);
          if (answered !== undefined) {
            setKnown({ url: stored.url, seconds: answered });
          }
          onChange(stored.url);
        }}
      />
      {value === '' ? null : (
        <div className="stack">
          {unavailable ? <span className="field-help">{AUDIO_PREVIEW_UNAVAILABLE}</span> : null}
          {unavailable || asked ? null : (
            <div className="row">
              <button
                type="button"
                className="btn btn-small"
                aria-label={`Load preview of ${label}`}
                onClick={() => {
                  setAsked(true);
                }}
              >
                Load preview
              </button>
            </div>
          )}
          {unavailable || !asked || src !== undefined ? null : (
            <span className="field-help" role="status">
              Loading preview…
            </span>
          )}
          {unavailable || src === undefined ? null : (
            <audio
              controls
              preload="metadata"
              src={src}
              aria-label={`Preview of ${label}`}
              onError={() => {
                setFailedSrc(src);
              }}
              onLoadedMetadata={(event) => {
                const loaded = event.currentTarget.duration;
                if (Number.isFinite(loaded)) {
                  setKnown({ url: value, seconds: loaded });
                }
              }}
            />
          )}
          {seconds === undefined ? null : (
            <span className="field-help">{`Duration: ${formatDuration(seconds)}`}</span>
          )}
        </div>
      )}
    </>
  );
}
