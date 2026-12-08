import type * as React from 'react';

export interface ConfirmButtonProps {
  confirm: string;
  onConfirm: () => void;
  disabled?: boolean;
  className?: string;
  children: React.ReactNode;
}

/** A button that asks window.confirm before calling onConfirm. */
export function ConfirmButton({
  confirm,
  onConfirm,
  disabled,
  className,
  children,
}: ConfirmButtonProps): React.JSX.Element {
  return (
    <button
      type="button"
      className={className ?? 'btn'}
      disabled={disabled}
      onClick={() => {
        if (window.confirm(confirm)) onConfirm();
      }}
    >
      {children}
    </button>
  );
}
