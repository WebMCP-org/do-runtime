// No generated source runs in Node, Studio or an account. Supply a directory of
// raw answers from run.mjs. Each submission gets a disposable offline browser context.
import { readFileSync, writeFileSync, existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright";
import { three } from "./engine.mjs";
import { createHash } from "node:crypto";

const [directory, model, start = "1", count = "20"] = process.argv.slice(2);
if (
  !directory ||
  !/^[a-z0-9][a-z0-9.-]*$/.test(model ?? "") ||
  !Number.isInteger(+start) ||
  +start < 1 ||
  !Number.isInteger(+count) ||
  +count < 1 ||
  +count + +start > 21
)
  throw Error("Usage: node games/probe.mjs DIR MODEL [START] [COUNT]");
const folder = join(directory, model);
const out = join(directory, "probes", model);
mkdirSync(out, { recursive: true });
const host = readFileSync(new URL("probe.worker.js", import.meta.url), "utf8");
const browser = await chromium.launch({ chromiumSandbox: true });
try {
  for (let n = +start; n < +start + +count; n++) {
    for (const stage of ["first", "edit"]) {
      if (existsSync(join(directory, "STOP"))) throw Error("STOP");
      const id = n + "-" + stage;
      const file = join(folder, id + ".json");
      if (!existsSync(file)) continue;
      const { text } = JSON.parse(readFileSync(file, "utf8"));
      const hash = createHash("sha256")
        .update(three + host + text)
        .digest("hex");
      const reportFile = join(out, id + ".json");
      if (existsSync(reportFile) && JSON.parse(readFileSync(reportFile)).hash === hash) continue;
      const report = { hash };
      for (const [device, width, height] of [
        ["desktop", 720, 450],
        ["phone", 320, 692],
      ]) {
        const context = await browser.newContext({
          offline: true,
          serviceWorkers: "block",
          acceptDownloads: false,
        });
        try {
          await context.route("**/*", (route) => route.abort());
          const page = await context.newPage();
          await page.setContent(
            `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; worker-src blob:; connect-src 'none'">`,
          );
          const { shot, ...result } = await page.evaluate(
            async (source) => {
              const url = URL.createObjectURL(new Blob([source], { type: "application/javascript" }));
              const worker = new Worker(url);
              try {
                return await new Promise((resolve) => {
                  const timer = setTimeout(() => resolve({ error: "timeout" }), 12000);
                  worker.onerror = (e) => {
                    clearTimeout(timer);
                    resolve({ error: e.message });
                  };
                  worker.onmessage = (e) => {
                    clearTimeout(timer);
                    resolve(e.data);
                  };
                });
              } finally {
                worker.terminate();
                URL.revokeObjectURL(url);
              }
            },
            three +
              "\n;(()=>{\n" +
              text +
              "\n;(" +
              host +
              ")(THREE,make," +
              width +
              "," +
              height +
              ");})();",
          );
          if (
            typeof shot === "string" &&
            shot.length < 1500000 &&
            shot.startsWith("data:image/jpeg;base64,")
          ) {
            writeFileSync(join(out, id + "-" + device + ".jpg"), Buffer.from(shot.split(",")[1], "base64"));
          }
          report[device] = result;
        } catch (error) {
          report[device] = { error: error.message.slice(0, 300) };
        } finally {
          await context.close();
        }
      }
      writeFileSync(reportFile, JSON.stringify(report));
      console.log(
        model,
        id,
        report.desktop.error ?? report.desktop.changed,
        report.phone.error ?? report.phone.changed,
      );
      if (report.desktop.error?.includes("WebGL context")) throw Error("WebGL unavailable");
    }
  }
} finally {
  await browser.close();
}
