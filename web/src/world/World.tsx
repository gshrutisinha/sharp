// The landing world: a model railway at golden hour. Scroll drives the train and the camera.
import { useMemo, useRef } from "react";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { EffectComposer, Bloom, N8AO, Vignette, ToneMapping } from "@react-three/postprocessing";
import { ToneMappingMode } from "postprocessing";
import * as THREE from "three";
import { scroll, trainX, lerp, ease } from "./core";
import { Sky, Clouds, Terrain, Tracks, Mountain, Scatter, Poles, Houses, FOG } from "./Land";
import { FirstStation, Signals, VenueStations, ResultStation, Trains, Coins } from "./Props";

type V3 = [number, number, number];
type Key = { p: number; pos: (x: number) => V3; look: (x: number) => V3 };

// camera keyframes along the journey; x is the train's position
const KEYS: Key[] = [
  { p: 0.0, pos: (x) => [x - 4, 5.2, 24], look: (x) => [x - 7, 5.6, 0] },
  { p: 0.06, pos: (x) => [x - 4, 5.2, 24], look: (x) => [x - 7, 5.6, 0] },
  { p: 0.17, pos: (x) => [x + 2, 9, 25], look: (x) => [x + 13, 1.6, -2] },
  { p: 0.3, pos: () => [30, 14, 34], look: () => [38, 2.5, -6] },
  { p: 0.39, pos: () => [34, 13, 33], look: () => [42, 2.5, -3] },
  { p: 0.46, pos: (x) => [x - 9, 9, 30], look: (x) => [x + 10, 3, 2] },
  { p: 0.53, pos: () => [76, 13, 48], look: () => [90, 6.5, 0] },
  { p: 0.7, pos: () => [70, 15, 52], look: () => [74, 7.5, 0] },
  { p: 0.78, pos: (x) => [x - 2, 8, 28], look: (x) => [x + 8, 3, 3] },
  { p: 0.86, pos: () => [99, 8.5, 31], look: () => [112, 4.8, 2] },
  { p: 0.94, pos: () => [99, 8.5, 31], look: () => [112, 4.8, 2] },
  { p: 1.0, pos: () => [104, 8, 26], look: () => [120, 30, -80] },
];

const tmpA = new THREE.Vector3();
const tmpB = new THREE.Vector3();

function rigAt(p: number, aspect: number, outPos: THREE.Vector3, outLook: THREE.Vector3) {
  const x = trainX(p);
  let i = 0;
  while (i < KEYS.length - 2 && p > KEYS[i + 1].p) i++;
  const a = KEYS[i];
  const b = KEYS[i + 1];
  const t = ease((p - a.p) / (b.p - a.p || 1));
  const pa = a.pos(x);
  const pb = b.pos(x);
  const la = a.look(x);
  const lb = b.look(x);
  outPos.set(lerp(pa[0], pb[0], t), lerp(pa[1], pb[1], t), lerp(pa[2], pb[2], t));
  outLook.set(lerp(la[0], lb[0], t), lerp(la[1], lb[1], t), lerp(la[2], lb[2], t));
  // portrait screens: step back so the scene still fits
  if (aspect < 1) {
    const k = 1 + (1 - aspect) * 0.9;
    outPos.sub(outLook).multiplyScalar(k).add(outLook);
    outLook.x += 1.5;
  }
}

function Rig() {
  const { camera, size } = useThree();
  const look = useRef(new THREE.Vector3());
  const ready = useRef(false);
  useFrame((_, dt) => {
    // the scroll value is already smoothed by Lenis; ease once more for a filmic feel
    scroll.smooth += (scroll.p - scroll.smooth) * (1 - Math.exp(-dt * 7));
    rigAt(scroll.smooth, size.width / size.height, tmpA, tmpB);
    if (!ready.current) {
      camera.position.copy(tmpA);
      look.current.copy(tmpB);
      ready.current = true;
    }
    const k = 1 - Math.exp(-dt * 5);
    camera.position.lerp(tmpA, k);
    look.current.lerp(tmpB, k);
    camera.lookAt(look.current);
  });
  return null;
}

function Sun() {
  const light = useRef<THREE.DirectionalLight>(null);
  const { scene } = useThree();
  const target = useMemo(() => new THREE.Object3D(), []);
  useFrame(({ camera }) => {
    if (!light.current) return;
    // keep the shadow box around what the camera is looking at
    const fx = camera.position.x + 8;
    target.position.set(fx, 0, 0);
    light.current.position.set(fx - 55, 48, 52);
    light.current.target = target;
  });
  useMemo(() => scene.add(target), [scene, target]);
  return (
    <directionalLight
      ref={light}
      color="#ffd2a0"
      intensity={3.1}
      castShadow
      shadow-mapSize={[2048, 2048]}
      shadow-bias={-0.0004}
      shadow-normalBias={0.05}
      shadow-camera-left={-48}
      shadow-camera-right={48}
      shadow-camera-top={36}
      shadow-camera-bottom={-36}
      shadow-camera-near={1}
      shadow-camera-far={200}
    />
  );
}

export type WorldPrices = { sharp: number; polymarket: number; kalshi: number; name: string };

export default function World({ prices, lite }: { prices: WorldPrices; lite: boolean }) {
  return (
    <Canvas
      shadows
      dpr={lite ? [1, 1.3] : [1, 1.75]}
      gl={{ antialias: false, powerPreference: "high-performance", stencil: false }}
      camera={{ fov: 34, near: 0.5, far: 1200, position: [0, 5, 16] }}
      onCreated={({ gl, scene }) => {
        gl.toneMapping = THREE.NoToneMapping;
        scene.fog = new THREE.Fog(FOG, 70, 330);
      }}
    >
      <Rig />
      <Sun />
      <hemisphereLight args={["#ffe2c4", "#6c7f4a", 1.25]} />
      <ambientLight intensity={0.15} color="#ffd9b8" />
      <Sky />
      <Clouds />
      <Terrain />
      <Tracks />
      <Mountain />
      <Scatter />
      <Poles />
      <Houses />
      <FirstStation />
      <Signals prices={{ sharp: prices.sharp, polymarket: prices.polymarket, kalshi: prices.kalshi }} />
      <VenueStations />
      <ResultStation name={prices.name} shares={Math.floor(10 / prices.sharp)} />
      <Trains name={prices.name} shares={Math.floor(10 / prices.sharp)} />
      <Coins />
      <EffectComposer multisampling={lite ? 0 : 4}>
        {lite ? <></> : <N8AO aoRadius={2.2} intensity={2.4} distanceFalloff={1.2} halfRes quality="performance" color="#3a2a20" />}
        <Bloom mipmapBlur luminanceThreshold={1} luminanceSmoothing={0.2} intensity={0.75} />
        <Vignette offset={0.3} darkness={0.42} />
        <ToneMapping mode={ToneMappingMode.ACES_FILMIC} />
      </EffectComposer>
    </Canvas>
  );
}
