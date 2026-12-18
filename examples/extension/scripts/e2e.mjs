/**
 * End-to-end proof that the runtime works inside a real MV3 extension.
 *
 * Plain node, no test framework: it builds the extension, loads the built
 * `dist/` into a headless Chromium with a throwaway profile, creates the real
 * offscreen document, and drives it through extension messages.
 *
 *     node scripts/e2e.mjs
 *
 * `playwright` resolves from the repo root's `node_modules`, which is why this
 * file is `.mjs` with a dynamic import rather than a dependency of the example.
 */

import { runMcpProbe } from "./mcp-probe.mjs";
import { spawn, spawnSync } from "node:child_process";
import { rmSync } from "node:fs";
import { createServer } from "node:net";
import { fileURLToPath } from "node:url";

const example = fileURLToPath(new URL("../", import.meta.url));
const repoRoot = fileURLToPath(new URL("../../../", import.meta.url));
const dist = `${example}dist`;
const profile = `${example}.e2e-profile`;

/** How long to wait for an alarm to recreate the host or finish its delivery. */
const ALARM_TIMEOUT_MS = 15_000;
/**
 * How long the held wake's handler runs. It covers the alarm's latency, the
 * journal poll and the CDP calls that stop the service worker mid-delivery.
 */
const HELD_DELIVERY_MS = 10_000;
/** The coordinator's `chrome.storage.local` journal, owned by `src/background.ts`. */
const WAKE_JOURNAL = "do-runtime-wake-journal";
/** How long to wait for the first op, which pays for wasm init and the OPFS pool. */
const BOOT_TIMEOUT_MS = 30_000;

let failures = 0;

function pass(message) {
  console.log(`PASS  ${message}`);
}

function fail(message, detail) {
  failures += 1;
  console.log(`FAIL  ${message}`);
  if (detail !== undefined) console.log(`      ${detail}`);
}

function check(message, actual, expected) {
  if (actual === expected) pass(`${message} (${JSON.stringify(actual)})`);
  else fail(message, `expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}

/** The build is a precondition, so this script owns it rather than assuming it. */
function build() {
  for (const args of [
    ["build"],
    ["build", "--mode", "counter-child"],
    ["build", "--mode", "think-probe"],
  ]) {
    const result = spawnSync(
      process.execPath,
      [`${repoRoot}node_modules/vite/bin/vite.js`, ...args],
      {
        cwd: example,
        stdio: "inherit",
      },
    );
    if (result.status !== 0) {
      console.log(`FAIL  vite ${args.join(" ")}`);
      process.exit(1);
    }
  }
}

async function unusedPort() {
  const server = createServer();
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  if (address === null || typeof address === "string") {
    server.close();
    throw new Error("could not allocate a relay port");
  }
  await new Promise((resolve, reject) => {
    server.close((error) => (error === undefined ? resolve() : reject(error)));
  });
  return address.port;
}

async function startRelay() {
  const port = await unusedPort();
  const origin = `http://127.0.0.1:${port}`;
  let output = "";
  const relay = spawn(
    process.execPath,
    [
      `${repoRoot}node_modules/wrangler/bin/wrangler.js`,
      "dev",
      "--config",
      "wrangler.relay.jsonc",
      "--ip",
      "127.0.0.1",
      "--port",
      String(port),
      "--persist-to",
      `${profile}/relay-state`,
      "--log-level",
      "warn",
    ],
    {
      cwd: example,
      env: { ...process.env, CI: "1", NO_COLOR: "1" },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  const remember = (chunk) => {
    output = `${output}${chunk}`.slice(-8_000);
  };
  relay.stdout.on("data", remember);
  relay.stderr.on("data", remember);

  const deadline = Date.now() + 15_000;
  while (Date.now() < deadline) {
    if (relay.exitCode !== null) {
      throw new Error(`relay exited with ${relay.exitCode}\n${output}`);
    }
    try {
      const response = await fetch(`${origin}/health`, { signal: AbortSignal.timeout(500) });
      if (response.ok) return { origin, process: relay };
    } catch {
      // Wrangler is still starting.
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  await stopRelay(relay);
  throw new Error(`relay did not start\n${output}`);
}

async function stopRelay(relay) {
  if (relay.exitCode !== null) return;
  relay.kill("SIGTERM");
  await new Promise((resolve) => {
    const timeout = setTimeout(resolve, 5_000);
    relay.once("exit", () => {
      clearTimeout(timeout);
      resolve();
    });
  });
  if (relay.exitCode === null) relay.kill("SIGKILL");
}

/** One operation sent from the service worker to the real offscreen host. */
async function op(page, name, args = []) {
  return await page.evaluate(
    async ([opName, opArgs]) => {
      const response = await chrome.runtime.sendMessage({
        type: "host-op",
        op: opName,
        args: opArgs,
      });
      if (response?.ok !== true) throw new Error(response?.error ?? "no host answered");
      return response.value;
    },
    [name, args],
  );
}

async function ensureHost(page) {
  await page.evaluate(async () => {
    const response = await chrome.runtime.sendMessage({ type: "ensure-host" });
    if (response?.ok !== true) throw new Error(response?.error ?? "host creation failed");
  });
}

async function pollOp(page, name, args, predicate, timeoutMs = BOOT_TIMEOUT_MS) {
  const deadline = Date.now() + timeoutMs;
  let value;
  let lastError;
  while (Date.now() < deadline) {
    try {
      value = await op(page, name, args);
      if (predicate(value)) return value;
      lastError = undefined;
    } catch (error) {
      lastError = error;
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw (
    lastError ?? new Error(`${name} did not reach the expected state: ${JSON.stringify(value)}`)
  );
}

/** Poll a value read inside an extension context without sending the host anything. */
async function pollEvaluate(target, read, predicate, timeoutMs, arg) {
  const deadline = Date.now() + timeoutMs;
  let value;
  while (Date.now() < deadline) {
    value = await target.evaluate(read, arg);
    if (predicate(value)) return value;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`the extension did not reach the expected state: ${JSON.stringify(value)}`);
}

async function offscreenDocuments() {
  return (await chrome.runtime.getContexts({ contextTypes: ["OFFSCREEN_DOCUMENT"] })).length;
}

async function wakeJournal(key) {
  return (await chrome.storage.local.get(key))[key] ?? null;
}

/** Interrupt just the next nonempty alarm projection before it is durable. */
async function interruptWake(worker, refusal) {
  await worker.evaluate(
    ({ key, refusal }) => {
      const save = chrome.storage.local.set.bind(chrome.storage.local);
      chrome.storage.local.set = async (items, ...args) => {
        const projection = items[key]?.projection;
        if (projection?.when == null) return save(items, ...args);
        chrome.storage.local.set = save;
        if (refusal) throw new Error(refusal);
        globalThis.__heldProjection = projection;
        return new Promise(() => {});
      };
    },
    { key: WAKE_JOURNAL, refusal },
  );
}

/**
 * Stop the extension service worker the way Chrome's idle timeout does. Chrome
 * keeps the worker's target across the restart, so Playwright's existing handle
 * reaches the new instance and no new `serviceworker` event fires.
 */
async function stopServiceWorker(context, extensionId) {
  const page = await context.newPage();
  const session = await context.newCDPSession(page);
  try {
    const { targetInfos } = await session.send("Target.getTargets");
    const target = targetInfos.find(
      ({ type, url }) =>
        type === "service_worker" && url.startsWith(`chrome-extension://${extensionId}/`),
    );
    if (target === undefined) throw new Error("the extension service worker target is missing");
    const { success } = await session.send("Target.closeTarget", { targetId: target.targetId });
    if (!success) throw new Error("Chrome did not stop the extension service worker");
  } finally {
    await session.detach();
    await page.close();
  }
}

/** Poll the popup's output pane until it shows something matching `pattern`. */
async function waitForOutput(page, pattern, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  let text = "";
  while (Date.now() < deadline) {
    text = await page.evaluate(() => document.querySelector("#output")?.textContent ?? "");
    if (pattern.test(text)) return text;
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  return text;
}

async function main() {
  build();

  // A fresh profile per run, so the counter starts at zero and the assertions
  // below are absolute rather than relative to whatever a previous run left.
  rmSync(profile, { recursive: true, force: true });

  const { chromium } = await import("playwright");

  const context = await chromium.launchPersistentContext(profile, {
    // `headless: false` plus `--headless=new` is the combination that loads an
    // unpacked extension: Chromium's old headless mode has no extension system
    // at all, and Playwright's `headless: true` still selects it for this launch
    // path.
    headless: false,
    args: [
      "--headless=new",
      `--disable-extensions-except=${dist}`,
      `--load-extension=${dist}`,
    ],
  });

  // Surface everything the extension says, so a failure below is diagnosable
  // without re-running by hand.
  context.on("console", (message) => {
    if (message.type() === "error" || message.type() === "warning") {
      console.log(`      [page ${message.type()}] ${message.text()}`);
    }
  });
  context.on("weberror", (error) => {
    console.log(`      [page error] ${error.error().message}`);
  });

  try {
    // The service worker target is where the extension id comes from; there is
    // no other API that reports it for an unpacked load.
    const worker =
      context.serviceWorkers()[0] ??
      (await context.waitForEvent("serviceworker", { timeout: BOOT_TIMEOUT_MS }));
    const extensionId = new URL(worker.url()).host;
    pass(`service worker up, extension id ${extensionId}`);

    const popup = await context.newPage();
    popup.on("pageerror", (error) => {
      console.log(`      [popup error] ${error.message}`);
    });
    await popup.goto(`chrome-extension://${extensionId}/popup.html`, {
      timeout: BOOT_TIMEOUT_MS,
    });
    await ensureHost(popup);
    await runMcpProbe(popup, op);

    const invalidOperation = await popup.evaluate(() =>
      chrome.runtime.sendMessage({ type: "host-op", op: "not-an-operation", args: [] }),
    );
    check(
      "an unknown host operation is rejected at the message boundary",
      invalidOperation.ok,
      false,
    );
    const invalidArgument = await popup.evaluate(() =>
      chrome.runtime.sendMessage({ type: "host-op", op: "armWake", args: ["soon"] }),
    );
    check("an invalid host argument is rejected instead of coerced", invalidArgument.ok, false);

    const storage = await op(popup, "storageStatus");
    if (!/^storage: (persistent|best-effort), \d+ B used of \d+ B$/.test(storage)) {
      fail("the extension reports origin persistence and quota", storage);
    } else {
      pass(`the extension reports origin persistence and quota (${storage})`);
    }

    const contender = await context.newPage();
    try {
      await contender.goto(`chrome-extension://${extensionId}/offscreen.html`, {
        timeout: BOOT_TIMEOUT_MS,
      });
      await contender
        .getByText("another extension page owns this Durable Object host")
        .waitFor({ timeout: 10_000 });
      pass("a duplicate extension supervisor is refused before it reaches OPFS");
    } catch (error) {
      fail("a duplicate extension supervisor is refused before it reaches OPFS", error.message);
    } finally {
      await contender.close();
    }

    // ---------------------------------------------------------------------
    // 1. Three gated events, each one committing before its reply leaves.
    context.setDefaultTimeout(BOOT_TIMEOUT_MS);
    const first = await op(popup, "increment");
    check("first increment answers 1", first, 1);
    await op(popup, "increment");
    await op(popup, "increment");

    let snapshot = await op(popup, "snapshot");
    check("snapshot after three increments", snapshot.value, 3);
    check(
      "three increment events recorded",
      snapshot.events.filter((event) => event.kind === "increment").length,
      3,
    );

    const synced = await op(popup, "sdkState");
    check("the Agents client received state over a live socket", synced.value, 3);

    check("a rejected socket returned the host close code", await op(popup, "sdkRejectedCall"), 4001);
    check("its queued RPC left the counter unchanged", (await op(popup, "snapshot")).value, 3);

    const called = await op(popup, "sdkIncrement");
    check("the Agents client called a decorated method", called, 4);

    const stubbed = await op(popup, "directStubIncrement");
    check("getAgentByName returned a direct SDK stub", stubbed, 5);

    const streamed = await op(popup, "sdkStream");
    check("the streaming callable delivered every chunk", streamed.chunks.join(","), "5,6");
    check("the streaming callable delivered its final value", streamed.final, "done");

    const clientState = await op(popup, "sdkSetState", [10]);
    check("the Agents client accepted a local state update", clientState.value, 10);
    for (let attempts = 0; attempts < 20; attempts += 1) {
      snapshot = await op(popup, "snapshot");
      if (snapshot.value === 10) break;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    check("the client state update reached the Agent", snapshot.value, 10);

    const tools = await op(popup, "mcp", ["tools/list", {}]);
    check(
      "the current Agents MCP handler listed its tool",
      tools.result.tools.some((tool) => tool.name === "counter-value"),
      true,
    );
    const tool = await op(popup, "mcp", ["tools/call", { name: "counter-value", arguments: {} }]);
    check("the MCP tool read Agent state", tool.result.content[0].text, "10");

    await op(popup, "email", ["Hello Agent", "This came through Email Routing."]);
    snapshot = await op(popup, "snapshot");
    check(
      "routeAgentEmail delivered to the Agent hook",
      snapshot.events.filter((event) => event.kind === "sdk-email:Hello Agent").length,
      1,
    );

    await op(popup, "enqueueIncrement", [2]);
    // Agents 0.24 runs each queue item as an alarm-driven Lifecycle job.
    snapshot = await pollOp(popup, "snapshot", [], (value) =>
      value.events.some((event) => event.kind === "sdk-queue"),
    );
    check("the SDK queue callback updated Agent state", snapshot.value, 12);
    check(
      "the SDK queue callback completed",
      snapshot.events.filter((event) => event.kind === "sdk-queue").length,
      1,
    );

    const subAgents = await op(popup, "subAgents");
    check(
      "two concurrent Agents SDK sub-agents keep independent durable state",
      JSON.stringify(subAgents),
      JSON.stringify([
        { name: "alpha", value: 1, parentValue: 12 },
        { name: "beta", value: 1, parentValue: 12 },
      ]),
    );
    const overlappedSubAgents = await op(popup, "overlapSubAgents");
    check(
      "overlapping sub-agent awaits resume in the owning Agent contexts",
      JSON.stringify(overlappedSubAgents),
      JSON.stringify([
        { name: "alpha", value: 2, parentValue: 12 },
        { name: "beta", value: 2, parentValue: 12 },
      ]),
    );

    const subAgentLifecycle = await op(popup, "subAgentLifecycle");
    check(
      "sub-agent abort preserves storage and delete wipes it",
      subAgentLifecycle.join(","),
      "1,2,1",
    );

    const nestedSubAgent = await op(popup, "nestedSubAgent");
    check(
      "a nested sub-agent keeps its own state and reaches its direct parent",
      JSON.stringify(nestedSubAgent),
      JSON.stringify({ childValue: 1, leafValue: 1 }),
    );

    check(
      "a separately bundled sub-agent's runtime copy exports the platform's primitives",
      JSON.stringify(await op(popup, "subAgentPlatform")),
      JSON.stringify({ webSocket: "ok", timer: "ok", fetch: "ok" }),
    );

    // ---------------------------------------------------------------------
    // 2. Root-container eviction keeps the existing hibernatable socket. The
    //    offscreen document, Worker, MessagePort and AgentClient all stay put;
    //    only the root actor container and its SQLite handle are replaced.
    await op(popup, "evict");
    check("the replacement actor continues durable state", await op(popup, "increment"), 13);

    let stateAfterEviction = await op(popup, "sdkState");
    for (let attempts = 0; attempts < 20 && stateAfterEviction.value !== 13; attempts += 1) {
      await new Promise((resolve) => setTimeout(resolve, 50));
      stateAfterEviction = await op(popup, "sdkState");
    }
    check(
      "the connected Agents client receives state after container eviction",
      stateAfterEviction.value,
      13,
    );

    const clientStateAfterEviction = await op(popup, "sdkSetState", [20]);
    check(
      "the connected Agents client remains writable after container eviction",
      clientStateAfterEviction.value,
      20,
    );
    for (let attempts = 0; attempts < 20; attempts += 1) {
      snapshot = await op(popup, "snapshot");
      if (snapshot.value === 20) break;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    check(
      "the replacement actor receives state over the rehydrated socket",
      snapshot.value,
      20,
    );

    // ---------------------------------------------------------------------
    // 3. A real alarm with only chrome.alarms to deliver it. The wake is armed
    //    in Agent storage, then the whole host is removed, and no host
    //    operation is sent until well past its time: the physical alarm must
    //    recreate the host, and the new Worker's scheduler must deliver it.
    // Stop the service worker before the first wake reaches the journal.
    // The offscreen document has to send it again or closing that document
    // leaves no physical alarm capable of bringing it back.
    await interruptWake(worker);
    const [childArmedFor, interrupted] = await Promise.all([
      op(popup, "armSubAgentWake", [5000]),
      pollEvaluate(worker, () => globalThis.__heldProjection, Boolean, ALARM_TIMEOUT_MS).then(
        async (projection) => {
          await stopServiceWorker(context, extensionId);
          return projection;
        },
      ),
    ]);
    if (typeof childArmedFor !== "number") {
      fail("a sub-agent answers its scheduled time", String(childArmedFor));
    } else {
      pass(`a sub-agent answers its scheduled time (${childArmedFor - Date.now()}ms out)`);
    }

    check(
      "Chrome interrupted the sub-agent wake",
      interrupted.when,
      Math.floor(childArmedFor / 1000) * 1000,
    );
    check(
      "the replacement service worker journaled the same generation",
      (await popup.evaluate(wakeJournal, WAKE_JOURNAL)).projection.generation,
      interrupted.generation,
    );

    const armedFor = await op(popup, "armWake", [5000]);
    if (typeof armedFor !== "number") fail("armWake answers a scheduled time", String(armedFor));
    else pass(`armWake answers a scheduled time (${armedFor - Date.now()}ms out)`);

    const projectedWake = await worker.evaluate(async () => {
      if (chrome.alarms === undefined) return null;
      return (await chrome.alarms.get("do-runtime-wake"))?.scheduledTime ?? null;
    });
    if (typeof projectedWake !== "number") {
      fail("the durable wake is projected onto chrome.alarms", String(projectedWake));
    } else {
      pass(`the durable wake is projected onto chrome.alarms (${projectedWake - Date.now()}ms out)`);
    }

    await worker.evaluate(async () => chrome.offscreen.closeDocument());
    pass("the offscreen host was removed before the durable wake");

    try {
      await pollEvaluate(worker, offscreenDocuments, (count) => count === 1, ALARM_TIMEOUT_MS);
      pass("chrome.alarms recreated the offscreen host");
    } catch (error) {
      fail("chrome.alarms recreated the offscreen host", error.message);
    }
    // Reading the journal from the service worker sends the host nothing.
    const latestWake = Math.max(armedFor, childArmedFor);
    try {
      await pollEvaluate(
        worker,
        wakeJournal,
        (journal) =>
          journal?.delivery === null &&
          (journal.projection.when === null || journal.projection.when > latestWake),
        BOOT_TIMEOUT_MS,
        WAKE_JOURNAL,
      );
      pass("the coordinator acknowledged both wakes");
    } catch (error) {
      fail("the coordinator acknowledged both wakes", error.message);
    }
    const firstOperationAt = Date.now();
    snapshot = await op(popup, "snapshot");
    const wakes = snapshot.events.filter((event) => event.kind === "sdk-schedule");
    check("the recreated host delivered the alarm", wakes.length, 1);
    check(
      "the alarm was delivered before any host operation",
      wakes.length > 0 && wakes.every((event) => event.at < firstOperationAt),
      true,
    );
    check("the alarm handler's write landed", snapshot.value, 21);
    check(
      "the recreated host delivered durable work to the sub-agent",
      await op(popup, "scheduledSubAgentValue"),
      1,
    );

    // ---------------------------------------------------------------------
    // 4. Persist an unversioned state from the old client contract, then replace
    //    the document, Worker, container, and Agent instance. Hydration must
    //    migrate it before the replacement exposes it.
    await op(popup, "sdkSetLegacyState", [21]);
    snapshot = await pollOp(
      popup,
      "snapshot",
      [],
      (candidate) => candidate.stateVersion === null,
    );
    check("the old unversioned state reached durable storage", snapshot.label, null);

    await worker.evaluate(async () => chrome.offscreen.closeDocument());
    await ensureHost(popup);
    snapshot = await pollOp(
      popup,
      "snapshot",
      [],
      (candidate) => candidate.stateVersion === 1,
    );
    check("the Agent state survived offscreen recreation", snapshot.value, 21);
    check("the replacement migrated persisted Agent state", snapshot.stateVersion, 1);
    check("the product migration filled the new field", snapshot.label, "migrated");
    check(
      "the alarm event survived offscreen recreation",
      snapshot.events.filter((event) => event.kind === "sdk-schedule").length,
      1,
    );

    const reconnectedState = await op(popup, "sdkState");
    check("a recreated Agents client resynced durable state", reconnectedState.value, 21);
    check("the recreated client received migrated state", reconnectedState.stateVersion, 1);
    const afterReload = await op(popup, "sdkIncrement");
    check("a recreated Agents client called a decorated method", afterReload, 22);

    const restartedSubAgents = await op(popup, "subAgents");
    check(
      "sub-agent state survived offscreen recreation",
      JSON.stringify(restartedSubAgents),
      JSON.stringify([
        { name: "alpha", value: 3, parentValue: 22 },
        { name: "beta", value: 3, parentValue: 22 },
      ]),
    );
    check(
      "nested sub-agent state survived offscreen recreation",
      JSON.stringify(await op(popup, "nestedSubAgent")),
      JSON.stringify({ childValue: 2, leafValue: 2 }),
    );
    check(
      "scheduled sub-agent state survived offscreen recreation",
      await op(popup, "scheduledSubAgentValue"),
      1,
    );

    // ---------------------------------------------------------------------
    // 5. Nothing broke in the background.
    const status = await op(popup, "status");
    check("the container never broke", status.broken, null);
    check("the alarm scheduler had no background failure", status.alarmTaskFailure, null);

    // ---------------------------------------------------------------------
    // 6. The popup reaches that same real offscreen host.
    await popup.click("#increment");
    const printed = await waitForOutput(popup, /^[^\n]+  increment\n/, BOOT_TIMEOUT_MS);
    const viaOffscreen = Number(printed.split("\n")[1]);
    check("the offscreen document continues the same storage", viaOffscreen, 23);

    // ---------------------------------------------------------------------
    // 7. A native Cloudflare Durable Object carries the unmodified Agents
    //    protocol between a network client and this browser-hosted Agent.
    const relay = await startRelay();
    try {
      const relayed = await op(popup, "relayRoundTrip", [relay.origin]);
      check("a remote AgentClient synchronized through the relay DO", relayed.initialValue, 23);
      check("relayed callable RPC reached the browser Agent", relayed.incrementedValue, 24);
      check("relayed Agent state returned to the remote client", relayed.synchronizedValue, 24);
      check(
        "relayed streaming RPC preserved every chunk",
        JSON.stringify(relayed.streamChunks),
        JSON.stringify([24, 25]),
      );
      check("relayed streaming RPC preserved its final value", relayed.streamFinal, "done");
    } finally {
      await stopRelay(relay.process);
    }

    const expectedReply = Array.from({ length: 12 }, (_, index) => `chunk${index + 1} `).join("");
    const completedThink = await op(popup, "submitThink", [
      "completed",
      "Complete one deterministic turn.",
      "completed-turn",
    ]);
    check("Think accepted a durable submission", completedThink.accepted, true);
    const completedThinkStatus = await pollOp(popup, "thinkStatus", ["completed"], (status) =>
      status.submissions.some(
        (submission) =>
          submission.submissionId === completedThink.submissionId &&
          submission.status === "completed",
      ),
    );
    check("Think completed one assistant response", completedThinkStatus.assistantMessages, 1);
    check("Think kept the complete model output", completedThinkStatus.assistantText, expectedReply);
    check("the Think model completed once", completedThinkStatus.inferenceCompletions, 1);
    check("the Think turn left no open task", completedThinkStatus.openTasks, 0);

    const toolTurn = await op(popup, "submitThink", ["tools", "Create a checkpoint", "tool-turn"]);
    const toolStatus = await pollOp(popup, "thinkStatus", ["tools"], (status) =>
      status.submissions.some(
        (submission) =>
          submission.submissionId === toolTurn.submissionId && submission.status === "completed",
      ),
    );
    check(
      "model-selected action stored its title",
      toolStatus.checkpointTitle,
      "Model-created checkpoint",
    );
    check("model-selected action created exactly one schedule", toolStatus.checkpoints.length, 1);
    check(
      "model received a successful action result",
      toolStatus.toolResults[0]?.state,
      "output-available",
    );
    check(
      "model received the persisted schedule id",
      toolStatus.toolResults[0]?.output?.scheduleId,
      toolStatus.checkpoints[0]?.id,
    );
    await worker.evaluate(async () => chrome.offscreen.closeDocument());
    await ensureHost(popup);
    const restoredTools = await op(popup, "thinkStatus", ["tools"]);
    check(
      "action title survives full host recreation",
      restoredTools.checkpointTitle,
      toolStatus.checkpointTitle,
    );
    check(
      "action schedule survives without duplication",
      JSON.stringify(restoredTools.checkpoints),
      JSON.stringify(toolStatus.checkpoints),
    );
    check(
      "successful tool result survives recreation",
      JSON.stringify(restoredTools.toolResults),
      JSON.stringify(toolStatus.toolResults),
    );

    const stoppedThink = await op(popup, "submitThink", [
      "stopped",
      "Stop this deterministic turn partway through.",
      "stopped-turn",
    ]);
    const runningThinkStatus = await pollOp(
      popup,
      "thinkStatus",
      ["stopped"],
      (status) =>
        status.emittedChunks >= 2 &&
        status.openTasks > 0 &&
        status.submissions.some(
          (submission) =>
            submission.submissionId === stoppedThink.submissionId &&
            submission.status === "running",
        ),
    );
    check("Think exposed durable work while streaming", runningThinkStatus.openTasks > 0, true);
    await op(popup, "stopThink", ["stopped"]);
    // A task can already be aborted while the stream is still unwinding.
    // Wait for Think to store the partial before checking its contents.
    const stoppedThinkStatus = await pollOp(
      popup,
      "thinkStatus",
      ["stopped"],
      (status) =>
        status.openTasks === 0 &&
        status.assistantMessages === 1 &&
        status.submissions.some(
          (submission) =>
            submission.submissionId === stoppedThink.submissionId &&
            submission.status === "aborted",
        ),
    );
    check(
      "Think Stop retained its partial assistant text",
      stoppedThinkStatus.assistantText.length > 0 &&
        stoppedThinkStatus.assistantText.length < expectedReply.length &&
        expectedReply.startsWith(stoppedThinkStatus.assistantText),
      true,
    );
    check(
      "Think Stop did not record a completed inference",
      stoppedThinkStatus.inferenceCompletions,
      0,
    );

    const afterStopThink = await op(popup, "submitThink", [
      "stopped",
      "Complete a new turn after Stop.",
      "after-stop-turn",
    ]);
    const afterStopThinkStatus = await pollOp(popup, "thinkStatus", ["stopped"], (status) =>
      status.submissions.some(
        (submission) =>
          submission.submissionId === afterStopThink.submissionId &&
          submission.status === "completed",
      ),
    );
    check("Think admitted work after Stop", afterStopThinkStatus.inferenceStarts, 2);
    check("the post-Stop turn completed once", afterStopThinkStatus.inferenceCompletions, 1);
    check("the post-Stop turn left no open task", afterStopThinkStatus.openTasks, 0);

    await op(popup, "startThink", [
      "recovery",
      "Recover this deterministic turn after host teardown.",
    ]);
    const beforeRecovery = await pollOp(
      popup,
      "thinkStatus",
      ["recovery"],
      (status) => status.emittedChunks >= 3 && status.openTasks > 0,
    );
    check("Think persisted a recoverable in-flight task", beforeRecovery.openTasks > 0, true);
    await worker.evaluate(async () => chrome.offscreen.closeDocument());
    await ensureHost(popup);
    const recoveredThinkStatus = await pollOp(
      popup,
      "thinkStatus",
      ["recovery"],
      (status) =>
        status.openTasks === 0 && status.recoveryCount === 1 && status.inferenceCompletions === 1,
    );
    check(
      "Think invoked recovery once after Worker teardown",
      recoveredThinkStatus.recoveryCount,
      1,
    );
    check(
      "Think recovery received durable partial output",
      recoveredThinkStatus.recoveryPartial.length > 0,
      true,
    );
    check("Think restarted inference exactly once", recoveredThinkStatus.inferenceStarts, 2);
    check(
      "the recovered inference completed exactly once",
      recoveredThinkStatus.inferenceCompletions,
      1,
    );
    check("recovery kept one user message", recoveredThinkStatus.userMessages, 1);
    check(
      "recovery reconciled the partial and continuation into one assistant message",
      recoveredThinkStatus.assistantMessages,
      1,
    );
    check(
      "recovery retained the exact durable prefix and complete continuation",
      recoveredThinkStatus.assistantText,
      recoveredThinkStatus.recoveryPartial + expectedReply,
    );

    const finalStatus = await op(popup, "status");
    check("the Think journeys left the container healthy", finalStatus.broken, null);
    check("the Think journeys left the alarm scheduler healthy", finalStatus.alarmTaskFailure, null);

    const offscreenContexts = await worker.evaluate(
      async () =>
        (await chrome.runtime.getContexts({ contextTypes: ["OFFSCREEN_DOCUMENT"] })).length,
    );
    check("the service worker created one offscreen document", offscreenContexts, 1);

    // ---------------------------------------------------------------------
    // 8. Chrome stops the service worker in the middle of an alarm delivery.
    //    The coordinator armed a watchdog before handing the wake over. Until
    //    the delivery is acknowledged the test only reads extension storage
    //    from the popup, which wakes nothing, so only the watchdog alarm can
    //    restart the coordinator's `fire()`, the one path that clears it.

    // The last Think status can resolve before its wake is acknowledged.
    // Let that delivery finish before stopping the worker on the counter's.
    await pollEvaluate(
      popup,
      wakeJournal,
      (journal) => journal?.delivery === null,
      BOOT_TIMEOUT_MS,
      WAKE_JOURNAL,
    );
    const beforeHeld = await op(popup, "snapshot");
    await worker.evaluate(() => {
      globalThis.__stoppedServiceWorker = true;
    });
    const heldFor = await op(popup, "armWake", [2000, HELD_DELIVERY_MS]);
    // The SDK stores whole seconds. Match the counter wake itself and its
    // generation before stopping the coordinator.
    const heldAt = Math.floor(heldFor / 1000) * 1000;
    const delivering = await pollEvaluate(
      popup,
      wakeJournal,
      (journal) =>
        journal?.delivery != null &&
        journal.projection.when === heldAt &&
        journal.delivery.generation === journal.projection.generation,
      ALARM_TIMEOUT_MS,
      WAKE_JOURNAL,
    );
    const watchdog = await popup.evaluate(
      async () => (await chrome.alarms.get("do-runtime-wake"))?.scheduledTime ?? null,
    );
    check(
      "the coordinator armed its watchdog before delivering",
      watchdog,
      delivering.delivery.wake,
    );
    await stopServiceWorker(context, extensionId);
    check(
      "the service worker stopped while the delivery was held",
      Date.now() < heldAt + HELD_DELIVERY_MS,
      true,
    );
    try {
      await pollEvaluate(
        popup,
        wakeJournal,
        (journal) =>
          journal?.delivery === null &&
          (journal.projection.when === null || journal.projection.when > heldAt),
        BOOT_TIMEOUT_MS,
        WAKE_JOURNAL,
      );
      pass("the watchdog completed the held delivery's acknowledgement");
    } catch (error) {
      fail("the watchdog completed the held delivery's acknowledgement", error.message);
    }
    check(
      "a restarted service worker acknowledged it",
      await worker.evaluate(() => globalThis.__stoppedServiceWorker === undefined),
      true,
    );
    const afterHeld = await op(popup, "snapshot");
    check("the held alarm ran exactly once", afterHeld.value - beforeHeld.value, 1);
    check(
      "the held alarm recorded one event",
      afterHeld.events.filter((event) => event.kind === "sdk-schedule" && event.at >= heldFor)
        .length,
      1,
    );

    // A refused journal write breaks the root. A replacement must still
    // be able to open the files of the children that were live at the time.
    const children = await op(popup, "subAgents");
    const refusal = "refused wake journal write";
    await interruptWake(worker, refusal);
    try {
      await op(popup, "armWake", [5000]);
      fail("the failed wake write reached the caller");
    } catch (error) {
      check("the failed wake write reached the caller", String(error).includes(refusal), true);
    }
    check("the failed wake broke the actor", (await op(popup, "status")).placed, false);
    const reopened = await op(popup, "subAgents");
    check(
      "the replacement root reopened the same children",
      JSON.stringify(reopened),
      JSON.stringify(children.map((child) => ({ ...child, value: child.value + 1 }))),
    );
  } catch (error) {
    fail("the run threw", error?.stack ?? String(error));
  } finally {
    await context.close();
  }

  console.log(failures === 0 ? "\nALL PASS" : `\n${failures} FAILED`);
  process.exit(failures === 0 ? 0 : 1);
}

await main();
