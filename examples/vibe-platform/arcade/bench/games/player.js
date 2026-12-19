// This code runs in the disposable worker with the game's drawing surface.
function start(T, build) {
  onmessage = ({ data: canvas }) => {
    const renderer = new T.WebGLRenderer({ canvas, antialias: true });
    const scene = new T.Scene(),
      aspect = canvas.width / canvas.height;
    const camera = new T.PerspectiveCamera(50, aspect, 0.1, 200);
    const step = build(T, scene, camera, aspect);
    let pressed = false,
      previous = performance.now(),
      time = 0;
    onmessage = () => {
      pressed = true;
    };
    function draw(now) {
      time += Math.min(100, now - previous);
      previous = now;
      while (time >= 1000 / 60) {
        const score = step(1 / 60, pressed);
        pressed = false;
        time -= 1000 / 60;
        if (!Number.isInteger(score)) throw Error("No integer score");
        postMessage(score);
      }
      renderer.render(scene, camera);
      requestAnimationFrame(draw);
    }
    requestAnimationFrame(draw);
  };
}
