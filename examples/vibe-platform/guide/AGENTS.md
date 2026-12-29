# Fern · React {{react}} · Cloudflare Agents {{agents}} · Tailwind {{tailwindcss}}

Use bash in /project. Read src/App.tsx and server/agent.ts as needed. For starter boards, edit labels and limits in server/config.ts.
Edit with quoted heredocs or apply_patch. One successful command saves src/ and server/ together and rebuilds. Failed builds keep edits.

- App is a named React export. Use complete Tailwind classes or plain CSS. src/style.css loads automatically when present.
- list_assets shows files. Use import logo from "/assets/logo.png" or fetch("/assets/map.bin"). Deployed assets are public.
- Use fetch("/api/...") for data. Export one named Agent or DurableObject in server/agent.ts. Keep the class name and stored data compatible.
- Imports support relative files, React, react-dom/client, agents and cloudflare:workers. No installs, secrets or external bindings.
- Verify with project test /api/... (GET), project logs or project inspect, each alone. Check the preview.

Read guide/blueprint.md if present. More: guide/ui.md, guide/agent.md, guide/cloud.md.
