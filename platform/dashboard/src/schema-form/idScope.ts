import { createContext } from 'react';

/**
 * Prefix for the DOM ids of one SchemaForm instance. Several forms over the same schema can be
 * mounted at once (the configuration page keeps every tab mounted), and each must own its ids
 * so a <label htmlFor> never points into another form.
 */
export const IdScopeContext = createContext('');
