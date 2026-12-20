import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { Canvas, useFrame } from "@react-three/fiber";
import * as T from "three";
import { chart, cargo, colors, passages, type Game } from "./rules";
import { Lens, TableView, ViewTools, reduced } from "./Camera";
import { Cargo } from "./Trade";
import { models } from "./models";
import { landscape, quay, drawChart, roads, headlands, routeStyle, type Route } from "./terrain";

const width = 18.9,
  height = 12.08;
const elevation = 0.797;
const grain = `
varying vec2 p;
void main(){
  vec2 q=p*vec2(30.,1.7);
  float a=sin(q.x+sin(q.y*.71)+cos(q.y*.61)*3.);
  float b=fract(52.982*fract(dot(floor(p*118.),vec2(.06711,.005837))));
  vec3 wood=vec3(.113,.042,.016)*(.76+.07*a+.19*b);
  gl_FragColor=vec4(mix(wood,vec3(.009,.005,.011),smoothstep(11.,27.,length(p))),1.);
  #include <colorspace_fragment>
}
`;

function Table() {
  return (
    <group position-y={-0.48}>
      <mesh rotation-x={-Math.PI / 2} position-y={-0.63}>
        <planeGeometry args={[170, 170]} />
        <shaderMaterial
          vertexShader="varying vec2 p;void main(){p=position.xy;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}"
          fragmentShader={grain}
        />
      </mesh>
      <mesh position-y={-0.32} receiveShadow>
        <cylinderGeometry args={[11.36, 11.42, 0.59, 120]} />
        <meshStandardMaterial color="#582e22" />
      </mesh>
      <mesh rotation-x={-Math.PI / 2} receiveShadow>
        <circleGeometry args={[10.85, 120]} />
        <meshStandardMaterial color="#13535a" roughness={1} />
      </mesh>
      {(
        [
          [10.68, 0.048, "#e6be78"],
          [10.96, 0.25, "#864024"],
          [11.24, 0.095, "#edb45d"],
          [11.4, 0.11, "#5c301e"],
        ] as const
      ).map(([r, t, c]) => (
        <mesh key={r} rotation-x={-Math.PI / 2} position-y={-0.025} receiveShadow>
          <torusGeometry args={[r, t, 12, 120]} />
          <meshStandardMaterial color={c} roughness={0.42} />
        </mesh>
      ))}
      <mesh rotation-x={-Math.PI / 2} position-y={0.012}>
        <ringGeometry args={[10.28, 10.307, 120]} />
        <meshBasicMaterial color="#ccab72" />
      </mesh>
    </group>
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
      <meshStandardMaterial vertexColors flatShading roughness={0.61} side={T.DoubleSide} />
    </mesh>
  );
}

function Boat({ game, id, slot, count }: { game: Game; id: number; slot: number; count: number }) {
  const at = game.players[id]!.at;
  const previous = useRef(at);
  const waypoint = useRef<T.Vector3 | null>(null);
  const boat = useRef<T.Group>(null);
  const [, x, z] = chart[at]!;
  const scale = Math.min(1, 2.08 / count);
  const offset = (slot - (count - 1) / 2) * 1.34 * scale;
  const target = new T.Vector3(x + offset, quay + 0.165 * scale, z + 0.82);
  const start = useRef(target);
  const progress = useRef(1);
  const launch = useRef(start.current.clone());
  useLayoutEffect(() => {
    // A tug actually visits the highlighted crossing on a two-leg trip.
    const via =
      id === game.active && game.landed && previous.current !== at
        ? passages(game, previous.current).get(at)
        : null;
    waypoint.current =
      via == null ? null : new T.Vector3(chart[via]![1], quay + 0.92, chart[via]![2] + 0.82);
    previous.current = at;
    launch.current.copy(boat.current!.position);
    progress.current = reduced || launch.current.distanceTo(target) < 0.01 ? 1 : 0;
  }, [at, offset, scale]);
  useFrame(({ clock }, dt) => {
    const node = boat.current!;
    const via = waypoint.current;
    progress.current = Math.min(1, progress.current + dt * (via ? 1.12 : 1.65));
    const first = via && progress.current < 0.5;
    const t = via ? progress.current * 2 - (first ? 0 : 1) : progress.current;
    node.position.lerpVectors(
      first ? launch.current : (via ?? launch.current),
      first ? via : target,
      t * t * (3 - 2 * t),
    );
    node.position.y += Math.sin(t * Math.PI) * 1.25;
    node.rotation.z = 0.16 * Math.sin(t * Math.PI * 2);
    node.rotation.y = 0.43 + 0.15 * Math.sin(clock.elapsedTime * 0.91 + id);
  });
  return (
    <group ref={boat} position={start.current} scale={scale}>
      <Model name="tug" paint={colors[id]} />
      <mesh castShadow receiveShadow scale-z={0.72} position-y={-0.08}>
        <cylinderGeometry args={[0.63, 0.67, 0.17, 32]} />
        <meshStandardMaterial color={colors[id]} roughness={0.44} />
      </mesh>
      <mesh rotation-x={-Math.PI / 2} scale-y={0.72} position-y={-0.015}>
        <torusGeometry args={[0.62, 0.028, 8, 32]} />
        <meshStandardMaterial color="#ffc459" roughness={0.33} />
      </mesh>
    </group>
  );
}

// Keep the painted harbor up through shader compilation, even in demand mode.
function revealChart(this: T.Mesh, renderer: T.WebGLRenderer) {
  renderer.domElement.dataset.ready = "true";
  this.onAfterRender = T.Mesh.prototype.onAfterRender;
}

function Windmill() {
  const blades = useRef<T.Group>(null);
  useFrame(({ clock }) => {
    blades.current!.rotation.z = -clock.elapsedTime * 0.85;
  });
  return (
    <>
      <Model name="mill" />
      <group ref={blades} position-y={0.957}>
        <group position-y={-0.957}>
          <Model name="rotor" />
        </group>
      </group>
    </>
  );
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
            <Windmill />
          </group>
          <group position={[0.58, 0, 0.25]} rotation-y={-0.53} scale={1.02}>
            <Model name="house" />
          </group>
        </>
      )}
    </>
  );
}

// Keep the crown above the houses so ownership reads from low angles.
function Ferry({ color, focus }: { color?: string; focus: boolean }) {
  const paint = color ?? "#0ee6dc";
  return (
    <group>
      {[-0.48, 0.48].map((x) => (
        <group key={x} position-x={x}>
          <mesh position-y={0.67} castShadow>
            <cylinderGeometry args={[0.086, 0.12, 1.24, 8]} />
            <meshStandardMaterial color="#653526" />
          </mesh>
          <mesh position-y={1.4}>
            <sphereGeometry args={[0.137, 10, 8]} />
            <meshStandardMaterial color="#ffce62" />
          </mesh>
        </group>
      ))}
      <mesh position-y={1.12} castShadow>
        <boxGeometry args={[1.29, 0.38, 0.23]} />
        <meshStandardMaterial color={paint} emissive={paint} emissiveIntensity={0.44} />
      </mesh>
      <mesh position-y={1.31}>
        <boxGeometry args={[1.31, 0.06, 0.27]} />
        <meshBasicMaterial color={focus ? "#64fff1" : "#ffe7a3"} />
      </mesh>
    </group>
  );
}

function MapScene({ game, choices, links }: { game: Game; choices: number[]; links: Route[] }) {
  const marker = useRef<T.Group>(null);
  useFrame(({ clock }) => {
    marker.current!.rotation.y = clock.elapsedTime * 0.52;
  });
  const ground = useMemo(landscape, []);

  return (
    <>
      <color attach="background" args={["#180f1b"]} />
      <directionalLight position={[4, 4, 10]} intensity={1.44} color="#ffe7cc" />
      <hemisphereLight args={["#d5eaff", "#e5c7d1", 1.29]} />
      <directionalLight
        position={[-9, 11, -6]}
        color="#fff0da"
        intensity={3.58}
        castShadow
        shadow-mapSize={[2048, 2048]}
        shadow-camera-left={-11}
        shadow-camera-right={11}
        shadow-camera-top={11}
        shadow-camera-bottom={-11}
        shadow-camera-far={31}
        shadow-normalBias={0.014}
        shadow-bias={-0.0004}
        shadow-radius={4}
      />
      <Table />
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
      {roads.map(({ x, z, rotation, length }, i) => {
        const { lit, owner, focus } = links[i]!;
        return (
          <group key={i} position={[x, quay + 0.064, z]} rotation-y={rotation}>
            <mesh castShadow receiveShadow>
              <boxGeometry args={[length, 0.155, 0.246]} />
              <meshStandardMaterial color="#964b27" />
            </mesh>
            {focus && !game.landed && (
              <mesh>
                <tubeGeometry
                  args={[
                    new T.QuadraticBezierCurve3(
                      new T.Vector3(-length / 2, 0.4, 0),
                      new T.Vector3(0, 3.6, 0),
                      new T.Vector3(length / 2, 0.4, 0),
                    ),
                    22,
                    0.055,
                    6,
                    false,
                  ]}
                />
                <meshBasicMaterial color="#fff99e" />
              </mesh>
            )}
            {(owner || (focus && game.landed)) && <Ferry color={owner} focus={focus} />}
            <mesh position-y={0.087}>
              <boxGeometry args={[length - 0.046, 0.04, focus || owner ? 0.31 : 0.185]} />
              <meshStandardMaterial
                color={focus ? "#fffdd5" : lit ? "#ffd219" : (owner ?? "#f8c781")}
                emissive={focus ? "#15fee0" : lit ? "#ff7d00" : "#341504"}
              />
            </mesh>
          </group>
        );
      })}
      {chart.map(([, x, z], i) => {
        const owner = game.owners[i]!;
        return (
          <group key={i} position={[x, quay, z]}>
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
        return <Boat key={id} id={id} game={game} slot={grouped.indexOf(p)} count={grouped.length} />;
      })}
    </>
  );
}

function Chart({ links }: { links: Route[] }) {
  const paper = useRef<HTMLCanvasElement>(null);
  useLayoutEffect(() => drawChart(paper.current!, elevation, links), [links]);
  return <canvas aria-hidden="true" ref={paper} width={width * 100} height={height * 100} />;
}

export function Board({
  game,
  choices,
  select,
  selected,
  showcase = false,
}: {
  showcase?: boolean;
  game: Game;
  choices: number[];
  select: (i: number) => void;
  selected?: number;
}) {
  const links = routeStyle(game, choices, selected);
  const [view] = useState(() => new TableView());
  const board = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState<DOMRectReadOnly>();
  useLayoutEffect(() => {
    const observer = new ResizeObserver(([entry]) => setSize(entry!.contentRect));
    if (board.current) observer.observe(board.current);
    return () => observer.disconnect();
  }, []);
  const webGL = useMemo(() => !!document.createElement("canvas").getContext("webgl2"), []);
  useLayoutEffect(() => {
    if (webGL && !showcase) return view.bind(board.current!);
  }, [view, webGL, showcase]);
  if (showcase && !webGL) return null;
  return (
    <>
      <div
        ref={board}
        aria-hidden={showcase}
        className={"map" + (!webGL ? " paper" : "")}
        style={{ aspectRatio: width / height }}
        onClickCapture={(e) => {
          if (e.detail && view.dragged) e.stopPropagation();
        }}
      >
        {!webGL && <Chart links={links} />}
        {webGL && size && size.width > 0 && (
          <div className="seascape">
            <Canvas
              shadows="percentage"
              dpr={[1, 1.65]}
              frameloop={reduced ? "demand" : "always"}
              camera={{ near: 0.15, far: 115 }}
            >
              <Lens view={view} board={board} box={size} showcase={showcase} />
              <MapScene game={game} choices={choices} links={links} />
            </Canvas>
          </div>
        )}
        {!showcase &&
          chart.map(([name, x, z, k], i) => {
            const ships = game.players.filter((p) => p.at === i);
            const owner = game.owners[i]!;
            return (
              <button
                key={i}
                style={
                  webGL
                    ? undefined
                    : {
                        left: (0.5 + x / width) * 100 + "%",
                        top: (0.5 + (z * elevation - 0.24) / height) * 100 + "%",
                      }
                }
                className="island"
                data-owner={owner >= 0}
                data-choice={choices.includes(i)}
                aria-pressed={selected === i}
                onFocus={(e) => {
                  if (e.currentTarget.matches(":focus-visible") && view.pose.zoom > 1) view.reset(true);
                }}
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
      {webGL && !showcase && <ViewTools view={view} port={selected} />}
    </>
  );
}
