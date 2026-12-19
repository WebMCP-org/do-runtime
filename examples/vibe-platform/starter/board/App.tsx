import { useEffect, useState } from "react";
import { board } from "../server/config";

type Item = { id: string; text: string; slot: number };
const groups = board.slots.length ? board.slots : [board.capacity ? "Friday · 5 pm" : "My list"];
const inbox = !board.capacity;

export function App() {
  const [items, setItems] = useState<Item[]>([]);
  const [error, setError] = useState("");
  const [pending, setPending] = useState(true);
  const [choice, setChoice] = useState<number>();
  const [text, setText] = useState("");

  async function update(method: "GET" | "POST" | "DELETE", id = "") {
    setPending(true);
    try {
      const result = await fetch("/api/board" + (id ? "?id=" + id : ""), {
        method,
        body: method === "POST" ? JSON.stringify({ text, slot }) : undefined,
      });
      if (!result.ok) throw new Error(await result.text());
      setItems(await result.json());
      if (method === "POST") {
        setText("");
        setChoice(undefined);
      }
      setError("");
    } catch (reason) {
      setError(String(reason));
    } finally {
      setPending(false);
    }
  }

  useEffect(() => {
    void update("GET");
  }, []);
  const full = (i: number) => items.filter((item) => item.slot === i).length >= board.capacity;
  const slot =
    choice ??
    Math.max(
      0,
      groups.findIndex((_, i) => !full(i)),
    );
  const blocked = board.slots.length > 0 && full(slot);
  const waiting = !board.slots.length && !inbox && full(0);
  return (
    <main className="px-3" data-source="/src/App.tsx">
      <section className="sheet">
        <h1 className="text-3xl font-serif tracking-tight">{board.title}</h1>
        <p className="mt-2 text-sm text-ink/75">
          {inbox ? "Sample list · Add subjects by hand. No inbox connected." : board.description}
        </p>
        <form
          className="my-5 flex flex-wrap gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            if (!pending && !blocked && text.trim()) void update("POST");
          }}
        >
          {board.slots.length > 0 && (
            <select
              className="field basis-full"
              aria-label="Shift"
              value={slot}
              onChange={(event) => setChoice(Number(event.target.value))}
            >
              {groups.map((name, i) => (
                <option value={i} key={name}>
                  {name}
                  {full(i) ? " · Full" : ""}
                </option>
              ))}
            </select>
          )}
          <input
            className="field min-w-32"
            required
            maxLength={80}
            value={text}
            disabled={pending}
            placeholder={board.placeholder}
            aria-label={board.placeholder}
            onChange={(event) => setText(event.target.value)}
          />
          <button className="action" disabled={pending || blocked}>
            {blocked ? "Full" : waiting ? "Join waitlist" : board.action}
          </button>
        </form>
        {error && (
          <p className="text-red-700" role="alert">
            {error}
          </p>
        )}
        <section aria-live="polite">
          {groups.map((title, i) => {
            const entries = items.filter((item) => item.slot === i);
            return (
              <section key={title} className="my-4">
                <h2 className="flex justify-between text-sm font-semibold">
                  {title}
                  <span>
                    {inbox
                      ? entries.length + " left"
                      : Math.min(entries.length, board.capacity) + " of " + board.capacity}
                  </span>
                </h2>
                {entries.map((item, rank) => (
                  <div
                    key={item.id}
                    className="flex items-center justify-between gap-2 border-b border-ink/10 py-2"
                  >
                    <span className="wrap-anywhere">
                      {item.text}
                      {!inbox && rank >= board.capacity && (
                        <small className="ml-2 text-leaf">Waitlist #{rank - board.capacity + 1}</small>
                      )}
                    </span>
                    <button
                      className="p-2 text-sm text-leaf hover:underline"
                      disabled={pending}
                      aria-label={(inbox ? "Done " : "Remove ") + item.text}
                      onClick={() => update("DELETE", item.id)}
                    >
                      {inbox ? "Done" : "Remove"}
                    </button>
                  </div>
                ))}
              </section>
            );
          })}
        </section>
        <button className="text-sm underline" disabled={pending} onClick={() => update("GET")}>
          {pending ? "Updating…" : "Refresh"}
        </button>
      </section>
    </main>
  );
}
