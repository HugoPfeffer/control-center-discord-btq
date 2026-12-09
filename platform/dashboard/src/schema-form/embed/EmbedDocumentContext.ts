import { createContext } from 'react';

/**
 * The effective top-level document of the form being edited: for each top-level property, the
 * value shown (the override in guild mode when present, else the inherited value, else the
 * default). The embed preview reads its message text from here, so it follows live edits.
 */
export const EmbedDocumentContext = createContext<Readonly<Record<string, unknown>>>({});
