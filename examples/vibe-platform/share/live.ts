import { useEffect, useState } from "react";
import { randomKey, type App, type Command, type View } from "./model";

export type Draft = { app: App; owner: string; started?: boolean; example?: boolean; synced?: boolean };
export const storageError = "Fern couldn’t save this draft. Check that site storage is enabled and has space.";
export const prefix = "fern.draft.";
export function save(id: string, draft: Draft) {
  localStorage.setItem(prefix + id, JSON.stringify(draft));
}
export function load(id: string): Draft | null {
  return JSON.parse(localStorage.getItem(prefix + id) ?? "null");
}
export function drafts() {
  return Object.keys(localStorage)
    .filter((k) => k.startsWith(prefix))
    .map((k) => k.slice(prefix.length));
}
function participant(id: string) {
  const key = "fern.participant." + id;
  if (!localStorage.getItem(key)) localStorage.setItem(key, randomKey());
  return localStorage.getItem(key)!;
}

export function useLive(id: string, key: string, guest: boolean, started: boolean) {
  const [view, setView] = useState<View>();
  const [closed, setClosed] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [online, setOnline] = useState(false);
  const path = "/api/" + id;
  const [identity] = useState(() => {
    try {
      return guest ? participant(id) : "";
    } catch {
      return "";
    }
  });

  async function send(command: Command) {
    if (guest && !identity && command.action !== "read")
      throw new Error("Allow site storage in this browser so you can change your response later.");
    const res = await fetch(path, {
      method: "POST",
      headers: {
        Authorization: "Bearer " + key,
        "Content-Type": "application/json",
        "X-Participant": identity,
      },
      body: JSON.stringify(command),
    });
    if (res.status === 404) setClosed(true);
    if (!res.ok) throw new Error(res.status < 500 ? await res.text() : "Couldn’t reach Fern. Try again.");
    const next: View = await res.json();
    if (!guest) setClosed(false);
    setView((current) => {
      if (current && current.sequence >= next.sequence) return current;
      if (!current || current.edition !== next.edition) return next;
      // New requests and replies do not replace a shift being edited.
      return { ...next, app: current.app };
    });
    return next;
  }

  async function change(command: Command) {
    setBusy(true);
    setError("");
    try {
      return await send(command);
    } catch (e) {
      setError(
        e instanceof Error && !(e instanceof TypeError) ? e.message : "Check your connection and try again.",
      );
      await send({ action: "read" }).catch(() => {});
    } finally {
      setBusy(false);
    }
  }

  const active = !closed && (guest || started || !!view);
  useEffect(() => {
    if (!active) return;
    let done = false;
    let socket: WebSocket | undefined;
    let timer: number;
    let retry = 800;
    async function refresh() {
      try {
        await send({ action: "read" });
        if (!done && socket?.readyState === WebSocket.OPEN) {
          setOnline(true);
          retry = 800;
        }
      } catch {
        if (!done) {
          setOnline(false);
          socket?.close();
        }
      }
    }
    function connect() {
      const url = new URL(path, location.href);
      url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
      socket = new WebSocket(url, ["fern", key]);
      socket.onopen = refresh;
      socket.onmessage = refresh;
      socket.onclose = (e) => {
        if (done) return;
        setOnline(false);
        if (guest && e.code === 4001) return setClosed(true);
        // A disabled link also rejects the handshake. Read to distinguish
        // that case from a temporary loss of connectivity.
        void send({ action: "read" }).catch(() => {});
        timer = window.setTimeout(connect, retry);
        retry = Math.min(30000, retry * 2);
      };
    }
    connect();
    function resume() {
      if (document.visibilityState === "visible") void refresh();
    }
    document.addEventListener("visibilitychange", resume);
    return () => {
      done = true;
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", resume);
      socket?.close();
    };
  }, [active, id, key]);

  return { view, closed, online, busy, change, error, clear: () => setError("") };
}
