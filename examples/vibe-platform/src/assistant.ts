import { setupRelay } from "./WebMCP";

export function setupAssistant(project: string) {
  const dialog = document.querySelector<HTMLDialogElement>("#agents")!;
  const open = document.querySelector<HTMLButtonElement>("#connect")!;
  const request = document.querySelector<HTMLTextAreaElement>("#request")!;
  const copy = document.querySelector<HTMLButtonElement>("#copyRequest")!;
  const status = document.querySelector<HTMLElement>("#handoff")!;
  const key = "fern:request:" + project;
  request.value = sessionStorage.getItem(key) ?? "";
  const review = () => {
    copy.disabled = !request.value.trim();
    status.textContent = "";
  };
  review();
  request.oninput = review;
  open.disabled = false;
  open.onclick = () => {
    dialog.showModal();
    request.focus();
  };
  copy.onclick = async () => {
    const prompt = `Use the bash site tool in this Fern tab. Read AGENTS.md, implement the request here and verify the result. Keep it local.\n\n${request.value.trim()}`;
    try {
      await navigator.clipboard.writeText(prompt);
      status.textContent = "Copied. Paste into your assistant’s chat with this tab open.";
      sessionStorage.removeItem(key);
    } catch {
      request.focus();
      request.select();
      status.textContent =
        "Copy the selected request manually. Ask your assistant to read AGENTS.md using this tab’s bash tool.";
    }
  };
  setupRelay();
  if (request.value) open.click();
}
