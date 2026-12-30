export type StoredObject = { readonly key: string; readonly size: number };
export type ObjectBody = StoredObject & {
  readonly body: ReadableStream<Uint8Array>;
  blob(): Promise<Blob>;
  text(): Promise<string>;
  arrayBuffer(): Promise<ArrayBuffer>;
};
export type ObjectValue =
  | string
  | Blob
  | ArrayBuffer
  | Uint8Array<ArrayBuffer>
  | ReadableStream<Uint8Array>;
export type ListOptions = { prefix?: string; limit?: number; cursor?: string };
export type ObjectPage = { objects: StoredObject[] } & (
  | { truncated: true; cursor: string }
  | { truncated: false }
);

/**
 * Operations shared by a Workers R2 binding and a local OPFS directory.
 * Browser clients need no Workers globals or R2 credentials.
 * https://developers.cloudflare.com/r2/api/workers/workers-api-reference/
 */
export interface ObjectBucket {
  head(key: string): Promise<StoredObject | null>;
  get(key: string): Promise<ObjectBody | null>;
  put(key: string, value: ObjectValue): Promise<StoredObject>;
  delete(key: string): Promise<void>;
  list(options?: ListOptions): Promise<ObjectPage>;
}
