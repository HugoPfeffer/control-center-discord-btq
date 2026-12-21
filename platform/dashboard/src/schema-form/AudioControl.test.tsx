import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type * as React from 'react';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  AUDIO_ACCEPT,
  AUDIO_MAX_BYTES,
  AUDIO_TOO_LARGE,
  AUDIO_UPLOAD_FAILED,
  AUDIO_WRONG_TYPE,
  AudioControl,
  audioRefusal,
  formatDuration,
  isAudioFile,
  isPreviewable,
  mediaPath,
} from './AudioControl';
import { SchemaForm } from './SchemaForm';
import type { ConfigSchema } from './types';
import audioShapesJson from './fixtures/audio-shapes.schema.json';

const STORED_HASH = 'c'.repeat(64);
const STORED_URL = `http://127.0.0.1:8080/media/${STORED_HASH}.ogg`;
const OTHER_URL = `http://127.0.0.1:8080/media/${'d'.repeat(64)}.ogg`;
const audioShapes = audioShapesJson as ConfigSchema;

type FetchHandler = (input: string, init?: RequestInit) => Promise<Response> | Response;

/** Routes fetch by method: POST answers the upload, GET answers the preview's bytes. */
function stubFetch(handler: FetchHandler): ReturnType<typeof vi.fn<FetchHandler>> {
  const fetchMock = vi.fn<FetchHandler>(handler);
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

function previewBytes(): Response {
  return new Response(new Blob(['ogg-bytes'], { type: 'audio/ogg' }), { status: 200 });
}

/** The 201 answer; `null` leaves `durationSeconds` out, as the image answer has none. */
function created(durationSeconds: number | null = 1): Response {
  const body: Record<string, unknown> = {
    id: STORED_HASH,
    url: STORED_URL,
    contentType: 'audio/ogg',
    size: 10,
  };
  if (durationSeconds !== null) {
    body['durationSeconds'] = durationSeconds;
  }
  return new Response(JSON.stringify(body), {
    status: 201,
    headers: { 'content-type': 'application/json' },
  });
}

function refusal(status: number, error: string): Response {
  return new Response(JSON.stringify({ error }), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function clip(name = 'sine.ogg', type = 'audio/ogg', size = 1024): File {
  return new File([new Uint8Array(size)], name, { type });
}

function choose(file: File): void {
  fireEvent.change(screen.getByLabelText('Audio file for Clip'), { target: { files: [file] } });
}

/** Asks for the stored clip's preview, the way the operator does. */
function loadPreview(label = 'Clip'): void {
  fireEvent.click(screen.getByRole('button', { name: `Load preview of ${label}` }));
}

/** A promise the test settles itself, to hold a request open. */
function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve: (value: T) => void = () => undefined;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

/** Lets an upload's answer travel through the body read and the state update. */
function flushAnswer(): Promise<void> {
  return new Promise((done) => {
    setTimeout(done, 20);
  });
}

let createObjectURL: ReturnType<typeof vi.fn<(blob: Blob) => string>>;
let revokeObjectURL: ReturnType<typeof vi.fn<(url: string) => void>>;
let objectUrlCount: number;

beforeEach(() => {
  objectUrlCount = 0;
  createObjectURL = vi.fn<(blob: Blob) => string>(() => {
    objectUrlCount += 1;
    return `blob:http://localhost/preview-${String(objectUrlCount)}`;
  });
  revokeObjectURL = vi.fn<(url: string) => void>();
  URL.createObjectURL = createObjectURL;
  URL.revokeObjectURL = revokeObjectURL;
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(URL, 'createObjectURL');
  Reflect.deleteProperty(URL, 'revokeObjectURL');
});

interface HarnessProps {
  initial: string;
  disabled?: boolean;
  onChange?: (next: string) => void;
}

/** The control with its own state, the way a form holds it. */
function Harness(props: HarnessProps): React.JSX.Element {
  const [value, setValue] = useState(props.initial);
  return (
    <>
      <label htmlFor="clip">Clip</label>
      <AudioControl
        id="clip"
        label="Clip"
        value={value}
        disabled={props.disabled ?? false}
        describedBy={undefined}
        invalid={false}
        onChange={(next) => {
          setValue(next);
          props.onChange?.(next);
        }}
      />
    </>
  );
}

describe('audio widget: the client check', () => {
  it.each([
    ['sine.mp3', '', true],
    ['sine.MP3', 'audio/mpeg', true],
    ['clip.mpeg', 'video/mpeg', true],
    ['voice.opus', '', true],
    ['track.oga', '', true],
    ['track.wav', 'audio/x-wav', true],
    ['anything', 'audio/aac', true],
    ['notes.txt', 'text/plain', false],
    ['photo.png', 'image/png', false],
    ['movie.mp4', 'video/mp4', false],
  ])('for %s (%s) returns %s', (name, type, expected) => {
    expect(isAudioFile(clip(name, type))).toBe(expected);
  });

  it('refuses a file that is not audio, and one over 10 MiB, and accepts exactly 10 MiB', () => {
    expect(audioRefusal(clip('photo.png', 'image/png'))).toBe(AUDIO_WRONG_TYPE);
    expect(audioRefusal(clip('sine.ogg', 'audio/ogg', AUDIO_MAX_BYTES + 1))).toBe(AUDIO_TOO_LARGE);
    expect(audioRefusal(clip('sine.ogg', 'audio/ogg', AUDIO_MAX_BYTES))).toBeUndefined();
    expect(AUDIO_ACCEPT).toBe('.mp3,.mpeg,.ogg,.oga,.opus,.wav,audio/*');
  });
});

describe('audio widget: formatting and paths', () => {
  it.each([
    [0, '0:00'],
    [1.02, '0:01'],
    [59.6, '1:00'],
    [75, '1:15'],
    [302, '5:02'],
  ])('formats %s seconds as %s', (seconds, text) => {
    expect(formatDuration(seconds)).toBe(text);
  });

  it('takes the same-origin path from a stored URL', () => {
    expect(mediaPath(STORED_URL)).toBe(`/media/${STORED_HASH}.ogg`);
    expect(mediaPath(`/media/${STORED_HASH}.ogg`)).toBe(`/media/${STORED_HASH}.ogg`);
  });

  it('previews only a stored clip path, on any origin', () => {
    expect(isPreviewable(STORED_URL)).toBe(true);
    expect(isPreviewable(`/media/${STORED_HASH}.ogg`)).toBe(true);
    expect(isPreviewable('')).toBe(false);
    expect(isPreviewable('abc')).toBe(false);
    expect(isPreviewable(`/media/${STORED_HASH}.wav`)).toBe(false);
    expect(isPreviewable(`/media/${'C'.repeat(64)}.ogg`)).toBe(false);
  });
});

describe('audio widget: the control', () => {
  it('shows a read-only URL, the upload button and no preview when empty', () => {
    const fetchMock = stubFetch(() => created());
    render(<Harness initial="" />);

    const input = screen.getByRole('textbox', { name: 'Clip' });
    expect(input).toHaveAttribute('readonly');
    expect(input).toHaveValue('');
    expect(screen.getByRole('button', { name: 'Upload audio for Clip' })).toBeEnabled();
    expect(screen.getByLabelText('Audio file for Clip')).toHaveAttribute('accept', AUDIO_ACCEPT);
    expect(screen.queryByRole('button', { name: /Load preview/ })).toBeNull();
    expect(screen.queryByLabelText('Preview of Clip')).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('uploads the clip, writes the URL and shows the duration from the answer', async () => {
    const answer = deferred<Response>();
    const fetchMock = stubFetch((input, init) => {
      if (init?.method === 'POST') {
        return answer.promise;
      }
      return previewBytes();
    });
    const onChange = vi.fn<(next: string) => void>();
    render(<Harness initial="" onChange={onChange} />);
    const file = clip('sine.ogg', 'audio/ogg');
    choose(file);

    // The converter works while the button says so and is disabled.
    expect(screen.getByText('Converting…')).toHaveAttribute('role', 'status');
    expect(screen.getByRole('button', { name: 'Upload audio for Clip' })).toBeDisabled();

    await act(async () => {
      answer.resolve(created(1));
      await Promise.resolve();
    });
    await screen.findByDisplayValue(STORED_URL);
    expect(onChange).toHaveBeenCalledWith(STORED_URL);
    expect(screen.getByText('Duration: 0:01')).toBeInTheDocument();
    expect(screen.queryByText('Converting…')).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();

    // The raw body goes to the media endpoint; the type is octet-stream, since the server reads it.
    expect(fetchMock).toHaveBeenNthCalledWith(1, '/api/v1/media', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/octet-stream' },
      body: file,
    });
  });

  it.each([
    [413, 'the audio is larger than the limit'],
    [415, 'not an audio file'],
    [422, 'longer than five minutes'],
    [503, 'the converter is not available'],
  ])('shows the server message on %s and keeps the value', async (status, message) => {
    stubFetch(() => refusal(status, message));
    const onChange = vi.fn<(next: string) => void>();
    render(<Harness initial={STORED_URL} onChange={onChange} />);
    choose(clip());

    expect(await screen.findByRole('alert')).toHaveTextContent(message);
    expect(onChange).not.toHaveBeenCalled();
    expect(screen.getByRole('textbox', { name: 'Clip' })).toHaveValue(STORED_URL);
    expect(screen.getByRole('button', { name: 'Upload audio for Clip' })).toBeEnabled();
  });

  it('shows the generic error for a failure the server did not explain', async () => {
    stubFetch(() => new Response('', { status: 502 }));
    const onChange = vi.fn<(next: string) => void>();
    render(<Harness initial="" onChange={onChange} />);
    choose(clip());

    expect(await screen.findByRole('alert')).toHaveTextContent(AUDIO_UPLOAD_FAILED);
    expect(onChange).not.toHaveBeenCalled();
  });

  it('refuses a non-audio file and an oversized one without sending them', () => {
    const fetchMock = stubFetch(() => created());
    const onChange = vi.fn<(next: string) => void>();
    render(<Harness initial="" onChange={onChange} />);

    choose(clip('photo.png', 'image/png'));
    expect(screen.getByRole('alert')).toHaveTextContent(AUDIO_WRONG_TYPE);
    choose(clip('sine.ogg', 'audio/ogg', AUDIO_MAX_BYTES + 1));
    expect(screen.getByRole('alert')).toHaveTextContent(AUDIO_TOO_LARGE);

    expect(fetchMock).not.toHaveBeenCalled();
    expect(onChange).not.toHaveBeenCalled();
  });

  it('sends an .mpeg file that the browser labels as video', async () => {
    const fetchMock = stubFetch(() => created());
    render(<Harness initial="" />);
    choose(clip('clip.mpeg', 'video/mpeg'));

    await screen.findByDisplayValue(STORED_URL);
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/v1/media',
      expect.objectContaining({ method: 'POST' }),
    );
  });

  it('keeps the value and shows no duration when the answer has none', async () => {
    stubFetch((_input, init) => (init?.method === 'POST' ? created(null) : previewBytes()));
    render(<Harness initial="" />);
    choose(clip());

    await screen.findByDisplayValue(STORED_URL);
    expect(screen.queryByText(/^Duration:/)).toBeNull();
  });

  it('does not fetch a stored clip until Load preview is pressed', () => {
    const fetchMock = stubFetch(() => previewBytes());
    render(<Harness initial={STORED_URL} />);

    expect(screen.getByRole('button', { name: 'Load preview of Clip' })).toBeEnabled();
    expect(screen.queryByLabelText('Preview of Clip')).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([
    ['abc'],
    ['/bots/bebu/abc'],
    [`/media/${STORED_HASH}.mp3`],
    [`http://127.0.0.1:8080/media/${'e'.repeat(63)}.ogg`],
  ])(
    'does not fetch %s, which is not a stored clip, and says the preview is unavailable',
    (value) => {
      const fetchMock = stubFetch(() => previewBytes());
      render(<Harness initial={value} />);

      expect(screen.getByText('Preview unavailable.')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /Load preview/ })).toBeNull();
      expect(fetchMock).not.toHaveBeenCalled();
    },
  );

  it('takes the duration from the loaded preview for a value that is already stored', async () => {
    stubFetch(() => previewBytes());
    render(<Harness initial={STORED_URL} />);

    loadPreview();
    const player = await screen.findByLabelText('Preview of Clip');
    expect(player).toHaveAttribute('src', 'blob:http://localhost/preview-1');
    Object.defineProperty(player, 'duration', { value: 2.4, configurable: true });
    fireEvent.loadedMetadata(player);
    expect(screen.getByText('Duration: 0:02')).toBeInTheDocument();
  });

  it('plays the stored clip from an object URL fetched on the dashboard origin', async () => {
    const fetchMock = stubFetch(() => previewBytes());
    render(<Harness initial={STORED_URL} />);

    loadPreview();
    await screen.findByLabelText('Preview of Clip');
    expect(fetchMock).toHaveBeenCalledWith(
      `/media/${STORED_HASH}.ogg`,
      expect.objectContaining({ method: 'GET' }),
    );
    expect(createObjectURL).toHaveBeenCalledWith(expect.any(Blob));
  });

  it('says the preview is unavailable when the player cannot decode the clip', async () => {
    stubFetch(() => previewBytes());
    render(<Harness initial={STORED_URL} />);

    loadPreview();
    fireEvent.error(await screen.findByLabelText('Preview of Clip'));
    expect(await screen.findByText('Preview unavailable.')).toBeInTheDocument();
    expect(screen.queryByLabelText('Preview of Clip')).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('revokes the object URL when the value changes and when the control unmounts', async () => {
    stubFetch(() => previewBytes());
    const { rerender, unmount } = render(<AudioPreviewOnly url={STORED_URL} />);
    loadPreview();
    await screen.findByLabelText('Preview of Clip');
    expect(revokeObjectURL).not.toHaveBeenCalled();

    // A new value drops the old preview; nothing is fetched until the operator asks again.
    rerender(<AudioPreviewOnly url={OTHER_URL} />);
    await vi.waitFor(() => {
      expect(revokeObjectURL).toHaveBeenCalledWith('blob:http://localhost/preview-1');
    });
    expect(screen.queryByLabelText('Preview of Clip')).toBeNull();
    loadPreview();
    await screen.findByLabelText('Preview of Clip');
    expect(revokeObjectURL).toHaveBeenCalledTimes(1);

    // Back to the first URL: the revoked object URL is not shown; the clip is asked for again.
    rerender(<AudioPreviewOnly url={STORED_URL} />);
    await vi.waitFor(() => {
      expect(revokeObjectURL).toHaveBeenCalledTimes(2);
    });
    expect(screen.queryByLabelText('Preview of Clip')).toBeNull();
    loadPreview();
    await screen.findByLabelText('Preview of Clip');
    expect(screen.getByLabelText('Preview of Clip')).toHaveAttribute(
      'src',
      'blob:http://localhost/preview-3',
    );

    unmount();
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:http://localhost/preview-3');
    expect(revokeObjectURL).toHaveBeenCalledTimes(3);
  });

  it('does not create an object URL for a preview that arrives after unmount', async () => {
    const bytes = deferred<Response>();
    stubFetch(() => bytes.promise);
    const { unmount } = render(<AudioPreviewOnly url={STORED_URL} />);
    loadPreview();
    expect(screen.getByText('Loading preview…')).toBeInTheDocument();

    unmount();
    await act(async () => {
      bytes.resolve(previewBytes());
      await Promise.resolve();
    });
    expect(createObjectURL).not.toHaveBeenCalled();
    expect(revokeObjectURL).not.toHaveBeenCalled();
  });

  it('says the preview is unavailable when its bytes cannot be fetched, without an alert', async () => {
    stubFetch(() => new Response('', { status: 404 }));
    render(<Harness initial={STORED_URL} />);

    loadPreview();
    expect(await screen.findByText('Preview unavailable.')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryByLabelText('Preview of Clip')).toBeNull();
  });

  it('disables the input and the button when the control is disabled', () => {
    stubFetch(() => created());
    render(<Harness initial="" disabled />);

    expect(screen.getByRole('textbox', { name: 'Clip' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Upload audio for Clip' })).toBeDisabled();
  });
});

/** The preview alone, so a test can change the URL it shows. */
function AudioPreviewOnly(props: { url: string }): React.JSX.Element {
  return (
    <>
      <label htmlFor="clip">Clip</label>
      <AudioControl
        id="clip"
        label="Clip"
        value={props.url}
        disabled={false}
        describedBy={undefined}
        invalid={false}
        onChange={() => undefined}
      />
    </>
  );
}

describe('audio widget: nested in a schema', () => {
  it('renders one audio control per array item, from the bebu shape, with no fallback', () => {
    stubFetch(() => previewBytes());
    const value = {
      startsAt: '02:00',
      tags: [],
      drops: [
        {
          name: 'Friday',
          enabled: true,
          audio: STORED_URL,
          weekdays: ['fri'],
          weeksOfMonth: [1, 3],
        },
        { name: 'Monday', enabled: false, audio: '', weekdays: [], weeksOfMonth: [] },
      ],
    };
    const { container } = render(
      <SchemaForm schema={audioShapes} mode="global" value={value} onChange={() => undefined} />,
    );

    expect(container.querySelector('[data-fallback]')).toBeNull();
    // The first group (untitled) starts open; the Schedule group holds the drops and starts closed.
    fireEvent.click(screen.getByRole('button', { name: /^Schedule\b/ }));
    const first = screen.getByRole('group', { name: /Item 1/ });
    expect(within(first).getByRole('textbox', { name: 'Audio' })).toHaveValue(STORED_URL);
    expect(within(first).getByRole('button', { name: 'Upload audio for Audio' })).toBeEnabled();
    expect(screen.getAllByRole('button', { name: 'Upload audio for Audio' })).toHaveLength(2);
  });
});

/** A drop in the bebu shape, with the fields every item requires. */
function drop(name: string, audio: string): Record<string, unknown> {
  return { name, enabled: true, audio, weekdays: [], weeksOfMonth: [] };
}

/** The drops of the saved document, read back from the harness. */
function savedDrops(): Record<string, unknown>[] {
  const saved = JSON.parse(screen.getByTestId('value').textContent) as {
    drops: Record<string, unknown>[];
  };
  return saved.drops;
}

/** The bebu-shaped form with its own state, so the items it edits are kept as the operator leaves them. */
function DropsHarness(props: { drops: Record<string, unknown>[] }): React.JSX.Element {
  const [value, setValue] = useState<Record<string, unknown>>({
    startsAt: '02:00',
    tags: [],
    drops: props.drops,
  });
  return (
    <>
      <SchemaForm schema={audioShapes} mode="global" value={value} onChange={setValue} />
      <pre data-testid="value">{JSON.stringify(value)}</pre>
    </>
  );
}

describe('audio widget: array items keep their uploads', () => {
  beforeEach(() => {
    stubFetch(() => previewBytes());
  });

  it('keeps the remaining item unchanged when an earlier item is removed during its upload', async () => {
    const answer = deferred<Response>();
    stubFetch((_input, init) => (init?.method === 'POST' ? answer.promise : previewBytes()));
    render(<DropsHarness drops={[drop('first', ''), drop('second', OTHER_URL)]} />);
    fireEvent.click(screen.getByRole('button', { name: /^Schedule\b/ }));

    const first = screen.getByRole('group', { name: /Item 1/ });
    fireEvent.change(within(first).getByLabelText('Audio file for Audio'), {
      target: { files: [clip()] },
    });
    expect(within(first).getByText('Converting…')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Remove item 1' }));
    await act(async () => {
      answer.resolve(created(1));
      await flushAnswer();
    });

    expect(screen.getAllByRole('textbox', { name: 'Audio' })).toHaveLength(1);
    const remaining = screen.getByRole('group', { name: /Item 1/ });
    expect(within(remaining).getByRole('textbox', { name: 'Name' })).toHaveValue('second');
    expect(within(remaining).getByRole('textbox', { name: 'Audio' })).toHaveValue(OTHER_URL);
    expect(savedDrops().map((item) => item['audio'])).toEqual([OTHER_URL]);
  });

  it('lands the upload on the item it started in after that item is moved down', async () => {
    const answer = deferred<Response>();
    stubFetch((_input, init) => (init?.method === 'POST' ? answer.promise : previewBytes()));
    render(<DropsHarness drops={[drop('first', ''), drop('second', OTHER_URL)]} />);
    fireEvent.click(screen.getByRole('button', { name: /^Schedule\b/ }));

    const first = screen.getByRole('group', { name: /Item 1/ });
    fireEvent.change(within(first).getByLabelText('Audio file for Audio'), {
      target: { files: [clip()] },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Down item 1' }));
    await act(async () => {
      answer.resolve(created(1));
      await flushAnswer();
    });

    expect(savedDrops().map((item) => [item['name'], item['audio']])).toEqual([
      ['second', OTHER_URL],
      ['first', STORED_URL],
    ]);
    const moved = screen.getByRole('group', { name: /Item 2/ });
    expect(within(moved).getByRole('textbox', { name: 'Name' })).toHaveValue('first');
    expect(within(moved).getByRole('textbox', { name: 'Audio' })).toHaveValue(STORED_URL);
  });
});
