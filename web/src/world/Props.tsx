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

// ---------- the result station ----------
export function ResultStation({ name, shares }: { name: string; shares: number }) {
  const flip = useRef<THREE.Group>(null);
  useFrame(() => {
    if (flip.current) flip.current.rotation.x = Math.PI * span(scroll.smooth, 0.83, 0.88);
  });
  const face = (g: CanvasRenderingContext2D, W: number, H: number, done: boolean) => {
    g.fillStyle = "#1b1916";
    g.fillRect(0, 0, W, H);
    g.fillStyle = "rgba(246,237,220,.6)";
    g.font = `600 ${H * 0.07}px ${MONO}`;
    g.textBaseline = "top";
    g.fillText("POLYMARKET RESULT · READ FROM SOLANA", 50, 46);
    g.fillStyle = "#f6eddc";
    g.font = `600 ${H * 0.095}px ${SANS}`;
    g.fillText(`${name} wins the 2028 nomination?  (example)`, 50, H * 0.2);
    if (done) {
      g.fillStyle = "#c6ff3a";
      g.font = `800 ${H * 0.42}px ${SERIF}`;
      g.fillText("YES", 46, H * 0.36);
      g.fillStyle = "#f6eddc";
      g.font = `600 ${H * 0.09}px ${MONO}`;
      g.textAlign = "right";
      g.fillText(`${shares} × $1 = $${shares}.00`, W - 50, H * 0.62);
      g.fillStyle = "rgba(246,237,220,.5)";
      g.font = `500 ${H * 0.06}px ${MONO}`;
      g.fillText("paid automatically", W - 50, H * 0.76);
    } else {
      g.fillStyle = "rgba(246,237,220,.35)";
      g.font = `700 ${H * 0.2}px ${MONO}`;
      g.fillText("WAITING…", 46, H * 0.44);
    }
  };
  return (
    <group>
      <Platform x0={100} x1={122} z={3.25} edge={4.85} />
      <Canopy x0={101} x1={113} z={3.1} />
      <Lamp position={[100.6, 0.84, 4.2]} />
      <Lamp position={[121.4, 0.84, 4.2]} />
      {/* result tower */}
      <group position={[100.5, 0, 0.4]}>
        {[-2.6, 2.6].map((x) => (
          <mesh key={x} position={[x, 4, 0]} castShadow>
            <boxGeometry args={[0.35, 8, 0.35]} />
            <meshStandardMaterial color={DARK} />
          </mesh>
        ))}
        <group ref={flip} position={[0, 7.3, 0.1]}>
          <mesh castShadow>
            <boxGeometry args={[6, 3.2, 0.2]} />
            <meshStandardMaterial color="#1b1916" />
          </mesh>
          <Sign w={5.8} h={3} position={[0, 0, 0.11]} deps={["wait", name]} draw={(g, W, H) => face(g, W, H, false)} />
          <Sign w={5.8} h={3} position={[0, 0, -0.11]} rotation={[Math.PI, 0, 0]} deps={["yes", name, shares]} draw={(g, W, H) => face(g, W, H, true)} />
        </group>
      </group>
    </group>
  );
}

// ---------- trains ----------
const Wheel = ({ x, z, r }: { x: number; z: number; r: number }) => (
  <group position={[x, r + 0.2, z]} userData={{ wheel: true }}>
    <mesh rotation-x={Math.PI / 2} castShadow>
      <cylinderGeometry args={[r, r, 0.14, 16]} />
      <meshStandardMaterial color="#2a2622" metalness={0.5} roughness={0.5} />
    </mesh>
    <mesh position={[0, 0, z > 0 ? 0.08 : -0.08]} rotation-x={Math.PI / 2}>
      <boxGeometry args={[r * 1.6, 0.03, 0.12]} />
      <meshStandardMaterial color={PALETTE.lime} />
    </mesh>
  </group>
);

function Loco({ body = PALETTE.lime, cab = "#25302a" }: { body?: string; cab?: string }) {
  return (
    <group>
      {[-1.15, 0.15, 1.35].flatMap((x) => [-0.67, 0.67].map((z) => <Wheel key={`${x}${z}`} x={x} z={z} r={0.42} />))}
      <mesh position={[0, 0.98, 0]} castShadow>
        <boxGeometry args={[4.1, 0.3, 1.25]} />
        <meshStandardMaterial color="#26221e" />
      </mesh>
      <mesh position={[0.75, 1.68, 0]} rotation-z={Math.PI / 2} castShadow>
        <cylinderGeometry args={[0.64, 0.64, 2.3, 24]} />
        <meshStandardMaterial color={body} roughness={0.38} metalness={0.1} />
      </mesh>
      {[0.05, 0.75, 1.45].map((x) => (
        <mesh key={x} position={[x, 1.68, 0]} rotation-z={Math.PI / 2}>
          <cylinderGeometry args={[0.66, 0.66, 0.07, 24]} />
          <meshStandardMaterial color="#26221e" />
        </mesh>
      ))}
      <mesh position={[2.02, 1.68, 0]} rotation-z={Math.PI / 2} castShadow>
        <cylinderGeometry args={[0.66, 0.66, 0.36, 24]} />
        <meshStandardMaterial color="#26221e" roughness={0.6} />
      </mesh>
      <mesh position={[1.72, 2.55, 0]} castShadow>
        <cylinderGeometry args={[0.24, 0.17, 0.78, 12]} />
        <meshStandardMaterial color="#26221e" />
      </mesh>
      <mesh position={[0.85, 2.32, 0]} castShadow>
        <sphereGeometry args={[0.3, 16, 10]} />
        <meshStandardMaterial color="#d9b25a" metalness={0.6} roughness={0.3} />
      </mesh>
      <mesh position={[-1.05, 1.9, 0]} castShadow>
        <boxGeometry args={[1.35, 1.55, 1.45]} />
        <meshStandardMaterial color={cab} roughness={0.55} />
      </mesh>
      {[-0.735, 0.735].map((z) => (
        <mesh key={z} position={[-1.0, 2.15, z]} rotation-y={z > 0 ? 0 : Math.PI}>
          <planeGeometry args={[0.7, 0.55]} />
          <meshBasicMaterial color={glow(1.6, 1.1, 0.55)} toneMapped={false} />
        </mesh>
      ))}
      <RoundedBox args={[1.7, 0.16, 1.7]} radius={0.06} position={[-1.05, 2.74, 0]} castShadow>
        <meshStandardMaterial color="#1d1a17" />
      </RoundedBox>
      <mesh position={[2.22, 0.98, 0]}>
        <boxGeometry args={[0.16, 0.36, 1.45]} />
        <meshStandardMaterial color={PALETTE.coral} />
      </mesh>
      <mesh position={[2.22, 1.95, 0]}>
        <sphereGeometry args={[0.15, 12, 8]} />
        <meshBasicMaterial color={glow(3.4, 2.9, 1.8)} toneMapped={false} />
      </mesh>
    </group>
  );
}

function Wagon({ kind, name = "", shares = 0 }: { kind: "yes" | "no"; name?: string; shares?: number }) {
  const yes = kind === "yes";
  const tex = useCanvasTexture(
    760,
    200,
    (g, W, H) => {
      g.fillStyle = yes ? "#1d1a17" : "#fff3e4";
      g.font = `800 ${H * 0.62}px ${SERIF}`;
      g.textBaseline = "middle";
      g.fillText(yes ? "YES" : "NO", 20, H * 0.52);
      g.font = `600 ${H * 0.15}px ${MONO}`;
      g.textAlign = "right";
      g.fillText(yes ? `${name.split(" ").pop()!.toUpperCase()} · $10` : "SOMEONE ELSE", W - 20, H * 0.36);
      g.globalAlpha = 0.65;
      g.fillText(yes ? `${shares} SHARES` : "THE OTHER SIDE", W - 20, H * 0.66);
    },
    [kind, name, shares],
  );
  return (
    <group>
      {[-1.25, -0.6, 0.6, 1.25].flatMap((x) => [-0.62, 0.62].map((z) => <Wheel key={`${x}${z}`} x={x} z={z} r={0.32} />))}
      <mesh position={[0, 0.9, 0]} castShadow>
        <boxGeometry args={[3.8, 0.26, 1.2]} />
        <meshStandardMaterial color="#26221e" />
      </mesh>
      <RoundedBox args={[3.7, 1.3, 1.5]} radius={0.12} position={[0, 1.72, 0]} castShadow receiveShadow>
        <meshStandardMaterial color={yes ? "#f6eddc" : PALETTE.coral} roughness={0.55} />
      </RoundedBox>
      <mesh position={[0, 1.18, 0]}>
        <boxGeometry args={[3.72, 0.14, 1.52]} />
        <meshStandardMaterial color={yes ? PALETTE.lime : "#2a1f1a"} />
      </mesh>
      <RoundedBox args={[3.9, 0.18, 1.72]} radius={0.07} position={[0, 2.44, 0]} castShadow>
        <meshStandardMaterial color="#2a2621" />
      </RoundedBox>
      {[0.76, -0.76].map((z) => (
        <mesh key={z} position={[0, 1.84, z]} rotation-y={z > 0 ? 0 : Math.PI}>
          <planeGeometry args={[3.2, 0.84]} />
          <meshStandardMaterial map={tex} transparent roughness={0.6} />
        </mesh>
      ))}
    </group>
  );
}

const _p = new THREE.Vector3();
const _t = new THREE.Vector3();
function place(o: THREE.Object3D | null, u: number, flip = false) {
  if (!o) return;
  const uu = THREE.MathUtils.clamp(u, 0, 1);
  MAIN.getPointAt(uu, _p);
  MAIN.getTangentAt(uu, _t);
  o.position.set(_p.x, 0, _p.z);
  o.rotation.y = Math.atan2(-_t.z, _t.x) + (flip ? Math.PI : 0);
}
function spin(o: THREE.Object3D | null, a: number) {
  o?.traverse((c) => {
    if (c.userData.wheel) c.rotation.z = -a;
  });
}

export function Trains({ name, shares }: { name: string; shares: number }) {
  const loco = useRef<THREE.Group>(null);
  const yes = useRef<THREE.Group>(null);
  const no = useRef<THREE.Group>(null);
  const noLoco = useRef<THREE.Group>(null);
  const steam = useRef<THREE.Group>(null);
  const last = useRef(0);
  const puffs = useMemo(() => Array.from({ length: 34 }, () => ({ age: 99, x: 0, y: 0, z: 0, vx: 0 })), []);
  const tex = puffTexture();
  const chimney = new THREE.Vector3();
  let acc = 0;

  useFrame((_, dt) => {
    const p = scroll.smooth;
    const x = trainX(p);
    const u = uAtX(x);
    const gap = 4.25 / MAIN_LEN;
    place(loco.current, u);
    place(yes.current, u - gap);
    const m = matched(p);
    if (no.current) {
      no.current.visible = m || (p > 0.36 && p < 0.62);
      if (m) place(no.current, u - gap * 2);
    }
    if (noLoco.current) noLoco.current.visible = p > 0.36 && !m;
    if (!m && p > 0.36) {
      const nx = noTrainX(p);
      place(noLoco.current, uAtX(nx), true);
      place(no.current, uAtX(nx + 4.25), true);
    }
    spin(loco.current, x / 0.42);
    spin(yes.current, x / 0.32);
    spin(no.current, x / 0.32);
    spin(noLoco.current, noTrainX(p) / 0.42);

    // steam while moving
    const speed = Math.abs(x - last.current) / Math.max(dt, 1e-3);
    last.current = x;
    acc += Math.min(speed, 30) * dt * 0.9 + dt * 0.6;
    if (loco.current && (x < 70 || x > 90.8)) {
      while (acc > 1) {
        acc -= 1;
        const f = puffs.find((q) => q.age > 2.4);
        if (!f || !loco.current) break;
        chimney.set(1.72, 3.0, 0);
        loco.current.localToWorld(chimney);
        Object.assign(f, { age: 0, x: chimney.x, y: chimney.y, z: chimney.z, vx: -Math.min(speed, 12) * 0.25 });
      }
    }
    steam.current?.children.forEach((s, i) => {
      const f = puffs[i];
      f.age += dt;
      const a = f.age;
      s.visible = a < 2.4;
      if (!s.visible) return;
      s.position.set(f.x + f.vx * a + a * 0.4, f.y + a * 1.3, f.z - a * 0.3);
      const k = 0.5 + a * 1.1;
      s.scale.set(k, k, 1);
      ((s as THREE.Sprite).material as THREE.SpriteMaterial).opacity = 0.75 * (1 - a / 2.4);
    });
  });

  return (
    <group>
      <group ref={loco}>
        <Loco />
      </group>
      <group ref={yes}>
        <Wagon kind="yes" name={name} shares={shares} />
      </group>
      <group ref={no} visible={false}>
        <Wagon kind="no" />
      </group>
      <group ref={noLoco} visible={false}>
        <Loco body={PALETTE.coral} cab="#3a2a24" />
      </group>
      <group ref={steam}>
        {puffs.map((_, i) => (
          <sprite key={i} visible={false}>
            <spriteMaterial map={tex} color="#fffaf2" transparent depthWrite={false} />
          </sprite>
        ))}
      </group>
    </group>
  );
}

// ---------- payout coins (scroll-driven, so scrolling back reverses them) ----------
export function Coins() {
  const g = useRef<THREE.Group>(null);
  const seeds = useMemo(() => Array.from({ length: 36 }, (_, i) => ({ vx: (Math.sin(i * 12.9) * 0.5 + 0.5) * 5 - 1, vz: Math.cos(i * 7.1) * 1.6, vy: 6 + (Math.sin(i * 3.3) * 0.5 + 0.5) * 4, d: (i % 6) * 0.03 })), []);
  useFrame(() => {
    const p = scroll.smooth;
    const vis = p > 0.86;
    if (!g.current) return;
    g.current.visible = vis;
    if (!vis) return;
    const ox = trainX(p) - 4.25;
    g.current.children.forEach((c, i) => {
      const s = seeds[i];
      const t = Math.max(0, span(p, 0.86 + s.d, 0.96 + s.d) * 1.5);
      const y = Math.max(0.95, 2.6 + s.vy * t - 9 * t * t);
      c.position.set(ox + s.vx * t, y, 6 + s.vz * t);
      c.rotation.set(t * 9 + i, t * 5, y <= 0.95 ? Math.PI / 2 : t * 7);
      c.visible = t > 0;
    });
  });
  return (
    <group ref={g} visible={false}>
      {seeds.map((_, i) => (
        <mesh key={i} castShadow>
          <cylinderGeometry args={[0.26, 0.26, 0.06, 20]} />
          <meshStandardMaterial color="#f0c44c" metalness={0.75} roughness={0.25} emissive="#5a4000" emissiveIntensity={0.3} />
        </mesh>
      ))}
    </group>
  );
}
