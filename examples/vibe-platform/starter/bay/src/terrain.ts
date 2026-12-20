import * as T from "three";
import { chart, lanes, colors, passages, type Game } from "./rules";

export const quay = 0.46;
export const headlands = [
  [-2.55, -4.416],
  [2.55, -4.416],
  [-2.55, 4.416],
  [2.55, 4.416],
] as const;
const glazes = ["#78ac37", "#eea136", "#46b9ae", "#efcc88"];
const tiles: { x: number; z: number; top: string; land: boolean }[] = [
  ...chart.map(([, x, z, k]) => ({ x, z, top: glazes[k < 0 ? 3 : k]!, land: true })),
  ...headlands.map(([x, z], i) => ({ x, z, top: i % 3 ? "#aac952" : "#869f67", land: true })),
];
for (let col = -3; col <= 3; col++) {
  const odd = Math.abs(col) % 2;
  for (let row = -4 + odd; row <= 4; row += 2) {
    if (Math.abs(col) === 3 || (!odd && Math.abs(row) === 4))
      tiles.push({ x: col * 2.55, z: row * 1.472, top: "#1989ab", land: false });
  }
}

// A stack of chamfered rings bakes all the edge stripes into a single draw call.
export function landscape() {
  const points: number[] = [],
    colors: number[] = [];
  function triangle(
    a: T.Vector3,
    b: T.Vector3,
    c: T.Vector3,
    paint: T.Color,
    bColor = paint,
    cColor = paint,
  ) {
    points.push(...a.toArray(), ...b.toArray(), ...c.toArray());
    for (const color of [paint, bColor, cColor]) colors.push(color.r, color.g, color.b);
  }
  for (const { x, z, top, land } of tiles) {
    let prev: T.Vector3[] = [];
    const h = land ? quay : 0.022;
    function band(r: number, y: number, color: string) {
      const ring = Array.from({ length: 6 }, (_, i) => {
        const a = (i * Math.PI) / 3;
        return new T.Vector3(x + r * Math.cos(a), y, z + r * Math.sin(a));
      });
      const tint = new T.Color(color);
      if (prev.length)
        ring.forEach((v, i) => {
          const j = (i + 1) % 6;
          triangle(prev[i]!, v, ring[j]!, tint);
          triangle(prev[i]!, ring[j]!, prev[j]!, tint);
        });
      prev = ring;
    }
    band(1.61, -0.47, "#331727");
    band(1.68, -0.37, "#743d24");
    band(1.68, h - 0.16, land ? "#b96736" : "#126080");
    band(1.68, h - 0.085, land ? "#ffd886" : "#064e68");
    band(1.63, h - 0.028, land ? "#f5b15f" : "#56d4e0");
    band(1.57, h, land ? "#fff0aa" : "#9df3df");
    band(1.49, h, land ? "#f3d789" : "#1686a5");
    if (!land) {
      band(1.43, h, "#68d0d4");
      band(1.12, h, "#35bcc8");
      const small = z > 0 ? 0.32 : -0.32;
      for (const [dx, dz, len] of [
        [0, 0, 0.69],
        [small, 0.49, 0.36],
        [-small, -0.49, 0.36],
      ] as const) {
        const wave = (t: number, dy: number) =>
          new T.Vector3(x + dx + t * len, h + 0.006, z + dz + 0.055 * Math.sin(3 * Math.PI * t) + dy);
        const foam = new T.Color("#93e1d9");
        for (let i = 0; i < 18; i++) {
          const a = (i - 9) / 9,
            b = a + 1 / 9;
          triangle(wave(a, 0), wave(a, 0.066), wave(b, 0.066), foam);
          triangle(wave(a, 0), wave(b, 0.066), wave(b, 0), foam);
        }
      }
    }
    // Shade the foot of each miniature without another pass over the frame.
    const center = new T.Vector3(x, h, z);
    const base = new T.Color(top);
    const shade = land ? base.clone().multiplyScalar(0.32) : base;
    prev.forEach((v, i) => triangle(center, prev[(i + 1) % 6]!, v, shade, base, base));
  }
  const ground = new T.BufferGeometry();
  ground.setAttribute("position", new T.Float32BufferAttribute(points, 3));
  ground.setAttribute("color", new T.Float32BufferAttribute(colors, 3));
  ground.computeVertexNormals();
  return ground;
}

export const roads = lanes.map(([a, b]) => {
  const [, x, z] = chart[a]!,
    [, u, v] = chart[b]!;
  return {
    a,
    b,
    x: (x + u) / 2,
    z: (z + v) / 2,
    length: Math.hypot(u - x, v - z) - 1.36,
    rotation: -Math.atan2(v - z, u - x),
  };
});

export type Route = { owner?: string; lit: boolean; focus: boolean };
export function routeStyle(game: Game, choices: number[], selected?: number): Route[] {
  const from = game.players[game.active]?.at;
  const to = selected !== undefined && choices.includes(selected) ? selected : undefined;
  const via = to === undefined || game.landed ? null : passages(game).get(to);
  return roads.map(({ a, b }, i) => {
    const owner = game.ferries?.find((f) => f.lane === i)?.owner;
    const touches = (port?: number) => port === a || port === b;
    const focus =
      via == null ? touches(from) && touches(to) : touches(via) && (touches(from) || touches(to));
    const lit =
      to === undefined && ((a === from && choices.includes(b)) || (b === from && choices.includes(a)));
    return { owner: owner === undefined ? undefined : colors[owner], lit, focus };
  });
}

export function drawChart(canvas: HTMLCanvasElement, elevation: number, links: Route[]) {
  const c = canvas.getContext("2d");
  if (!c) return;
  c.reset();
  c.setTransform(100, 0, 0, 100 * elevation, canvas.width / 2, canvas.height / 2 - 17);
  for (const { x, z, top } of tiles) {
    c.beginPath();
    for (let i = 0; i < 6; i++)
      c.lineTo(x + 1.62 * Math.cos((i * Math.PI) / 3), z + 1.62 * Math.sin((i * Math.PI) / 3));
    c.closePath();
    c.strokeStyle = "#ffd994";
    c.lineWidth = 0.11;
    c.fillStyle = top;
    c.fill();
    c.stroke();
  }
  for (const [i, [a, b]] of lanes.entries()) {
    const { owner, focus, lit } = links[i]!;
    c.beginPath();
    c.moveTo(chart[a][1], chart[a][2]);
    c.lineTo(chart[b][1], chart[b][2]);
    c.strokeStyle = owner ?? "#ae592c";
    c.lineWidth = owner ? 0.38 : 0.18;
    c.stroke();
    c.strokeStyle = focus ? "#17ffeb" : lit ? "#ffce00" : "#ffdc92";
    c.lineWidth = 0.065;
    c.stroke();
  }
}
