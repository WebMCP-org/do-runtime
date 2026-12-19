import { PROJECT_NAME, WORKSPACE_POOL } from "./wire";
import { templates, templateFor } from "./templates";

export function titleFor(id: string) {
  const title = localStorage.getItem("fern:title:" + id);
  if (title) return title;
  const kind = templateFor(id);
  if (kind === "idea") return "New app";
  if (kind === "fern") return id === "fern" ? "Fern" : id;
  return templates[kind].title;
}

export function rename(id: string, title: string) {
  localStorage.setItem("fern:title:" + id, title);
}

// The directory holding each SQLite pool is the authoritative index. Do not
// open an app or execute its code just to show it in the gallery.
export async function projects() {
  const directory = await navigator.storage.getDirectory();
  const prefix = "." + WORKSPACE_POOL;
  const names: string[] = [];
  for await (const [key, handle] of directory.entries()) {
    if (handle.kind !== "directory") continue;
    if (key === prefix) names.push("fern");
    else if (key.startsWith(prefix + "-")) {
      const name = key.slice(prefix.length + 1);
      if (PROJECT_NAME.test(name)) names.push(name);
    }
  }
  return names;
}

export function configureProject() {
  const id = new URL(location.href).searchParams.get("project");
  if (!id || !PROJECT_NAME.test(id)) return null;
  const button = document.querySelector<HTMLButtonElement>("#project")!;
  const dialog = document.querySelector<HTMLDialogElement>("#projects")!;
  const input = dialog.querySelector("input")!;
  function showTitle(title: string) {
    button.querySelector("span")!.textContent = title;
    document.title = title + " · Fern";
  }
  showTitle(titleFor(id));
  button.onclick = () => {
    input.value = titleFor(id);
    dialog.showModal();
    input.select();
  };
  document.querySelector<HTMLFormElement>("#rename")!.onsubmit = (event) => {
    event.preventDefault();
    const name = input.value.trim();
    if (!name) return input.focus();
    try {
      rename(id, name);
    } catch {
      input.setCustomValidity("Unable to save the name. Check your browser storage.");
      input.reportValidity();
      input.oninput = () => input.setCustomValidity("");
      return;
    }
    showTitle(name);
    dialog.close();
  };
  return id;
}
