export interface StoragePort {
  readonly driver: string;
  put(key: string, bytes: Uint8Array, contentType: string): Promise<void>;
  get(key: string): Promise<Uint8Array>;
  delete(key: string): Promise<void>;
  exists(key: string): Promise<boolean>;
  healthCheck(): Promise<void>;
}

export class StorageError extends Error {
  constructor(
    message: string,
    public readonly kind: "not_found" | "invalid_key" | "unavailable" | "permission",
    options?: { cause?: unknown },
  ) {
    super(message, options);
    this.name = "StorageError";
  }
}

/** Server-generated keys only: `{userId}/{documentId}` style, no dots, no traversal. */
const KEY_RE = /^[A-Za-z0-9_-]+(\/[A-Za-z0-9_-]+){0,4}$/;

export function assertValidKey(key: string): void {
  if (!KEY_RE.test(key) || key.length > 300) {
    throw new StorageError(`Invalid storage key`, "invalid_key");
  }
}
