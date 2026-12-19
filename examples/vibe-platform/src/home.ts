import "./home.css";
import { projects, rename, titleFor } from "./projects";
import { templates, templateFor } from "./templates";

const error = document.querySelector<HTMLElement>("#problem")!;
const prompt = document.querySelector<HTMLTextAreaElement>("#prompt")!;
const saved = document.querySelector<HTMLElement>("#yours")!;
const gallery = document.querySelector<HTMLElement>("#gallery")!;
const examples = document.querySelector<HTMLElement>("#examples")!;
const titles = new Set<string>();

function card(kind: string, label: string, description: string, id?: string) {
  const card = id ? document.createElement("a") : document.createElement("button");
  const cover = document.createElement("img");
  cover.src = kind === "fern" ? "/canopy.svg" : `/covers/${kind}.svg`;
  cover.alt = "";
  const title = document.createElement("strong");
  title.textContent = label;
  const detail = document.createElement("span");
  detail.textContent = description;
  card.dataset.kind = kind;
  card.className = "card";
  card.append(cover, title, detail);
  if (card instanceof HTMLAnchorElement) card.href = "/?project=" + id;
  else card.onclick = () => create(kind, label);
  return card;
}

function storageError() {
  error.textContent = "Fern needs browser storage. Try a regular Chrome window with site data enabled.";
  error.hidden = false;
}

function create(kind: string, label: string, request?: string) {
  if (!error.hidden) return;
  const id = kind + "-" + crypto.randomUUID().replaceAll("-", "").slice(0, 12);
  let title = label;
  for (let n = 2; titles.has(title); n++) title = label + " " + n;
  try {
    rename(id, title);
    if (request) sessionStorage.setItem("fern:request:" + id, request);
    location.assign("/?project=" + id);
  } catch {
    storageError();
  }
}

async function refresh() {
  try {
    const apps = (await projects()).sort();
    titles.clear();
    gallery.replaceChildren(
      ...apps.map((id) => {
        const title = titleFor(id);
        titles.add(title);
        return card(templateFor(id), title, "Open app", id);
      }),
    );
    saved.hidden = !apps.length;
    error.hidden = true;
  } catch {
    storageError();
  }
}

for (const [kind, { title, description }] of Object.entries(templates)) {
  examples.append(card(kind, title, description));
}
document.querySelector<HTMLFormElement>("#idea")!.onsubmit = (event) => {
  event.preventDefault();
  if (!prompt.value.trim()) return prompt.focus();
  create("idea", "New app", prompt.value.trim());
};
document.querySelector<HTMLButtonElement>("#help")!.onclick = () =>
  document.querySelector("dialog")!.showModal();
window.addEventListener("pageshow", (event) => {
  if (event.persisted) void refresh();
});
void refresh();
