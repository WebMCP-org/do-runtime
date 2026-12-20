import "./font.css";
import "../starter/flash/src/style.css";
import { createRoot } from "react-dom/client";
import { App } from "../starter/flash/src/App";
import { newRoom } from "./links";
import { roomId } from "../starter/flash/src/room";
import { rename } from "../src/projects";
import type { Settings } from "../starter/flash/src/rules";
import { practice, temporaryPractice } from "./practice";

function invite(rules?: Settings) {
  location.assign(newRoom(rules));
}

function remix(settings: Settings) {
  const project = "flash-" + crypto.randomUUID().replaceAll("-", "").slice(0, 12);
  sessionStorage.setItem("fern:setup:" + project, JSON.stringify(settings));
  rename(project, settings.title);
  location.assign("/?project=" + project);
}

document.querySelector('meta[name="theme-color"]')?.setAttribute("content", "#ffefc9");
const root = document.createElement("div");
document.body.replaceChildren(root);
// Some private windows allow localStorage but deny access to the file system.
const persistent = !!(await navigator.storage?.getDirectory?.().catch(() => null));
createRoot(root).render(
  <App
    local={roomId ? undefined : persistent ? practice() : temporaryPractice()}
    temporary={!roomId && !persistent}
    invite={import.meta.env.VITE_BLIP === "1" ? invite : undefined}
    remix={persistent && crossOriginIsolated ? remix : undefined}
  />,
);
