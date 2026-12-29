import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import test, { after } from "node:test";
import { WebSocket } from "ws";
import { openTunnel, pairProtocol, parsePairCode } from "../src/pair.ts";
import { connect, openSession, sessions } from "../src/relay.ts";

const origin = "https://artifacts.example";
const home = await mkdtemp(join(tmpdir(), "artifact-test-"));
process.env.ARTIFACT_HOME = home;
after(() => rm(home, { recursive: true, force: true }));

async function foreground(t) {
  const cli = spawn(
    process.execPath,
    [
      "--experimental-strip-types",
      "--input-type=module",
      "-e",
      `import { connect } from "./src/relay.ts"; await connect("${origin}");`,
    ],
    { cwd: new URL("../", import.meta.url), stdio: ["ignore", "pipe", "inherit"] },
  );
  const done = once(cli, "exit");
  t.after(async () => {
    if (cli.exitCode === null && !cli.signalCode) cli.kill();
    await done;
  });
  for await (const line of createInterface({ input: cli.stdout })) {
    const { port, secret } = parsePairCode(line);
    const open = (path = "/pair", site = origin, key = secret) =>
      new WebSocket(`ws://127.0.0.1:${port}${path}`, pairProtocol(key), { origin: site });
    return { open, done, cli };
  }
  assert.fail("No pairing code");
}

test("pair codes identify only a loopback port and a 128-bit token", () => {
  const secret = "xn8-A6i_Ok4C5uAzZnZB0w";
  assert.deepEqual(parsePairCode(` 51731.${secret}\n`), { port: 51731, secret });
  for (const input of [`host:51731.${secret}`, `0.${secret}`, `65536.${secret}`, "51731.short"]) {
    assert.throws(() => parsePairCode(input), /pairing code/i);
  }
});

test("connect requires an origin without a path or credentials", async () => {
  for (const value of [
    "localhost",
    origin + "/app",
    "https://user@artifacts.example",
    "file:///",
  ]) {
    await assert.rejects(connect(value), /HTTP\(S\) origin/);
  }
});

test("the open control socket owns the session lifetime", { timeout: 6_000 }, async (t) => {
  const { open, done } = await foreground(t);
  assert.deepEqual(await sessions(), []);
  const denied = (socket) => assert.rejects(once(socket, "open"), /403/);
  await denied(open("/pair", "https://other.example"));
  await denied(open("/pair", origin, "wrong-code"));
  const control = open();
  await once(control, "open");
  await denied(open());
  const live = await sessions();
  assert.equal(live.length, 1);
  const [{ id }] = live;
  assert.deepEqual(live, [{ origin, id }]);
  const descriptor = join(home, "sessions", id + ".json");
  if (process.platform !== "win32") assert.equal((await stat(descriptor)).mode & 0o777, 0o600);
  control.close();
  assert.equal((await done)[0], 0);
  await assert.rejects(stat(descriptor), { code: "ENOENT" });
  assert.deepEqual(await sessions(), []);
});

test(
  "one RPC tunnel per command, revoked together by the browser",
  { timeout: 6_000 },
  async (t) => {
    const { open } = await foreground(t);
    const control = open();
    await once(control, "open");
    const [session] = await sessions();
    async function command(sessionId) {
      const hello = once(control, "message");
      const client = openSession(sessionId);
      const { id } = openTunnel.parse(JSON.parse((await hello)[0]));
      const tab = open("/tunnel/" + id);
      await once(tab, "open");
      return { tab, socket: await client };
    }
    const a = await command();
    const b = await command(session.id);
    const request = once(a.tab, "message");
    a.socket.send("read");
    const [bytes, binary] = await request;
    assert.equal(bytes.toString(), "read");
    assert.equal(binary, false);
    const reply = once(b.socket, "message");
    b.socket.binaryType = "arraybuffer";
    b.tab.send(Uint8Array.of(0, 255));
    assert.deepEqual(new Uint8Array((await reply)[0].data), Uint8Array.of(0, 255));
    const closed = Promise.all([a.tab, a.socket, b.tab, b.socket].map((s) => once(s, "close")));
    control.close();
    await closed;
  },
);

test("never retarget a command to a surviving session", { timeout: 6_000 }, async (t) => {
  const a = await foreground(t);
  await once(a.open(), "open");
  const [{ id }] = await sessions();
  const b = await foreground(t);
  const control = b.open();
  await once(control, "open");
  await assert.rejects(openSession(), /--session/);
  a.cli.kill("SIGKILL");
  await a.done;
  assert.equal((await sessions()).length, 1);
  await assert.rejects(openSession(id), /No matching session/);
  const pending = assert.rejects(openSession(), /unavailable/);
  await once(control, "message");
  b.cli.kill("SIGINT");
  await pending;
  await b.done;
  assert.deepEqual(await sessions(), []);
});
