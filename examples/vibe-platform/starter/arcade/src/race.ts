import { replay, type Course } from "./course";
import { stage } from "./scene";

export type Frame = NonNullable<ReturnType<typeof replay>> & {
  path: string;
  target: number;
  count: number;
  status: "menu" | "racing" | "paused" | "finish";
};
export const startFrame = (course: Course): Frame => ({
  ...replay(course, "")!,
  path: "",
  target: 2,
  count: 0,
  status: "menu",
});

export function race(canvas: HTMLCanvasElement, course: Course, present: (frame: Frame) => void) {
  const world = stage(canvas, course);
  let frame = startFrame(course);
  let animation = 0,
    last = 0,
    elapsed = 0,
    lane = 2,
    tilt = 0,
    sound: AudioContext | undefined;
  let ghost = "";
  const beatMs = 60000 / course.bpm;
  const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
  function note(hz: number) {
    if (!sound || sound.state !== "running") return;
    const osc = sound.createOscillator(),
      volume = sound.createGain();
    osc.frequency.value = hz;
    volume.gain.setValueAtTime(0.045, sound.currentTime);
    volume.gain.exponentialRampToValueAtTime(0.001, sound.currentTime + 0.14);
    osc.connect(volume).connect(sound.destination);
    osc.start();
    osc.stop(sound.currentTime + 0.15);
  }
  function render(now: number) {
    animation = requestAnimationFrame(render);
    if (frame.status === "paused") return;
    const dt = last ? now - last : 0;
    last = now;
    const menu = frame.status === "menu";
    if (!menu && frame.status === "racing") elapsed += dt;
    const beat = elapsed / beatMs - 3;
    const count = Math.max(0, Math.ceil(-beat));
    if (frame.status === "racing" && count !== frame.count) {
      frame = { ...frame, count };
      present(frame);
      note(count ? 360 : 720);
    }
    while (frame.status === "racing" && frame.path.length <= beat) {
      const path = frame.path + frame.target;
      const next = replay(course, path)!;
      if (next.stars > frame.stars) note(540 + Math.min(next.combo, 8) * 55);
      else if (next.hearts < frame.hearts) note(110);
      else note(260);
      if (next.done && next.hearts) note(1080);
      frame = { ...frame, ...next, path, status: next.done ? "finish" : "racing" };
      present(frame);
    }
    const step = (frame.target - lane) * (1 - Math.exp(-dt * 0.018));
    lane += step;
    tilt = (frame.target - lane) * 0.66 + tilt * 0.22;
    const t = reduced && menu ? 0 : now / 1000;
    world.draw(t, menu ? t * 0.85 : beat, lane, menu, tilt, menu ? undefined : ghost[frame.path.length]);
  }
  function steer(dir: number) {
    if (frame.status !== "racing") return;
    const target = Math.min(4, frame.lane + 1, Math.max(0, frame.lane - 1, frame.target + dir));
    frame = { ...frame, target };
    present(frame);
  }
  function pause() {
    if (frame.status !== "racing" && frame.status !== "paused") return;
    last = 0;
    frame = { ...frame, status: frame.status === "paused" ? "racing" : "paused" };
    present(frame);
  }
  function hide() {
    if (document.hidden && frame.status === "racing") pause();
  }
  function key(event: KeyboardEvent) {
    if (event.repeat || event.metaKey || event.altKey || event.ctrlKey) return;
    if (event.key === "Escape") pause();
    if (frame.status !== "racing") return;
    if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
      event.preventDefault();
      steer(event.key === "ArrowLeft" ? -1 : 1);
    }
  }
  document.addEventListener("visibilitychange", hide);
  window.addEventListener("keydown", key);
  animation = requestAnimationFrame(render);
  return {
    play() {
      last = elapsed = tilt = 0;
      lane = 2;
      frame = { ...startFrame(course), status: "racing", count: 3 };
      present(frame);
      note(360);
      canvas.focus({ preventScroll: true });
    },
    steer,
    pause,
    menu() {
      frame = startFrame(course);
      lane = 2;
      present(frame);
    },
    ghost(path: string) {
      ghost = path;
    },
    audio(on: boolean) {
      if (on) {
        sound ??= new AudioContext();
        void sound.resume();
        note(550);
      } else void sound?.suspend();
    },
    close() {
      window.removeEventListener("keydown", key);
      document.removeEventListener("visibilitychange", hide);
      cancelAnimationFrame(animation);
      world.dispose();
      void sound?.close();
    },
  };
}
