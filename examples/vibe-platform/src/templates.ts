// Metadata only. Opening the gallery never imports or runs an app.
export const templates = {
  flash: { title: "Blip!", description: "Tap on green. Beat the buzzer." },
  restaurant: {
    title: "Restaurant schedule",
    description: "Plan shifts and collect sign-off.",
  },
  market: {
    title: "Saturday market",
    description: "Let volunteers claim a shift.",
    action: "Claim a spot",
    placeholder: "Your first name",
    slots: ["8–10 am", "10 am–noon", "Noon–2 pm"],
    capacity: 2,
    sample: ["Nora", "Jin", "Leo"],
  },
  doubles: {
    title: "Friday doubles",
    description: "Fill a court and manage a waitlist.",
    action: "Join",
    placeholder: "Player name",
    slots: [],
    capacity: 4,
    sample: ["Lena", "Noah", "Ana"],
  },
  brief: {
    title: "Thursday replies",
    description: "Keep track of who needs a reply.",
    action: "Add",
    placeholder: "Who needs a reply?",
    slots: [],
    capacity: 0,
    sample: ["Mira · Pick a time for lunch", "Eli · Send the photos", "Sam · Confirm Friday"],
  },
  bay: { title: "Lantern Bay", description: "Sail and trade with friends." },
  arcade: { title: "Arcade", description: "Design a 3D race." },
  game: {
    title: "High ground",
    description: "Race a friend to the top in 3D.",
  },
};

export type Template = keyof typeof templates;
export function isTemplate(name: string): name is Template {
  return Object.hasOwn(templates, name);
}

export function templateFor(name: string): Template | "idea" | "fern" {
  const [kind, token, extra] = name.split("-");
  if (
    kind &&
    token &&
    /^[a-f0-9]{12}$/.test(token) &&
    extra === undefined &&
    (kind === "idea" || isTemplate(kind))
  )
    return kind;
  return "fern";
}
