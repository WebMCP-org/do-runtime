import { readCourse, validCourse, type Course } from "../starter/arcade/src/course";

// A fragment can describe a course, never a script or a Studio project.
export function linkFor(course: Course, shared: boolean) {
  const room = shared ? crypto.randomUUID().replaceAll("-", "") : "solo";
  return location.origin + "/?arcade#" + room + "." + encodeURIComponent(JSON.stringify(course));
}

export function fromLink(hash: string) {
  const match = /^#(solo|[a-f0-9]{32})\.(.{1,6000})$/.exec(hash);
  if (!match) return;
  try {
    const course = JSON.parse(decodeURIComponent(match[2]!));
    if (validCourse(course))
      return { course, endpoint: match[1] === "solo" ? undefined : "/api/cup/" + match[1] };
  } catch {
    /* truncated link */
  }
}

export function savedCourse(source = "") {
  const data = /^\s*export\s+const\s+config\s*=\s*(\{[^]*\})\s*;?\s*$/.exec(source)?.[1];
  if (data) {
    try {
      return readCourse(JSON.parse(data));
    } catch {
      /* Custom TypeScript can still be exported as a project. */
    }
  }
}
