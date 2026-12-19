import type { Invocation, Result, Script } from "./worker/terminal";

export type Report = Omit<Result, "changes"> & { changed: string[] };
type Run = (input: Script, signal?: AbortSignal) => Promise<Report>;

export async function runShell(input: Invocation, signal?: AbortSignal): Promise<Result> {
  signal?.throwIfAborted();
  // A fresh Worker also bounds synchronous commands that cannot yield to an abort signal.
  const worker = new Worker(new URL("./worker/terminal.worker.ts", import.meta.url), { type: "module" });
  const deadline = AbortSignal.timeout(30_000);
  const stop = signal ? AbortSignal.any([deadline, signal]) : deadline;
  try {
    return await new Promise<Result>((resolve, reject) => {
      stop.addEventListener("abort", () => reject(stop.reason), { once: true });
      worker.onmessage = (event: MessageEvent<Result>) => resolve(event.data);
      worker.onerror = (event) => reject(new Error(event.message || "Shell worker failed"));
      worker.onmessageerror = () => reject(new Error("Unreadable shell response"));
      worker.postMessage(input);
    });
  } finally {
    worker.terminate();
  }
}

export function connectTerminal(run: Run) {
  const command = document.querySelector<HTMLTextAreaElement>("#command")!;
  const form = document.querySelector<HTMLFormElement>("#terminal")!;
  const history: string[] = [];
  let position = 0;
  const submit = () => form.requestSubmit();
  form.onsubmit = (event) => {
    event.preventDefault();
    const script = command.value.trim();
    if (!script) return;
    command.value = "";
    history.push(script);
    position = history.length;
    void run({ script });
  };
  command.onkeydown = (event) => {
    if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      submit();
    } else if (!command.value.includes("\n") && ["ArrowUp", "ArrowDown"].includes(event.key)) {
      event.preventDefault();
      position = Math.max(0, Math.min(history.length, position + (event.key === "ArrowUp" ? -1 : 1)));
      command.value = history[position] ?? "";
    }
  };
}
