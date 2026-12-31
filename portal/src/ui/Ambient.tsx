import { useEffect, useRef } from "react";
import { usePortal } from "./session";

// The large, soft light layers are composited independently. Only three
// travelling highlights and their fine paths need a canvas repaint.
export function Ambient({ home }: { home: boolean }) {
  const layer = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const { theme } = usePortal();
  useEffect(() => {
    const el = canvas.current,
      ctx = el?.getContext("2d");
    if (!home || !ctx || !el) return;
    const surface = layer.current;
    const reduced = matchMedia("(prefers-reduced-motion: reduce)");
    const light = theme === "light",
      low = navigator.hardwareConcurrency <= 2;
    let still = reduced.matches || low;
    let frame = 0,
      w = 0,
      h = 0,
      last = 0;
    const arcs = [
      [0.44, 0.96, 0.95, 0.6],
      [0.57, 0.86, 0.66, 0.47],
      [0.71, 1.08, 0.68, 0.6],
    ];
    const render = (time: number) => {
      frame = 0;
      if (document.hidden || !w || !h) return;
      if (!still && scrollY < h) frame = requestAnimationFrame(render);
      if (time && time - last < 15) return;
      last = time;
      ctx.clearRect(0, 0, w, h);
      const scroll = still ? 0 : Math.min(scrollY, h);
      surface?.style.setProperty("--drift", -scroll * 0.105 + "px");
      if (!still && scroll >= h) return;
      const narrow = w < 768;
      ctx.globalAlpha = narrow ? 0.45 : 1;
      ctx.lineWidth = 1;
      arcs.forEach(([cx, cy, rx, ry], i) => {
        const a = cx * w,
          b = (narrow ? 0.74 + (cy - 0.96) * 0.3 : cy) * h,
          r = rx * w,
          s = ry * h * (narrow ? 0.3 : 1);
        ctx.strokeStyle = light
          ? "rgba(69,114,250,.115)"
          : "rgba(142,176,255,.19)";
        ctx.beginPath();
        ctx.ellipse(a, b, r, s, 0, Math.PI * 1.11, Math.PI * 1.89);
        ctx.stroke();
        const phase = still
          ? [0.37, 0.62, 0.81][i]
          : (time / (32000 + 8500 * i) + [0.32, 0.59, 0.76][i]) % 1;
        const angle = (1.11 + phase * 0.78) * Math.PI;
        const x = a + r * Math.cos(angle),
          y = b + s * Math.sin(angle);
        const glow = ctx.createRadialGradient(x, y, 0, x, y, 17);
        glow.addColorStop(0, light ? "#315cf98a" : "#a4d5ffcb");
        glow.addColorStop(1, "#5177ff00");
        ctx.fillStyle = glow;
        ctx.fillRect(x - 17, y - 17, 34, 34);
        ctx.fillStyle = light ? "#315bf6" : "#d5ecff";
        ctx.beginPath();
        ctx.arc(x, y, 2.1, 0, Math.PI * 2);
        ctx.fill();
      });
    };
    const start = () => {
      cancelAnimationFrame(frame);
      frame = 0;
      if (document.hidden) return;
      const scale = Math.min(devicePixelRatio || 1, 1.5);
      w = el.clientWidth;
      h = el.clientHeight;
      if (!w || !h) return;
      const width = Math.round(w * scale),
        height = Math.round(h * scale);
      if (!width || !height) return;
      if (el.width !== width) el.width = width;
      if (el.height !== height) el.height = height;
      ctx.setTransform(scale, 0, 0, scale, 0, 0);
      el.dataset.motion = still ? "static" : "orbit";
      render(0);
    };
    start();
    const resume = () => {
      if (!document.hidden && !still && w && h && scrollY < h && !frame)
        frame = requestAnimationFrame(render);
    };
    window.addEventListener("scroll", resume, { passive: true });
    window.addEventListener("resize", start);
    document.addEventListener("visibilitychange", start);
    const updateMotion = (event: MediaQueryListEvent) => {
      still = event.matches || low;
      start();
    };
    reduced.addEventListener("change", updateMotion);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("scroll", resume);
      surface?.style.removeProperty("--drift");
      window.removeEventListener("resize", start);
      document.removeEventListener("visibilitychange", start);
      reduced.removeEventListener("change", updateMotion);
    };
  }, [home, theme]);
  return (
    <div
      ref={layer}
      className={"ambient " + (home ? "full" : "subtle")}
      aria-hidden="true"
    >
      <i />
      <i />
      {home && <canvas ref={canvas} />}
    </div>
  );
}
