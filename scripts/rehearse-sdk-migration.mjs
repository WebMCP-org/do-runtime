/**
 * From the do-runtime repo root, after pnpm build and pnpm --dir vendor/agents install:
 *   node scripts/rehearse-sdk-migration.mjs                  # local vendor candidate
 *   node scripts/rehearse-sdk-migration.mjs /path/to/cloudflare/agents [0.37.1|0.37.0|0.35.1]
 * Requires Node 24, git and tar. No network or application storage. The source archives
 * and every database live in a fresh temporary directory. We use the current
 * checkout's installed third-party dependencies for all three builds.
 * First check two cold starts on the 0.34 fork with 0.32 storage. For each
 * candidate migration, throw after the Agent and subclass steps ran. The next
 * two constructors run without lifecycle startup, to test retries during carry.
 * We then run the full startup twice and deliver AI Chat's overdue root alarms.
 * Finally drain queued Think submissions on roots with a mock streaming model.
 * Compare live AI Chat cancellation with the 0.12.3 dumps. A queued user message
 * reaches the recovered handler but has no independent durable request.
 * A successful run is not evidence that the candidate is safe to deploy.
 */
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";
import { strict as assert } from "node:assert";
import { AsyncLocalStorage } from "node:async_hooks";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
const root = process.cwd();
const upstream = process.argv[2];
const fork34 = "e8300bc378c8266c8bd79cc1d38270d72560db48";
const fork32 = "def1db41935d125830263ebde6b2697ba07e0273";
const targets = new Map([
  ["0.35.1", "8f26a43edbb4ff274a1fbf9f3e7793bee1bf8cee"],
  ["0.37.0", "c0b41c0c2c0b839eb3232860bf87afc0134960d6"],
  ["0.37.1", "4a34d575f859d6e65d786e386749d4a510c411d6"],
]);
const target = process.argv[3] ?? "0.37.1";
const commit = targets.get(target);
assert(commit, "Expected an upstream release of 0.35.1, 0.37.0 or 0.37.1");
console.log("Rehearsing migration to", upstream ? "upstream" : "vendor", "agents@" + target);
const workspace = root + "/vendor/agents";

const esbuild = createRequire(workspace + "/packages/agents/package.json")("esbuild");
const { createActorContainer, platformTimer, noFacets, installActorScope } = await import(
  root + "/dist/index.js"
);
const { createNodeSqlProvider } = await import(root + "/dist/backends/node-sqlite.js");
const { captureWorkerTraceparent, withWorkerTraceparent } = await import(
  root + "/dist/cloudflare-workers.js"
);
// Use distinct values to distinguish the fork's submission column from app metadata.
const parent = "00-11111111111111111111111111111111-2222222222222222-01";
const migratedParent = "00-33333333333333333333333333333333-4444444444444444-01";
const freshParent = "00-55555555555555555555555555555555-6666666666666666-01";
const dir = fs.mkdtempSync(path.join(tmpdir(), "do-sdk-migration-"));
process.on("exit", () => fs.rmSync(dir, { recursive: true, force: true }));
function extract(repo, commit, subdir, paths) {
  const destination = path.join(dir, subdir);
  fs.mkdirSync(destination);
  const bytes = execFileSync("git", ["-C", repo, "archive", commit, ...paths], {
    maxBuffer: 80 * 1024 * 1024,
  });
  execFileSync("tar", ["x", "-C", destination], { input: bytes });
  return destination;
}
const sources = [
  "agents/package.json",
  "agents/src",
  "think/package.json",
  "think/src",
  "ai-chat/src",
];
const fork = (commit) =>
  extract(
    root,
    commit,
    commit,
    sources.map((p) => "vendor/agents/packages/" + p),
  ) + "/vendor/agents/packages";
const candidatePaths = [...sources, "agents/scripts/build-extension-runtime.ts"];
const next = dir + "/next/packages";
if (upstream) {
  extract(
    upstream,
    commit,
    "next",
    candidatePaths.map((p) => "packages/" + p),
  );
} else {
  for (const name of candidatePaths) {
    fs.cpSync(workspace + "/packages/" + name, next + "/" + name, { recursive: true });
  }
}
// Generate the extension bundle in the scratch copy with upstream's build step.
fs.symlinkSync(workspace + "/packages/agents/node_modules", next + "/agents/node_modules", "dir");
execFileSync(process.execPath, ["scripts/build-extension-runtime.ts"], { cwd: next + "/agents" });
// Use gated platform calls just as conformance/node/host.ts does.

const current = new AsyncLocalStorage();
const platform = { setTimeout, clearTimeout, setInterval, clearInterval, fetch, crypto, WebSocket };
installActorScope(globalThis, () => current.getStore()?.globals ?? platform);
async function sdk(label, packages) {
  const out = dir + "/" + label + ".mjs";
  const { exports, version } = JSON.parse(fs.readFileSync(packages + "/agents/package.json"));
  assert.equal(version, { "032": "0.32.0", "034": "0.34.1", candidate: target }[label]);
  const mappings = new Map();
  for (const [name, target] of Object.entries(exports)) {
    const file = target.import?.replace("./dist/", "/src/").replace(/\.js$/, ".ts");
    if (file && fs.existsSync(packages + "/agents" + file))
      mappings.set(name.replace(/^\./, "agents"), packages + "/agents" + file);
  }
  await esbuild.build({
    platform: "node",
    format: "esm",
    target: "node22",
    bundle: true,
    stdin: {
      contents:
        'export { Think } from "./think/src/think.ts"; export {Agent} from "./agents/src/index.ts";' +
        'export {AIChatAgent} from "./ai-chat/src/index.ts";',
      resolveDir: packages,
    },
    nodePaths: ["packages/think", "packages/agents", "."].map((p) =>
      path.resolve(workspace, p, "node_modules"),
    ),
    outfile: out,
    keepNames: true,
    conditions: ["workerd", "worker"],
    alias: { "@cloudflare/codemode": workspace + "/packages/codemode/src" },
    banner: {
      js: 'import {createRequire as __createRequire} from "node:module";const require=__createRequire(import.meta.url);',
    },
    plugins: [
      {
        name: "sdk",
        setup(build) {
          build.onResolve({ filter: /^agents(\/|$)/ }, ({ path }) => {
            if (!mappings.has(path)) throw Error("no mapping for " + path);
            return { path: mappings.get(path) };
          });
          build.onResolve({ filter: /^cloudflare:/ }, ({ path }) => ({
            path: root + "/dist/" + path.replace(":", "-") + ".js",
            external: true,
          }));
        },
      },
    ],
  });
  return import(out);
}

const { Think: Future, Agent: NewRoot, AIChatAgent } = await sdk("candidate", next);
const baseline = await sdk("034", fork(fork34));
const release = (file) =>
  JSON.parse(fs.readFileSync(next + "/agents/src/tests/helpers/release-dumps/" + file + ".json"));
const actions = release("action-and-agent-tool-rows");
const sample = release("think");
const facetSample = release("think-subagent");
const oldSchema = "cf_agents:schema_version";
const progress = "cf:chat-recovery:progress";

function snapshot({ sql, kv }) {
  const ddl = [
    ...sql.exec(
      "select type,name,sql from sqlite_master where tbl_name glob 'cf_*' or tbl_name='think_config' order by type,name",
    ),
  ];
  const tables = Object.fromEntries(
    ddl
      .filter((d) => d.type === "table")
      .map(({ name }) => [name, [...sql.exec("SELECT * FROM " + name)]]),
  );
  return { ddl, tables, kv: Object.fromEntries(kv.list()) };
}
function insert(sql, table, row) {
  sql.exec(
    "INSERT INTO " +
      table +
      " (" +
      Object.keys(row).join(",") +
      ") VALUES (" +
      Object.keys(row)
        .map(() => "?")
        .join(",") +
      ")",
    ...Object.values(row),
  );
}
const shipped = (dump, table) => dump.tables[table].rows;
// Boot the fork and use its own writers. Supplement with the upstream release's
// actual approval, ledger and tool rows plus task examples in each renamed state.
async function seed(actor, storage) {
  const { sql, kv } = storage;
  await actor.__unsafe_ensureInitialized();
  await actor._appendMessageToHistory({
    id: "u",
    role: "user",
    parts: [{ type: "text", text: "hello" }],
  });
  await actor._appendMessageToHistory({
    id: "a",
    role: "assistant",
    parts: [{ type: "text", text: "welcome" }],
    metadata: { durationMs: 117, status: "completed" },
  });
  for (const table of [
    "cf_think_action_ledger",
    "cf_think_action_pending_approvals",
    "cf_agent_tool_runs",
  ]) {
    for (const row of shipped(actions, table)) insert(sql, table, row);
  }
  for (const status of ["completed", "failed", "cancelled", "waiting"]) {
    const run = {
      ...shipped(sample, "cf_agents_task_runs")[0],
      run_id: "task-" + status,
      definition: "myTask",
      retain: 1,
      state: status,
      generation: null,
      next_at: status === "waiting" ? Date.now() + 3600000 : null,
      settled_at: status === "waiting" ? null : Date.now(),
    };
    insert(sql, "cf_agents_task_runs", run);
  }

  kv.put("cf_think_deferred_resolved_pauses", [
    ["tool-1", { executionId: "done", output: { ok: true } }],
  ]);
  await actor.queue("later", { type: "queue" }, { id: "queued" });
  await actor.schedule(3600, "later", { type: "schedule" });
  await withWorkerTraceparent(parent, () =>
    actor.submitMessages(
      [{ id: "q", role: "user", parts: [{ type: "text", text: "queued turn" }] }],
      {
        submissionId: "queue-sub",
        idempotencyKey: "idempotent",
        metadata: { custom: "meta", traceparent: migratedParent },
      },
    ),
  );
  assert.equal(sql.exec("SELECT traceparent FROM cf_think_submissions").one().traceparent, parent);

  // Starting a new stream reclaims the prior one. Keep its actual rows too
  // so one migration sees both a completed and a partially streamed reply.
  let held;
  for (const tag of ["settled", "partial"]) {
    const id = actor._startResumableStream(tag);
    const stream = actor._resumableStream;
    for (const chunk of [
      { type: "start", messageId: "reply-" + tag },
      { type: "text-start", id: "t" },
      { type: "text-delta", id: "t", delta: "reply " + tag },
    ])
      stream.storeChunk(id, JSON.stringify(chunk));
    stream.flushBuffer();
    if (tag === "settled") {
      actor._completeResumableStream(id, "completed");
      held = snapshot(storage);
    } else {
      for (const table of ["cf_agents_streams", "cf_agents_stream_blocks"]) {
        for (const row of held.tables[table]) insert(sql, table, row);
      }
    }
  }
  const written = await actor.getMessages();
  assert.equal(written.length, 2);
  for (const message of written) {
    assert(message.createdAt instanceof Date);
    assert.equal(message.createdAt.toISOString(), message.metadata.createdAt);
  }
  return snapshot(storage);
}
async function withContainer(directory, facet, fn, Root) {
  const sql = createNodeSqlProvider({ directory });
  const options = {
    id: "audit",
    uniqueKey: "rehearsal",
    exports: {},
    env: {},
    ports: { sql, alarms: { async scheduleRun() {} }, facets: noFacets, timer: platformTimer },
  };
  const root = await createActorContainer(options);
  // Each facet has a separate SQLite database. Bind its parent namespace to
  // a real root Agent, with awaitIo on calls crossing back to the facet.
  const tree = root.facetTree;
  const id = facet ? tree.getId(0, "child") : undefined;
  if (facet && Root) {
    class ProbeHub extends Root {}
    const hub = root.entry(await root.start((ctx, env) => new ProbeHub(ctx, env)));
    await hub.__unsafe_ensureInitialized();
    options.exports = {
      ProbeHub: {
        get: () =>
          new Proxy(hub, {
            get: (_, method) =>
              typeof hub[method] !== "function"
                ? hub[method]
                : (...args) => actor.awaitIo(current.run(root, () => hub[method](...args))),
          }),
        idFromName: () => root.state.id,
      },
    };
  }
  const actor = facet
    ? await createActorContainer({
        ...options,
        id: "child-audit",
        ports: { ...options.ports, sql: { open: () => sql.open("facet-" + id) } },
        facet: { tree, id, depth: 1 },
      })
    : root;
  try {
    return await current.run(actor, () => fn(actor, actor.state.storage, root));
  } finally {
    try {
      await actor.drainWaitUntil();
      await new Promise((resolve) => setImmediate(resolve));
      await actor.drainWaitUntil();
      if (facet) {
        await root.drainWaitUntil();
        await root.waitOutputLocks();
      }
      await actor.waitOutputLocks();
    } finally {
      sql.close();
    }
  }
}
async function checkForkUpgrade(open, jobs, queued, before, facet) {
  // Check the intermediate fork before the direct migration cases.
  // Use new actor instances on both starts.
  class AuditThink extends baseline.Think {
    async later() {}
  }
  const start = (loseWake = false) =>
    open(async (c, s, host) => {
      // The root may already be warm when a cold child reopens.
      if (facet && loseWake)
        await current.run(host, () => host.run(() => host.state.storage.deleteAlarm()));
      const actor = await c.start((ctx, env) => new AuditThink(ctx, env));
      return c.run(async () => {
        await actor.__unsafe_ensureInitialized();
        assert.deepEqual(actor.getOnStartDegradations(), []);
        const messages = await actor.getMessages();
        assert.deepEqual(
          messages.map((m) => m.id),
          ["u", "a"],
        );
        for (const message of messages) {
          assert(message.createdAt instanceof Date);
          assert.equal(message.createdAt.toISOString(), message.metadata.createdAt);
        }
        const saved = snapshot(s);
        if (facet) assert(!saved.tables.cf_agents_jobs.some((row) => row.fn === "wake"));
        for (const name of [
          "cf_agents_session_messages",
          "cf_think_submissions",
          "cf_agents_task_runs",
          "cf_think_action_pending_approvals",
          "cf_think_action_ledger",
          "cf_agent_tool_runs",
          "cf_agents_streams",
          "cf_agents_stream_blocks",
        ])
          assert.deepEqual(saved.tables[name], before.tables[name]);
        return {
          messages,
          approvals: await actor.pendingApprovals(),
          submission: await actor.inspectSubmission("queue-sub"),
        };
      });
    }, baseline.Agent);
  // Lose the physical alarm between cold starts but keep its job.
  const checkWake = (drop) =>
    open((c, s, host) =>
      current.run(host, () =>
        host.run(async () => {
          const storage = host.state.storage;
          const mirrors = snapshot(storage).tables.cf_agents_jobs.filter(
            (row) => row.fn === "wake",
          );
          assert.equal(mirrors.length, 1);
          const wake = mirrors[0];
          const task = before.tables.cf_agents_task_runs.find(
            (row) => row.run_id === "task-waiting",
          );
          assert.equal(wake.time, task.next_at);
          assert.equal(JSON.parse(wake.payload).runId, task.run_id);
          assert.equal(Boolean(JSON.parse(wake.payload).owner_path), facet);
          const alarm = await storage.getAlarm();
          assert(alarm !== null && alarm <= wake.time);
          if (drop && !facet) await storage.deleteAlarm();
        }),
      ),
    );
  const first = await start();
  await checkWake(true);
  assert.equal(first.submission.status, "pending");
  assert.equal(first.approvals.length, 1);
  assert.deepEqual(await start(true), first);
  await checkWake(false);
  assert.deepEqual(await jobs(), queued);
  console.log(
    "CHECKED 032 -> 034",
    facet ? "facet" : "root",
    "two cold starts, queued work and dates retained",
  );
}

function chatReply() {
  const chunks = [
    { type: "start" },
    { type: "text-start", id: "t" },
    { type: "text-delta", id: "t", delta: "recovered reply" },
    { type: "text-end", id: "t" },
    { type: "finish", finishReason: "stop" },
  ];
  return new Response(
    chunks.map((chunk) => "data: " + JSON.stringify(chunk) + "\n\n").join("") +
      "data: [DONE]\n\n",
    { headers: { "content-type": "text/event-stream", "x-vercel-ai-ui-message-stream": "v1" } },
  );
}

// Keep the active turn open until the second request is waiting. Check what
// a cold reader could distinguish before and after a cancellation.
async function checkChatQueue(Chat, cancel) {
  const legacy = Chat === baseline.AIChatAgent;
  const started = Promise.withResolvers();
  const release = Promise.withResolvers();
  const persisted = Promise.withResolvers();
  const calls = [];
  class Probe extends Chat {
    async onChatMessage(_finish, { body }) {
      calls.push(body.label);
      started.resolve();
      await release.promise;
      return chatReply();
    }
  }
  const tab = {
    id: "tab",
    send(data) {
      const frame = JSON.parse(data);
      if (frame.type === "cf_agent_stream_pending" && frame.id === "waiting-id" && frame.persisted)
        persisted.resolve();
    },
  };
  await withContainer(fs.mkdtempSync(dir + "/queue-"), false, async (c, storage) => {
    const actor = await c.start((ctx, env) => new Probe(ctx, env));
    await c.run(async () => {
      await actor.__unsafe_ensureInitialized();
      const send = (frame) => actor.onMessage(tab, JSON.stringify(frame));
      const messages = [];
      const submit = (id, messageId, label) => {
        messages.push({ id: messageId, role: "user", parts: [{ type: "text", text: messageId }] });
        return send({
          type: "cf_agent_use_chat_request",
          id,
          init: { method: "POST", body: JSON.stringify({ messages, label }) },
        });
      };
      const first = submit("active-id", "u1", "active-body");
      await started.promise;
      const second = submit("waiting-id", "u2", "waiting-body");
      // The old fork acknowledges persistence before its turn runs. The new
      // root handler returns as soon as the request has a durable run.
      await (legacy ? persisted.promise : second);
      const before = snapshot(storage);
      const alarm = await storage.getAlarm();
      if (cancel) await send({ type: "cf_agent_chat_request_cancel", id: "waiting-id" });
      const after = snapshot(storage);
      const nextAlarm = await storage.getAlarm();
      release.resolve();
      await Promise.all([first, second]);
      assert(await actor.waitUntilStable({ timeout: 5000 }));
      assert.deepEqual(calls, cancel ? ["active-body"] : ["active-body", "waiting-body"]);
      const runs = before.tables.cf_agents_task_runs;
      if (legacy) {
        assert.deepEqual(runs.map((r) => JSON.parse(r.input).requestId), ["active-id"]);
        assert(before.tables.cf_agents_session_messages.some((m) => m.id === "u2"));
        assert.doesNotMatch(JSON.stringify(before), /waiting-id|waiting-body/);
        // Cancel changes what runs, but leaves exactly the same durable state.
        assert.deepEqual(after, before);
        assert.equal(nextAlarm, alarm);
      } else {
        const task = runs.find((r) => r.run_id === "waiting-id");
        assert.equal(task.status, "pending");
        const input = JSON.parse(task.input);
        assert.equal(input.questionId, "u2");
        assert.equal(input.body.label, "waiting-body");
        if (cancel) {
          const receipts = after.kv["cf:chat-recent-terminals"];
          const receipt = receipts.find((r) => r.requestId === "waiting-id");
          assert.equal(receipt.outcome, "aborted");
          assert(receipt.messageIds.includes("u2"));
        }
      }
    });
  });
}

async function exercise(Think, Agent, label, facet, dump, Next = Future) {
  const chat = Next === AIChatAgent;

  const directory = fs.mkdtempSync(dir + "/audit-");
  const open = (fn, Root) => withContainer(directory, facet, fn, Root);
  const Legacy = class AuditThink extends Think {
    async later() {}
  };
  const before = await open(async (c, s) => {
    if (dump) {
      await c.start(() => ({ async alarm() {} }));
      return c.run(async () => {
        for (const entry of dump.master) if (entry.sql) s.sql.exec(entry.sql);
        for (const [table, { rows }] of Object.entries(dump.tables))
          for (const row of rows) insert(s.sql, table, row);
        for (const [k, v] of Object.entries(dump.kv)) s.kv.put(k, v);
        if (!facet && dump.alarm) await s.setAlarm(dump.alarm);
        return snapshot(s);
      });
    }
    if (facet)
      await c.run(() => {
        for (const [k, v] of Object.entries(facetSample.kv))
          if (k.startsWith("cf_agents_")) s.kv.put(k, v);
      });
    const actor = await c.start((ctx, env) => new Legacy(ctx, env));
    return c.run(() => seed(actor, s));
  }, Agent);
  assert.equal(before.kv[oldSchema], 14);
  assert(Object.hasOwn(before.kv, progress));
  const jobs = () =>
    open((c, s, host) =>
      current.run(host, () =>
        host.run(() =>
          snapshot(host.state.storage).tables.cf_agents_jobs?.filter((row) => row.fn === "later"),
        ),
      ),
    );
  const queued = await jobs();
  if (!dump) assert.deepEqual(queued.map((r) => r.capability).sort(), ["queue", "scheduler"]);
  if (Next === baseline.Think) return checkForkUpgrade(open, jobs, queued, before, facet);
  let checkpoint;
  // A subclass hook is last inside the real constructor transaction.
  class FailLate extends Next {
    _releaseMigrationSteps() {
      return [
        ...super._releaseMigrationSteps(),
        (s) => {
          checkpoint = snapshot(s);
          throw Error("audit failure after last step");
        },
      ];
    }
  }
  await assert.rejects(
    open(async (c) => c.start((ctx, env) => new FailLate(ctx, env))),
    /audit failure after last step/,
  );
  assert(checkpoint);
  assert(!Object.hasOwn(checkpoint.kv, progress));
  assert(
    checkpoint.ddl.some(
      (row) => row.name === "cf_agents_task_runs" && row.sql.includes("status TEXT"),
    ),
  );
  const read = () => open((c, s) => c.run(() => snapshot(s)));
  assert.deepEqual(await read(), before);

  const chatInputs = [];
  const replies = [];
  const turns = [];
  const ambientParents = [];
  const modelParents = [];
  const New = class AuditThink extends Next {
    async later() {}
    async beforeTurn({ requestId }) {
      const submission = await this.inspectSubmission(requestId);
      const app = submission?.metadata;
      turns.push({ requestId, app, active: this.activeTurnMetadata });
      // Only the test server supplied this metadata. Bind the invocation
      // itself, since a scope inside beforeTurn ends before the model runs.
      const model = this.getModel();
      return {
        model: {
          ...model,
          doStream(options) {
            ambientParents.push(captureWorkerTraceparent());
            return withWorkerTraceparent(app.traceparent, () => model.doStream(options));
          },
        },
      };
    }
    getModel() {
      return {
        specificationVersion: "v3",
        provider: "test",
        modelId: "mock",
        supportedUrls: {},
        async doStream() {
          modelParents.push(captureWorkerTraceparent());
          return {
            stream: ReadableStream.from([
              { type: "stream-start", warnings: [] },
              { type: "text-start", id: "t" },
              { type: "text-delta", id: "t", delta: "queued answer" },
              { type: "text-end", id: "t" },
              {
                type: "finish",
                finishReason: { unified: "stop" },
                usage: { inputTokens: { total: 3 }, outputTokens: { total: 2 } },
              },
            ]),
          };
        },
      };
    }
    async onChatMessage() {
      chatInputs.push(this.messages.map((message) => message.id));
      return chatReply();
    }
    async onChatResponse(result) {
      replies.push([result.requestId, result.status, result.message.id]);
    }
  };
  const retry = () =>
    open(async (c, s) => {
      await c.start((ctx, env) => new New(ctx, env));
      return c.run(() => snapshot(s));
    });
  const migrated = await retry();
  checkSteps(before, migrated, facet, chat);
  assert.deepEqual(await jobs(), queued);
  assert.deepEqual(await retry(), migrated);

  const submissionIds = before.tables.cf_think_submissions?.map((row) => row.submission_id);
  const start = (drain = chat) =>
    open(async (c, s) => {
      const actor = await c.start((ctx, env) => new New(ctx, env));
      await c.run(() => actor.__unsafe_ensureInitialized());
      if (drain && !facet) {
        for (let i = 0; i < 6; i++) {
          const alarm = await c.run(() => s.getAlarm());
          if (alarm == null || alarm > Date.now() + 200) break;
          const outcome = await c.deliverAlarm(alarm, 0);

          assert.equal(outcome.outcome, "ok");
          await c.drainWaitUntil();
        }
      }
      return c.run(async () => {
        const data = chat
          ? { messages: actor.messages }
          : {
              approvals: await actor.pendingApprovals(),
              degraded: actor.getOnStartDegradations(),
              messages: await actor.getMessages(),
              submissions: await Promise.all(
                submissionIds.map((id) => actor.inspectSubmission(id)),
              ),
            };
        return { ...data, ...snapshot(s) };
      });
    }, NewRoot);
  const started = await start();
  const again = await start();
  assert(!Object.hasOwn(started.kv, oldSchema));
  assert(!Object.hasOwn(again.kv, oldSchema));
  if (!dump) {
    const after = await jobs();
    assert.equal(after.length, queued.length);
    for (const row of queued) {
      const job = after.find((j) => j.id === row.id);
      const expected = { ...row, attempts: 0, held_since: null };
      if (facet && row.capability === "scheduler") {
        // On a facet, a root wake hands the job off to the child.
        assert(job.time < row.time);
        expected.time = job.time;
        expected.payload = JSON.stringify({ ...JSON.parse(row.payload), handover_time: row.time });
      }
      assert.deepEqual(job, expected);
    }
  }
  // Undefined optional provider fields disappear in the persisted JSON.
  assert.deepEqual(
    again.messages,
    chat ? JSON.parse(JSON.stringify(started.messages)) : started.messages,
  );
  assert.deepEqual(again.submissions, started.submissions);
  assert.deepEqual(again.approvals, started.approvals);
  const messages = again.messages;
  const runs = again.tables.cf_agents_task_runs;
  let note = "";
  if (chat) {
    const stream = shipped(dump, "cf_agents_streams")[0];
    assert(dump.rowsAreComplete);
    const { messageId: id, originMessageIds } = JSON.parse(stream.metadata);
    assert.deepEqual(originMessageIds, ["u-open-long"]);
    const snapshots = facet
      ? before.tables.cf_agents_runs.map((r) => JSON.parse(r.snapshot))
      : before.tables.cf_agents_task_runs.map((r) => before.kv["__cf_chat_turn_snapshot:" + r.run_id]);
    assert.deepEqual(
      snapshots.map(({ __cfAIChatFiberSnapshot: s }) => [s.requestId, s.originMessageIds]),
      [["open-long", ["u-open-long"]]],
    );
    const { cf_agents_session_messages: transcript, ...other } = before.tables;
    assert.doesNotMatch(JSON.stringify([other, before.kv]), /u-open-queued/);
    const ids = transcript.toSorted((a, b) => a.seq - b.seq).map((m) => m.id);
    assert.deepEqual(ids.slice(-2), ["u-open-long", "u-open-queued"]);
    // A resumed handler can already act on both messages. Inferring a second
    // operation from the transcript risks repeating a tool effect.
    assert.deepEqual(chatInputs, [[...ids, id, "cf_continue_checkpoint"]]);
    assert.deepEqual(
      messages.map((m) => m.id),
      [...ids, id],
    );
    assert.deepEqual(replies, [["open-long", "completed", id]]);
    const receipts = again.kv["cf:chat-recent-terminals"];
    assert.deepEqual(
      receipts.map((row) => [row.requestId, row.messageIds, row.outcome]),
      [["open-long", ["u-open-long"], "completed"]],
    );
    assert.equal(messages.filter((m) => m.id === "u-open-queued").length, 1);
    assert.equal(messages.filter((m) => m.id === id).length, 1);
    assert(
      messages
        .find((m) => m.id === id)
        .parts.some((part) => part.text?.includes("recovered reply")),
    );
    assert.equal(runs.filter((row) => ["pending", "running"].includes(row.status)).length, 0);
    note = "open-long saw u-open-queued in context, no separate turn or receipt";
  } else {
    assert.deepEqual(started.degraded, []);
    assert.deepEqual(again.degraded, []);
    const approval = before.tables.cf_think_action_pending_approvals[0];
    assert.deepEqual(again.approvals, [
      {
        executionId: approval.execution_id,
        source: "action",
        descriptor: JSON.parse(approval.descriptor_json),
      },
    ]);
    assert.deepEqual(again.tables.cf_think_submissions, facet ? [] : undefined);
    for (const row of before.tables.cf_think_submissions) {
      const sub = again.submissions.find((sub) => sub.submissionId === row.submission_id);
      assert.equal(sub.status, row.status === "running" ? "pending" : row.status);
      assert.equal(sub.createdAt, row.created_at);
      assert.equal(sub.messageId, row.message_id ?? undefined);
      assert.equal(sub.idempotencyKey, row.idempotency_key ?? undefined);
      assert.deepEqual(sub.metadata, row.metadata_json ? JSON.parse(row.metadata_json) : undefined);
      assert.equal(runs.filter((r) => r.run_id === row.submission_id).length, 1);
    }
    if (dump) {
      assert.equal(
        runs.filter((r) => r.run_id === "open-long" && r.status === "running").length,
        1,
      );
      const streams = again.tables.cf_agents_streams__c_think_2dharness;
      assert.deepEqual(streams.map((r) => r.state).sort(), ["completed", "streaming"]);
      assert(streams.every((r) => r.tag === "open-long"));
      note = "active turn carried, completed submission retained, open-sub pending";
    } else {
      const assistant = messages.find((m) => m.id === "a");
      const old = JSON.parse(
        before.tables.cf_agents_session_messages.find((r) => r.id === "a").content,
      );
      assert.deepEqual(assistant.metadata, old.metadata);
      assert.equal(new Date(assistant.createdAt).toISOString(), old.metadata.createdAt);
      note =
        "queued work retained, createdAt Date -> " +
        (assistant.createdAt instanceof Date ? "Date" : typeof assistant.createdAt);
      if (!facet) {
        // Enqueue through the candidate too. Reopen before the alarm and
        // again after it, so neither request relies on live turn context.
        await open(async (c) => {
          const actor = await c.start((ctx, env) => new New(ctx, env));
          await c.run(() => actor.__unsafe_ensureInitialized());
          await c.run(() =>
            withWorkerTraceparent(parent, () =>
              actor.submitMessages(
                [{ id: "fresh", role: "user", parts: [{ type: "text", text: "new turn" }] }],
                { submissionId: "new-sub", metadata: { traceparent: freshParent } },
              ),
            ),
          );
        });
        submissionIds.push("new-sub");
        await start(true);
        const settled = await start();
        assert.deepEqual(
          turns.map((turn) => turn.requestId),
          submissionIds,
        );
        assert.equal(ambientParents.length, 2);
        // The released fork wrote its native carrier separately from user
        // metadata. Both paths must survive a cold wake without trusting it.
        if (!upstream) assert.deepEqual(ambientParents, [parent, parent]);
        assert.deepEqual(modelParents, [migratedParent, freshParent]);
        for (const [index, sub] of settled.submissions.entries()) {
          assert.equal(sub.status, "completed");
          assert.deepEqual(
            sub.metadata,
            index === 0 ? again.submissions[0].metadata : { traceparent: freshParent },
          );
          assert.deepEqual(turns[index].app, sub.metadata);
          const answers = settled.messages.filter((m) => m.id === sub.messageId);
          assert.equal(answers.length, 1);
          assert(answers[0].parts.some((part) => part.text === "queued answer"));
        }
        assert.deepEqual(
          replies,
          settled.submissions.map((sub) => [sub.submissionId, "completed", sub.messageId]),
        );
        const answer = settled.messages.at(-1);
        note += "; new answer metadata " + (Object.keys(answer.metadata ?? {}).join(",") || "none");
        note +=
          "; migrated/new ambient parent " +
          ambientParents
            .map((value) => (value === parent ? "resumed" : value ? "different" : "absent"))
            .join("/");
        note +=
          "; model parent restored via inspectSubmission both, activeTurnMetadata " +
          turns
            .map((turn) => (turn.active?.traceparent === turn.app.traceparent ? "yes" : "no"))
            .join("/");
      }
    }
  }
  console.log(chat ? "QUEUE GAP" : "CHECKED", label, facet ? "facet" : "root", note);
}

function checkSteps(before, after, facet, chat) {
  const tables = after.tables;
  assert.deepEqual(tables.cf_agents_chat_progress, facet ? [] : undefined);
  assert(!Object.hasOwn(after.kv, progress));
  for (const table of [
    "cf_agents_jobs",
    "cf_agents_session_messages",
    "cf_agents_task_steps",
    "cf_think_submissions",
  ])
    assert.deepEqual(tables[table], before.tables[table]);
  const runs = tables.cf_agents_task_runs;
  assert.equal(
    tables.cf_agents_task_runs.filter((r) =>
      ["task-completed", "task-failed", "task-cancelled", "task-waiting"].includes(r.run_id),
    ).length,
    before.tables.cf_agents_task_runs.filter((r) => r.definition === "myTask").length,
  );
  const renamed = { failed: "error", cancelled: "aborted", waiting: "pending" };
  for (const { state, ...row } of before.tables.cf_agents_task_runs) {
    const run = runs.find((r) => r.run_id === row.run_id);
    assert.equal(run.status, renamed[state] ?? state);
    for (const [key, value] of Object.entries(row)) assert.deepEqual(run[key], value);
  }
  const rows = before.tables.cf_agents_streams;
  const settled = rows.filter((r) => r.state !== "streaming");
  for (const table of ["cf_agents_streams", "cf_agents_stream_blocks"]) {
    const moves = (row) => !facet && !chat && settled.some((r) => r.stream_id === row.stream_id);
    assert.deepEqual(
      tables[table],
      before.tables[table].filter((row) => !moves(row)),
    );
    assert.deepEqual(
      tables[table + "__c_think_2dharness"] ?? [],
      before.tables[table].filter(moves),
    );
  }
  if (chat) return;
  for (const name of [
    "cf_think_action_ledger",
    "cf_think_action_pending_approvals",
    "cf_agent_tool_runs",
  ]) {
    if (before.tables[name]) assert.deepEqual(tables[name], facet ? [] : undefined);
  }
  const pending = before.tables.cf_think_action_pending_approvals[0];
  const decision = runs.find((r) => r.run_id === "__cf_decision:" + pending.execution_id);
  assert.equal(decision.status, "pending");
  assert.deepEqual(JSON.parse(decision.input).input, JSON.parse(pending.input_json));
  for (const row of before.tables.cf_agent_tool_runs) {
    const run = runs.find((r) => r.run_id === row.run_id);
    assert.equal(run.status, row.status);
    assert.equal(run.definition, "__cf_agent_tool");
  }
  for (const row of before.tables.cf_think_action_ledger ?? []) {
    const run = runs.find((r) => r.run_id === "__cf_effect:" + row.key);
    assert.equal(run.status, "completed");
    assert.deepEqual(JSON.parse(run.result).value, JSON.parse(row.result_json).value);
  }
  if (before.kv.cf_think_deferred_resolved_pauses) {
    assert(!Object.hasOwn(after.kv, "cf_think_deferred_resolved_pauses"));
    const run = runs.find((r) => r.run_id === "__cf_decision:migrated_done_tool-1");
    assert.equal(run.status, "completed");
    assert.deepEqual(JSON.parse(run.metadata).resolvedPause, {
      toolCallId: "tool-1",
      executionId: "done",
      output: { ok: true },
    });
  }
}
for (const Chat of [baseline.AIChatAgent, AIChatAgent])
  for (const cancel of [false, true]) await checkChatQueue(Chat, cancel);
console.log("CHECKED AI Chat cancellation leaves 0.12.3 storage unchanged, candidate records abort");

const original = await sdk("032", fork(fork32));
for (const facet of [false, true])
  await exercise(original.Think, original.Agent, "032", facet, undefined, baseline.Think);
for (const [label, { Think, Agent }] of [
  ["032", original],
  ["034", baseline],
]) {
  for (const facet of [false, true]) await exercise(Think, Agent, label, facet);
  if (label === "034")
    for (const facet of [false, true])
      await exercise(Think, Agent, "034-dump", facet, facet ? facetSample : sample);
}
for (const facet of [false, true])
  await exercise(
    Future,
    NewRoot,
    "chat",
    facet,
    release(facet ? "chat-subagent" : "chat"),
    AIChatAgent,
  );
