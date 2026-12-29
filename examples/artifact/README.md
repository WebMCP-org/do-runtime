# Artifact CLI

Pair a trusted local tool with one open [Studio](../vibe-platform/README.md) draft. No browser extension or hosted relay is required.

From this repository after setup, with Node 22.19 or newer:

```sh
pnpm --filter @mcp-b/artifact build
pnpm --filter @mcp-b/artifact pack --pack-destination "$PWD"
npm install --global ./mcp-b-artifact-0.0.0.tgz
pnpm --filter do-runtime-example-vibe-platform dev
```

Open the builder. Choose **Customize → Local CLI**. Run the displayed command in another terminal. Paste the code into the tab. Keep that command running. **Disconnect CLI**, reload, or Ctrl+C ends the session.

```sh
artifact ls
artifact bash 'cat AGENTS.md'
artifact cp :src/App.tsx ./App.tsx
artifact cp ./App.tsx :src/App.tsx
artifact bash 'apply_patch' --stdin < changes.patch
artifact watch
```

To skip global installation, use `node examples/artifact/dist/artifact.mjs` in place of `artifact`. With multiple tabs, pass `--session <id>` from the pairing terminal. `watch` emits newline-delimited JSON for committed source and asset changes. Check `artifact bash 'project logs'` after edits. A build error preserves saved source.

## Binary files

```sh
artifact cp ./model.glb :assets/model.glb --revision 0
artifact call list_assets
artifact cp :assets/model.glb ./copy.glb
artifact rm :assets/model.glb --revision 1
```

Use `import model from "/assets/model.glb"` for a URL or `fetch("/assets/model.glb")` for bytes. All active assets are exported and published, including unused files. Downloads replace the destination only after the transfer finishes. Source files must be UTF-8.

Revision zero creates a new asset. By default uploads and removals use the current revision. Use an explicit revision to guard an edit based on an earlier read. If a connection drops, pair the same draft again and check `artifact receipt <upload-id>`. To retry an identical upload, supply its original `--id <uuid>`. A committed ID always identifies the first write, even if the local file has since changed.

## Agents

`artifact tools` prints schemas. `artifact call bash --args '{"script":"project inspect"}'` returns a structured report. For a local MCP client use `artifact mcp` over stdio after pairing. MCP and WebMCP expose `bash` and `list_assets`. Native commands carry file streams over loopback WebSockets using Cap’n Web and MessagePack.

Only pair trusted software. A local process with access to the session files can edit and execute code in this tab. The shell runs in the browser. Authored Agent code runs on the builder origin with its network and storage access. Keep secrets out. Cloudflare authorization stays in the browser’s separate Deploy flow.
