// The preview is an opaque origin. Send a pick to the top-level editor, where
// the user can open an annotation with a *new* click and live user activation.
export function previewPicker() {
  let picking = false;
  let marked: Element | null = null;
  const style = document.createElement("style");
  style.textContent =
    "[data-studio-pick]{outline:2px solid #167550!important;outline-offset:2px;cursor:crosshair}";
  document.head.append(style);
  const mark = (target: Element | null) => {
    marked?.removeAttribute("data-studio-pick");
    marked = target;
    marked?.setAttribute("data-studio-pick", "");
  };
  window.addEventListener("message", (event) => {
    if (event.source !== parent || typeof event.data?.inspect !== "boolean") return;
    picking = event.data.inspect;
    mark(null);
  });
  window.addEventListener("pointermove", (event) => {
    if (picking && event.target instanceof Element) mark(event.target);
  });
  window.addEventListener(
    "click",
    (event) => {
      if (!picking || !(event.target instanceof Element)) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      const element = event.target;
      mark(element.closest("button, a, [data-testid]") ?? element);
      const target = marked ?? element;
      picking = false;
      parent.postMessage(
        {
          pick: {
            element: target.getAttribute("data-testid") || target.tagName.toLowerCase(),
            file: target.closest("[data-source]")?.getAttribute("data-source") ?? "",
          },
        },
        "*",
      );
    },
    true,
  );
}

export function inspector(preview: HTMLIFrameElement) {
  const button = document.querySelector<HTMLButtonElement>("#inspect")!;
  const target = document.querySelector<HTMLElement>("#target")!;
  const comment = document.querySelector<HTMLButtonElement>("#annotate")!;
  const label = target.querySelector("span")!;
  const annotation = (
    document as Document & {
      oai?: {
        annotation?: {
          request(element: Element, options: { metadata: Record<string, string> }): { accepted: boolean };
        };
      };
    }
  ).oai?.annotation;
  comment.hidden = !annotation?.request;
  let selection: Record<string, string> | undefined;
  function toggle(active = false) {
    selection = undefined;
    button.setAttribute("aria-pressed", String(active));
    target.hidden = true;
    preview.contentWindow?.postMessage({ inspect: active }, "*");
  }
  button.onclick = () => toggle(button.getAttribute("aria-pressed") !== "true");
  document.querySelector<HTMLButtonElement>("#dismiss")!.onclick = () => toggle();
  let revision = "";
  window.addEventListener("message", (event) => {
    if (
      event.source !== preview.contentWindow ||
      event.origin !== "null" ||
      button.getAttribute("aria-pressed") !== "true"
    )
      return;
    const pick = event.data?.pick;
    if (typeof pick?.element !== "string" || typeof pick.file !== "string") return;
    const element = pick.element.slice(0, 96);
    const file = /^\/src\/[\w./-]{1,160}$/.test(pick.file) ? pick.file : "";
    button.setAttribute("aria-pressed", "false");
    selection = { file, element, revision };
    label.textContent = [file, element].filter(Boolean).join(" · ");
    target.hidden = false;
    comment.onclick = () => {
      if (!selection) return;
      const result = annotation?.request(preview, { metadata: selection });
      if (!result?.accepted) {
        label.textContent = `${element} · Ask your agent to run project inspect`;
        label.title =
          "The browser declined this comment. Try again with Site tools enabled after browser control ends.";
      }
    };
  });
  return {
    selected: () => selection,
    reset() {
      toggle();
      revision = crypto.randomUUID();
      return revision;
    },
  };
}
