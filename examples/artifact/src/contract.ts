import type { RpcStub, RpcTarget } from "capnweb";
import { z } from "zod";

export const upload = z.strictObject({
  path: z.string().max(255),
  size: z.int().nonnegative(),
  revision: z.int().nonnegative(),
  operation: z.uuid(),
});
export type Upload = z.infer<typeof upload>;
export type Asset = Upload & { type: string; base: number };
export type AssetChange = { type: "asset" | "removed"; asset: Asset };
export type Change = { type: "ready" } | { type: "saved"; paths: string[] } | AssetChange;

export const bash = {
  name: "bash",
  description:
    "Run just-bash in /project. Read AGENTS.md first. Use apply_patch with stdin. Exit 0 saves src/ and server/ together and runs the app. " +
    "No shell network, installs or deploy. Use project logs, project inspect or project test /api/path. Returns stdout, stderr, exitCode, changed.",
  inputSchema: z.strictObject({
    script: z.string().min(1),
    cwd: z.string().optional(),
    stdin: z.string().optional(),
  }),
} as const;
export const listAssets = {
  name: "list_assets",
  description:
    "List this draft’s assets, sizes, MIME types and revisions. Use fetch('/assets/name') in the app.",
  inputSchema: z.strictObject({}),
} as const;
export type Script = z.infer<typeof bash.inputSchema>;
export type Report = { stdout: string; stderr: string; exitCode: number; changed: string[] };

// Bound text shown in the editor or sent to a model. CLI pipes need the entire output.
export function display(text: string) {
  return text.length > 64_000 ? text.slice(0, 64_000) + "\n[output truncated]" : text;
}

export function toolReport(report: Report) {
  return { ...report, stdout: display(report.stdout), stderr: display(report.stderr) };
}

export interface Project extends RpcTarget {
  watch(): ReadableStream<Change>;
  bash(input: Script, requestId?: string): Promise<Report>;
  cancel(requestId: string): void;
  listAssets(): Promise<Asset[]>;
  stat(path: string): Promise<Asset | null>;
  remove(path: string, revision: number): Promise<void>;
  receipt(operation: string): Promise<Asset | null>;
  read(path: string): Promise<ReadableStream<Uint8Array>>;
  write(request: Upload, body: ReadableStream<Uint8Array>): Promise<Asset>;
}
export type Client = RpcStub<Project>;
