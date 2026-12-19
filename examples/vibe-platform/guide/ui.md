Use the existing src/main.tsx mount. Example src/App.tsx:

    import { useState } from "react";
    export function App() {
      const [done, set] = useState(false);
      return <main className="mx-auto max-w-lg p-6" data-source="/src/App.tsx">
        <h1 className="text-3xl font-semibold">Errands</h1>
        <button className="action" onClick={() => set(!done)}>
          {done ? "Undo" : "Mark done"}
        </button>
      </main>;
    }

Put @import "tailwindcss"; first in src/style.css to enable Tailwind. Use full static tokens like sm:grid-cols-2. Check the file for Fern’s .action, .sheet, .field and ink/leaf/paper colors. Plain CSS also works. No remote fonts or scripts.
Use labels, visible focus and short actions. Handle loading, empty, errors and small screens. Inspect reads data-source and data-testid. State in React resets on rebuild. Use the Agent for persistence.

Optional Rook tokens: put @import "@mcp-b/design-tokens"; before Tailwind or plain CSS. Try var(--sigvelo-color-canvas) and var(--sigvelo-color-text). Component packages are not installed.
