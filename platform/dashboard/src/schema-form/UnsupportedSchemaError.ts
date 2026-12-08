/** Thrown during render when a config schema uses a shape the dashboard cannot render. */
export class UnsupportedSchemaError extends Error {
  readonly pointer: string;

  constructor(pointer: string, reason: string) {
    super(`Unsupported config schema at ${pointer}: ${reason}`);
    this.name = 'UnsupportedSchemaError';
    this.pointer = pointer;
  }
}
