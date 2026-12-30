# Fern · React {{react}} · Cloudflare Agents {{agents}} · Tailwind {{tailwindcss}}

Use bash in /project. Start with src/App.tsx and server/agent.ts. Board labels and limits live in server/config.ts.
Use quoted heredocs or apply_patch. Successful commands save src/ and server/ together and rebuild. Failed builds keep edits.

- Export App by name. Use complete Tailwind classes or plain CSS. src/style.css loads automatically.
- list_assets shows public files. Use import logo from "/assets/logo.png" or fetch("/assets/map.bin").
- Use fetch("/api/...") for data. Export one named Agent or DurableObject in server/agent.ts. Preserve class name and data compatibility.
- For user uploads and R2 export, read guide/agent.md.
- Imports support relative files, React, react-dom/client, agents and cloudflare:workers. No installs or secrets.
- Run project test /api/... (GET), project logs or project inspect individually. Check the preview.

Read guide/blueprint.md if present. See guide/ui.md, guide/agent.md and guide/cloud.md.
