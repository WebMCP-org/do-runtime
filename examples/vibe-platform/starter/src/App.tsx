import { useEffect, useState } from "react";
import { stageFor } from "./plant";

const TITLE = "The fern that lives in a Durable Object";

export function App() {
  const [drops, setDrops] = useState(0);
  const [visits, setVisits] = useState<{ visits: number } | null>(null);
  const stage = stageFor(drops);

  async function loadVisits(method = "GET") {
    const response = await fetch("/api/visits", {
      method,
      headers: { "content-type": "application/json" },
      ...(method === "POST" ? { body: JSON.stringify({ note: "hello from the fern" }) } : {}),
    });
    if (!response.ok) throw new Error(await response.text());
    setVisits(await response.json());
  }

  useEffect(() => { void loadVisits(); }, []);

  return (
    <main data-source="/src/App.tsx">
      <style>{css}</style>
      <small>Field notes &nbsp; / &nbsp; 01</small>
      <h1 data-testid="title">{TITLE}</h1>
      <Fern drops={drops} />
      <p data-testid="stage">
        {stage} · {drops ? `watered ${drops}×` : "waiting for water"}
      </p>
      <button onClick={() => setDrops(drops + 1)}>water it</button>
      <footer>
        <span data-testid="visits">{visits?.visits ?? "…"} {visits?.visits === 1 ? "visit" : "visits"}</span>
        <button onClick={() => void loadVisits("POST")}>sign the guestbook ↗</button>
      </footer>
    </main>
  );
}

function Fern({ drops }: { drops: number }) {
  return (
    <svg viewBox="0 0 350 300" aria-label="Potted fern">
      <circle cx="176" cy="144" r="130" fill="#ecead2" />
      <circle cx="253" cy="61" r="27" fill="#efb758" />
      <ellipse cx="175" cy="277" rx="85" ry="6" fill="#dde0c9" />
      <g transform={`translate(175 217) scale(${0.83 + Math.min(drops, 4) * 0.055})`}>
        {[-66, 58, -30, 28, -6].map((angle, i) => (
          <g key={angle} transform={`rotate(${angle}) scale(${0.65 + i / 12})`}
             fill={["#658c48", "#9ca744", "#275e43", "#4e8545", "#1e5137"][i]}>
            <path d="M-2 0 Q-5 -130 8 -200 Q-1 -110 2 0" />
            <path d="M6 -186 Q-1 -214 16 -230 Q19 -207 6 -186" />
            {Array.from({ length: 10 }, (_, j) => (
              <g key={j} transform={`translate(${Math.max(0, j - 4)} ${-32 - j * 16}) scale(${1.1 - j * 0.068})`}>
                <path d="M0 0 Q-36 0 -47 -39 Q-15 -37 0 0" />
                <path d="M0 -6 Q26 -5 49 -46 Q13 -40 0 -6" />
              </g>
            ))}
          </g>
        ))}
      </g>
      <path d="M128 210 H222 L208 276 H142Z" fill="#c66b43" />
      <path d="M166 210 H222 L208 276 H166Z" fill="#b15536" />
      <rect x="119" y="201" width="112" height="17" rx="4" fill="#e38a58" />
      <path d="M140 240 l9 9 9 -9 9 9 9 -9 9 9 9 -9 9 9 9 -9" fill="none" stroke="#ffd796" strokeWidth="3" />
    </svg>
  );
}

const css = `
  body { background: #f8f6e9; color: #19432f; margin: 0; font: 15px system-ui; }
  main { max-width: 390px; padding: clamp(20px, 6vh, 70px) 24px 16px; margin: auto; text-align: center; }
  small { font: 11px monospace; letter-spacing: .18em; text-transform: uppercase; }
  h1 { font: 500 clamp(32px, 8.5vw, 46px)/1.04 Georgia, serif; letter-spacing: -.04em; margin: .42em auto; text-wrap: balance; }
  svg { width: 100%; height: clamp(180px, 38vh, 335px); }
  p { margin: .4em 0 1.5em; font: italic 18px Georgia, serif; }
  button { font: 600 14px system-ui; cursor: pointer; border: 0; border-radius: 30px; background: #19432f; color: white; padding: 13px 34px; }
  button::first-letter, p::first-letter { text-transform: uppercase; }
  button:hover { opacity: .8; }
  footer { border-top: 1px solid #ccd4bd; font-size: 13px; display: flex; align-items: center; justify-content: space-between; margin-top: clamp(20px, 6vh, 56px); }
  footer button { color: inherit; background: none; padding: 16px 0; font-size: inherit; }
`;
