import { useEffect, useRef, useState } from "react";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { Shape, Vector2, type Group } from "three";
import { config } from "../server/config";

type Game = { cells: number[][]; player: number; winner: number; revision: number };
const colors = ["#ff7156", "#ffd13e"];
const canRender = !!document.createElement("canvas").getContext("webgl2");
const hosted = location.protocol !== "about:";

const tile = new Shape();
tile
  .moveTo(-0.33, -0.43)
  .lineTo(0.33, -0.43)
  .quadraticCurveTo(0.43, -0.43, 0.43, -0.33)
  .lineTo(0.43, 0.33)
  .quadraticCurveTo(0.43, 0.43, 0.33, 0.43)
  .lineTo(-0.33, 0.43)
  .quadraticCurveTo(-0.43, 0.43, -0.43, 0.33)
  .lineTo(-0.43, -0.33)
  .quadraticCurveTo(-0.43, -0.43, -0.33, -0.43);
const rim = [
  [0, 0],
  [0.35, 0],
  [0.39, 0.03],
  [0.39, 0.16],
  [0.38, 0.19],
  [0.35, 0.2],
  [0.32, 0.2],
  [0.3, 0.18],
  [0, 0.18],
].map(([x, y]) => new Vector2(x, y));

function Disc({ player, level }: { player: number; level: number }) {
  const piece = useRef<Group>(null);
  const floor = level * 0.205;
  const speed = useRef(0);
  const [height] = useState(() => (matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 0.6));
  useFrame(({ invalidate }, delta) => {
    const position = piece.current!.position;
    if (position.y <= floor && speed.current === 0) return;
    const dt = Math.min(delta, 1 / 30);
    speed.current -= 18 * dt;
    position.y += speed.current * dt;
    if (position.y < floor) {
      position.y = floor;
      speed.current = speed.current < -1 ? -0.24 * speed.current : 0;
    }
    invalidate();
  });
  return (
    <group ref={piece} position={[0, floor + height, 0]}>
      <mesh castShadow>
        <latheGeometry args={[rim, 48]} />
        <meshStandardMaterial color={player ? "#ffbd00" : "#ff4024"} roughness={0.36} />
      </mesh>
      <mesh position={[0, 0.188, 0]} rotation={[-Math.PI / 2, 0, 0]}>
        <ringGeometry args={[0.145, 0.18, player ? 4 : 36]} />
        <meshBasicMaterial color="#fff2cd" />
      </mesh>
    </group>
  );
}

function Table({ cells }: { cells: number[][] }) {
  const width = useThree((state) => state.size.width);
  const camera = useThree((state) => state.camera);
  const invalidate = useThree((state) => state.invalidate);
  useEffect(() => {
    camera.zoom = width / 3.65;
    camera.updateProjectionMatrix();
    invalidate();
  }, [width, camera, invalidate]);
  return (
    <>
      <hemisphereLight intensity={1.6} color="#fffaff" groundColor="#7654ab" />
      <directionalLight position={[-3, 6, 1]} intensity={2.1} castShadow />
      {cells.map((stack, index) => (
        <group key={index} position={[(index % 3) - 1, 0, Math.floor(index / 3) - 1]}>
          <mesh position={[0, -0.155, 0]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
            <extrudeGeometry
              args={[tile, { depth: 0.12, bevelThickness: 0.035, bevelSize: 0.035, bevelSegments: 3 }]}
            />
            <meshStandardMaterial color="#fbf0cf" />
          </mesh>
          {stack.map((player, i) => (
            <Disc key={i} player={player} level={i} />
          ))}
        </group>
      ))}
    </>
  );
}

export function App({ endpoint = "/api/game" } = {}) {
  const [game, setGame] = useState<Game>();
  const [error, setError] = useState("");
  const [flat, setFlat] = useState(!canRender);
  const [pending, setPending] = useState(false);
  async function update(move?: object) {
    if (move) setPending(true);
    try {
      const response = await fetch(
        endpoint,
        move
          ? {
              method: "POST",
              body: JSON.stringify({ ...move, revision: game?.revision }),
            }
          : {},
      );
      if (!response.ok && response.status !== 409) throw new Error();
      const state = await response.json();
      setGame((old) => (!old || old.revision < state.revision ? state : old));
      if (move) setError(response.ok ? "" : "Another move landed first. Check the board.");
    } catch {
      setError("Lost connection. Reload to rejoin.");
    } finally {
      if (move) setPending(false);
    }
  }
  useEffect(() => {
    void update();
    if (!hosted) return;
    let timer: number;
    let socket: WebSocket;
    function connect() {
      socket = new WebSocket(endpoint);
      socket.onopen = () => void update();
      socket.onmessage = ({ data }) => {
        const message = JSON.parse(data);
        if (message.type === "cf_agent_state") {
          const state: Game = message.state;
          setGame((old) => (!old || old.revision < state.revision ? state : old));
        }
      };
      socket.onclose = () => {
        timer = window.setTimeout(connect, 3000);
      };
    }
    connect();
    return () => {
      clearTimeout(timer);
      socket.onclose = null;
      socket.close();
    };
  }, []);
  const { players } = config;
  return (
    <main>
      <small>{hosted ? "Shared board" : "Pass and play"} · 2 players</small>
      <h1>{config.title}</h1>
      <p>Take turns stacking discs, two per square. Own three tops in a row to win.</p>
      {error && <p role="alert">{error}</p>}
      {game && (
        <>
          <h2 role="status" style={{ color: colors[game.winner < 0 ? game.player : game.winner] }}>
            {game.winner === -1
              ? players[game.player] + "’s turn"
              : game.winner === 2
                ? "Draw!"
                : players[game.winner] + " wins!"}
          </h2>
          <div className="board" data-flat={flat}>
            {!flat && (
              <Canvas shadows orthographic camera={{ position: [0, 6, 3], zoom: 100 }} frameloop="demand">
                <Table cells={game.cells} />
              </Canvas>
            )}
            <div className="grid">
              {game.cells.map((stack, i) => (
                <button
                  key={i}
                  aria-label={`Square ${i + 1}, ${stack.map((p) => players[p]).join(" then ") || "empty"}`}
                  onClick={() => update({ cell: i })}
                  disabled={pending || stack.length === 2 || game.winner !== -1}
                >
                  {stack.map((p, j) => (
                    <b key={j} style={{ background: colors[p] }}>
                      {p + 1}
                    </b>
                  ))}
                </button>
              ))}
            </div>
          </div>
          <footer>
            {canRender && (
              <button onClick={() => setFlat(!flat)}>{flat ? "3D board" : "Flat board"}</button>
            )}
            <button disabled={pending} onClick={() => update({ restart: true })}>
              New round
            </button>
          </footer>
        </>
      )}
    </main>
  );
}
