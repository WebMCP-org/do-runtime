import { useEffect, useRef, useState } from "react";
import { readSettings, type Move, type Settings, type View, type Snapshot } from "./rules";
import { config } from "../server/config";

// An exported game opens straight into its own shared room.
if (document.body.hasAttribute("data-flash") && !/^#[a-f0-9]{32}$/.test(location.hash))
  history.replaceState(null, "", "#" + crypto.randomUUID().replaceAll("-", ""));
export const roomId = /^#[a-f0-9]{32}$/.test(location.hash) ? location.hash.slice(1) : "";
export type Practice = (body?: string) => Promise<Response>;

export function lastRoom() {
  try {
    const id = localStorage.getItem("flash:last");
    return id && /^[a-f0-9]{32}$/.test(id) ? id : null;
  } catch {
    return null;
  }
}

function player(id: string) {
  const key = "flash:player:" + id;
  const value =
    localStorage.getItem(key) ?? (crypto.randomUUID() + crypto.randomUUID()).replaceAll("-", "");
  localStorage.setItem(key, value);
  return value;
}

export function useRoom(local?: Practice) {
  const [view, setView] = useState<View>();
  const [error, setError] = useState("");
  const [online, setOnline] = useState(false);
  const send = useRef<(move: Move) => Promise<void>>(async () => {});
  useEffect(() => {
    let alive = true;
    let socket: WebSocket | undefined;
    let timer: number | undefined;
    let revision = -1;
    const path = "/api/flash/" + roomId;
    let key = "";
    try {
      if (roomId) key = player(roomId);
    } catch {
      setError("Allow site storage so this browser can keep your seat.");
      return;
    }
    function receive(game: Snapshot, seat?: number) {
      if (!alive || game.revision < revision) return;
      revision = game.revision;
      setView((previous) => ({ game, seat: seat ?? previous?.seat ?? -1 }));
      if (!roomId) {
        clearTimeout(timer);
        if (game.wake !== undefined) timer = window.setTimeout(() => request(), game.wake + 5);
      }
    }
    async function request(command?: Move | { action: "join"; settings: Settings }) {
      const body = command && JSON.stringify(command);
      try {
        const res = await (roomId
          ? fetch(path, {
              method: body ? "POST" : "GET",
              headers: { "x-player": key },
              body,
              signal: AbortSignal.timeout(9000),
            })
          : local
            ? local(body)
            : fetch("/api/practice", { method: body ? "POST" : "GET", body }));
        if (!alive) return;
        if (!res.ok && res.status !== 409) throw Error(String(res.status));
        const { game, seat } = (await res.json()) as View;
        receive(game, seat);
        setError("");
        if (!roomId) setOnline(true);
        if (command?.action === "join") {
          if (seat >= 0) localStorage.setItem("flash:last", roomId);
          listen();
        }
      } catch (e) {
        if (!alive) return;
        setError(
          String(e).includes("429")
            ? "Too many quick requests. Try again in a minute."
            : roomId
              ? "Can’t reach this room. Check your connection."
              : "Can’t open practice. Close other Blip tabs and allow browser storage.",
        );
      }
    }
    function listen() {
      const url = new URL(path, location.href);
      url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
      socket = new WebSocket(url);
      socket.onmessage = (e) => {
        if (!alive) return;
        receive(JSON.parse(e.data));
        setError("");
        setOnline(true);
      };
      socket.onclose = () => {
        if (!alive) return;
        setOnline(false);
        timer = window.setTimeout(listen, 1800);
      };
    }
    send.current = request;
    if (roomId) {
      const seed = new URLSearchParams(location.search).get("rules");
      void request({ action: "join", settings: readSettings(seed) ?? config });
    } else void request();
    const changed = () => location.reload();
    window.addEventListener("hashchange", changed);
    return () => {
      alive = false;
      clearTimeout(timer);
      socket?.close();
      window.removeEventListener("hashchange", changed);
    };
  }, [local]);
  return { view, online, error, send: (move: Move) => send.current(move) };
}
