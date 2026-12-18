// In-world signs and sprites, drawn on canvases so the type matches the page.
import * as THREE from "three";
import { useEffect, useMemo } from "react";

export const SERIF = `"Fraunces", Georgia, serif`;
export const SANS = `"Hanken Grotesk", system-ui, sans-serif`;
export const MONO = `"JetBrains Mono", ui-monospace, monospace`;

let fontsReady: Promise<unknown> | null = null;
export function whenFonts() {
  fontsReady ??= Promise.all([
    document.fonts.load(`700 64px ${SERIF}`),
    document.fonts.load(`600 64px ${SANS}`),
    document.fonts.load(`700 64px ${MONO}`),
  ]).catch(() => undefined);
  return fontsReady;
}

/** A canvas texture that redraws when deps change and once the fonts have loaded. */
export function useCanvasTexture(w: number, h: number, draw: (g: CanvasRenderingContext2D, w: number, h: number) => void, deps: unknown[]) {
  const tex = useMemo(() => {
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 8;
    return t;
  }, [w, h]);
  useEffect(() => {
    let live = true;
    const paint = () => {
      const g = (tex.image as HTMLCanvasElement).getContext("2d")!;
      g.clearRect(0, 0, w, h);
      g.save();
      draw(g, w, h);
      g.restore();
      tex.needsUpdate = true;
    };
    paint();
    whenFonts().then(() => live && paint());
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  return tex;
}

export function roundRect(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  g.beginPath();
  g.moveTo(x + r, y);
  g.arcTo(x + w, y, x + w, y + h, r);
  g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r);
  g.arcTo(x, y, x + w, y, r);
  g.closePath();
}

/** soft round puff for clouds and steam */
let puff: THREE.Texture | null = null;
export function puffTexture() {
  if (puff) return puff;
  const c = document.createElement("canvas");
  c.width = c.height = 128;
  const g = c.getContext("2d")!;
  const r = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  r.addColorStop(0, "rgba(255,255,255,1)");
  r.addColorStop(0.45, "rgba(255,255,255,0.75)");
  r.addColorStop(1, "rgba(255,255,255,0)");
  g.fillStyle = r;
  g.fillRect(0, 0, 128, 128);
  puff = new THREE.CanvasTexture(c);
  puff.colorSpace = THREE.SRGBColorSpace;
  return puff;
}
