// The landscape: sky, clouds, terrain, tracks, the mountain, trees, poles.
import { useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import { uAtX, TRACKS, MAIN, MOUNT, PORTAL_IN, PORTAL_OUT, PALETTE, fbm, noise, rng, trackDistance } from "./core";
import { puffTexture } from "./textures";

// ---------- sky ----------
export const SUN_VISUAL = new THREE.Vector3(0.62, 0.1, -0.78).normalize();
export const FOG = "#f2c9a4";

export function Sky() {
  const mat = useMemo(
    () =>
      new THREE.ShaderMaterial({
        side: THREE.BackSide,
        depthWrite: false,
        fog: false,
        uniforms: {
          sun: { value: SUN_VISUAL },
          zenith: { value: new THREE.Color("#5a82cc") },
          upper: { value: new THREE.Color("#94afe0") },
          low: { value: new THREE.Color("#f6b88e") },
          horizon: { value: new THREE.Color("#ffd8a8") },
          glow: { value: new THREE.Color("#fff0c8") },
        },
        vertexShader: `varying vec3 vDir; void main(){ vDir = normalize(position); vec4 p = modelViewMatrix*vec4(position,1.); gl_Position = projectionMatrix*p; gl_Position.z = gl_Position.w; }`,
        fragmentShader: `
          uniform vec3 sun, zenith, upper, low, horizon, glow; varying vec3 vDir;
          void main(){
            float h = vDir.y;
            vec3 c = mix(horizon, low, smoothstep(-0.02, 0.10, h));
            c = mix(c, upper, smoothstep(0.08, 0.32, h));
            c = mix(c, zenith, smoothstep(0.3, 0.85, h));
            float s = max(dot(normalize(vDir), sun), 0.);
            c += glow * (pow(s, 6.) * 0.45 + pow(s, 64.) * 0.9);
            c = mix(c, horizon * 0.96, smoothstep(0.0, -0.25, h));
            gl_FragColor = vec4(c, 1.);
            #include <tonemapping_fragment>
            #include <colorspace_fragment>
          }`,
      }),
    [],
  );
  return (
    <mesh material={mat} frustumCulled={false} renderOrder={-10}>
      <sphereGeometry args={[900, 32, 16]} />
    </mesh>
  );
}

export function Clouds() {
  const group = useRef<THREE.Group>(null);
  const puffs = useMemo(() => {
    const r = rng(7);
    const out: { p: [number, number, number]; s: number; o: number }[] = [];
    for (let c = 0; c < 26; c++) {
      const cx = -120 + r() * 420;
      const cy = 34 + r() * 55;
      const cz = -190 - r() * 130;
      const n = 6 + Math.floor(r() * 7);
      for (let i = 0; i < n; i++) out.push({ p: [cx + (r() - 0.5) * 60, cy + (r() - 0.5) * 9, cz + (r() - 0.5) * 30], s: 22 + r() * 34, o: 0.5 + r() * 0.35 });
    }
    return out;
  }, []);
  useFrame((_, dt) => {
    if (group.current) group.current.position.x += dt * 0.8;
  });
  const tex = puffTexture();
  return (
    <group ref={group}>
      {puffs.map((c, i) => (
        <sprite key={i} position={c.p} scale={[c.s * 1.6, c.s, 1]}>
          <spriteMaterial map={tex} color="#fff6ec" transparent opacity={Math.min(1, c.o + 0.2)} depthWrite={false} fog={false} />
        </sprite>
      ))}
    </group>
  );
}

// ---------- terrain ----------
const inMountain = (x: number, z: number) => ((x - MOUNT.c.x) / (MOUNT.r.x + 2)) ** 2 + ((z - MOUNT.c.z) / (MOUNT.r.z + 2)) ** 2 < 1;
const POND = { x: 34, z: 16 };

export function groundHeight(x: number, z: number) {
  const d = trackDistance(x, z);
  const base = fbm(x * 0.035, z * 0.035) * 2.6 + 0.6;
  const back = THREE.MathUtils.smoothstep(-z, 22, 130) * (4 + (fbm(x * 0.018 + 4, z * 0.02) + 0.5) * 18);
  const front = -THREE.MathUtils.smoothstep(z, 22, 70) * 2.5;
  const pond = -Math.exp(-(((x - POND.x) ** 2) / 70 + ((z - POND.z) ** 2) / 22)) * 3.2;
  const flat = THREE.MathUtils.smoothstep(d, 2.4, 10);
  return THREE.MathUtils.lerp(-0.14, base + back + front, flat) + pond * THREE.MathUtils.smoothstep(d, 3, 8);
}

export function Terrain() {
  const geo = useMemo(() => {
    const g = new THREE.PlaneGeometry(420, 300, 280, 190);
    g.rotateX(-Math.PI / 2);
    g.translate(60, 0, -95);
    const pos = g.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) pos.setY(i, groundHeight(pos.getX(i), pos.getZ(i)));
    const flat = g.toNonIndexed();
    flat.computeVertexNormals();
    const p = flat.attributes.position as THREE.BufferAttribute;
    const n = flat.attributes.normal as THREE.BufferAttribute;
    const col = new Float32Array(p.count * 3);
    const c = new THREE.Color();
    const grass = PALETTE.grass.map((h) => new THREE.Color(h));
    const sand = new THREE.Color("#c4ad83");
    const rock = new THREE.Color("#a58d72");
    const dry = new THREE.Color("#c7b66d");
    for (let i = 0; i < p.count; i += 3) {
      // one color per triangle, for the faceted look
      const x = (p.getX(i) + p.getX(i + 1) + p.getX(i + 2)) / 3;
      const y = (p.getY(i) + p.getY(i + 1) + p.getY(i + 2)) / 3;
      const z = (p.getZ(i) + p.getZ(i + 1) + p.getZ(i + 2)) / 3;
      const k = (noise(x * 0.08, z * 0.08) + 1) / 2;
      c.copy(grass[Math.floor(k * 3.99)]);
      c.lerp(dry, THREE.MathUtils.clamp((noise(x * 0.02 + 9, z * 0.02) - 0.1) * 1.2, 0, 0.55));
      if (n.getY(i) < 0.82) c.lerp(rock, THREE.MathUtils.smoothstep(0.82 - n.getY(i), 0, 0.25));
      const d = trackDistance(x, z);
      if (d < 3.2) c.lerp(sand, 1 - THREE.MathUtils.smoothstep(d, 2, 3.2));
      if (y < -0.9) c.lerp(new THREE.Color("#8a8a5e"), 0.6);
      c.offsetHSL(0, 0, (Math.random() - 0.5) * 0.025);
      for (let j = 0; j < 3; j++) c.toArray(col, (i + j) * 3);
    }
    flat.setAttribute("color", new THREE.BufferAttribute(col, 3));
    return flat;
  }, []);
  return (
    <>
      <mesh geometry={geo} receiveShadow>
        <meshStandardMaterial vertexColors flatShading roughness={0.95} />
      </mesh>
      {/* the pond by the junction */}
      <mesh rotation-x={-Math.PI / 2} position={[POND.x, -0.75, POND.z]} receiveShadow>
        <circleGeometry args={[11, 40]} />
        <meshStandardMaterial color="#8fb7c2" roughness={0.12} metalness={0.25} transparent opacity={0.92} />
      </mesh>
    </>
  );
}

// ---------- tracks ----------
function ribbon(curve: THREE.Curve<THREE.Vector3>, half: number, skirt: number, y: number, n: number) {
  const pos: number[] = [];
  const idx: number[] = [];
  for (let i = 0; i <= n; i++) {
    const u = i / n;
    const p = curve.getPointAt(u);
    const t = curve.getTangentAt(u);
    const nx = -t.z;
    const nz = t.x;
    pos.push(p.x + nx * skirt, y - 0.22, p.z + nz * skirt, p.x + nx * half, y, p.z + nz * half, p.x - nx * half, y, p.z - nz * half, p.x - nx * skirt, y - 0.22, p.z - nz * skirt);
    if (i < n) {
      const a = i * 4;
      const b = a + 4;
      for (const [q, r] of [
        [0, 1],
        [1, 2],
        [2, 3],
      ])
        idx.push(a + q, b + q, a + r, a + r, b + q, b + r);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

function railCurve(curve: THREE.Curve<THREE.Vector3>, off: number, n: number) {
  const pts: THREE.Vector3[] = [];
  for (let i = 0; i <= n; i++) {
    const u = i / n;
    const p = curve.getPointAt(u);
    const t = curve.getTangentAt(u);
    pts.push(new THREE.Vector3(p.x - t.z * off, 0.2, p.z + t.x * off));
  }
  return new THREE.CatmullRomCurve3(pts);
}

export function Tracks() {
  const { beds, rails, sleepers } = useMemo(() => {
    const beds = TRACKS.map((c) => ribbon(c, 1.35, 2.2, 0.06, Math.ceil(c.getLength() * 1.2)));
    const rails = TRACKS.flatMap((c) => {
      const n = Math.ceil(c.getLength() * 1.5);
      return [-0.62, 0.62].map((o) => new THREE.TubeGeometry(railCurve(c, o, n), n, 0.07, 5, false));
    });
    const mats: THREE.Matrix4[] = [];
    const o = new THREE.Object3D();
    for (const c of TRACKS) {
      const L = c.getLength();
      for (let s = 0; s < L; s += 0.75) {
        const p = c.getPointAt(s / L);
        if (p.x > PORTAL_IN + 1 && p.x < PORTAL_OUT - 1 && c === MAIN) continue;
        const t = c.getTangentAt(s / L);
        o.position.set(p.x, 0.1, p.z);
        o.rotation.set(0, Math.atan2(-t.z, t.x), 0);
        o.updateMatrix();
        mats.push(o.matrix.clone());
      }
    }
    return { beds, rails, sleepers: mats };
  }, []);
  const inst = useRef<THREE.InstancedMesh>(null);
  useMemo(() => {
    queueMicrotask(() => {
      if (!inst.current) return;
      sleepers.forEach((m, i) => inst.current!.setMatrixAt(i, m));
      inst.current.instanceMatrix.needsUpdate = true;
    });
  }, [sleepers]);
  return (
    <group>
      {beds.map((g, i) => (
        <mesh key={i} geometry={g} receiveShadow>
          <meshStandardMaterial color={PALETTE.ballast} roughness={1} />
        </mesh>
      ))}
      <instancedMesh ref={inst} args={[undefined, undefined, sleepers.length]} castShadow receiveShadow>
        <boxGeometry args={[0.32, 0.14, 2.1]} />
        <meshStandardMaterial color="#6e5440" roughness={0.9} />
      </instancedMesh>
      {rails.map((g, i) => (
        <mesh key={i} geometry={g} castShadow>
          <meshStandardMaterial color="#9aa0a6" metalness={0.85} roughness={0.32} />
        </mesh>
      ))}
    </group>
  );
}

// ---------- the mountain ----------
function lump(c: THREE.Vector3, r: THREE.Vector3, amp: number, seed: number, keepPortal: boolean) {
  const g = new THREE.IcosahedronGeometry(1, 6);
  const p = g.attributes.position as THREE.BufferAttribute;
  const v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    const x = c.x + v.x * r.x;
    const y = c.y + v.y * r.y;
    const z = c.z + v.z * r.z;
    let d = fbm(v.x * 2.2 + seed, v.z * 2.2 + v.y * 1.7, 4) * amp + Math.abs(noise(v.x * 5 + seed, v.y * 5)) * amp * 0.35;
    if (keepPortal) d *= THREE.MathUtils.smoothstep(Math.abs(z - 6), 3.4, 7) * 0.9 + THREE.MathUtils.smoothstep(y, 5, 9) * 0.1;
    const len = Math.hypot(v.x * r.x, v.y * r.y, v.z * r.z) || 1;
    p.setXYZ(i, x + ((v.x * r.x) / len) * d, y + ((v.y * r.y) / len) * d, z + ((v.z * r.z) / len) * d);
  }
  g.computeVertexNormals();
  const n = g.attributes.normal as THREE.BufferAttribute;
  const col = new Float32Array(p.count * 3);
  const rock = new THREE.Color("#a58b70");
  const dark = new THREE.Color("#8a7563");
  const grass = new THREE.Color("#7f9a4e");
  const snow = new THREE.Color("#fbf1e2");
  const cc = new THREE.Color();
  for (let i = 0; i < p.count; i += 3) {
    const y = (p.getY(i) + p.getY(i + 1) + p.getY(i + 2)) / 3;
    const ny = (n.getY(i) + n.getY(i + 1) + n.getY(i + 2)) / 3;
    cc.copy(rock).lerp(dark, (noise(p.getX(i) * 0.3, y * 0.3) + 1) / 2);
    if (ny > 0.72 && y < 9) cc.lerp(grass, 0.85);
    if (y > 13 && ny > 0.35) cc.lerp(snow, THREE.MathUtils.smoothstep(y, 13, 17));
    for (let j = 0; j < 3; j++) cc.toArray(col, (i + j) * 3);
  }
  g.setAttribute("color", new THREE.BufferAttribute(col, 3));
  return g;
}

function Portal({ x, face }: { x: number; face: 1 | -1 }) {
  const facade = useMemo(() => {
    const s = new THREE.Shape();
    s.moveTo(-3.6, -0.4);
    s.lineTo(3.6, -0.4);
    s.lineTo(3.3, 5.4);
    s.quadraticCurveTo(0, 6.6, -3.3, 5.4);
    s.lineTo(-3.6, -0.4);
    const h = new THREE.Path();
    h.moveTo(-1.75, -0.4);
    h.lineTo(-1.75, 2.5);
    h.absarc(0, 2.5, 1.75, Math.PI, 0, true);
    h.lineTo(1.75, -0.4);
    h.lineTo(-1.75, -0.4);
    s.holes.push(h);
    const g = new THREE.ExtrudeGeometry(s, { depth: 0.7, bevelEnabled: true, bevelSize: 0.12, bevelThickness: 0.12, bevelSegments: 1, curveSegments: 18 });
    g.translate(0, 0, -0.35);
    return g;
  }, []);
  const stones = useMemo(() => {
    const r = rng(x | 0);
    return Array.from({ length: 7 }, (_, i) => {
      const a = Math.PI * (i / 6);
      return { p: [Math.cos(a) * 2.25, 2.5 + Math.sin(a) * 2.25, 0.42] as [number, number, number], r: a, s: 0.55 + r() * 0.1 };
    });
  }, [x]);
  return (
    <group position={[x, 0, 6]} rotation-y={face === -1 ? -Math.PI / 2 : Math.PI / 2}>
      <mesh geometry={facade} castShadow receiveShadow>
        <meshStandardMaterial color="#b49a80" roughness={0.9} flatShading />
      </mesh>
      {stones.map((s, i) => (
        <mesh key={i} position={s.p} rotation-z={s.r} castShadow>
          <boxGeometry args={[0.5, s.s, 0.3]} />
          <meshStandardMaterial color="#cdb497" roughness={0.85} />
        </mesh>
      ))}
      {/* the dark inside: anything that goes in disappears */}
      <mesh position={[0, 2.0, -0.6]}>
        <boxGeometry args={[3.5, 4.4, 0.7]} />
        <meshBasicMaterial color="#120e0b" />
      </mesh>
      {/* lime lamp over the arch */}
      <mesh position={[0, 5.05, 0.45]}>
        <sphereGeometry args={[0.16, 12, 8]} />
        <meshBasicMaterial color={new THREE.Color(1.6, 2.6, 0.5)} toneMapped={false} />
      </mesh>
    </group>
  );
}

export function Mountain() {
  const main = useMemo(() => lump(MOUNT.c, MOUNT.r, 3.6, 3, true), []);
  const peak = useMemo(() => lump(new THREE.Vector3(84, -4, -9), new THREE.Vector3(10, 26, 10), 3.2, 11, false), []);
  const side = useMemo(() => lump(new THREE.Vector3(70, -3, -9), new THREE.Vector3(8, 10, 8), 1.8, 21, false), []);
  const beacon = useRef<THREE.MeshBasicMaterial>(null);
  useFrame(({ clock }) => {
    if (beacon.current) {
      const k = 0.6 + 0.4 * Math.sin(clock.elapsedTime * 2.2);
      beacon.current.color.setRGB(1.4 * k + 0.3, 2.6 * k + 0.4, 0.4 * k + 0.1);
    }
  });
  return (
    <group>
      {[main, peak, side].map((g, i) => (
        <mesh key={i} geometry={g} castShadow receiveShadow>
          <meshStandardMaterial vertexColors flatShading roughness={0.92} />
        </mesh>
      ))}
      <Portal x={PORTAL_IN} face={-1} />
      <Portal x={PORTAL_OUT} face={1} />
      {/* beacon on the summit: the enclave is running */}
      <mesh position={[86, 17.6, -11]}>
        <cylinderGeometry args={[0.08, 0.12, 2.4, 6]} />
        <meshStandardMaterial color="#3a332c" />
      </mesh>
      <mesh position={[86, 19, -11]}>
        <sphereGeometry args={[0.32, 14, 10]} />
        <meshBasicMaterial ref={beacon} toneMapped={false} />
      </mesh>
    </group>
  );
}

// ---------- trees, rocks, poles, houses ----------
export function Scatter() {
  const data = useMemo(() => {
    const r = rng(42);
    const round: THREE.Matrix4[] = [];
    const pine: THREE.Matrix4[] = [];
    const trunks: THREE.Matrix4[] = [];
    const rcol: THREE.Color[] = [];
    const pcol: THREE.Color[] = [];
    const rocks: THREE.Matrix4[] = [];
    const o = new THREE.Object3D();
    const greens = ["#6f8f3f", "#86a24a", "#5b7c3c", "#9aae4f", "#7d9a3d"].map((h) => new THREE.Color(h));
    const pines = ["#476b3e", "#3f5f3a", "#55764a"].map((h) => new THREE.Color(h));
    const autumn = ["#d79a4a", "#c8793d", "#e0b25a"].map((h) => new THREE.Color(h));
    let tries = 0;
    while (round.length + pine.length < 900 && tries++ < 20000) {
      const x = -70 + r() * 300;
      const z = -150 + r() * 162;
      if (trackDistance(x, z) < 4.5 || inMountain(x, z)) continue;
      if ((x - POND.x) ** 2 / 150 + (z - POND.z) ** 2 / 50 < 1) continue;
      if (x > -9 && x < 12 && z > 0 && z < 9) continue; // first station
      if (x > 100 && x < 122 && z > 6 && z < 14) continue; // result station
      // thinner near the camera path, denser in the hills
      const keep = z < -20 ? 0.9 : z < 0 ? 0.55 : 0.22;
      if (r() > keep) continue;
      const y = groundHeight(x, z);
      const s = 0.8 + r() * 0.9;
      const isPine = z < -25 ? r() < 0.6 : r() < 0.25;
      o.position.set(x, y, z);
      o.rotation.set(0, r() * Math.PI * 2, 0);
      o.scale.set(s, s * (0.9 + r() * 0.4), s);
      o.updateMatrix();
      trunks.push(o.matrix.clone());
      if (isPine) {
        pine.push(o.matrix.clone());
        pcol.push(pines[Math.floor(r() * pines.length)]);
      } else {
        round.push(o.matrix.clone());
        rcol.push(r() < 0.14 ? autumn[Math.floor(r() * 3)] : greens[Math.floor(r() * greens.length)]);
      }
    }
    for (let i = 0; i < 140; i++) {
      const x = -60 + r() * 260;
      const z = -100 + r() * 112;
      if (trackDistance(x, z) < 3.5 || inMountain(x, z)) continue;
      const s = 0.3 + r() * 1.1;
      o.position.set(x, groundHeight(x, z) + s * 0.2, z);
      o.rotation.set(r() * 3, r() * 3, r() * 3);
      o.scale.set(s * 1.3, s * 0.8, s);
      o.updateMatrix();
      rocks.push(o.matrix.clone());
    }
    return { round, pine, trunks, rcol, pcol, rocks };
  }, []);

  const geos = useMemo(
    () => ({
      trunk: new THREE.CylinderGeometry(0.13, 0.2, 1.6, 5).translate(0, 0.8, 0),
      round: new THREE.IcosahedronGeometry(1.25, 0).translate(0, 2.35, 0),
      pine: new THREE.ConeGeometry(1.05, 3.6, 6).translate(0, 2.7, 0),
    }),
    [],
  );
  const set = (m: THREE.InstancedMesh | null, mats: THREE.Matrix4[], cols?: THREE.Color[]) => {
    if (!m || m.userData.done) return;
    mats.forEach((x, i) => m.setMatrixAt(i, x));
    cols?.forEach((c, i) => m.setColorAt(i, c));
    m.instanceMatrix.needsUpdate = true;
    if (m.instanceColor) m.instanceColor.needsUpdate = true;
    m.userData.done = true;
  };

  return (
    <group>
      <instancedMesh ref={(m) => set(m, data.trunks)} args={[geos.trunk, undefined, data.trunks.length]} castShadow>
        <meshStandardMaterial color="#6a4b34" roughness={1} />
      </instancedMesh>
      <instancedMesh ref={(m) => set(m, data.round, data.rcol)} args={[geos.round, undefined, data.round.length]} castShadow receiveShadow>
        <meshStandardMaterial flatShading roughness={0.9} />
      </instancedMesh>
      <instancedMesh ref={(m) => set(m, data.pine, data.pcol)} args={[geos.pine, undefined, data.pine.length]} castShadow receiveShadow>
        <meshStandardMaterial flatShading roughness={0.9} />
      </instancedMesh>
      <instancedMesh ref={(m) => set(m, data.rocks)} args={[undefined, undefined, data.rocks.length]} castShadow receiveShadow>
        <dodecahedronGeometry args={[1, 0]} />
        <meshStandardMaterial color="#b0a08c" flatShading roughness={1} />
      </instancedMesh>
    </group>
  );
}

export function Poles() {
  const { poles, wires } = useMemo(() => {
    const poles: [number, number, number][] = [];
    for (let x = -40; x < 170; x += 9) {
      if ((x > 64 && x < 96) || (x > -10 && x < 13) || (x > 99 && x < 123)) continue;
      const z = MAIN.getPointAt(uAtX(x)).z + 3;
      poles.push([x, groundHeight(x, z), z]);
    }
    const wires: THREE.BufferGeometry[] = [];
    for (let i = 0; i < poles.length - 1; i++) {
      const [x1, y1, z1] = poles[i];
      const [x2, y2, z2] = poles[i + 1];
      if (x2 - x1 > 10) continue;
      for (const dz of [-0.5, 0.5]) {
        const pts: THREE.Vector3[] = [];
        for (let k = 0; k <= 12; k++) {
          const t = k / 12;
          pts.push(new THREE.Vector3(THREE.MathUtils.lerp(x1, x2, t), THREE.MathUtils.lerp(y1, y2, t) + 4.3 - Math.sin(t * Math.PI) * 0.45, THREE.MathUtils.lerp(z1, z2, t) + dz));
        }
        wires.push(new THREE.BufferGeometry().setFromPoints(pts));
      }
    }
    return { poles, wires };
  }, []);
  return (
    <group>
      {poles.map(([x, y, z], i) => (
        <group key={i} position={[x, y, z]}>
          <mesh position={[0, 2.2, 0]} castShadow>
            <cylinderGeometry args={[0.07, 0.1, 4.6, 5]} />
            <meshStandardMaterial color="#5d4636" roughness={1} />
          </mesh>
          <mesh position={[0, 4.3, 0]} castShadow>
            <boxGeometry args={[0.12, 0.12, 1.3]} />
            <meshStandardMaterial color="#5d4636" />
          </mesh>
        </group>
      ))}
      {wires.map((g, i) => (
        // @ts-expect-error three line element
        <line key={i} geometry={g}>
          <lineBasicMaterial color="#3b3029" transparent opacity={0.55} />
        </line>
      ))}
    </group>
  );
}

export function Houses() {
  const spots: [number, number, number, string][] = [
    [-16, -16, 0.4, "#c4553d"],
    [8, -24, -0.3, "#6e7fa8"],
    [16, -14, 0.8, "#c98b3c"],
    [-30, -30, 0.2, "#7a8f5a"],
    [104, -22, -0.5, "#c4553d"],
    [126, -10, 0.3, "#6e7fa8"],
    [140, -28, 0.6, "#c98b3c"],
    [70, -30, 0.1, "#c4553d"],
  ];
  return (
    <group>
      {spots.map(([x, z, rot, roof], i) => {
        const y = groundHeight(x, z);
        return (
          <group key={i} position={[x, y, z]} rotation-y={rot}>
            <mesh position={[0, 1.2, 0]} castShadow receiveShadow>
              <boxGeometry args={[4, 2.4, 3]} />
              <meshStandardMaterial color="#f1e4cc" roughness={0.9} />
            </mesh>
            <mesh position={[0, 3.05, 0]} rotation-y={Math.PI / 4} scale={[1, 0.62, 1]} castShadow>
              <coneGeometry args={[3.2, 2.2, 4]} />
              <meshStandardMaterial color={roof} flatShading roughness={0.8} />
            </mesh>
            {[-1, 1].map((s) => (
              <mesh key={s} position={[s * 0.9, 1.3, 1.51]}>
                <planeGeometry args={[0.6, 0.7]} />
                <meshBasicMaterial color={new THREE.Color(2.2, 1.6, 0.8)} toneMapped={false} />
              </mesh>
            ))}
          </group>
        );
      })}
    </group>
  );
}
