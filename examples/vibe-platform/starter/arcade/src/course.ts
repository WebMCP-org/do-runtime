// Shared by Studio, the recorder, and the authoritative room. No DOM, no generated code.
export type Course = {
  title: string;
  tip: string;
  world: "sea" | "sky" | "space";
  paint: string;
  bpm: number;
  rows: string[];
};

export function validCourse(value: unknown): value is Course {
  if (!value || typeof value !== "object") return false;
  const { title, tip, world, paint, bpm, rows } = value as Partial<Course>;
  if (
    Object.keys(value).length !== 6 ||
    typeof title !== "string" ||
    title.trim().length < 2 ||
    title.length > 26 ||
    typeof tip !== "string" ||
    tip.trim().length < 8 ||
    tip.length > 85 ||
    !world ||
    !["sea", "sky", "space"].includes(world) ||
    typeof paint !== "string" ||
    !/^#[a-f0-9]{6}$/i.test(paint) ||
    typeof bpm !== "number" ||
    !Number.isInteger(bpm) ||
    bpm < 72 ||
    bpm > 132 ||
    !Array.isArray(rows) ||
    rows.length < 12 ||
    rows.length > 40
  )
    return false;
  let lane = 2;
  for (const [index, row] of rows.entries()) {
    if (typeof row !== "string" || !/^[.*X+]{5}$/.test(row)) return false;
    const star = row.indexOf("*");
    if (
      star < 0 ||
      star !== row.lastIndexOf("*") ||
      Math.abs(star - lane) > 1 ||
      row.split("X").length - 1 > (index < 2 ? 0 : 3)
    )
      return false;
    lane = star;
  }
  return true;
}

// Accept visual spacing in the editor. Wire data and raw benchmark answers stay strict.
export function readCourse(value: unknown): Course | undefined {
  if (validCourse(value)) return value;
  if (!value || typeof value !== "object" || !("rows" in value) || !Array.isArray(value.rows)) return;
  const rows = value.rows.map((row: unknown) => (typeof row === "string" ? row.replaceAll(" ", "") : row));
  const course = { ...value, rows };
  if (validCourse(course)) return course;
}

export function replay(course: Course, path: string) {
  if (!/^[0-4]*$/.test(path) || path.length > course.rows.length) return;
  let lane = 2,
    hearts = 3,
    stars = 0,
    combo = 0,
    score = 0;
  for (let i = 0; i < path.length; i++) {
    const next = Number(path[i]);
    if (!hearts || Math.abs(next - lane) > 1) return;
    lane = next;
    const cell = course.rows[i]![lane];
    if (cell === "*") {
      stars++;
      score += 100 + Math.min(combo++, 5) * 20;
    } else {
      combo = 0;
      if (cell === "X") hearts--;
      if (cell === "+") hearts = Math.min(hearts + 1, 3);
    }
  }
  return { lane, hearts, score, combo, stars, done: !hearts || path.length === course.rows.length };
}
