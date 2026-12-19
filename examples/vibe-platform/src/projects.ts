import { PROJECT_NAME, WORKSPACE_POOL } from "./wire";

export function chooseProject() {
  const project = new URL(location.href).searchParams.get("project") || "fern";
  const dialog = document.querySelector<HTMLDialogElement>("#projects")!;
  const button = document.querySelector<HTMLButtonElement>("#project")!;
  const field = dialog.querySelector("input")!;
  field.pattern = PROJECT_NAME.source;
  button.onclick = async () => {
    dialog.showModal();
    const list = dialog.querySelector("nav")!;
    list.replaceChildren();
    // SQLite already has an OPFS directory per project. Avoid a second index
    // that could get out of sync after another tab adds a workspace.
    const directory = await navigator.storage.getDirectory();
    const prefix = "." + WORKSPACE_POOL + "-";
    const names = ["fern"];
    for await (const key of directory.keys()) {
      const name = key.slice(prefix.length);
      if (key.startsWith(prefix) && PROJECT_NAME.test(name)) names.push(name);
    }
    for (const name of names.sort()) {
      const link = document.createElement("a");
      link.href = name === "fern" ? "/" : "?project=" + name;
      link.textContent = name === "fern" ? "Fern" : name;
      if (name === project) link.ariaCurrent = "page";
      list.append(link);
    }
  };
  if (!PROJECT_NAME.test(project)) return null;
  const name = project === "fern" ? "Fern" : project;
  button.querySelector("span")!.textContent = name;
  document.title = "DO Studio · " + name;
  return project;
}
