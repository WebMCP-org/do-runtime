import { randomUUID } from "node:crypto";
import { open, readFile, rename, unlink } from "node:fs/promises";
import { upload, type Client } from "./contract.ts";

type Options = { revision?: string; id?: string };

export async function copy(project: Client, from: string, to: string, options: Options) {
  const sending = to.startsWith(":");
  if (from.startsWith(":") === sending) throw Error("Prefix exactly one project path with :");
  const path = (sending ? to : from).slice(1);
  if (sending && path.startsWith("assets/")) return sendAsset(project, from, "/" + path, options);
  if (options.revision !== undefined || options.id !== undefined)
    throw Error("--revision and --id apply to asset uploads.");
  if (path.startsWith("assets/")) return download(to, await project.read("/" + path));

  // Keep source edits on the same save, build and error path as the terminal.
  // File contents are stdin. Only quoted, normalized project paths enter the script.
  if (
    !/^(src|server)\//.test(path) ||
    /['\\\r\n]/.test(path) ||
    path.split("/").some((part) => !part || part === "." || part === "..")
  )
    throw Error("Expected :src, :server or :assets and a file name.");
  const dir = path.slice(0, path.lastIndexOf("/"));
  const report = await project.bash(
    sending
      ? {
          script: `mkdir -p '${dir}' && cat > '${path}'`,
          stdin: new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(
            await readFile(from),
          ),
        }
      : { script: `cat '${path}'` },
  );
  if (report.exitCode) throw Error(report.stderr || "Copy failed");
  if (!sending) await download(to, new Blob([report.stdout]).stream());
}

async function sendAsset(project: Client, from: string, path: string, options: Options) {
  const prior = options.id ? await project.receipt(options.id) : null;
  const revision =
    options.revision !== undefined
      ? Number(options.revision)
      : (prior?.base ?? (await project.stat(path))?.revision ?? 0);
  const file = await open(from, "r");
  try {
    const { size } = await file.stat();
    const request = upload.parse({ path, size, revision, operation: options.id ?? randomUUID() });
    console.error("Upload ID", request.operation);
    const body = new ReadableStream<Uint8Array>({
      async pull(controller) {
        const { buffer, bytesRead } = await file.read(new Uint8Array(65536));
        if (bytesRead) controller.enqueue(buffer.subarray(0, bytesRead));
        else controller.close();
      },
    });
    console.log(JSON.stringify(await project.write(request, body)));
  } finally {
    await file.close();
  }
}

async function download(to: string, stream: ReadableStream<Uint8Array>) {
  const tmp = to + "." + randomUUID();
  const file = await open(tmp, "wx", 0o600);
  try {
    for await (const chunk of stream) await file.writeFile(chunk);
    await file.close();
    await rename(tmp, to);
  } catch (error) {
    await file.close();
    await unlink(tmp).catch(() => {});
    throw error;
  }
}
