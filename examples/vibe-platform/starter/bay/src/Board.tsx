import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import * as T from "three";
import { chart, lanes, cargo, colors, type Game } from "./rules";
import { models } from "./models";
import { landscape, quay, drawChart } from "./terrain";

const width = 15.8,
  height = 10.1;
const elevation = 0.745;
const pitch = Math.asin(elevation);
const tint = ["#258051", "#cd7322", "#4588bc", "#193e51"];
const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
const water = `
varying vec2 p;
uniform float time;
void main(){
  float swell=sin(p.x*3.+p.y+time)+.6*sin(p.y*5.+time*.8)+.7*cos(p.x-p.y*4.-time*.35);
  float t=length(p*vec2(.81,1.))-5.6-.26*(sin(p.x*2.+p.y)*cos(p.y*2.2)+.5*sin(4.*p.y-5.*p.x)+.26*cos(8.*p.x+7.*p.y))-.26*sin(.9*p.x-p.y)+.06*swell;
  float caustic=sin(p.x*7.+p.y*14.+swell+time)+sin(p.y*24.+p.x*3.-time*.7)+sin(19.*p.y-1.6*p.x+swell);
  vec3 sea=mix(vec3(.02,.54,.53),vec3(.004,.09,.17),smoothstep(-.1,2.3,t));
  sea+=vec3(.4,.45,.34)*(1.-smoothstep(.0,.047,abs(t-.14-.055*sin(time*1.8+3.*swell))));
  sea+=vec3(.19)*smoothstep(2.67,2.98,caustic);
  sea+=.004*swell;
  float haze=.5+.5*sin(p.y*1.45+sin(p.x*.88)+swell*.42+time*.21);
  sea+=vec3(.0,.019,.020)*haze;
  sea*=1.-.32*smoothstep(7.,16.,length(p));
  gl_FragColor=vec4(sea,1.);
  #include <colorspace_fragment>
}`;

function Sea() {
  const uniforms = useMemo(() => ({ time: { value: 0 } }), []);
  useFrame(({ clock }) => {
    uniforms.time.value = clock.elapsedTime;
  });
  return (
    <mesh rotation-x={-Math.PI / 2} receiveShadow>
      <planeGeometry args={[102, 102]} />
      <shaderMaterial
        vertexShader="varying vec2 p;void main(){p=vec2(position.x,-position.y);gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}"
        fragmentShader={water}
        uniforms={uniforms}
      />
    </mesh>
  );
}

// Generated assets keep the same packed vertex and palette format as the arcade fleet.
function Model({ name, paint }: { name: keyof typeof models; paint?: string }) {
  const geometry = useMemo(() => {
    const { data, colors, vertices } = models[name];
    const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
    const view = new DataView(bytes.buffer);
    const points: number[] = [],
      pigments: number[] = [];
    const palette = colors.map((c) => new T.Color(c === "paint" ? paint! : "#" + c));
    for (let i = vertices * 6; i < bytes.length; i += 7) {
      for (let v = 0; v < 3; v++) {
        const offset = view.getUint16(i + 2 * v, true) * 6;
        for (let j = 0; j < 6; j += 2) points.push(view.getInt16(offset + j, true) / 1000);
        pigments.push(...palette[bytes[i + 6]!]!.toArray());
      }
    }
    const g = new T.BufferGeometry();
    g.setAttribute("position", new T.Float32BufferAttribute(points, 3));
    g.setAttribute("color", new T.Float32BufferAttribute(pigments, 3));
    g.computeVertexNormals();
    return g;
  }, [name, paint]);
  return (
    <mesh geometry={geometry} castShadow receiveShadow>
      <meshStandardMaterial vertexColors flatShading roughness={0.84} side={T.DoubleSide} />
    </mesh>
  );
}

function Boat({ id, at, offset }: { id: number; at: number; offset: number }) {
  const boat = useRef<T.Group>(null);
  const [, x, z] = chart[at]!;
  const target = new T.Vector3(x + 0.51 + offset, quay + 0.12, z + 0.49);
  const start = useRef(target);
  const progress = useRef(1);
  const launch = useRef(start.current.clone());
  useLayoutEffect(() => {
    launch.current.copy(boat.current!.position);
    progress.current = reduced || launch.current.distanceTo(target) < 0.01 ? 1 : 0;
  }, [at, offset]);
  useFrame(({ clock }, dt) => {
    const node = boat.current!;
    progress.current = Math.min(1, progress.current + dt * 1.65);
    const t = progress.current;
    node.position.lerpVectors(launch.current, target, t * t * (3 - 2 * t));
    node.position.y += Math.sin(t * Math.PI) * 1.25;
    node.rotation.z = 0.071 * Math.sin(clock.elapsedTime * 2.3 + id);
    node.rotation.y = -1.05 + 0.15 * Math.sin(clock.elapsedTime * 0.91 + id);
  });
  return (
    <group ref={boat} position={start.current} scale={0.52}>
      <Model name="cutter" paint={colors[id]} />
      <mesh rotation-x={-Math.PI / 2} scale={[0.69, 0.82, 1]} position-y={-0.05}>
        <circleGeometry args={[1, 16]} />
        <meshBasicMaterial color={colors[id]} />
      </mesh>
    </group>
  );
}

// Keep the painted harbor up through shader compilation, even in demand mode.
function revealChart(this: T.Mesh, renderer: T.WebGLRenderer) {
  renderer.domElement.dataset.ready = "true";
  this.onAfterRender = T.Mesh.prototype.onAfterRender;
}

function MapScene({
  game,
  choices,
  zoom,
  stretch,
}: {
  game: Game;
  choices: number[];
  zoom: number;
  stretch: number;
}) {
  const camera = useThree((s) => s.camera);
  const invalidate = useThree((s) => s.invalidate);
  const marker = useRef<T.Group>(null);
  useFrame(({ clock }) => {
    marker.current!.rotation.y = clock.elapsedTime * 0.52;
  });
  const { ground, paths } = useMemo(landscape, []);
  useLayoutEffect(() => {
    camera.zoom = zoom;
    camera.updateProjectionMatrix();
    invalidate();
  }, [camera, zoom, invalidate]);
  const at = game.players[game.active]?.at;
  return (
    <>
      <hemisphereLight args={["#ffefd7", "#9dc8d7", 1.5]} />
      <directionalLight
        position={[6, 9, 4]}
        color="#fff0ce"
        intensity={2.5}
        castShadow
        shadow-mapSize={[2048, 2048]}
        shadow-camera-left={-10}
        shadow-camera-right={10}
        shadow-camera-top={9}
        shadow-camera-bottom={-9}
        shadow-normalBias={0.018}
        shadow-bias={-0.0004}
        shadow-radius={3}
      />
      <group scale-z={stretch}>
        <Sea />
        <mesh geometry={ground} castShadow receiveShadow onAfterRender={revealChart}>
          <meshStandardMaterial vertexColors roughness={0.9} flatShading />
        </mesh>
        {paths.map(({ road, marks }, i) => {
          const [a, b] = lanes[i]!;
          const bright = (at === a && choices.includes(b)) || (at === b && choices.includes(a));
          return (
            <group key={i}>
              <mesh geometry={road}>
                <meshStandardMaterial color={bright ? "#ffc23b" : "#cf934d"} />
              </mesh>
              <points position-y={0.062}>
                <bufferGeometry>
                  <bufferAttribute attach="attributes-position" args={[marks, 3]} />
                </bufferGeometry>
                <pointsMaterial
                  color={bright ? "#fffde6" : "#ffe495"}
                  size={bright ? 5 : 3}
                  sizeAttenuation={false}
                />
              </points>
            </group>
          );
        })}
        {chart.map(([, x, z, kind], i) => {
          const owner = game.owners[i]!;
          const scale = i === 12 ? 0.93 : owner >= 0 ? 0.76 : 0.86;
          return (
            <group key={i} position={[x, 0, z]}>
              <mesh rotation-x={-Math.PI / 2} position={[0, quay + 0.014, 0]} scale={[0.93, 0.81, 1]}>
                <circleGeometry args={[1, 20]} />
                <meshBasicMaterial transparent opacity={0.29} color="#66421d" />
              </mesh>

              <group rotation-y={((i % 5) - 2) * 0.23} scale={scale} position-y={quay - 0.46 * scale}>
                {owner >= 0 ? (
                  <Model name="beacon" paint={colors[owner]} />
                ) : (
                  <Model
                    name={kind === 0 ? "forest" : kind === 1 ? "quarry" : kind === 2 ? "cove" : "haven"}
                  />
                )}
              </group>
              {(owner >= 0 || choices.includes(i)) && (
                <mesh rotation-x={-Math.PI / 2} scale-y={0.91} position-y={quay + 0.089}>
                  <ringGeometry args={[0.91, 0.967, 56]} />
                  <meshBasicMaterial color={owner >= 0 ? colors[owner] : "#fff49c"} />
                </mesh>
              )}
            </group>
          );
        })}
        <group ref={marker} position={[0, 1.82, 0]}>
          <mesh rotation-z={Math.PI / 2} position-x={1.25}>
            <cylinderGeometry args={[0.08, 0.37, 2.4, 16, 1, true]} />
            <meshBasicMaterial color="#fff293" transparent opacity={0.16} depthWrite={false} />
          </mesh>
        </group>
        {game.players.map((p, id) => {
          const grouped = game.players.filter((q) => q.at === p.at);
          return (
            <Boat
              key={id}
              id={id}
              at={p.at}
              offset={(grouped.indexOf(p) - (grouped.length - 1) / 2) * 0.67}
            />
          );
        })}
      </group>
    </>
  );
}

function Chart() {
  const paper = useRef<HTMLCanvasElement>(null);
  useLayoutEffect(() => drawChart(paper.current!, elevation), []);
  return <canvas aria-hidden="true" ref={paper} width={width * 100} height={height * 100} />;
}

export function Board({
  game,
  choices,
  select,
  selected,
}: {
  game: Game;
  choices: number[];
  select: (i: number) => void;
  selected?: number;
}) {
  // Keep the orthographic camera and HTML touch targets on the same chart.
  const board = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState<DOMRectReadOnly>();
  useLayoutEffect(() => {
    const observer = new ResizeObserver(([entry]) => setSize(entry!.contentRect));
    observer.observe(board.current!);
    return () => observer.disconnect();
  }, []);
  const pixels = size?.width ?? 0;
  const stretch = size && pixels ? (size.height / pixels) * (width / height) : 1;
  const webGL = useMemo(() => !!document.createElement("canvas").getContext("webgl2"), []);
  return (
    <div ref={board} className={"map" + (!webGL ? " paper" : "")} style={{ aspectRatio: width / height }}>
      {!webGL && <Chart />}
      {webGL && pixels > 0 && (
        <div className="seascape">
          <Canvas
            orthographic
            shadows="percentage"
            dpr={[1, 1.5]}
            frameloop={reduced ? "demand" : "always"}
            camera={{
              position: [0, 34 * Math.sin(pitch), 34 * Math.cos(pitch)],
              rotation: [-pitch, 0, 0],
              near: 0.1,
              far: 87,
            }}
          >
            <MapScene game={game} choices={choices} zoom={pixels / width} stretch={stretch} />
          </Canvas>
        </div>
      )}
      {chart.map(([name, x, z, k], i) => {
        const ships = game.players.filter((p) => p.at === i);
        const owner = game.owners[i]!;
        return (
          <button
            key={i}
            style={{
              left: (0.5 + x / width) * 100 + "%",
              top: (0.5 + (z * elevation - 0.17) / height) * 100 + "%",
            }}
            className="island"
            data-choice={choices.includes(i)}
            aria-pressed={selected === i}
            onClick={() => select(i)}
            aria-label={
              name +
              " · " +
              (k === -1 ? "Market" : cargo.at(k)) +
              (owner >= 0 ? " · Beacon of " + game.players[owner]!.name : "")
            }
          >
            <span style={{ borderColor: owner >= 0 ? colors[owner] : undefined }}>
              <i style={{ background: tint[k < 0 ? 3 : k] }} />
              {name}
            </span>
            {ships.length > 0 && (
              <small>
                {ships.map((p) => (
                  <i key={p.name} style={{ background: colors[game.players.indexOf(p)] }} />
                ))}
              </small>
            )}
          </button>
        );
      })}
    </div>
  );
}
