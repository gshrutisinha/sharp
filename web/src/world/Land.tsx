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
