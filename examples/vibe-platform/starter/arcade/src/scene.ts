import * as T from "three";
import type { Course } from "./course";
import { fleet } from "./fleet";

const palettes = {
  sea: ["#1984df", "#b1f2fc", "#66d4e6", "#00abbf"],
  sky: ["#ed6883", "#ffd881", "#fcac79", "#d2564c"],
  space: ["#16103e", "#9745bd", "#5838ac", "#160831"],
};
const gap = 6;
const laneX = (n: number) => (n - 2) * 2.45;

function vehicle(course: Course) {
  const { data, colors, vertices } = fleet[course.world];
  const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
  const view = new DataView(bytes.buffer);
  const points: number[] = [],
    pigments: number[] = [];
  const palette = colors.map((c) => new T.Color(c === "paint" ? course.paint : "#" + c));
  for (let i = vertices * 6; i < bytes.length; i += 7) {
    for (let v = 0; v < 3; v++) {
      const offset = view.getUint16(i + 2 * v, true) * 6;
      for (let j = 0; j < 6; j += 2) points.push(view.getInt16(offset + j, true) / 1000);
      pigments.push(...palette[bytes[i + 6]!]!.toArray());
    }
  }
  const geometry = new T.BufferGeometry();
  geometry.setAttribute("position", new T.Float32BufferAttribute(points, 3));
  geometry.setAttribute("color", new T.Float32BufferAttribute(pigments, 3));
  geometry.computeVertexNormals();
  return new T.Mesh(
    geometry,
    new T.MeshPhongMaterial({ vertexColors: true, shininess: 30, side: T.DoubleSide }),
  );
}

function scenery(world: Course["world"]) {
  const group = new T.Group();
  // Build one repeated stretch. Batch static details by geometry, not by building.
  const shapes = {
    cube: new T.BoxGeometry(),
    rock: new T.IcosahedronGeometry(0.58, 0),
    ball: new T.SphereGeometry(0.5, 12, 8),
    tower: new T.CylinderGeometry(0.4, 0.5, 1, 10),
    cone: new T.ConeGeometry(0.55, 1, 8),
  };
  type Shape = keyof typeof shapes;
  const batches = new Map<Shape, [T.Matrix4, string][]>();
  const item = new T.Object3D();
  function put(
    key: Shape,
    color: string,
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    rz = 0,
    ry = 0,
  ) {
    item.position.set(x, y, z);
    item.rotation.set(0, ry, rz);
    item.scale.set(w, h, d);
    item.updateMatrix();
    if (!batches.has(key)) batches.set(key, []);
    batches.get(key)!.push([item.matrix.clone(), color]);
  }
  let seed = 44;
  const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const cream = "#fff3cb",
    coral = "#ff512e";
  for (const sign of [-1, 1]) {
    for (let i = 0; i < 12; i++) {
      const z = -i * 8;
      const x = sign * (9 + rand() * 3);
      if (world === "sea") {
        put("rock", "#317e74", sign * 28, 1, z, 20, 15 * rand() + 4, 16);
        put("rock", "#ffcb73", x * 1.5, -0.7, z, 14, 3, 10);
        put("rock", "#50983d", x * 1.6, -0.6, z, 13, 4, 9);
        if (i % 4 === 0) {
          put("tower", cream, x, 2.6, z, 1.7, 5.4, 1.7);
          put("tower", coral, x, 3.44, z, 1.96, 0.95, 1.96);
          put("tower", "#264363", x, 5.28, z, 2, 0.29, 2);
          put("tower", "#ffd268", x, 5.79, z, 1.25, 0.78, 1.25);
          put("cone", coral, x, 6.63, z, 2, 0.98, 2);
        } else {
          const height = 2 + rand() * 2;
          put("tower", "#985b2a", x, height / 2, z, 0.28, height, 0.3, sign * 0.19);
          for (let j = 0; j < 7; j++) {
            const a = (j * 6.28) / 7;
            put(
              "rock",
              j % 2 ? "#329047" : "#8bc33f",
              x - sign * 0.18 * height + Math.cos(a),
              height,
              z - Math.sin(a),
              3.3,
              0.52,
              0.85,
              -0.1,
              a,
            );
          }
        }
        for (let j = 0; j < 4; j++) {
          const bx = sign * (15 + rand() * 7),
            by = 1.4 + rand() * 3,
            bz = z + rand() * 7;
          put("cube", ["#fff3d9", "#feb069", "#fc7570", cream][j]!, bx, by / 2, bz, 2.8, by, 2.6);
          put("cone", coral, bx, by + 0.53, bz, 4, 1.24, 4, 0, Math.PI / 4);
          for (const h of [1, 1.65]) put("cube", "#216380", bx - sign * 1.42, h, bz, 0.1, 0.33, 0.48);
        }
        put("ball", i % 2 ? coral : cream, sign * 6.8, 0.12, z, 0.61, 0.79, 0.61);
      } else if (world === "sky") {
        const h = rand() * 6 + 1;
        for (let tier = 0; tier < 4; tier++) {
          put(
            "tower",
            ["#ab4041", "#e56b36", "#fd9552", "#ffcf71"][tier]!,
            x * 1.6,
            h - 11 + tier * 3,
            z,
            10 - tier,
            3.6,
            8 - tier * 0.6,
          );
        }
        for (let j = 0; j < 3; j++)
          put("ball", "#ffdfc1", sign * (8 + rand() * 4), -3 - rand() * 2, z + j * 2, 10, 4, 7);
        if (i % 3 === 0) {
          put("ball", i % 2 ? "#008f95" : coral, x, 4.8, z, 3, 3.8, 3);
          put("ball", cream, x, 4.8, z, 3.07, 0.94, 3.07);
          put("cube", "#7f4133", x, 2.4, z, 0.87, 0.72, 0.88);
          for (const s of [-1, 1]) put("cube", "#6e3028", x + s * 0.31, 2.92, z, 0.05, 0.75, 0.05);
        }
      } else {
        for (let j = 0; j < 8; j++) {
          const r = rand() * 3 + 0.4;
          put(
            "rock",
            ["#515087", "#9783ed", "#ff76ab"][j % 3]!,
            sign * (9 + rand() * 12),
            rand() * 21 - 9,
            z + rand() * 7,
            r,
            r * 0.92,
            r,
            rand() * 4,
            rand() * 2,
          );
        }
        for (let j = 0; j < 40; j++)
          put("rock", "#ffefdf", sign * rand() * 42, rand() * 30 - 7, z + rand() * 8, 0.15, 0.15, 0.15);
      }
    }
  }
  const material = new T.MeshLambertMaterial({ flatShading: true });
  for (const [key, list] of batches) {
    const mesh = new T.InstancedMesh(shapes[key], material, list.length);
    list.forEach(([m, c], i) => {
      mesh.setMatrixAt(i, m);
      mesh.setColorAt(i, new T.Color(c));
    });
    group.add(mesh);
  }
  return group;
}

function starShape() {
  const shape = new T.Shape();
  for (let i = 0; i < 10; i++) {
    const a = (i * Math.PI) / 5,
      r = i % 2 ? 0.255 : 0.54;
    const x = Math.sin(a) * r,
      y = Math.cos(a) * r;
    if (i) shape.lineTo(x, y);
    else shape.moveTo(x, y);
  }
  shape.closePath();
  return new T.ExtrudeGeometry(shape, {
    depth: 0.13,
    bevelSegments: 1,
    bevelThickness: 0.06,
    bevelSize: 0.055,
  });
}

export function stage(canvas: HTMLCanvasElement, course: Course) {
  const { world } = course;
  const sea = world === "sea",
    space = world === "space";
  const [top, horizon, mist, floor] = palettes[world];
  const renderer = new T.WebGLRenderer({ canvas, antialias: true, alpha: false });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 1.6));
  const scene = new T.Scene();
  scene.fog = new T.Fog(mist!, 21, space ? 73 : 62);
  const camera = new T.PerspectiveCamera(49, 1, 0.1, 180);
  const mat = (color: string) => new T.MeshBasicMaterial({ color });
  const backdrop = new T.Mesh(
    new T.SphereGeometry(100, 32, 16),
    new T.ShaderMaterial({
      side: T.BackSide,
      depthWrite: false,
      uniforms: { north: { value: new T.Color(top!) }, south: { value: new T.Color(horizon!) } },
      vertexShader: `varying float alt;
      void main(){alt=position.y/100.;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
      fragmentShader: `varying float alt; uniform vec3 north,south;
      void main(){gl_FragColor=vec4(mix(south,north,smoothstep(-.07,.31,alt)),1.);
      #include <colorspace_fragment>
      }`,
    }),
  );
  scene.add(backdrop, new T.HemisphereLight(0xfff4ea, 0xa3c7ff, 1.55));
  const light = new T.DirectionalLight(0xffefd4, 2.23);
  light.position.set(-6, 9, -4);
  scene.add(light);
  const sun = new T.Mesh(new T.SphereGeometry(space ? 9 : 4.8, 48, 32), mat(space ? "#ff96ac" : "#ffe999"));
  sun.material.fog = false;
  sun.position.set(13, space ? 12 : 9, -62);
  scene.add(sun);
  if (space) {
    const belt = new T.Mesh(new T.RingGeometry(11, 14, 60), mat("#efa3ff"));
    belt.material.fog = false;
    belt.material.side = T.DoubleSide;
    sun.add(belt);
    belt.rotation.set(1.29, -0.32, 0);
  }
  const coast = scenery(world),
    far = coast.clone();
  scene.add(coast, far);
  const surface = new T.Mesh(
    new T.PlaneGeometry(175, 170),
    new T.ShaderMaterial({
      uniforms: {
        time: { value: 0 },
        tint: { value: new T.Color(floor!) },
        fogColor: { value: new T.Color(mist!) },
        sea: { value: sea },
      },
      vertexShader: `varying vec3 p;
      void main(){p=(modelMatrix*vec4(position,1.)).xyz;gl_Position=projectionMatrix*viewMatrix*vec4(p,1.);}`,
      fragmentShader: `varying vec3 p;
      uniform float time;uniform vec3 tint,fogColor;uniform bool sea;
      void main(){
        vec2 q=vec2(p.x,p.z-time);
        float wave=sin(q.y*5.5+sin(q.x*2.))+sin(q.x*1.71+q.y*9.)+sin(q.x*3.-q.y);
        wave+=.4*sin(q.y*22.+q.x*6.+wave);
        float foam=smoothstep(2.5,2.78,wave);
        float shore=smoothstep(3.,12.,abs(p.x));
        vec3 col=sea?mix(tint*.73,vec3(.02,.87,.62),.14+.68*shore+.052*wave)+vec3(.59)*foam:tint;
        if(!sea)col+=.09*(1.-smoothstep(.0,.04,abs(fract(q.y/3.)-.5)));
        float guide=abs(fract(p.x/2.45)-.5);
        if(abs(p.x)<6.)col+=.15*(1.-smoothstep(.0,.014,guide))*(1.-smoothstep(8.,22.,-p.z));
        gl_FragColor=vec4(mix(col,fogColor,smoothstep(8.,55.,-p.z)),1.);
        #include <colorspace_fragment>
      }`,
    }),
  );
  surface.rotation.x = -Math.PI / 2;
  surface.position.set(0, sea ? 0 : -3, -60);
  scene.add(surface);
  const player = vehicle(course);
  const base = sea ? 0.11 : 1;
  player.scale.setScalar(sea ? 1.12 : 0.87);
  scene.add(player);
  const shadow = new T.Mesh(
    new T.CircleGeometry(1, 24),
    new T.MeshBasicMaterial({ color: 0x00334d, transparent: true, opacity: 0.33 }),
  );
  shadow.rotation.x = -Math.PI / 2;
  shadow.scale.set(0.97, 2.06, 1);
  scene.add(shadow);
  const wake = new T.Group();
  const white = mat(sea ? "#e4ffff" : space ? "#78ffff" : "#fff2c4");
  for (let i = 0; i < 36; i++) {
    const puff = new T.Mesh(new T.IcosahedronGeometry(0.16, 0), white);
    wake.add(puff);
  }
  scene.add(wake);
  const rival: T.Mesh = player.clone();
  rival.material = new T.MeshBasicMaterial({
    color: 0xf2ffff,
    transparent: true,
    opacity: 0.26,
    depthWrite: false,
  });
  scene.add(rival);
  const track = new T.Group();
  scene.add(track);
  const stars = new T.MeshPhongMaterial({ color: 0xffc316, emissive: 0x9c4c00, shininess: 6 });
  const rim = mat("#ffea87");
  const token = starShape(),
    mine = new T.IcosahedronGeometry(0.74, 1),
    ring = new T.TorusGeometry(0.74, 0.065, 6, 24);
  const red = new T.MeshPhongMaterial({ color: 0xe92238, flatShading: true });
  const crosses = new T.BoxGeometry(1.1, 0.35, 0.32),
    green = mat("#55ffbc");
  for (const [index, row] of course.rows.entries()) {
    const gates = new T.Group();
    gates.position.z = -gap * index;
    track.add(gates);
    [...row].forEach((tile, i) => {
      if (tile === ".") return;
      const piece =
        tile === "*"
          ? new T.Mesh(token, stars)
          : tile === "+"
            ? new T.Mesh(crosses, green)
            : new T.Mesh(mine, red);
      if (tile === "X") {
        for (const angle of [-0.65, 0.65]) {
          const bar = new T.Mesh(crosses, white);
          bar.position.z = 0.64;
          bar.rotation.z = angle;
          piece.add(bar);
        }
      } else if (tile === "+") {
        const arm = new T.Mesh(crosses, green);
        arm.rotation.z = Math.PI / 2;
        piece.add(arm);
      } else if (!sea) {
        piece.add(new T.Mesh(ring, rim));
      }
      piece.position.set(laneX(i), base + 0.58, 0);
      gates.add(piece);
    });
  }
  const resize = new ResizeObserver(() => {
    const { clientWidth: w, clientHeight: h } = canvas;
    if (!w || !h) return;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  });
  resize.observe(canvas);
  return {
    draw(time: number, beat: number, lane: number, intro: boolean, tilt: number, ghost?: string) {
      const distance = beat * gap;
      const narrow = camera.aspect <= 1;
      surface.material.uniforms.time!.value = distance;
      coast.position.z = distance % 96;
      far.position.z = coast.position.z - 96;
      const x = laneX(lane);
      player.position.set(x, base + Math.sin(time * 3.6) * 0.062, 0);
      rival.visible = ghost !== undefined;
      if (ghost) rival.position.set(laneX(+ghost), base, -1.8);
      player.rotation.set(
        0.025 * Math.sin(time * 4.6),
        -tilt * 0.23,
        -tilt * 0.4 + Math.sin(time * 2) * 0.032,
      );
      wake.position.set(x, base, 0);
      shadow.position.set(x + 0.07, sea ? 0.01 : -2.96, 0.13);
      wake.children.forEach((p, i) => {
        const f = (time * 1.5 + i / 36) % 1;
        const side = i % 2 ? 1 : -1;
        p.position.set(
          side * (sea ? 0.56 + f * 1.16 + Math.sin(i * 34) * 0.21 : space ? 0.73 : 1.78),
          sea ? 0.047 + Math.sin(f * Math.PI) * 0.24 + Math.sin(i * 21) * 0.13 : 0,
          (sea ? 1.24 : space ? 1.2 : 0) + f * 4,
        );
        p.scale.set(1 - f, 1 - f, 1.6 - f);
      });
      track.position.z = distance;
      track.children.forEach((g, i) => {
        g.visible = i >= beat && i < beat + 9;
        if (g.visible)
          for (const c of g.children)
            if (c instanceof T.Mesh && c.geometry === token) {
              c.rotation.y = Math.sin(time * 3.2 + i) * 0.64;
              c.position.y = base + 0.66 + Math.sin(time * 3 + i) * 0.12;
            }
      });
      track.visible = !intro;
      sun.position.set(intro && !narrow ? -29 : 13, space ? 12 : 9, intro ? -49 : -62);
      if (intro) {
        const zoom = narrow ? Math.max(1, 0.54 / camera.aspect) : Math.max(1, 1.47 / camera.aspect);
        const back = sea ? 1 : 1.16;
        camera.position.set(
          (narrow ? 3.6 : 3.7) * zoom * back,
          base + (narrow ? 3.3 : 2.15) * zoom,
          narrow ? 6.1 * zoom * back : 4.6 * zoom * back,
        );
        camera.lookAt(narrow ? -0.22 : -2.1, base + (narrow ? 0.65 : 0.48), narrow ? 0.46 : 1.08);
      } else {
        const zoom = Math.max(0, 1 / camera.aspect - 1);
        camera.position.set(x * 0.36, base + 4.15 + zoom * 1.9, 7.8 + zoom * 4.7);
        camera.lookAt(x * 0.26, base + 0.18, -6 + zoom * 0.4);
      }
      renderer.render(scene, camera);
    },
    dispose() {
      resize.disconnect();
      scene.traverse((o) => {
        if (o instanceof T.Mesh) {
          o.geometry.dispose();
          o.material.dispose();
          if (o instanceof T.InstancedMesh) o.dispose();
        }
      });
      renderer.dispose();
      renderer.forceContextLoss();
    },
  };
}
