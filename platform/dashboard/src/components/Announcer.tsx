import type * as React from 'react';
import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';

type Announce = (text: string) => void;

const NOTHING: Announce = () => undefined;
const AnnounceContext = createContext<Announce>(NOTHING);

export interface AnnouncerProps {
  children: React.ReactNode;
}

/**
 * Holds the one polite live region. Mounted once by App, outside the routed content, so an outcome is read out
 * even though the page re-renders. The text is cleared before it is set, so repeating a message is announced again.
 */
export function Announcer({ children }: AnnouncerProps): React.JSX.Element {
  const [message, setMessage] = useState('');
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(
    () => () => {
      clearTimeout(timer.current);
    },
    [],
  );

  const announce = useCallback((text: string): void => {
    setMessage('');
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      setMessage(text);
    }, 50);
  }, []);

  return (
    <AnnounceContext.Provider value={announce}>
      {children}
      <div role="status" aria-live="polite" className="sr">
        {message}
      </div>
    </AnnounceContext.Provider>
  );
}

/** Returns the announce function. Outside an Announcer it does nothing. */
export function useAnnounce(): Announce {
  return useContext(AnnounceContext);
}
