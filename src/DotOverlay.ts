import { store } from "./store";

interface DotDef { band: number; fx: number; fy: number; dark: boolean }
const BAND_GRID = [
  { cols: 2, rows: 8 },
  { cols: 2, rows: 8 },
  { cols: 12, rows: 2 },
  { cols: 12, rows: 2 },
];
const DOT_DEFS: DotDef[] = [];
BAND_GRID.forEach((g, bi) => {
  for (let r = 0; r < g.rows; r++) {
    for (let c = 0; c < g.cols; c++) {
      const j = (r * 7 + c * 13 + bi * 5) % 10;
      DOT_DEFS.push({
        band: bi,
        fx: (c + 0.5 + ((j % 5) - 2) * 0.12) / g.cols,
        fy: (r + 0.5 + ((j % 3) - 1) * 0.2) / g.rows,
        dark: (r + c) % 2 === 0,
      });
    }
  }
});
const DOT_RANK = DOT_DEFS.map((_, i) => (i * 0.6180339887) % 1);

const FLOW_GAIN = 0.007;
const VELOCITY_SMOOTHING = 6;
const ASPECT = 16 / 9;
const ACTIVE_THRESHOLD = 3;
const IDLE_FADE_AFTER = 3;
const AUTO_ON_AFTER = 4;
const AUTO_OFF_AFTER = 180;
const DARK = "rgba(10,10,14,0.9)";

const SHAPE_PATHS: Record<string, string> = {
  star: "M12 2l3.1 6.3 6.9 1-5 4.9 1.2 6.9L12 17.8 5.8 21.1 7 14.2 2 9.3l6.9-1z",
  moon: "M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z",
  heart: "M12 21s-8-5.2-8-11a4.5 4.5 0 0 1 8-2.8A4.5 4.5 0 0 1 20 10c0 5.8-8 11-8 11z",
  coin: "M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm0 3a7 7 0 1 1 0 14 7 7 0 0 1 0-14zm0 3a4 4 0 1 0 0 8 4 4 0 0 0 0-8z",
  diamond: "M12 2l8 10-8 10-8-10z",
  dpad: "M9 2h6v7h7v6h-7v7H9v-7H2V9h7z",
  triangle: "M12 3l10 18H2z",
  square: "M3 3h18v18H3z",
  bolt: "M13 2L4 14h6l-1 8 9-12h-6z",
  ghost: "M12 2a8 8 0 0 0-8 8v12l3-3 2.5 3 2.5-3 2.5 3 2.5-3 3 3V10a8 8 0 0 0-8-8zM9 9a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3zm6 0a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3z",
};
const maskFor = (id: string) =>
  "url(\"data:image/svg+xml;utf8," + encodeURIComponent("<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24'><path fill-rule='evenodd' d='" + SHAPE_PATHS[id] + "'/></svg>") + "\")";
const hsv = (h: number, s: number, v: number) => {
  const sv = s / 100, vv = v / 100;
  const l = vv * (1 - sv / 2);
  const sl = l === 0 || l === 1 ? 0 : (vv - l) / Math.min(l, 1 - l);
  return `hsl(${h}, ${(sl * 100).toFixed(1)}%, ${(l * 100).toFixed(1)}%)`;
};
const HIDDEN = "translate3d(0,0,0) scale(0)";
const wrapTo = (v: number) => ((v % 1) + 1) % 1;
const smooth = (x: number) => { const c = Math.max(0, Math.min(1, x)); return c * c * (3 - 2 * c); };

function bandRect(i: number) {
  const sw = store.side_width / 100;
  const bh = store.band_height / 100;
  if (i === 0) return { x: 0, y: 0, w: sw, h: 1 };
  if (i === 1) return { x: 1 - sw, y: 0, w: sw, h: 1 };
  if (i === 2) return { x: sw, y: 0, w: 1 - 2 * sw, h: bh };
  return { x: sw, y: 1 - bh, w: 1 - 2 * sw, h: bh };
}

export class DotOverlay {
  private wrapper: HTMLDivElement;
  private dots: HTMLDivElement[] = [];
  private raf = 0;
  private alive = false;
  private lastTf: string[] = [];
  private lastOpacity = "";
  private pos = DOT_DEFS.map((d) => ({ x: d.fx, y: d.fy }));
  private velX = 0;
  private velY = 0;
  private calm = 0;
  private busy = 0;
  private armed = false;
  private alpha = 1;
  private unsub: (() => void) | null = null;

  constructor(container: HTMLElement) {
    this.wrapper = document.createElement("div");
    Object.assign(this.wrapper.style, {
      position: "fixed",
      inset: "0",
      width: "100vw",
      height: "100vh",
      pointerEvents: "none",
      zIndex: "2147483647",
      background: "transparent",
      overflow: "hidden",
      display: "none",
    });
    container.appendChild(this.wrapper);

    for (let i = 0; i < DOT_DEFS.length; i++) {
      const d = document.createElement("div");
      Object.assign(d.style, {
        position: "absolute",
        borderRadius: "50%",
        pointerEvents: "none",
        willChange: "transform",
        boxSizing: "border-box",
        left: "0",
        top: "0",
        transform: "translate3d(0,0,0) scale(0)",
      });
      this.wrapper.appendChild(d);
      this.dots.push(d);
    }
    this.syncStyle();
  }

  private syncStyle() {
    const size = store.dot_size;
    for (let i = 0; i < this.dots.length; i++) {
      const d = this.dots[i];
      const main = hsv(store.hue, store.saturation, store.brightness);
      const alt = store.color_mode === "bicolor" ? hsv(store.hue2, Math.max(store.saturation, 70), store.brightness)
        : store.color_mode === "contrast" ? DARK : main;
      const color = DOT_DEFS[i].dark ? alt : main;
      d.style.width = size + "px";
      d.style.height = size + "px";
      d.style.marginLeft = -size / 2 + "px";
      d.style.marginTop = -size / 2 + "px";
      d.style.border = "none";
      d.style.background = color;
      d.style.borderRadius = "50%";
      d.style.setProperty("-webkit-mask-image", "none");
      if (store.dot_style === "ring") {
        d.style.background = "transparent";
        d.style.border = Math.max(2, Math.round(size / 5)) + "px solid " + color;
      } else if (store.dot_style === "soft") {
        d.style.background = `radial-gradient(circle, ${color} 0%, ${color} 35%, transparent 100%)`;
      } else if (SHAPE_PATHS[store.dot_style]) {
        const mask = maskFor(store.dot_style);
        d.style.borderRadius = "0";
        d.style.setProperty("-webkit-mask-image", mask);
        d.style.setProperty("-webkit-mask-size", "100% 100%");
        d.style.setProperty("-webkit-mask-repeat", "no-repeat");
      }
    }
  }

  private updateVisibility(dt: number) {
    const active = Math.hypot(this.velX, this.velY) > ACTIVE_THRESHOLD;
    if (active) { this.busy += dt; this.calm = 0; } else { this.calm += dt; this.busy = 0; }
    if (performance.now() < store.test_until) { this.armed = true; this.calm = 0; }
    if (store.auto_activate) {
      if (this.busy > AUTO_ON_AFTER) this.armed = true;
      else if (this.calm > AUTO_OFF_AFTER) this.armed = false;
    } else {
      this.armed = true;
    }
    let visible = this.armed;
    if (visible && store.idle_fade && this.calm > IDLE_FADE_AFTER) visible = false;
    this.alpha += ((visible ? 1 : 0) - this.alpha) * Math.min(1, dt * 3);
  }

  start() {
    if (this.alive) return;
    this.alive = true;
    this.wrapper.style.display = "block";
    this.armed = !store.auto_activate;
    this.syncStyle();
    if (!this.unsub) this.unsub = store.subscribe(() => this.syncStyle());
    let last = performance.now();
    const loop = (now: number) => {
      if (!this.alive) return;
      const dt = Math.min((now - last) / 1000, 0.05);
      last = now;
      const k = Math.min(1, dt * VELOCITY_SMOOTHING);
      this.velX += (store.target_x - this.velX) * k;
      this.velY += (store.target_y - this.velY) * k;
      this.updateVisibility(dt);
      const dx = (this.velX * FLOW_GAIN * dt) / ASPECT;
      const dy = this.velY * FLOW_GAIN * dt;
      const rects = [0, 1, 2, 3].map(bandRect);
      const opacity = store.dot_opacity * this.alpha;
      for (let i = 0; i < DOT_DEFS.length; i++) {
        const r = rects[DOT_DEFS[i].band];
        const p = this.pos[i];
        p.x = wrapTo(p.x + dx / r.w);
        p.y = wrapTo(p.y + dy / r.h);
        const fadeX = Math.min(r.w * 0.3, 0.05);
        const fadeY = Math.min(r.h * 0.3, 0.07);
        const scale = DOT_RANK[i] >= store.dot_density || opacity < 0.01
          ? 0
          : smooth(Math.min(p.x, 1 - p.x) * r.w / fadeX) * smooth(Math.min(p.y, 1 - p.y) * r.h / fadeY);
        const tf = scale < 0.005
          ? HIDDEN
          : "translate3d(" + ((r.x + p.x * r.w) * 100).toFixed(2) + "vw," + ((r.y + p.y * r.h) * 100).toFixed(2) + "vh,0) scale(" + scale.toFixed(2) + ")";
        if (tf !== this.lastTf[i]) {
          this.lastTf[i] = tf;
          this.dots[i].style.transform = tf;
        }
      }
      const wrapperOpacity = opacity.toFixed(2);
      if (wrapperOpacity !== this.lastOpacity) {
        this.lastOpacity = wrapperOpacity;
        this.wrapper.style.opacity = wrapperOpacity;
      }
      this.raf = requestAnimationFrame(loop);
    };
    this.raf = requestAnimationFrame(loop);
  }

  stop() {
    this.alive = false;
    cancelAnimationFrame(this.raf);
    this.dots.forEach((dot) => {
      dot.style.transform = HIDDEN;
    });
    this.lastTf = [];
    this.velX = 0;
    this.velY = 0;
    this.calm = 0;
    this.busy = 0;
    this.alpha = 1;
    this.wrapper.style.display = "none";
  }

  destroy() {
    this.stop();
    if (this.unsub) { this.unsub(); this.unsub = null; }
    this.wrapper.remove();
  }
}
