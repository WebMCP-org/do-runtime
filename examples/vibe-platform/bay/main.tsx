import "@fontsource-variable/dm-sans/index.css";
import "./art.css";
import "../starter/bay/src/style.css";
import { createRoot } from "react-dom/client";
import { App } from "../starter/bay/src/App";
import type { Settings } from "../starter/bay/src/rules";
import { rename } from "../src/projects";

function remix(config: Settings) {
  const id = "bay-" + crypto.randomUUID().replaceAll("-", "").slice(0, 12);
  try {
    sessionStorage.setItem("fern:setup:" + id, JSON.stringify(config));
    rename(id, config.title);
    location.assign("/?project=" + id);
  } catch {
    alert("Allow browser storage to save a copy.");
  }
}
document.title = "Lantern Bay · Fern";
const root = document.createElement("div");
document.body.replaceChildren(root);
createRoot(root).render(<App home="/?bay" remix={remix} />);
