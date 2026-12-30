type StoredObject = { readonly key: string; readonly size: number };
type ObjectBody = StoredObject & {
  readonly body: ReadableStream<Uint8Array>;
  blob(): Promise<Blob>;
  text(): Promise<string>;
  arrayBuffer(): Promise<ArrayBuffer>;
};
type ObjectValue =
  | string
  | Blob
  | ArrayBuffer
  | Uint8Array<ArrayBuffer>
  | ReadableStream<Uint8Array>;
type ListOptions = { prefix?: string; limit?: number; cursor?: string };
type ObjectPage = { objects: StoredObject[] } & (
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

// One opaque filename, even for keys containing /, % or relative path segments.
// Existing Studio upload UUIDs stay at their original locations.
function filename(key: string) {
  if (typeof key !== "string") throw new TypeError("Expected a single object key");
  const name = encodeURIComponent(key);
  if (!name || name === "." || name === ".." || name.length > 255) {
    throw new TypeError("Invalid OPFS bucket key");
  }
  return name;
}

function bytes(value: ObjectValue) {
  if (value instanceof ReadableStream) {
    // OPFS writable streams also interpret seek, truncate and write commands.
    return value.pipeThrough(
      new TransformStream<Uint8Array, Uint8Array>({
        transform(chunk, controller) {
          if (!(chunk instanceof Uint8Array)) throw new TypeError("Expected asset bytes");
          controller.enqueue(chunk);
        },
      }),
    );
  }
  if (value instanceof Blob) return value.stream();
  if (typeof value === "string" || value instanceof ArrayBuffer || value instanceof Uint8Array) {
    return new Blob([value]).stream();
  }
  throw new TypeError("Unsupported bucket value");
}

function missing(error: unknown) {
  if (!(error instanceof DOMException && error.name === "NotFoundError")) throw error;
  return null;
}

/** The caller supplies a dedicated directory and owns its lifetime. */
export class OpfsBucket implements ObjectBucket {
  constructor(private readonly root: FileSystemDirectoryHandle) {}

  /** The host must already hold exclusive access. Never sweep another writer's upload. */
  static async openExclusive(root: FileSystemDirectoryHandle) {
    for await (const name of root.keys()) {
      if (name.startsWith("$")) await root.removeEntry(name).catch(missing);
    }
    return new OpfsBucket(root);
  }

  // Only the rename/delete must wait for snapshots. Never hold a lock while
  // consuming an upload, which may itself be reading from this bucket.
  #lock(key: string) {
    return "opfs-bucket:" + this.root.name + ":" + key;
  }

  /** Zero-copy host access for immutable keys. OPFS invalidates this File on unlink. */
  async getNativeFile(key: string) {
    const handle = await this.root.getFileHandle(filename(key)).catch(missing);
    return handle ? handle.getFile().catch(missing) : null;
  }

  async head(key: string) {
    const file = await this.getNativeFile(key);
    return file && { key, size: file.size };
  }

  async get(key: string, options?: never) {
    if (options !== undefined) throw new TypeError("Unsupported bucket get options");
    // A returned R2 body survives a subsequent put/delete. Detach it from
    // the mutable OPFS path without allocating an object-sized JS buffer.
    const snapshot = await navigator.locks.request(
      this.#lock(key),
      { mode: "shared" },
      async () => {
        const file = await this.getNativeFile(key);
        return file && new Response(file.stream()).blob();
      },
    );
    if (!snapshot) return null;
    const response = new Response(snapshot);
    return {
      key,
      size: snapshot.size,
      body: response.body!,
      blob: () => response.blob(),
      text: () => response.text(),
      arrayBuffer: () => response.arrayBuffer(),
    };
  }

  async put(key: string, value: ObjectValue, options?: never) {
    if (options !== undefined) throw new TypeError("Unsupported bucket put options");
    const name = filename(key);
    // Creating the destination directly exposes an empty file before close.
    // '$' is always escaped in object names, so staging can't shadow a key.
    const staging = "$" + crypto.randomUUID();
    const handle = await this.root.getFileHandle(staging, { create: true });
    try {
      const body = bytes(value);
      await body.pipeTo(await handle.createWritable());
      const { size } = await handle.getFile();
      await navigator.locks.request(this.#lock(key), async () => {
        if (!("move" in handle) || typeof handle.move !== "function") {
          throw new Error("Atomic bucket writes require OPFS move support");
        }
        await handle.move(this.root, name);
      });
      return { key, size };
    } catch (error) {
      await this.root.removeEntry(staging).catch(missing);
      throw error;
    }
  }

  async delete(key: string) {
    await navigator.locks.request(this.#lock(key), () =>
      this.root.removeEntry(filename(key)).catch(missing),
    );
  }

  async list({
    prefix = "",
    cursor = "",
    limit = 1000,
    ...options
  }: ListOptions = {}): Promise<ObjectPage> {
    if (Object.keys(options).length) throw new TypeError("Unsupported bucket list options");
    if (!Number.isInteger(limit) || limit < 1 || limit > 1000) {
      throw new RangeError("Bucket list limit must be between 1 and 1000");
    }
    // Order by UTF-8 bytes, independently of both OPFS enumeration order and
    // percent escaping. Only open files for the requested page.
    const encoder = new TextEncoder();
    const order = (key: string) => String.fromCharCode(...encoder.encode(key));
    const after = order(cursor);
    const keys: { key: string; bytes: string }[] = [];
    for await (const name of this.root.keys()) {
      if (name.startsWith("$")) continue;
      const key = decodeURIComponent(name);
      if (!key.startsWith(prefix)) continue;
      const bytes = order(key);
      if (bytes > after) keys.push({ key, bytes });
    }
    keys.sort((a, b) => (a.bytes < b.bytes ? -1 : a.bytes > b.bytes ? 1 : 0));
    const heads = await Promise.all(keys.slice(0, limit).map(({ key }) => this.head(key)));
    const objects = heads.filter((head) => head !== null);
    return keys.length > limit
      ? { objects, truncated: true, cursor: keys[limit - 1]!.key }
      : { objects, truncated: false };
  }
}
