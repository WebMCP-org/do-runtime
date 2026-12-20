import { useLayoutEffect, useRef, type RefObject } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import * as T from "three";
import { chart } from "./rules";

export const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
const opening = () => ({ yaw: -0.31, tilt: 0.61, zoom: 1, x: 0, z: 0 });
type Pose = ReturnType<typeof opening>;
const clamp = T.MathUtils.clamp;

export class TableView {
  pose = opening();
  draw = () => {};
  dragged = false;

  zoom(factor: number, port?: number) {
    const v = this.pose;
    v.zoom = clamp(v.zoom * factor, 0.76, 2.6);
    if (port !== undefined && factor > 1) [, v.x, v.z] = chart[port]!;
    if (v.zoom <= 1) v.x = v.z = 0;
    this.draw();
  }
  turn(dx: number, dy: number) {
    const v = this.pose;
    v.yaw -= dx;
    v.tilt = clamp(v.tilt + dy, 0.26, 1.48);
    this.draw();
  }
  reset(overhead = false) {
    this.pose = overhead ? { ...opening(), yaw: 0, tilt: 1.41, zoom: 0.94 } : opening();
    this.draw();
  }

  bind(el: HTMLElement) {
    const fingers = new Map<number, PointerEvent>();
    const distance = () => {
      const [a, b] = [...fingers.values()];
      return a && b ? Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY) : 0;
    };
    const start = (e: PointerEvent) => {
      if (e.button !== 0) return;
      this.dragged = fingers.size > 0;
      fingers.set(e.pointerId, e);
      ((e.target as Element).closest("button") ?? el).setPointerCapture(e.pointerId);
    };
    const move = (e: PointerEvent) => {
      const last = fingers.get(e.pointerId);
      if (!last) return;
      const dx = e.clientX - last.clientX,
        dy = e.clientY - last.clientY;
      if (!this.dragged && Math.hypot(dx, dy) < 6) return;
      const span = distance();
      fingers.set(e.pointerId, e);
      this.dragged = true;

      if (span > 1) this.zoom(distance() / span);
      else this.turn((dx * 4) / el.clientWidth, (dy * 2) / el.clientHeight);
    };
    const end = (e: PointerEvent) => fingers.delete(e.pointerId);
    const wheel = (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey) return;
      e.preventDefault();
      this.zoom(Math.exp(-clamp(e.deltaY * (e.deltaMode ? 16 : 1), -130, 130) * 0.002));
    };
    const events = new AbortController();
    const { signal } = events;
    el.addEventListener("pointerdown", start, { signal });
    el.addEventListener("pointermove", move, { signal });
    el.addEventListener("pointerup", end, { signal });
    el.addEventListener("lostpointercapture", end, { signal });
    el.addEventListener("pointercancel", end, { signal });
    el.addEventListener("wheel", wheel, { signal, passive: false });
    return () => events.abort();
  }
}

// The canvas extends past the play area to fill the table. Project from the same
// camera that draws the models, then translate into the centered HTML overlay.
export function Lens({
  view,
  board,
  box,
  showcase,
}: {
  view: TableView;
  board: RefObject<HTMLDivElement | null>;
  box: DOMRectReadOnly;
  showcase: boolean;
}) {
  const size = useThree((s) => s.size);
  const invalidate = useThree((s) => s.invalidate);
  const state = useRef(opening());
  const dirty = useRef(true);
  const point = useRef(new T.Vector3());
  useLayoutEffect(() => {
    view.draw = invalidate;
    dirty.current = true;
    invalidate();
    return () => {
      view.draw = () => {};
    };
  }, [view, box, size, invalidate]);
  useFrame(({ camera, clock }, dt) => {
    const v = state.current;
    const portrait = box.width < 560;
    const intro = showcase && !reduced;
    let changed = dirty.current || intro;
    for (const key of Object.keys(v) as (keyof Pose)[]) {
      const d = view.pose[key] - v[key];
      if (!d) continue;
      v[key] =
        reduced || Math.abs(d) < 0.0001 ? view.pose[key] : T.MathUtils.damp(v[key], view.pose[key], 10, dt);
      changed = true;
    }
    if (!changed) return;
    dirty.current = false;
    const t = intro ? clock.elapsedTime : 0;
    const yaw = showcase ? -0.42 + 0.54 * Math.sin(0.12 * t) : v.yaw;
    const tilt = showcase
      ? 0.365 + 0.047 * Math.cos(0.18 * t)
      : Math.min(1.48, v.tilt + (portrait ? 0.1 : 0));
    const fit = Math.min(box.width / (portrait ? 16.7 : 18.7), box.height / 10.8);
    const distance = (showcase ? 14 : 22) / Math.pow(v.zoom, 0.6);
    const focal = showcase ? Math.max(box.width, box.height) * 1.14 : 22 * fit * Math.pow(v.zoom, 0.4);
    const lens = camera as T.PerspectiveCamera;
    lens.fov = (2 * Math.atan(size.height / (2 * focal)) * 180) / Math.PI;
    const shift = showcase ? -0.1 : 1.44 / v.zoom;
    const x = v.x + Math.sin(yaw) * shift,
      z = v.z + Math.cos(yaw) * shift;
    const y = showcase ? 0.97 : 0.61;
    lens.position.set(
      x + distance * Math.cos(tilt) * Math.sin(yaw),
      y + distance * Math.sin(tilt),
      z + distance * Math.cos(tilt) * Math.cos(yaw),
    );
    lens.lookAt(x, y, z);
    lens.updateProjectionMatrix();
    lens.updateMatrixWorld();
    if (showcase) return;
    const buttons = board.current?.querySelectorAll<HTMLButtonElement>(".island");
    buttons?.forEach((el, i) => {
      const [, x, z] = chart[i]!;
      const p = point.current.set(x, 0.76, z).project(lens);
      el.hidden = p.z > 1 || p.z < -1;
      el.style.left = (box.width + size.width * p.x) / 2 + "px";
      el.style.top = (box.height - size.height * p.y) / 2 + "px";
      el.style.zIndex = String(Math.round((1 - p.z) * 5000));
    });
  }, -1);
  return null;
}

export function ViewTools({ view, port }: { view: TableView; port?: number }) {
  return (
    <div className="views" aria-label="Board camera" role="group">
      <button className="coin" aria-label="Zoom out" title="Zoom out" onClick={() => view.zoom(1 / 1.35)}>
        −
      </button>
      <button
        className="coin"
        aria-label="Zoom in"
        title="Zoom in on the selected port"
        onClick={() => view.zoom(1.35, port)}
      >
        +
      </button>
      <button
        className="coin"
        aria-label="Overhead view"
        title="Overhead view"
        onClick={() => view.reset(true)}
      >
        <svg viewBox="0 0 24 24" width="60%" fill="none" stroke="currentColor" strokeWidth="1.7">
          <path d="M12 2 21 7v10l-9 5-9-5V7z M3 7l9 5 9-5 M12 12v10" />
        </svg>
      </button>
      <button className="coin" aria-label="Reset camera" title="Reset camera" onClick={() => view.reset()}>
        ↺
      </button>
    </div>
  );
}
