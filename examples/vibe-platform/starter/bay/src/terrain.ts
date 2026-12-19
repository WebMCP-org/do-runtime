import * as T from "three";
import { chart, lanes } from "./rules";

const { sin, cos, hypot, abs, min, max } = Math;
const clamp = (n: number) => min(1, max(0, n));
const wave = (x: number, z: number) =>
  sin(2 * x + z) * cos(z * 2.2) + 0.5 * sin(4 * z - 5 * x) + 0.26 * cos(8 * x + 7 * z);

// All heights use the same surface, so cottages, paths and trees meet the ground.
export const quay = 0.43;
export const sites = chart.map(([, x, z]) => new T.Vector3(x, quay, z));
const peaks = [
  [-2.65, -4.15, 1.49],
  [-1.8, -4.1, 1.94],
  [-1, -4.6, 1.2],
  [2.25, -3.85, 1.05],
  [3.5, -0.13, 0.88],
  [-3.94, 0.65, 0.65],
  [-2.36, 3.58, 0.81],
  [2.2, 3.44, 0.66],
] as const;
function surface(x: number, z: number) {
  const noise = wave(x, z);
  const shore = 5.6 - hypot(x * 0.81, z) + 0.26 * noise + 0.26 * sin(x * 0.9 - z);
  const port = min(...sites.map((p) => hypot(x - p.x, z - p.z)));
  const river = abs(x - 0.36 * sin(2 * z) + 0.66) - 0.27;
  const stream = abs(z - 0.28 * sin(x * 1.45) - 0.56) - 0.16;
  const inlet = min(max(river, -z - 3.35), max(stream, -x - 3.76));
  const bank = max(min(shore, inlet * 1.7), 1.18 - port);
  const peak = max(0, ...peaks.map(([px, pz, h]) => h - hypot(x - px, z - pz) * 1.12));
  const level = quay + 0.102 * noise + 0.14 * sin(x - 2 * z) + peak;
  const h = level * clamp(bank * 3.1) - 0.13 * clamp(-bank * 8);
  return h + (quay - h) * clamp((1.13 - port) * 3.3);
}

function ribbon(from: number, to: number) {
  const a = sites[from]!,
    b = sites[to]!;
  const offset = from % 2 ? 0.17 : -0.17;
  const bow = new T.Vector3(a.z - b.z, 0, b.x - a.x).normalize().multiplyScalar(offset);
  return Array.from({ length: 33 }, (_, i) => {
    const t = i / 32,
      p = a
        .clone()
        .lerp(b, t)
        .addScaledVector(bow, sin(t * Math.PI));
    p.y = max(0.21, surface(p.x, p.z)) + 0.061;
    return p;
  });
}
const tracks = lanes.map(([a, b]) => ribbon(a, b));

function terrain() {
  let seed = 710;
  function random() {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return seed / 4294967296;
  }
  const points: number[] = [],
    colors: number[] = [],
    indices: number[] = [];
  function point(x: number, h: number, z: number, color: string, brightness = 1) {
    const i = points.length / 3;
    points.push(x, h, z);
    const c = new T.Color(color).multiplyScalar(brightness);
    colors.push(c.r, c.g, c.b);
    return i;
  }
  // Jittered triangles make the cliffs catch the light in uneven facets.
  const cols = 165;
  for (let j = 0; j <= 140; j++) {
    for (let i = 0; i <= cols; i++) {
      const x = (i - cols / 2 + (random() - 0.5) * 0.6) * 0.093,
        z = (j - 70 + (random() - 0.5) * 0.6) * 0.093;
      const y = surface(x, z);
      const tint =
        y < 0.035
          ? "#fff7d0"
          : y < 0.18
            ? "#f3c474"
            : y < 0.28
              ? "#c48655"
              : y > 1.69
                ? "#fff9dc"
                : y > 1.07
                  ? "#655f5b"
                  : y > 0.82
                    ? "#899443"
                    : y > 0.32
                      ? "#92ae48"
                      : "#c69b60";
      const id = point(
        x,
        y,
        z,
        tint,
        0.9 + 0.16 * random() + 0.27 * sin(x * 2 + z) + 0.13 * cos(x - z * 3),
      );
      if (i && j) indices.push(id, id - cols - 1, id - 1, id - 1, id - cols - 1, id - cols - 2);
    }
  }
  function cone(x: number, z: number, y: number, r: number, h: number, color: string) {
    const top = point(x, y + h, z, color, 1.12);
    for (let i = 0; i < 6; i++) {
      const a = (i * Math.PI) / 3;
      const b = point(x + r * cos(a), y, z + r * sin(a), color, 0.79);
      indices.push(top, i === 5 ? top + 1 : b + 1, b);
    }
  }
  const trail = tracks.flat().filter((_, i) => i % 3 === 0);
  for (let n = 0; n < 880; n++) {
    const x = (random() - 0.5) * 14,
      z = (random() - 0.5) * 11;
    const y = surface(x, z);
    if (
      y < 0.27 ||
      y > 0.98 ||
      sites.some((p) => hypot(p.x - x, p.z - z) < 1.04) ||
      trail.some((p) => abs(p.x - x) < 0.22 && abs(p.z - z) < 0.22)
    )
      continue;
    const h = 0.23 + random() * 0.59;
    cone(x, z, y - 0.12, 0.048, h * 0.72, "#614639");
    cone(x, z, y + h * 0.12, h * 0.32, h * 0.59, "#135441");
    cone(x, z, y + h * 0.39, h * 0.27, h * 0.61, random() < 0.5 ? "#287442" : "#1d623b");
  }
  const ground = new T.BufferGeometry();
  ground.setAttribute("position", new T.Float32BufferAttribute(points, 3));
  ground.setAttribute("color", new T.Float32BufferAttribute(colors, 3));
  ground.setIndex(indices);
  return ground;
}

export function landscape() {
  const ground = terrain();
  ground.computeVertexNormals();
  const paths = tracks.map((points) => {
    const curve = new T.CatmullRomCurve3(points);
    const road = new T.TubeGeometry(curve, 40, 0.05, 5, false);
    const marks = new Float32Array(
      curve
        .getSpacedPoints(Math.round(curve.getLength() / 0.22))
        .slice(3, -3)
        .flatMap((p) => p.toArray()),
    );
    return { road, marks };
  });
  return { ground, paths };
}

// A single overhead print of the same terrain keeps the chart playable without WebGL.
export function drawChart(canvas: HTMLCanvasElement, elevation: number) {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const ground = terrain();
  const positions = ground.getAttribute("position"),
    colors = ground.getAttribute("color");
  const faces = ground.getIndex()!.array;
  const tint = new T.Color();
  ctx.reset();
  ctx.setTransform(100, 0, 0, 100, canvas.width / 2, canvas.height / 2);
  ctx.lineWidth = 0.009;
  for (let i = 0; i < faces.length; i += 3) {
    const a = faces[i]!;
    if (positions.getY(a) < 0) continue;
    ctx.beginPath();
    for (let j = i; j < i + 3; j++) {
      const v = faces[j]!;
      ctx.lineTo(positions.getX(v), positions.getZ(v) * elevation - positions.getY(v) * 0.45);
    }
    ctx.closePath();
    ctx.fillStyle = ctx.strokeStyle = tint.fromBufferAttribute(colors, a).getStyle();
    ctx.fill();
    ctx.stroke();
  }
  ctx.strokeStyle = "#964b1f";
  ctx.lineWidth = 0.07;
  ctx.setLineDash([0.13, 0.075]);
  for (const track of tracks) {
    ctx.beginPath();
    for (const p of track) ctx.lineTo(p.x, p.z * elevation - p.y * 0.45);
    ctx.stroke();
  }
  ground.dispose();
}
