import { config as sample } from "../starter/restaurant/server/config";
import { templates, type Template } from "./templates";

export function setupBlueprint(create: (kind: Template, title: string, config: string) => void) {
  const dialog = document.querySelector<HTMLDialogElement>("#setup")!;
  const form = dialog.querySelector<HTMLFormElement>("#questions")!;
  const fields = [...form.querySelectorAll("fieldset")];
  const next = form.querySelector<HTMLButtonElement>("#next")!;
  const back = form.querySelector<HTMLButtonElement>("#back")!;
  const error = form.querySelector<HTMLElement>("#invalid")!;
  const input = (name: string) => form.querySelector<HTMLInputElement>(`input[name="${name}"]`)!;
  const value = (name: string) => input(name).value.trim();
  const names = (name: string) =>
    value(name)
      .split(",")
      .map((name) => name.trim())
      .filter(Boolean);
  const days = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((day, index) => {
    const label = document.createElement("label");
    const box = document.createElement("input");
    box.type = "checkbox";
    box.defaultChecked = sample.days.includes(index);
    label.append(box, day);
    form.querySelector("#days")!.append(label);
    return box;
  });

  return (kind: Template) => {
    const restaurant = kind === "restaurant";
    const game = kind === "game";
    const steps = restaurant
      ? ["Where are we working?", "When are you open?", "Who’s on the team?"]
      : [game ? "Who’s playing?" : "Make it yours"];
    form.reset();
    for (const key of ["kitchen", "service", "reviewers"] as const) input(key).value = sample[key].join(", ");
    input("start").value = sample.start;
    input("end").value = sample.end;
    dialog.dataset.kind = kind;
    input("title").value = restaurant ? sample.title : templates[kind].title;
    const today = new Date();
    const offset = (8 - today.getDay()) % 7;
    input("monday").valueAsNumber = Date.UTC(
      today.getFullYear(),
      today.getMonth(),
      today.getDate() + offset,
    );
    form.querySelector("#name-label")!.textContent = restaurant ? "Restaurant name" : "App name";
    for (const field of form.querySelectorAll<HTMLLabelElement>("[data-for]")) {
      field.hidden = field.dataset.for !== (restaurant ? "restaurant" : game ? "game" : "board");
      field.querySelector("input")!.disabled = field.hidden;
    }
    let index = 0;
    function show() {
      fields.forEach((field, i) => {
        field.hidden = i !== index;
        field.disabled = field.hidden;
      });
      error.textContent = "";
      back.hidden = index === 0;
      form.querySelector("#progress")!.textContent =
        templates[kind].title + (restaurant ? ` · ${index + 1} of 3` : "");
      form.querySelector("#step")!.textContent = steps[index]!;
      next.textContent =
        index + 1 < steps.length
          ? "Next"
          : restaurant
            ? "Build schedule"
            : game
              ? "Start game"
              : "Create app";
      next.disabled = false;
      if (!dialog.open) dialog.showModal();
      form.querySelector<HTMLElement>("#step")!.focus({ preventScroll: true });
      dialog.scrollTop = 0;
    }
    back.onclick = () => {
      index--;
      show();
    };
    form.onsubmit = (event) => {
      event.preventDefault();
      const title = value("title");
      const players = [value("coral"), value("gold")];
      const serviceDays = days.flatMap((box, i) => (box.checked ? [i] : []));
      const kitchen = names("kitchen");
      const service = names("service");
      const reviewers = names("reviewers");
      const fail = (message: string) => {
        error.textContent = message;
      };
      if (!title) return fail("Give your app a name.");
      if (game && (players.includes("") || players[0]?.toLowerCase() === players[1]?.toLowerCase()))
        return fail("Use two different player names.");
      if (index === 1) {
        if (!serviceDays.length) return fail("Pick at least one day.");
        if (value("start") >= value("end")) return fail("Choose an end time later the same day.");
      }
      if (index + 1 < steps.length) {
        index++;
        show();
        return;
      }
      if (restaurant) {
        if (!kitchen.length || !service.length) return fail("Add at least one person in each role.");
        if (new Set([...kitchen, ...service].map((name) => name.toLowerCase())).size < 2)
          return fail("Add a second person so both roles can be covered.");
        for (const list of [kitchen, service, reviewers]) {
          if (
            list.some((name) => name.length > 32) ||
            new Set(list.map((name) => name.toLowerCase())).size !== list.length
          )
            return fail("Use distinct names up to 32 characters in each list.");
        }
      }
      const config = restaurant
        ? {
            title,
            id: crypto.randomUUID(),
            monday: value("monday"),
            days: serviceDays,
            start: value("start"),
            end: value("end"),
            kitchen,
            service,
            reviewers,
          }
        : game
          ? { title, players }
          : { title, ...(input("sample").checked ? {} : { sample: [] }) };
      next.disabled = true;
      next.textContent = "Building…";
      create(kind, title, JSON.stringify(config));
    };
    show();
  };
}
