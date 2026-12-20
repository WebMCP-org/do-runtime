import { config } from "../server/config";
import { useEffect, useRef, useState } from "react";
import { move, practiceSteps, practice, type Game, type Move } from "./rules";

export type Table = Game & { deadline?: number };
type View = { game: Table; seat: number };

const lastKey = "lantern:last";

export function lastTable() {
  try {
    const id = localStorage.getItem(lastKey);
    if (id && /^[a-f0-9]{32}$/.test(id)) return "/?bay#" + id;
  } catch {
    /* Practice works without browser storage. */
  }
}

export function sessionKey(endpoint: string) {
  const key = "captain:" + endpoint;
  const current = localStorage.getItem(key);
  if (current) return current;
  const value = (crypto.randomUUID() + crypto.randomUUID()).replaceAll("-", "");
  localStorage.setItem(key, value);
  return value;
}

export function useRoom(endpoint: string) {
  const solo = endpoint === "practice";
  const shared = endpoint.startsWith("/api/bay/");
  const [view, setView] = useState<View | undefined>(() =>
    solo ? { game: practice(config), seat: 0 } : undefined,
  );
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const [online, setOnline] = useState(!shared);
  const alive = useRef(true);
  async function request(command?: Move) {
    try {
      setError("");
      if (command) setPending(true);
      if (solo) {
        if (!command || !view) return;
        const game = move(view.game, 0, command);
        if (!game) return;
        const animate = !matchMedia("(prefers-reduced-motion: reduce)").matches;
        for (const step of practiceSteps(game)) {
          if (step !== game && animate) await new Promise((resolve) => setTimeout(resolve, 750));
          if (!alive.current) return;
          setView({ game: step, seat: 0 });
        }
        return;
      }
      const response = await fetch(endpoint, {
        signal: shared ? AbortSignal.timeout(8000) : undefined,
        headers: shared ? { "x-captain": sessionKey(endpoint) } : {},
        ...(command
          ? { method: "POST", body: JSON.stringify({ ...command, revision: view?.game.revision }) }
          : {}),
      });
      if (response.status === 429) {
        setError("Please give the table a minute, then try again.");
        return;
      }
      const fresh: View = await response.json();
      if (!alive.current) return;
      // The public broadcast and private HTTP reply can arrive in either order.
      // A late lobby read cannot take a claimed seat away.
      setView((old) => ({
        game: old && old.game.revision > fresh.game.revision ? old.game : fresh.game,
        seat: fresh.seat === -1 && old ? old.seat : fresh.seat,
      }));
      if (shared && fresh.seat >= 0) localStorage.setItem(lastKey, endpoint.slice("/api/bay/".length));
      if (!response.ok)
        setError(
          response.status === 409
            ? "The table changed. Check the latest move."
            : command?.action === "join"
              ? "Choose a different name, or watch if the table is full."
              : "That move is unavailable.",
        );
    } catch {
      if (alive.current) setError("Can’t reach the table. Check your connection and browser storage.");
    } finally {
      if (command && alive.current) setPending(false);
    }
  }
  useEffect(() => {
    alive.current = true;
    if (!solo) void request();
    if (!shared)
      return () => {
        alive.current = false;
      };
    let timer = 0,
      retry = 1200,
      socket: WebSocket;
    function connect() {
      socket = new WebSocket(endpoint);
      socket.onopen = () => {
        retry = 1200;
        setOnline(true);
        void request();
      };
      socket.onmessage = (e) => {
        const msg = JSON.parse(e.data);
        if (msg.type === "cf_agent_state")
          setView((old) =>
            old && msg.state.revision > old.game.revision ? { ...old, game: msg.state } : old,
          );
      };
      socket.onclose = () => {
        if (alive.current) {
          setOnline(false);
          timer = window.setTimeout(connect, retry);
          retry = Math.min(30000, retry * 2);
        }
      };
    }
    function disconnect() {
      clearTimeout(timer);
      socket.onclose = socket.onopen = socket.onmessage = null;
      socket.close();
      if (alive.current) setOnline(false);
    }
    function resume() {
      // A mobile network handoff can leave the old socket half open.
      // Ask for the latest state on reconnect. Never replay an ambiguous POST.
      disconnect();
      retry = 1200;
      connect();
    }
    connect();
    window.addEventListener("offline", disconnect);
    window.addEventListener("online", resume);
    return () => {
      alive.current = false;
      window.removeEventListener("offline", disconnect);
      window.removeEventListener("online", resume);
      disconnect();
    };
  }, [endpoint]);
  return { view, error, pending, online, send: request };
}
