async function probe(T, build, width, height) {
  try {
    const canvas = new OffscreenCanvas(width, height);
    const renderer = new T.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
    const gl = renderer.getContext();
    function sample(scene, camera) {
      renderer.render(scene, camera);
      const data = new Uint8Array(width * height * 4);
      gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, data);
      const pixels = [];
      for (let y = 4; y < height; y += 6)
        for (let x = 4; x < width; x += 6) {
          const start = (y * width + x) * 4;
          pixels.push(data[start], data[start + 1], data[start + 2]);
        }
      return pixels;
    }
    function play(active) {
      const scene = new T.Scene();
      const aspect = width / height;
      const camera = new T.PerspectiveCamera(50, aspect, 0.1, 200);
      const step = build(T, scene, camera, aspect);
      const scores = [];
      let start, after;
      for (let i = 0; i < 240; i++) {
        const points = step(1 / 60, active && [18, 57, 98, 135, 195, 227].includes(i));
        if (!Number.isInteger(points)) throw Error("step must return integer points");
        scores.push(points);
        if (i === 15) start = sample(scene, camera);
        if (i === 30) after = sample(scene, camera);
      }
      return { start, after, end: sample(scene, camera), scores };
    }
    const idle = play(false);
    const run = play(true);
    const delta = (a, b) => a.reduce((n, p, i) => n + Number(Math.abs(p - b[i]) > 12), 0);
    const changed = delta(idle.after, run.after) + delta(idle.end, run.end);
    const file = await canvas.convertToBlob({ type: "image/jpeg", quality: 0.88 });
    postMessage({
      changed,
      // Record a sample 12 frames after the first tap. Compare it to the same
      // frame after editing, independently of what the game calls its score.
      afterTap: run.after.reduce((acc, channel) => Math.imul(acc ^ channel, 16777619), 2166136261),
      drift: delta(idle.start, run.start),
      motion: delta(run.start, run.end),
      scores: run.scores.map((p, i) => [i, p]).filter(([i, p]) => !i || p !== run.scores[i - 1]),
      shot: new FileReaderSync().readAsDataURL(file),
    });
    renderer.dispose();
  } catch (e) {
    postMessage({ error: String(e).slice(0, 260) });
  }
}
