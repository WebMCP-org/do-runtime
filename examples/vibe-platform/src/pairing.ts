import { RpcTarget } from "capnweb";
import { pair } from "../../artifact/src/browser";
import {
  bash,
  upload,
  type Project,
  type Script,
  type Upload,
  type Change,
} from "../../artifact/src/contract";
import type { AssetStore } from "./assets";

type Edit = <T>(commit: () => Promise<T>) => Promise<T>;
type Run = (input: Script, signal: AbortSignal) => ReturnType<Project["bash"]>;

const watchers = new Set<ReadableStreamDefaultController<Change>>();
export function notify(change: Change) {
  for (const watcher of watchers) watcher.enqueue(change);
}

function watch(signal: AbortSignal) {
  signal.throwIfAborted();
  let stop: () => void;
  return new ReadableStream<Change>({
    start(controller) {
      watchers.add(controller);
      controller.enqueue({ type: "ready" });
      const close = () => {
        if (watchers.delete(controller)) controller.close();
      };
      signal.addEventListener("abort", close, { once: true });
      stop = () => {
        signal.removeEventListener("abort", close);
        watchers.delete(controller);
      };
    },
    cancel: () => stop(),
  });
}

function draft(signal: AbortSignal, assets: AssetStore, edit: Edit, run: Run): Project {
  const requests = new Map<string, AbortController>();
  class Draft extends RpcTarget implements Project {
    watch() {
      return watch(signal);
    }
    async bash(input: Script, id?: string) {
      const script = bash.inputSchema.parse(input);
      if (!id) return run(script, signal);
      if (requests.has(id)) throw Error("Duplicate request");
      const request = new AbortController();
      requests.set(id, request);
      try {
        return await run(script, AbortSignal.any([signal, request.signal]));
      } finally {
        requests.delete(id);
      }
    }
    cancel(id: string) {
      requests.get(id)?.abort();
    }
    listAssets() {
      return assets.list();
    }
    stat(path: string) {
      return assets.stat(path);
    }
    receipt(operation: string) {
      return assets.receipt(upload.shape.operation.parse(operation));
    }
    async read(path: string) {
      const asset = await assets.stat(path);
      if (!asset) throw new Error("Asset not found");
      return (await assets.read(asset)).stream();
    }
    write(input: Upload, body: ReadableStream<Uint8Array>) {
      return edit(() => assets.write(input, body, signal));
    }
    remove(path: string, revision: number) {
      return edit(() => assets.remove(path, revision, signal));
    }
  }
  return new Draft();
}

export function setupPairing(assets: AssetStore, run: Run, edit: Edit) {
  const form = document.querySelector<HTMLFormElement>("#pair")!;
  const input = form.querySelector("input")!;
  const cancel = document.querySelector<HTMLButtonElement>("#unpair")!;
  const status = document.querySelector<HTMLElement>("#pairStatus")!;
  const label = document.querySelector<HTMLElement>("#connect span")!;
  document.querySelector("#pairCommand")!.textContent =
    "artifact connect --origin " + location.origin;
  form.onsubmit = (event) => {
    event.preventDefault();
    if (form.hidden) return;
    try {
      const { control, disconnect } = pair(input.value, (signal) =>
        draft(signal, assets, edit, run),
      );
      input.value = "";
      status.textContent = "Connecting…";
      form.hidden = true;
      cancel.onclick = disconnect;
      control.onopen = () => {
        label.textContent = "CLI paired";
        label.parentElement?.classList.add("paired");
        cancel.hidden = false;
        status.textContent = "Connected. Keep this tab open.";
      };
      control.onclose = () => {
        status.textContent = cancel.hidden
          ? "Could not pair. Check the code and origin."
          : "Disconnected.";
        label.textContent = "Customize";
        label.parentElement?.classList.remove("paired");
        cancel.hidden = true;
        form.hidden = false;
        cancel.onclick = null;
      };
    } catch {
      status.textContent = "Enter the code printed by artifact connect.";
    }
  };
}
