import { upload, type Upload, type Asset, type AssetChange } from "../../artifact/src/contract";
import { assetType } from "./asset-path";
import { projectSuffix } from "./wire";

type RequestText = (method: string, path: string, body?: string) => Promise<string>;

export class AssetStore {
  readonly #name: string;
  readonly #snapshots = new Set<string>();
  #directory?: Promise<FileSystemDirectoryHandle>;

  constructor(
    project: string,
    private readonly request: RequestText,
    private readonly committed?: (change: AssetChange) => Promise<void>,
  ) {
    this.#name = ".rook-assets" + projectSuffix(project);
  }

  // Studio holds an exclusive project lock for its lifetime. Sweep abandoned
  // streams once before this session can write anything into its directory.
  async #open() {
    const root = await navigator.storage.getDirectory();
    const dir = await root.getDirectoryHandle(this.#name, { create: true });
    const current = new Set((await this.list()).map((asset) => asset.operation));
    for await (const key of dir.keys()) {
      if (!current.has(key)) await discard(dir, key);
    }
    return dir;
  }

  async list(): Promise<Asset[]> {
    return JSON.parse(await this.request("GET", "/assets"));
  }

  async snapshot() {
    return Promise.all(
      (await this.list()).map(async (asset) => ({
        path: asset.path,
        file: await this.read(asset),
      })),
    );
  }

  async preview(method: string, url: string) {
    if (method !== "GET" && method !== "HEAD") return { status: 405 };
    const asset = await this.stat(url.split(/[?#]/, 1)[0]!);
    if (!asset) return { status: 404 };
    return {
      status: 200,
      headers: [
        ["content-type", asset.type],
        ["content-length", String(asset.size)],
      ],
      body: method === "GET" ? await this.read(asset) : null,
    };
  }

  async stat(path: string): Promise<Asset | null> {
    assetType(path);
    return JSON.parse(await this.request("GET", "/assets?path=" + encodeURIComponent(path)));
  }

  async receipt(operation: string): Promise<Asset | null> {
    return JSON.parse(
      await this.request("GET", "/assets?operation=" + encodeURIComponent(operation)),
    );
  }

  async remove(path: string, revision: number, signal: AbortSignal) {
    const current = await this.stat(path);
    if (!current || current.revision !== revision) throw new Error("Stale asset revision");
    const dir = await (this.#directory ??= this.#open());
    signal.throwIfAborted();
    await this.request("DELETE", "/assets?operation=" + current.operation);
    if (!this.#snapshots.has(current.operation)) await discard(dir, current.operation);
    await this.committed?.({ type: "removed", asset: current });
  }

  async read(asset: Asset): Promise<File> {
    const current = await this.stat(asset.path);
    if (!current || current.operation !== asset.operation) throw new Error("Stale asset revision");
    // OPFS invalidates live File streams on unlink. Retain versions handed
    // to a preview, export or download until the next exclusive project open.
    this.#snapshots.add(current.operation);
    const dir = await (this.#directory ??= this.#open());
    const entry = await dir.getFileHandle(current.operation);
    const file = await entry.getFile();
    if (file.size !== current.size) throw new Error("Unexpected asset size");
    return new File([file], current.path, { type: current.type });
  }

  async write(
    input: Upload,
    body: ReadableStream<Uint8Array>,
    signal?: AbortSignal,
  ): Promise<Asset> {
    const parsed = upload.safeParse(input);
    if (!parsed.success) throw new Error("Invalid asset upload");
    const { operation, path, revision, size } = parsed.data;
    const dir = await (this.#directory ??= this.#open());
    // A retry must never open a committed file for writing, even when the first
    // stream and its retry arrive together. Different operations stream independently.
    return navigator.locks.request(dir.name + ":" + operation, { signal }, async () => {
      const receipt = await this.receipt(operation);
      if (receipt) {
        await body.cancel();
        if (receipt.path !== path || receipt.size !== size || receipt.base !== revision)
          throw new Error("Operation already used for another asset write");
        return receipt;
      }
      const previous = await this.stat(path);
      if ((previous?.revision ?? 0) !== revision) throw new Error("Stale asset revision");
      signal?.throwIfAborted();
      const entry = await dir.getFileHandle(operation, { create: true });
      let saved: Asset;
      try {
        const sink = await entry.createWritable();
        await body.pipeThrough(exactSize(size)).pipeTo(sink, { signal });
        signal?.throwIfAborted();
        // A commit is final even if its response is lost. Only delete a staged
        // file after the actor confirms it has no receipt.
        saved = JSON.parse(await this.request("POST", "/assets", JSON.stringify(parsed.data)));
      } catch (error) {
        const receipt = await this.receipt(operation);
        if (!receipt) {
          await discard(dir, operation);
          throw error;
        }
        saved = receipt;
      }
      if (previous && !this.#snapshots.has(previous.operation))
        await discard(dir, previous.operation);
      await this.committed?.({ type: "asset", asset: saved });
      return saved;
    });
  }
}

function exactSize(remaining: number) {
  return new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      // OPFS also accepts seek, truncate and write commands. Only stream bytes.
      if (!(chunk instanceof Uint8Array)) throw new Error("Expected asset bytes");
      remaining -= chunk.byteLength;
      if (remaining < 0) throw new Error("Asset exceeds declared size");
      controller.enqueue(chunk);
    },
    flush() {
      if (remaining) throw new Error("Incomplete asset");
    },
  });
}

async function discard(dir: FileSystemDirectoryHandle, key: string) {
  try {
    await dir.removeEntry(key);
  } catch (error) {
    console.warn("Will retry asset cleanup next time the project opens", error);
  }
}
