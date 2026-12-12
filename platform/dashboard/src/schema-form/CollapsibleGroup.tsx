import type * as React from 'react';
import { useState } from 'react';

interface CollapsibleGroupProps {
  /** Prefix for the ids of this group's header and body; unique per form instance. */
  id: string;
  title: string;
  count: number;
  /** Serialised errors of this group. Each new non-empty value opens the group; '' does nothing. */
  errorKey: string;
  defaultOpen: boolean;
  children: React.ReactNode;
}

/**
 * A top-level config group: a fieldset named by its title, with a disclosure button in its legend.
 * The body stays mounted when closed (hidden), so drafts inside it survive collapsing.
 */
export function CollapsibleGroup(props: CollapsibleGroupProps): React.JSX.Element {
  const { id, title, count, errorKey, defaultOpen, children } = props;
  const [open, setOpen] = useState(defaultOpen);
  const [seenErrorKey, setSeenErrorKey] = useState('');
  // A change in the group's errors (including the first render with errors) opens the group.
  if (errorKey !== seenErrorKey) {
    setSeenErrorKey(errorKey);
    if (errorKey !== '') {
      setOpen(true);
    }
  }

  const countId = `${id}-count`;
  const bodyId = `${id}-body`;
  const countText = count === 1 ? '1 setting' : `${String(count)} settings`;
  // The count is hidden from the name, so the legend and button are named by the title alone.
  // It is still announced, as the button's description.
  return (
    <fieldset className="stack">
      <legend>
        <button
          type="button"
          className="group-toggle"
          aria-expanded={open}
          aria-controls={bodyId}
          aria-describedby={countId}
          onClick={() => {
            setOpen((previous) => !previous);
          }}
        >
          <span className="group-chevron" aria-hidden="true" />
          <span>{title}</span>{' '}
          <span id={countId} className="group-count" aria-hidden="true">
            {countText}
          </span>
        </button>
      </legend>
      <div id={bodyId} className="stack group-body" hidden={!open}>
        {children}
      </div>
    </fieldset>
  );
}
