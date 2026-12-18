// Things on the land: stations, price signals, the trains, steam, coins, the result board.
import { useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import { RoundedBox } from "@react-three/drei";
import * as THREE from "three";
import { MAIN, KALSHI, POLY, MAIN_LEN, PALETTE, matched, noTrainX, scroll, span, trainX, uAtX } from "./core";
import { groundHeight } from "./Land";
import { MONO, SANS, SERIF, puffTexture, roundRect, useCanvasTexture } from "./textures";

const glow = (r: number, g: number, b: number) => new THREE.Color(r, g, b);
const DARK = "#24211d";

// ---------- shared bits ----------
function Lamp({ position, h = 3.2 }: { position: [number, number, number]; h?: number }) {
  return (
    <group position={position}>
      <mesh position={[0, h / 2, 0]} castShadow>
        <cylinderGeometry args={[0.06, 0.09, h, 6]} />
        <meshStandardMaterial color={DARK} />
      </mesh>
      <mesh position={[0, h + 0.12, 0]}>
        <sphereGeometry args={[0.2, 12, 8]} />
        <meshBasicMaterial color={glow(3.2, 2.3, 1.2)} toneMapped={false} />
      </mesh>
      <pointLight position={[0, h, 0.3]} color="#ffc27a" intensity={6} distance={7} decay={2} />
    </group>
  );
}

function Sign({ w, h, draw, deps, position, rotation }: { w: number; h: number; draw: (g: CanvasRenderingContext2D, W: number, H: number) => void; deps: unknown[]; position: [number, number, number]; rotation?: [number, number, number] }) {
  const tex = useCanvasTexture(Math.round(w * 200), Math.round(h * 200), draw, deps);
  return (
    <mesh position={position} rotation={rotation}>
      <planeGeometry args={[w, h]} />
      <meshStandardMaterial map={tex} roughness={0.6} transparent />
    </mesh>
  );
}

// ---------- stations ----------
function Platform({ x0, x1, z, edge }: { x0: number; x1: number; z: number; edge: number }) {
  // platform behind the track: its front edge is at z = edge
  const w = x1 - x0;
  const d = Math.abs(z - edge) * 2;
  const cx = (x0 + x1) / 2;
  return (
    <group>
      <mesh position={[cx, 0.42, z]} castShadow receiveShadow>
        <boxGeometry args={[w, 0.84, d]} />
        <meshStandardMaterial color="#d9cbb3" roughness={0.9} />
      </mesh>
      <mesh position={[cx, 0.855, edge - 0.14]}>
        <boxGeometry args={[w, 0.03, 0.26]} />
        <meshStandardMaterial color={PALETTE.lime} emissive={PALETTE.lime} emissiveIntensity={0.15} />
      </mesh>
    </group>
  );
}

function Canopy({ x0, x1, z }: { x0: number; x1: number; z: number }) {
  const posts: number[] = [];
  for (let x = x0 + 1.5; x <= x1 - 1.5; x += 4.5) posts.push(x);
  return (
    <group>
      {posts.map((x) => (
        <mesh key={x} position={[x, 2.3, z - 0.8]} castShadow>
          <cylinderGeometry args={[0.09, 0.09, 3, 8]} />
          <meshStandardMaterial color={DARK} />
        </mesh>
      ))}
      <mesh position={[(x0 + x1) / 2, 3.86, z]} rotation-x={-0.08} castShadow receiveShadow>
        <boxGeometry args={[x1 - x0, 0.16, 3.8]} />
        <meshStandardMaterial color="#2c2823" roughness={0.7} />
      </mesh>
      <mesh position={[(x0 + x1) / 2, 3.95, z + 1.9]}>
        <boxGeometry args={[x1 - x0, 0.22, 0.08]} />
        <meshStandardMaterial color={PALETTE.lime} />
      </mesh>
    </group>
  );
}

function StationHouse({ position, title, sub, roof }: { position: [number, number, number]; title: string; sub: string; roof: string }) {
  return (
    <group position={position}>
      <mesh position={[0, 2, 0]} castShadow receiveShadow>
        <boxGeometry args={[8, 4, 4.4]} />
        <meshStandardMaterial color="#f3e6cf" roughness={0.9} />
      </mesh>
      <mesh position={[0, 4.75, 0]} rotation-y={Math.PI / 4} scale={[1.45, 0.5, 0.82]} castShadow>
        <coneGeometry args={[4.4, 3, 4]} />
        <meshStandardMaterial color={roof} flatShading roughness={0.8} />
      </mesh>
      {[-2.6, -0.9, 0.9, 2.6].map((x) => (
        <mesh key={x} position={[x, 1.7, 2.21]}>
          <planeGeometry args={[0.85, 1.3]} />
          <meshBasicMaterial color={glow(2.4, 1.7, 0.85)} toneMapped={false} />
        </mesh>
      ))}
      <Sign
        w={5.6}
        h={1.05}
        position={[0, 3.35, 2.23]}
        deps={[title, sub]}
        draw={(g, W, H) => {
          g.fillStyle = "#1f1c18";
          roundRect(g, 0, 0, W, H, 26);
          g.fill();
          g.fillStyle = "#f6eddc";
          g.font = `700 ${H * 0.5}px ${SERIF}`;
          g.textBaseline = "middle";
          g.fillText(title, 40, H * 0.5);
          g.fillStyle = "#c6ff3a";
          g.font = `600 ${H * 0.22}px ${MONO}`;
          g.textAlign = "right";
          g.fillText(sub, W - 40, H * 0.52);
        }}
      />
    </group>
  );
}

export function FirstStation() {
  return (
    <group>
      <Platform x0={-9} x1={11} z={-2.75} edge={-1.15} />
      <Canopy x0={-8} x1={10} z={-2.9} />
      <StationHouse position={[1, 0, -7.4]} title="Your bet" sub="PLATFORM 1 · SHARP" roof="#c4553d" />
      <Lamp position={[-8.2, 0.84, -1.9]} />
      <Lamp position={[10.2, 0.84, -1.9]} />
      {/* bench */}
      <group position={[4, 0.84, -3.6]}>
        <mesh position={[0, 0.45, 0]} castShadow>
          <boxGeometry args={[1.8, 0.1, 0.5]} />
          <meshStandardMaterial color="#8a5a3a" />
        </mesh>
        <mesh position={[0, 0.8, -0.22]} castShadow>
          <boxGeometry args={[1.8, 0.5, 0.08]} />
          <meshStandardMaterial color="#8a5a3a" />
        </mesh>
      </group>
    </group>
  );
}

// ---------- price signals at the junction ----------
type Prices = { sharp: number; polymarket: number; kalshi: number };
const VENUES = {
  sharp: { name: "SHARP", note: "other side · no fee", color: "#c6ff3a" },
  polymarket: { name: "Polymarket", note: "via Jupiter · +2% fee", color: "#9da2ff" },
  kalshi: { name: "Kalshi", note: "via DFlow · + fee", color: "#5fe0bd" },
} as const;

function nearX(c: THREE.Curve<THREE.Vector3>, x: number) {
  let best = c.getPointAt(0);
  let bt = c.getTangentAt(0);
  for (let i = 0; i <= 400; i++) {
    const p = c.getPointAt(i / 400);
    if (Math.abs(p.x - x) < Math.abs(best.x - x)) {
      best = p;
      bt = c.getTangentAt(i / 400);
    }
  }
  return { p: best, t: bt };
}

function Board({ venue, price, best, curve, h }: { venue: keyof typeof VENUES; price: number; best: boolean; curve: THREE.Curve<THREE.Vector3>; h: number }) {
  const { p } = useMemo(() => nearX(curve, 43), [curve]);
  const v = VENUES[venue];
  const lamp = useRef<THREE.MeshBasicMaterial>(null);
  useFrame(() => {
    // the cheapest signal turns lime as the train reaches the junction
    const on = span(scroll.smooth, 0.22, 0.3);
    if (lamp.current) lamp.current.color.copy(best ? new THREE.Color(0.6, 0.5, 0.4).lerp(glow(1.6, 3, 0.4), on) : glow(2.2, 0.5, 0.3));
  });
  return (
    <group position={[p.x, 0, p.z - 1.9]}>
      {[-1.7, 1.7].map((x) => (
        <mesh key={x} position={[x, h / 2, 0]} castShadow>
          <cylinderGeometry args={[0.08, 0.08, h, 6]} />
          <meshStandardMaterial color={DARK} />
        </mesh>
      ))}
      <mesh position={[0, h + 0.95, -0.05]} castShadow>
        <boxGeometry args={[4.1, 2, 0.16]} />
        <meshStandardMaterial color="#1b1916" roughness={0.6} />
      </mesh>
      <Sign
        w={3.9}
        h={1.82}
        position={[0, h + 0.95, 0.04]}
        deps={[venue, price, best]}
        draw={(g, W, H) => {
          g.fillStyle = "#1b1916";
          g.fillRect(0, 0, W, H);
          g.fillStyle = v.color;
          g.font = `700 ${H * 0.19}px ${SERIF}`;
          g.textBaseline = "top";
          g.fillText(v.name, 44, 34);
          g.fillStyle = "#f6eddc";
          g.font = `700 ${H * 0.42}px ${MONO}`;
          g.fillText(`$${price.toFixed(3)}`, 40, H * 0.32);
          g.fillStyle = "rgba(246,237,220,.6)";
          g.font = `500 ${H * 0.085}px ${MONO}`;
          g.fillText(v.note, 46, H * 0.8);
          if (best) {
            g.fillStyle = "#c6ff3a";
            roundRect(g, W - 290, 34, 250, 64, 32);
            g.fill();
            g.fillStyle = "#1b1916";
            g.font = `700 ${H * 0.075}px ${MONO}`;
            g.textAlign = "center";
            g.fillText("CHEAPEST", W - 165, 50);
          }
        }}
      />
      <mesh position={[2.25, h + 1.75, 0.05]}>
        <sphereGeometry args={[0.18, 12, 8]} />
        <meshBasicMaterial ref={lamp} toneMapped={false} />
      </mesh>
    </group>
  );
}

export function Signals({ prices }: { prices: Prices }) {
  const best = (Object.entries(prices) as [keyof Prices, number][]).sort((a, b) => a[1] - b[1])[0][0];
  return (
    <group>
      <Board venue="sharp" price={prices.sharp} best={best === "sharp"} curve={MAIN} h={1.6} />
      <Board venue="kalshi" price={prices.kalshi} best={best === "kalshi"} curve={KALSHI} h={2.9} />
      <Board venue="polymarket" price={prices.polymarket} best={best === "polymarket"} curve={POLY} h={4.2} />
    </group>
  );
}

export function VenueStations() {
  const k = KALSHI.getPointAt(1);
  const pm = POLY.getPointAt(1);
  return (
    <group>
      <StationHouse position={[k.x + 1, groundHeight(k.x, k.z - 5) - 0.3, k.z - 5]} title="Kalshi" sub="EXCHANGE" roof="#2fa384" />
      <StationHouse position={[pm.x - 1, groundHeight(pm.x, pm.z - 5) - 0.3, pm.z - 5]} title="Polymarket" sub="VIA JUPITER" roof="#5f63d8" />
    </group>
  );
}
