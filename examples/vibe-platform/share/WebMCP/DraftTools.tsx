import { useEffect, useState } from "react";
import { installWebMCP } from "@w3c/webmcp-polyfill";
import { z } from "zod";
import { blueprint, type App } from "../model";

export function DraftTools({ app, save }: { app: App; save: (value: App) => void }) {
  const [status, setStatus] = useState("Preparing draft tools…");
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    async function register() {
      installWebMCP();
      const context = document.modelContext;
      if (!context) throw new Error("Unavailable");
      const schema = blueprint.options.find((option) => option.shape.kind.value === app.kind)!;
      await context.registerTool(
        {
          name: "read_draft",
          description: "Read the open Fern draft before editing. Times are local to the event.",
          inputSchema: { type: "object", properties: {}, additionalProperties: false },
          annotations: { readOnlyHint: true, untrustedContentHint: true },
          execute() {
            signal.throwIfAborted();
            return app;
          },
        },
        { signal },
      );
      signal.throwIfAborted();
      await context.registerTool(
        {
          name: "edit_draft",
          description:
            "Replace this local draft’s details, preserving unchanged fields and shifts. For an unassigned shift use name Open and open true. Only the creator can publish.",
          inputSchema: z.toJSONSchema(schema),
          execute(input) {
            signal.throwIfAborted();
            const next = schema.parse(input);
            save(next);
            return { saved: true, published: false };
          },
        },
        { signal },
      );
      if (!signal.aborted) setStatus("Draft tools ready. Close this window to disconnect.");
    }
    register().catch(() => {
      if (signal.aborted) return;
      controller.abort();
      setStatus("Draft tools unavailable. You can still edit the app here.");
    });
    return () => controller.abort();
  }, [app, save]);

  const task =
    app.kind === "week"
      ? "Add a Friday dinner shift for Mia at 5 pm."
      : app.kind === "signup"
        ? "Make it a Saturday game at 10 am for 12 players."
        : "Change lunch to a picnic at noon on Sunday.";
  return (
    <>
      <p>
        Open your own assistant with site tools for this tab. While this window is open, it can read and edit
        this draft.
      </p>
      <p className="example">“Use Fern’s draft tools. {task} Leave it for me to review.”</p>
      <p className="note" role="status">
        {status}
      </p>
    </>
  );
}
