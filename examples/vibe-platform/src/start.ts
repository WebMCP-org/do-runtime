// The gallery can open without loading the editor, WASM or any authored code.
async function start() {
  const project = new URL(location.href).searchParams.get("project");
  if (project === null) {
    await import("./home");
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
