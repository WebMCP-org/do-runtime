import type { Snapshot } from "../publish/worker";

export async function reviewDeployment(name: string, snapshot: () => Promise<Snapshot>) {
  const dialog = document.querySelector<HTMLDialogElement>("#deployment")!;
  const status = dialog.querySelector("#deployStatus")!;
  const form = dialog.querySelector<HTMLFormElement>("#authorize")!;
  const key = "studio:deploy";
  form.hidden = true;
  status.textContent = "Preparing a snapshot…";
  dialog.showModal();
  try {
    const response = await fetch("/publish/config");
    if (!response.ok || !response.headers.get("content-type")?.includes("application/json")) {
      status.textContent =
        "Cloudflare authorization is unavailable on this host. Choose Export, unzip the project and run pnpm install, then pnpm run deploy.";
      return;
    }
    const { subdomain } = await response.json();
    const project = JSON.stringify(await snapshot());
    if (project.length > 2_000_000)
      throw new Error("Build too large for this publisher. Use Export instead.");
    const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(project));
    if (!dialog.open) return;
    form.querySelector("input")!.value = btoa(String.fromCharCode(...new Uint8Array(hash)))
      .replaceAll("+", "-")
      .replaceAll("/", "_")
      .replaceAll("=", "");
    sessionStorage.setItem(key, project);
    sessionStorage.setItem("studio:return", name);
    dialog.onclose = () => sessionStorage.removeItem(key);
    status.textContent = `This private client requests Workers Admin access to create a new Worker under *.${subdomain}.workers.dev. Only members of the configured account can authorize. Review your saved code before continuing. Studio requests token revocation after each attempt.`;
    form.hidden = false;
  } catch (error) {
    status.textContent = String(error);
  }
}
