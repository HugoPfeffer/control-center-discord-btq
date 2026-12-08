// Demo bot for the local dev stack. Config only: no commands, no handlers.
import { defineBot } from '../../../sdks/typescript/dist/index.js';

await defineBot({ rootDir: new URL('.', import.meta.url) }).start();
