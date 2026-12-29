import type { Project } from "./contract";
import { openTunnel, pairProtocol, parsePairCode } from "./pair";
import { session } from "./session";

// The control socket owns every command. Dropping either connection must
// abort pending edits immediately, without waiting for the close handshake.
export function pair(code: string, draft: (signal: AbortSignal) => Project) {
  const { port, secret } = parsePairCode(code);
  const url = "ws://127.0.0.1:" + port;
  const protocol = pairProtocol(secret);
  const control = new WebSocket(url + "/pair", protocol);
  const group = new AbortController();
  const disconnect = () => {
    group.abort();
    control.close();
  };
  const timer = setTimeout(disconnect, 10_000);
  const signal = group.signal;
  addEventListener("pagehide", disconnect, { once: true, signal });
  control.addEventListener("open", () => clearTimeout(timer));
  control.addEventListener("close", () => {
    clearTimeout(timer);
    group.abort();
  });
  control.addEventListener(
    "message",
    ({ data }) => {
      try {
        const { id } = openTunnel.parse(JSON.parse(data));
        const socket = new WebSocket(url + "/tunnel/" + id, protocol);
        const command = new AbortController();
        const close = () => socket.close();
        signal.addEventListener("abort", close, { once: true });
        socket.addEventListener("close", () => {
          signal.removeEventListener("abort", close);
          command.abort();
        });
        session(socket, draft(AbortSignal.any([signal, command.signal])));
      } catch {
        disconnect();
      }
    },
    { signal },
  );
  return { control, disconnect };
}
