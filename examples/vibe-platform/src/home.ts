import "@fontsource-variable/dm-sans/index.css";
import "./home.css";
import {
  Bookmark,
  CircleQuestionMark,
  CodeXml,
  Layers,
  LayoutGrid,
  Plus,
  createElement,
  createIcons,
} from "lucide";
import { projects, rename, titleFor } from "./projects";
import { isTemplate, templates, templateFor, type Template } from "./templates";
import { setupBlueprint } from "./setup";

const byId = (id: string) => document.getElementById(id)!;
const dialog = (id: string) => document.querySelector<HTMLDialogElement>("#" + id)!;
const problem = byId("problem");
const titles = new Set<string>();
const kinds = Object.keys(templates).filter(isTemplate).filter(kind => kind !== "arcade" && kind !== "bay");

function storageError() {
  document.querySelector<HTMLDialogElement>("dialog[open]")?.close();
  problem.textContent = "Fern needs browser storage. Try a regular Chrome window with site data enabled.";
  problem.hidden = false;
}

function create(kind: Template | "idea", label: string, data: string) {
  if (!problem.hidden) return storageError();
  const id = kind + "-" + crypto.randomUUID().replaceAll("-", "").slice(0, 12);
  let title = label;
  for (let n = 2; titles.has(title); n++) title = label + " " + n;
  try {
    sessionStorage.setItem((kind === "idea" ? "fern:request:" : "fern:setup:") + id, data);
    rename(id, title);
    location.assign("/?project=" + id);
  } catch {
    storageError();
  }
}

const setup = setupBlueprint(create);

function card(kind: string, label: string, description: string, id?: string) {
  const tile = document.createElement("article");
  const open = id ? document.createElement("a") : document.createElement("button");
  const title = document.createElement("strong");
  title.textContent = label;
  const detail = document.createElement("span");
  detail.textContent = description;
  const cover = document.createElement("div");
  cover.className = "cover";
  tile.dataset.kind = kind;
  open.append(cover, title, detail);
  tile.append(open);
  if (open instanceof HTMLAnchorElement) open.href = "/?project=" + id;
  else if (kind === "flash") open.onclick = () => location.assign("/?flash");
  else if (isTemplate(kind)) open.onclick = () => setup(kind);
  return tile;
}

function bookmark(kind: Template) {
  const button = document.createElement("button");
  button.className = "pin";
  button.ariaLabel = "Save " + templates[kind].title;
  button.ariaPressed = String(localStorage.getItem("fern:pin:" + kind) === "1");
  button.append(createElement(Bookmark));
  button.onclick = () => {
    try {
      const key = "fern:pin:" + kind;
      if (button.ariaPressed === "true") localStorage.removeItem(key);
      else localStorage.setItem(key, "1");
      refresh();
      document
        .querySelector<HTMLButtonElement>(`section:not([hidden]) [data-kind="${kind}"] .pin`)
        ?.focus();
    } catch {
      storageError();
    }
  };
  return button;
}

function tile(kind: Template) {
  const { title, description } = templates[kind];
  const element = card(kind, title, description);
  element.append(bookmark(kind));
  return element;
}

function refresh() {
  byId("examples").replaceChildren(...kinds.filter((kind) => kind !== "restaurant").map(tile));
  document.querySelector(".hero .pin")?.remove();
  document.querySelector(".hero")!.append(bookmark("restaurant"));
  byId("pinned").replaceChildren(
    ...kinds.filter((kind) => localStorage.getItem("fern:pin:" + kind) === "1").map(tile),
  );
}

function showLibrary() {
  const view = location.hash === "#apps" ? "apps" : location.hash === "#saved" ? "saved" : "blueprints";
  document.querySelector("h1")!.textContent =
    view === "apps" ? "Your apps" : view === "saved" ? "Saved blueprints" : "What do you want to make?";
  for (const section of document.querySelectorAll<HTMLElement>("section"))
    section.hidden = section.dataset.view !== view;
  for (const link of document.querySelectorAll<HTMLAnchorElement>("nav a"))
    link.ariaCurrent = link.hash === "#" + view ? "page" : null;
  window.scrollTo(0, 0);
}

async function load() {
  try {
    refresh();
    const apps = (await projects()).sort();
    titles.clear();
    byId("gallery").replaceChildren(
      ...apps.map((id) => {
        const title = titleFor(id);
        titles.add(title);
        const kind = templateFor(id);
        const name = isTemplate(kind) ? templates[kind].title : "";
        return card(kind, title, name && name !== title ? name : "Open app", id);
      }),
    );
    problem.hidden = true;
  } catch {
    storageError();
  }
}

createIcons({ icons: { Bookmark, CircleQuestionMark, CodeXml, Layers, LayoutGrid, Plus } });
byId("schedule").onclick = () => setup("restaurant");
byId("scratch").onclick = () => dialog("blank").showModal();
byId("help").onclick = () => dialog("about").showModal();
document.querySelector<HTMLFormElement>("#idea")!.onsubmit = (event) => {
  event.preventDefault();
  const prompt = document.querySelector<HTMLTextAreaElement>("#prompt")!;
  if (!prompt.value.trim()) return prompt.focus();
  create("idea", "New app", prompt.value.trim());
};
window.addEventListener("hashchange", showLibrary);
window.addEventListener("pageshow", (event) => {
  if (event.persisted) {
    document.querySelector<HTMLDialogElement>("dialog[open]")?.close();
    void load();
  }
});
showLibrary();
void load();
const shared = new URL(location.href).searchParams.get("blueprint");
if (shared && isTemplate(shared)) {
  history.replaceState(null, "", "/");
  setup(shared);
}
