import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import * as T from "three";
import { chart, cargo, colors, type Game } from "./rules";
import { Cargo } from "./Turn";
import { models } from "./models";
import { landscape, quay, drawChart, roads, headlands } from "./terrain";

const width = 18.9,
  height = 12.08;
const elevation = 0.797;
const pitch = Math.asin(elevation);

const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
const felt = `
varying vec2 p;

void main(){
  float grain=fract(52.982*fract(dot(floor(p*103.),vec2(.06711,.005837))));
  vec3 felt=mix(vec3(.028,.120,.114),vec3(.006,.024,.047),smoothstep(4.,16.,length(p)));
  vec2 q=abs(p-vec2(.13,.28));
  float d=max(.866*q.x+.50*q.y-9.13, max(q.x-9.1,q.y-7.1));
  felt*=.24+.76*smoothstep(-.25,.33,d);
  felt+=.009*grain+.002*(sin(300.*p.x)+sin(300.*p.y));
  gl_FragColor=vec4(felt,1.);
  #include <colorspace_fragment>
}`;

function Tablecloth() {
  return (
    <mesh position-y={-0.47} rotation-x={-Math.PI / 2} receiveShadow>
      <planeGeometry args={[102, 102]} />
      <shaderMaterial
        vertexShader="varying vec2 p;void main(){p=vec2(position.x,-position.y);gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}"
        fragmentShader={felt}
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
  const target = new T.Vector3(x + offset, quay + 0.24, z + 0.77);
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
    node.rotation.y = 0.43 + 0.15 * Math.sin(clock.elapsedTime * 0.91 + id);
  });
  return (
    <group ref={boat} position={start.current} scale={0.98}>
      <Model name="tug" paint={colors[id]} />
      <mesh rotation-x={-Math.PI / 2} scale={[0.6, 0.435, 1]} position-y={-0.05}>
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

function Village({ index, owner }: { index: number; owner: number }) {
  const kind = chart[index]![3];
  if (owner >= 0)
    return (
      <group position-y={-0.46}>
        <Model name="beacon" paint={colors[owner]} />
      </group>
    );
  if (kind < 0)
    return (
      <group position-y={-0.46}>
        <Model name="haven" />
      </group>
    );
  return (
    <>
      {kind === 0 ? (
        <>
          <group position={[-0.28, 0, 0.13]} rotation-y={0.55} scale={1.05}>
            <Model name="sawmill" />
          </group>
          <group position={[0.49, 0, -0.4]} scale={1.1}>
            <Model name="grove" />
          </group>
          <group position={[-0.8, 0, -0.56]} scale={1.22}>
            <Model name="pine" />
          </group>
        </>
      ) : kind === 1 ? (
        <>
          <group position={[0.17, 0, -0.22]} scale={0.9}>
            <Model name="peak" />
          </group>
          <group position={[-0.15, 0, 0.3]} scale={0.94} rotation-y={0.3}>
            <Model name="mine" />
          </group>
          <group position={[0.97, 0, 0.09]} scale={0.62}>
            <Model name="pine" />
          </group>
        </>
      ) : (
        <>
          <group position={[0.11, 0, -0.35]} scale={1.21}>
            <Model name="wheat" />
          </group>
          <group position={[-0.43, 0, 0]} scale={1.12} rotation-y={-0.28}>
            <Model name="mill" />
          </group>
          <group position={[0.58, 0, 0.25]} rotation-y={-0.53} scale={1.02}>
            <Model name="house" />
          </group>
        </>
      )}
    </>
  );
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
  const ground = useMemo(landscape, []);
  useLayoutEffect(() => {
    camera.zoom = zoom;
    camera.updateProjectionMatrix();
    invalidate();
  }, [camera, zoom, invalidate]);
  const at = game.players[game.active]?.at;
  return (
    <>
      <hemisphereLight args={["#fffbf2", "#bfbbda", 1.55]} />
      <directionalLight
        position={[-6, 11, 4]}
        color="#fff0ce"
        intensity={2.5}
        castShadow
        shadow-mapSize={[2048, 2048]}
        shadow-camera-left={-10}
        shadow-camera-right={10}
        shadow-camera-top={9}
        shadow-camera-bottom={-9}
        shadow-normalBias={0.009}
        shadow-bias={-0.0004}
        shadow-radius={3}
      />
      <group scale-z={stretch}>
        <Tablecloth />
        <mesh geometry={ground} castShadow receiveShadow onAfterRender={revealChart}>
          <meshStandardMaterial vertexColors roughness={0.9} flatShading />
        </mesh>
        {headlands.map(([x, z], i) => (
          <group position={[x, quay, z]} key={i} rotation-y={i * 1.8}>
            <group scale={1.12}>
              <Model name={i % 3 ? "grove" : "peak"} />
            </group>
            <group position={[-0.7, 0, 0.5]} scale={0.76}>
              <Model name="pine" />
            </group>
            <group position={[0.88, 0, 0.3]} scale={0.68}>
              <Model name="oak" />
            </group>
          </group>
        ))}
        {roads.map(({ a, b, x, z, rotation, length }, i) => {
          const bright = (at === a && choices.includes(b)) || (at === b && choices.includes(a));
          return (
            <group key={i} position={[x, quay + 0.064, z]} rotation-y={rotation}>
              <mesh castShadow receiveShadow>
                <boxGeometry args={[length, 0.155, 0.246]} />
                <meshStandardMaterial color="#964b27" />
              </mesh>
              <mesh position-y={0.087}>
                <boxGeometry args={[length - 0.046, 0.04, 0.185]} />
                <meshStandardMaterial
                  color={bright ? "#ffd219" : "#f8c781"}
                  emissive={bright ? "#ff7d00" : "#341504"}
                />
              </mesh>
            </group>
          );
        })}
        {chart.map(([, x, z], i) => {
          const owner = game.owners[i]!;
          return (
            <group key={i} position={[x, quay, z]}>
              <mesh rotation-x={-Math.PI / 2} position-y={0.003}>
                <circleGeometry args={[1.01, 18]} />
                <meshBasicMaterial color="#3d220f" transparent opacity={0.16} />
              </mesh>
              <group rotation-y={((i % 5) - 2) * 0.23}>
                <Village index={i} owner={owner} />
              </group>
              {(owner >= 0 || choices.includes(i)) && (
                <mesh rotation-x={-Math.PI / 2} position-y={0.013}>
                  <ringGeometry args={[1.44, 1.62, 6]} />
                  <meshBasicMaterial color={owner >= 0 ? colors[owner] : "#fff797"} />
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
              offset={(grouped.indexOf(p) - (grouped.length - 1) / 2) * 0.92}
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
              top: (0.5 + (z * elevation - 0.24) / height) * 100 + "%",
            }}
            className="island"
            data-owner={owner >= 0}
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
              {k < 0 ? "⚓" : <Cargo kind={k} />}
              <b>{name}</b>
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
