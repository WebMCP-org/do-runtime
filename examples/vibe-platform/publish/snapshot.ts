import { assetType } from "../src/asset-path";

export type Snapshot = {
  actor: string;
  server: string;
  app: string;
  html: string;
  assets: { path: string; file: File }[];
};

// Keep room for multipart overhead, the SDK and copies during hashing in the publisher.
export const maxSnapshotBytes = 16 * 1024 * 1024;

export async function hash(value: string | Blob) {
  const bytes =
    typeof value === "string" ? new TextEncoder().encode(value) : await value.arrayBuffer();
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return btoa(String.fromCharCode(...new Uint8Array(digest)))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");
}

// Multipart boundaries change on redirect. Commit to the exact manifest (including
// path, order and length of every file) and the raw bytes in that order.
export function snapshotDigest(manifest: string, files: File[]) {
  const payload = new Blob([manifest, "\n", ...files]);
  if (payload.size > maxSnapshotBytes)
    throw new Error(
      "This publisher supports builds up to 16 MiB including assets. Use Export instead.",
    );
  return hash(payload);
}

export async function stage({ assets, ...code }: Snapshot) {
  const manifest = JSON.stringify({
    ...code,
    assets: assets.map(({ path, file }) => {
      assetType(path);
      return { path, size: file.size };
    }),
  });
  const digest = await snapshotDigest(
    manifest,
    assets.map(({ file }) => file),
  );
  const form = new FormData();
  form.set("project", manifest);
  for (const { file } of assets) form.append("asset", file, "asset.bin");
  return { digest, form };
}
