// The editor, ZIP and published Worker must agree on one URL and MIME type.
const types = new Map(
  Object.entries({
    png: "image/png",
    jpg: "image/jpeg",
    jpeg: "image/jpeg",
    webp: "image/webp",
    gif: "image/gif",
    avif: "image/avif",
    glb: "model/gltf-binary",
    gltf: "model/gltf+json",
    bin: "application/octet-stream",
    ktx2: "image/ktx2",
    mp3: "audio/mpeg",
    wav: "audio/wav",
    ogg: "audio/ogg",
    m4a: "audio/mp4",
    mp4: "video/mp4",
    webm: "video/webm",
    woff: "font/woff",
    woff2: "font/woff2",
    ttf: "font/ttf",
    otf: "font/otf",
  }),
);

export function assetType(path: string): string {
  if (path.length > 255 || !path.startsWith("/assets/")) throw new Error("Invalid asset path");
  const suffix = path.slice("/assets/".length);
  const valid = /^(?:[a-z0-9_-][a-z0-9_.-]*\/)*[a-z0-9_-][a-z0-9_.-]*\.([a-z0-9]+)$/i;
  const extension = valid.exec(suffix)?.[1];
  const type = extension && types.get(extension.toLowerCase());
  if (!type) throw new Error("Expected a supported file under /assets/");
  return type;
}
