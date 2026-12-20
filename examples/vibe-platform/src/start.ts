// The gallery can open without loading the editor, WASM or any authored code.
async function start() {
  const project = new URL(location.href).searchParams.get("project");
  if (project === null) {
    const params = new URLSearchParams(location.search);
    if (params.has("flash") || params.get("blueprint") === "flash" ||
      (import.meta.env.VITE_BLIP === "1" && !["apps", "blueprint", "bay", "arcade"].some((key) => params.has(key)))) {
      await import("../flash/main");
    } else if (params.has("bay") || params.get("blueprint") === "bay" ||
      (import.meta.env.VITE_BAY === "1" && !params.has("apps") && !params.has("blueprint") && !params.has("arcade"))) {
      await import("../bay/main");
    } else if (params.has("arcade") || params.get("blueprint") === "arcade" ||
        (import.meta.env.VITE_ARCADE === "1" && !params.has("blueprint") && !params.has("apps"))) {
      await import("../arcade/main");
    } else await import("./home");
    return;
  }
  // A copied project URL in a different browser has no local database.
  // Ask for fresh answers before opening an empty SQLite pool there.
  const { templateFor, isTemplate } = await import("./templates");
  const kind = templateFor(project);
  if (isTemplate(kind) && !sessionStorage.getItem("fern:setup:" + project)) {
    const { projects } = await import("./projects");
    if (!(await projects()).includes(project)) {
      location.replace("/?blueprint=" + kind);
      return;
    }
  }
  const { default: studio } = await import("./studio.html?raw");
  document.body.innerHTML = studio;
  document.body.dataset.view = "preview";
  // A project releases its exclusive storage lock on pagehide.
  window.addEventListener("pageshow", (event) => {
    if (event.persisted) location.reload();
  });
  await import("./main");
}

start()
  .catch((error) => {
    console.error(error);
    const back = document.createElement("a");
    back.href = "/";
    back.textContent = "Return to Fern";
    document.body.replaceChildren(
      "Couldn’t load this app. Check your connection and browser storage. ",
      back,
    );
  })
  .finally(() => {
    document.body.hidden = false;
  });
