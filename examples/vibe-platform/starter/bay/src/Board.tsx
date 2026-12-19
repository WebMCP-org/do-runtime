import { useLayoutEffect, useMemo, useRef } from "react";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import * as T from "three";
import { chart, lanes, cargo, colors, type Game } from "./rules";
import { models } from "./models";

const width = 15.1,
  height = 11.05;
const elevation = 0.81;
const pitch = Math.asin(elevation);
const islands = chart.map(([, x, z]) => new T.Vector2(x, z));
const tint = ["#258051", "#cd7322", "#4588bc", "#193e51"];
const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
const water = `
varying vec2 p;
uniform float time;
uniform vec2 islands[13];
void main(){
  vec2 uv=p*.12;
  float swell=sin(p.x*3.+p.y+time)+.6*sin(p.y*5.+time*.8)+.7*cos(p.x-p.y*4.-time*.35);
  float depth=200.;
  for(int i=0;i<13;i++){
    vec2 d=(p-islands[i])*vec2(1.,1.12);
    depth=min(depth,length(d));
  }
  float t=depth+.045*swell;
  float caustic=sin(p.x*7.+p.y*14.+swell+time)+sin(p.y*24.+p.x*3.-time*.7)+sin(19.*p.y-1.6*p.x+swell);
  vec3 sea=mix(vec3(.06,.54,.62),vec3(.01,.27,.44),smoothstep(-.6,5.,t+1.1*uv.y));
  sea=mix(sea,vec3(.08,.72,.64),.6*(1.-smoothstep(1.,1.78,t)));
  sea+=vec3(.07,.085,.05)*(1.-smoothstep(1.31,1.34,t));
  sea+=vec3(.42)*(1.-smoothstep(.0,.047,abs(t-1.16-.07*sin(time*1.8+3.*swell))));
  sea+=vec3(.28)*smoothstep(2.59,2.95,caustic);
  sea+=.011*swell;
  sea=mix(sea,vec3(.0152,.3185,.429),smoothstep(.88,1.,max(abs(p.x)/7.55,abs(p.y)/6.82)));
  gl_FragColor=vec4(sea,1.);
  #include <colorspace_fragment>
}`;

function Sea() {
  const uniforms = useMemo(() => ({ time: { value: 0 }, islands: { value: islands } }), []);
  useFrame(({ clock }) => {
    uniforms.time.value = clock.elapsedTime;
  });
  return (
    <mesh rotation-x={-Math.PI / 2} receiveShadow>
      <planeGeometry args={[50, 50]} />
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
  const target = new T.Vector3(x + 0.68 + offset, 0.03, z + 0.95);
  const start = useRef(target);
  useFrame(({ clock }, dt) => {
    const node = boat.current!;
    node.position.lerp(target, reduced ? 1 : 1 - Math.exp(-dt * 6.2));
    node.rotation.z = 0.071 * Math.sin(clock.elapsedTime * 2.3 + id);
    node.rotation.y = -1.05 + 0.15 * Math.sin(clock.elapsedTime * 0.91 + id);
  });
  return (
    <group ref={boat} position={start.current} scale={0.84}>
      <Model name="cutter" paint={colors[id]} />
      <mesh rotation-x={-Math.PI / 2} scale={[0.42, 0.78, 1]}>
        <circleGeometry args={[1, 16]} />
        <meshBasicMaterial color="#104556" transparent opacity={0.35} />
      </mesh>
    </group>
  );
}

function MapScene({ game, choices }: { game: Game; choices: number[] }) {
  const camera = useThree((s) => s.camera);
  const size = useThree((s) => s.size);
  const zoom = size.width / width;
  const marker = useRef<T.Group>(null);
  useFrame(({ clock }) => {
    marker.current!.rotation.y = clock.elapsedTime * 0.52;
  });
  const dots = useMemo(
    () =>
      lanes.map(([from, to]) => {
        const a = islands[from]!,
          b = islands[to]!,
          distance = a.distanceTo(b);
        const path = new T.BufferGeometry().setFromPoints(
          [a, b].map((p) => new T.Vector3(p.x, 0.025, p.y)),
        );
        path.setAttribute("lineDistance", new T.Float32BufferAttribute([0, distance], 1));
        return path;
      }),
    [],
  );
  useLayoutEffect(() => {
    camera.zoom = zoom;
    camera.updateProjectionMatrix();
  }, [camera, zoom]);
  const at = game.players[game.active]?.at;
  return (
    <>
      <hemisphereLight args={["#fff6e0", "#94c1d0", 1.8]} />
      <directionalLight
        position={[-5, 9, 4]}
        color="#fff0ce"
        intensity={2.15}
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
      <Sea />
      {dots.map((line, i) => {
        const [a, b] = lanes[i]!;
        const bright = (at === a && choices.includes(b)) || (at === b && choices.includes(a));
        return (
          <lineSegments key={i} geometry={line}>
            <lineDashedMaterial
              color={bright ? "#fffabd" : "#ecffff"}
              transparent
              opacity={bright ? 1 : 0.68}
              dashSize={0.13}
              gapSize={0.084}
            />
          </lineSegments>
        );
      })}
      {chart.map(([, x, z, kind], i) => {
        const owner = game.owners[i]!;
        return (
          <group key={i} position={[x, 0, z]}>
            <mesh rotation-x={-Math.PI / 2} position={[0.08, 0.01, 0.025]} scale={[1.19, 1, 1]}>
              <circleGeometry args={[1, 20]} />
              <meshBasicMaterial transparent opacity={0.29} color="#12394d" />
            </mesh>
            <Model name="rock" />
            <group
              rotation-y={((i % 5) - 2) * 0.23}
              scale={owner >= 0 ? 0.86 : 1}
              position-y={owner >= 0 ? 0.07 : 0}
            >
              {owner >= 0 ? (
                <Model name="beacon" paint={colors[owner]} />
              ) : (
                <Model
                  name={kind === 0 ? "forest" : kind === 1 ? "quarry" : kind === 2 ? "cove" : "haven"}
                />
              )}
            </group>
            {(owner >= 0 || choices.includes(i)) && (
              <mesh rotation-x={-Math.PI / 2} scale-y={0.91} position-y={0.05}>
                <ringGeometry args={[1.19, 1.24, 56]} />
                <meshBasicMaterial color={owner >= 0 ? colors[owner] : "#fff49c"} />
              </mesh>
            )}
          </group>
        );
      })}
      <group ref={marker} position={[0, 1.905, 0]}>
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
            offset={(grouped.indexOf(p) - (grouped.length - 1) / 2) * 0.81}
          />
        );
      })}
    </>
  );
}

export function Board({
  game,
  choices,
  select,
  selected,
  showcase = false,
}: {
  game: Game;
  choices: number[];
  select: (i: number) => void;
  selected?: number;
  showcase?: boolean;
}) {
  const webGL = useMemo(() => !!document.createElement("canvas").getContext("webgl2"), []);
  return (
    <div className={"map" + (!webGL ? " paper" : "")} style={{ aspectRatio: width / height }}>
      {webGL && (
        <Canvas
          orthographic
          shadows="percentage"
          dpr={[1, 1.75]}
          frameloop={reduced ? "demand" : "always"}
          camera={{
            position: [0, 20 * Math.sin(pitch), 20 * Math.cos(pitch)],
            rotation: [-pitch, 0, 0],
            near: 0.1,
            far: 55,
          }}
        >
          <MapScene game={game} choices={choices} />
        </Canvas>
      )}
      {!showcase &&
        chart.map(([name, x, z, k], i) => {
          const ships = game.players.filter((p) => p.at === i);
          const owner = game.owners[i]!;
          return (
            <button
              key={i}
              style={{
                left: (0.5 + x / width) * 100 + "%",
                top: (0.5 + (z * elevation) / height) * 100 + "%",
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
