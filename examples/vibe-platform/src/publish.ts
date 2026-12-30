import { stage, type Snapshot } from "../publish/snapshot";

const key = "studio:deploy";

// An abandoned authorization can close the tab without a callback. Discard
// those leftover snapshots on the next deployment, well past the 10 min cookie.
async function store(form: FormData) {
  const cache = await caches.open(key);
  const now = Date.now();
  for (const entry of await cache.keys()) {
    if (Number(entry.url.split("/").at(-1)) < now) await cache.delete(entry);
  }
  const expires = now + 60 * 60 * 1000;
  const path = `/publish/pending/${crypto.randomUUID()}/${expires}`;
  await cache.put(path, new Response(form));
  return { cache, path };
}

export async function reviewDeployment(name: string, useR2: boolean, snapshot: () => Promise<Snapshot>) {
  const dialog = document.querySelector<HTMLDialogElement>("#deployment")!;
  const status = dialog.querySelector("#deployStatus")!;
  const form = dialog.querySelector<HTMLFormElement>("#authorize")!;
  form.hidden = true;
  status.textContent = "Preparing a snapshot…";
  dialog.showModal();
  if (useR2) {
    status.textContent =
      "This app needs an R2 bucket. Choose Export and follow the README to deploy with Wrangler. Bucket data stays in this browser.";
    return;
  }
  try {
    const response = await fetch("/publish/config");
    if (!response.ok || !response.headers.get("content-type")?.includes("application/json")) {
      status.textContent =
        "Cloudflare authorization is unavailable on this host. Choose Export, unzip the project and run pnpm install, then pnpm run deploy.";
      return;
    }
    const { subdomain } = await response.json();
    const build = await snapshot();
    const { digest, form: project } = await stage(build);
    if (!dialog.open) return;
    const { cache, path } = await store(project);
    if (!dialog.open) return void cache.delete(path);
    dialog.onclose = () => {
      if (sessionStorage.getItem(key) === path) sessionStorage.removeItem(key);
      void cache.delete(path);
    };
    sessionStorage.setItem(key, path);
    sessionStorage.setItem("studio:return", name);
    form.querySelector("input")!.value = digest;
    const count = build.assets.length;
    const notice = count ? `This makes ${count} asset${count === 1 ? "" : "s"} in /assets public. ` : "";
    status.textContent =
      notice +
      `Review your saved code before continuing. This private client requests Workers Admin access to create a new Worker under *.${subdomain}.workers.dev. Only account members can authorize. Studio requests token revocation after each attempt.`;
    form.hidden = false;
  } catch (error) {
    status.textContent = String(error);
  }
}
