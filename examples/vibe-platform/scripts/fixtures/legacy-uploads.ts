// The workspace schema shipped before the asset index moved to storage.kv.
// Run it in Studio's actual host Worker, with a distinct project and OPFS pool.
import { DurableObject } from "cloudflare:workers";

export class Workspace extends DurableObject {
  constructor(ctx: DurableObjectState, env: { setup: string | null }) {
    super(ctx, env);
    const { sql } = ctx.storage;
    sql.exec("CREATE TABLE IF NOT EXISTS files (path TEXT PRIMARY KEY, content TEXT NOT NULL)");
    sql.exec(
      "CREATE TABLE IF NOT EXISTS uploads (path TEXT NOT NULL, size INTEGER NOT NULL, type TEXT NOT NULL, " +
        "operation TEXT UNIQUE NOT NULL, base INTEGER NOT NULL, revision INTEGER NOT NULL, " +
        "active INTEGER NOT NULL, PRIMARY KEY(path, revision))",
    );
    if (!env.setup) return;
    sql.exec("INSERT INTO files VALUES ('/src/App.tsx', 'legacy source')");
    for (const row of JSON.parse(env.setup)) {
      sql.exec("INSERT INTO uploads VALUES (?, ?, ?, ?, ?, ?, ?)", ...row);
    }
  }

  fetch() {
    const rows = this.ctx.storage.sql.exec(
      "SELECT path, size, type, operation, base, revision FROM uploads WHERE active ORDER BY path",
    );
    return Response.json(rows.toArray());
  }
}
