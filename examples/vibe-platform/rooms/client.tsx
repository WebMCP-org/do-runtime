import { useState } from "react";
import { createRoot } from "react-dom/client";
import { App } from "../starter/game/src/App";
import "../starter/game/src/style.css";
import "./style.css";

if (!/^#[a-f0-9]{32}$/.test(location.hash))
  history.replaceState(null, "", "/#" + crypto.randomUUID().replaceAll("-", ""));
window.addEventListener("hashchange", () => location.reload());

function Table() {
  const [label, setLabel] = useState("Copy invite link");
  async function copy() {
    try {
      await navigator.clipboard.writeText(location.href);
      setLabel("Invite copied");
    } catch {
      setLabel("Copy the address from your browser");
    }
  }
  return (
    <>
      <App endpoint={"/api/game?room=" + location.hash.slice(1)} />
      <aside>
        <button onClick={copy}>{label}</button>
        <a href="/">Start another table</a>
        <p>Anyone with this link can play either side or restart the round.</p>
      </aside>
    </>
  );
}
createRoot(document.getElementById("root")!).render(<Table />);
