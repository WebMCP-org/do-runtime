import { config } from "../server/config";

const escape = (text: string) => text.replace(/[\\;,]/g, "\\$&").replace(/\r\n?|\n/g, "\\n");
// Fold UTF-8 lines at character boundaries, leaving space for the continuation.
function fold(line: string) {
  const encoder = new TextEncoder();
  let size = 0,
    result = "";
  for (const char of line) {
    const bytes = encoder.encode(char).length;
    if (size + bytes > 75) {
      result += "\r\n ";
      size = 1;
    }
    result += char;
    size += bytes;
  }
  return result;
}

export function calendar(dates: Date[], roles: string[], shifts: string[][]) {
  const stamp = new Date().toISOString().replace(/[-:]/g, "").split(".")[0] + "Z";
  const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Fern//Service schedule//EN"];
  dates.forEach((day, i) => {
    const date = day.toISOString().slice(0, 10).replaceAll("-", "");
    roles.forEach((role, j) =>
      lines.push(
        "BEGIN:VEVENT",
        `UID:${config.id}-${date}-${j}@fern.invalid`,
        "DTSTAMP:" + stamp,
        `DTSTART:${date}T${config.start.replace(":", "")}00`,
        `DTEND:${date}T${config.end.replace(":", "")}00`,
        "SUMMARY:" + escape(`${shifts[i]?.[j] ?? "Open"} · ${role} · ${config.title}`),
        "END:VEVENT",
      ),
    );
  });
  const text = [...lines, "END:VCALENDAR", ""].map(fold).join("\r\n");
  if (location.protocol === "about:") {
    // The sandbox cannot start a download. Fern asks the user first.
    parent.postMessage({ calendar: text }, "*");
    return;
  }
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([text], { type: "text/calendar" }));
  link.download = "schedule.ics";
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}
