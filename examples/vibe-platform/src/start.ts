// The gallery can open without loading the editor, WASM or any authored code.
async function start() {
  if (!new URL(location.href).searchParams.has("project")) {
    await import("./home");
    return;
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
