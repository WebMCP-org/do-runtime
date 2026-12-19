// Metadata only. Opening the gallery never imports or runs an app.
export const templates = {
  market: {
    title: "Saturday market",
    description: "Let volunteers pick a shift and see who’s still needed.",
    action: "Claim a spot",
    placeholder: "Your first name",
    slots: ["8–10 am", "10 am–noon", "Noon–2 pm"],
    capacity: 2,
    sample: ["Nora", "Jin", "Leo"],
  },
  doubles: {
    title: "Friday doubles",
    description: "Fill four spots and move the next player up if someone cancels.",
    action: "Join",
    placeholder: "Player name",
    slots: [],
    capacity: 4,
    sample: ["Lena", "Noah", "Ana"],
  },
  brief: {
    title: "Thursday replies",
    description: "Keep a shortlist of emails to answer before the weekend.",
    action: "Add",
    placeholder: "Who needs a reply?",
    slots: [],
    capacity: 0,
    sample: ["Mira · Pick a time for lunch", "Eli · Send the photos", "Sam · Confirm Friday"],
  },
};

type Template = keyof typeof templates;
function isTemplate(name: string): name is Template {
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
