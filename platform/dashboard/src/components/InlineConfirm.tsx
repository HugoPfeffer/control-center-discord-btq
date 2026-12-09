import type * as React from 'react';
import { useEffect, useRef, useState } from 'react';

export interface InlineConfirmProps {
  question: string;
  confirmLabel: string;
  danger?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

/**
 * The in-page confirmation that replaces window.confirm. The confirm button takes focus when it appears,
 * Escape and Cancel back out, and focus returns to the control that opened it. A control that is disabled
 * cannot take focus, so focus is then left where the browser put it.
 */
export function InlineConfirm({
  question,
  confirmLabel,
  danger,
  onConfirm,
  onCancel,
}: InlineConfirmProps): React.JSX.Element {
  const confirmRef = useRef<HTMLButtonElement>(null);
  const [opener] = useState<Element | null>(() => document.activeElement);

  useEffect(() => {
    confirmRef.current?.focus();
    return () => {
      if (!(opener instanceof HTMLElement) || !opener.isConnected) return;
      if (opener instanceof HTMLButtonElement && opener.disabled) return;
      opener.focus();
    };
  }, [opener]);

  return (
    <div
      className="row inline-confirm"
      role="group"
      aria-label={question}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.stopPropagation();
          onCancel();
        }
      }}
    >
      <span>{question}</span>
      <button
        ref={confirmRef}
        type="button"
        className={danger === true ? 'btn btn-small btn-danger' : 'btn btn-small btn-primary'}
        onClick={onConfirm}
      >
        {confirmLabel}
      </button>
      <button type="button" className="btn btn-small" onClick={onCancel}>
        Cancel
      </button>
    </div>
  );
}
