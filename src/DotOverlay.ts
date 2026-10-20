import { store } from "./store";

const DOT_DEFS: [number, number, boolean][] = [
  [0.04, 0.18, false], [0.04, 0.38, true],  [0.04, 0.62, false], [0.04, 0.82, true],
  [0.96, 0.18, true],  [0.96, 0.38, false], [0.96, 0.62, true],  [0.96, 0.82, false],
  [0.22, 0.04, false], [0.40, 0.04, true],  [0.60, 0.04, false], [0.78, 0.04, true],
  [0.22, 0.96, true],  [0.40, 0.96, false], [0.60, 0.96, true],  [0.78, 0.96, false],
];
const DOT_SCALE = [1.0, 0.72, 1.0, 0.72, 0.72, 1.0, 0.72, 1.0, 1.0, 0.72, 1.0, 0.72, 0.72, 1.0, 0.72, 1.0];

export class DotOverlay {
  private wrapper: HTMLDivElement;
  private dots: HTMLDivElement[] = [];
  private springs: [number, number, number, number][] = DOT_DEFS.map(() => [0, 0, 0, 0]);
  private raf = 0;
  private alive = false;
  private readonly K = 180;
  private readonly D = 18;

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
      backgroundColor: "transparent",
      overflow: "hidden",
      display: "none",
    });
    container.appendChild(this.wrapper);

    for (let i = 0; i < DOT_DEFS.length; i++) {
      const [fx, fy, isDark] = DOT_DEFS[i];
      const d = document.createElement("div");
      const sz = store.dot_size * DOT_SCALE[i];
      Object.assign(d.style, {
        position: "absolute",
        width: sz + "px",
        height: sz + "px",
        borderRadius: "50%",
        pointerEvents: "none",
        willChange: "transform",
        transform: "translate3d(0,0,0)",
        left: (fx * 100) + "vw",
        top:  (fy * 100) + "vh",
        marginLeft: (-sz / 2) + "px",
        marginTop:  (-sz / 2) + "px",
        ...(isDark
          ? { background: "rgba(10,10,14,0.90)", boxShadow: "0 0 0 1.1px rgba(255,255,255,0.28)" }
          : { background: "radial-gradient(circle at 35% 35%, #fff 0%, #e6e6e6 60%, #b4b4b4 100%)", boxShadow: "0 1px 4px rgba(0,0,0,0.4)" }
        ),
        opacity: String(store.dot_opacity),
      });
      this.wrapper.appendChild(d);
      this.dots.push(d);
    }
  }

  private syncStyle() {
    for (let i = 0; i < this.dots.length; i++) {
      const [,, isDark] = DOT_DEFS[i];
      const sz = store.dot_size * DOT_SCALE[i];
      const d = this.dots[i];
      d.style.width      = sz + "px";
      d.style.height     = sz + "px";
      d.style.marginLeft = (-sz / 2) + "px";
      d.style.marginTop  = (-sz / 2) + "px";
      d.style.opacity    = String(store.dot_opacity);
      if (isDark) {
        d.style.background = "rgba(10,10,14,0.90)";
        d.style.boxShadow  = "0 0 0 1.1px rgba(255,255,255,0.28)";
      } else {
        const c = store.dot_color;
        d.style.background = `radial-gradient(circle at 35% 35%, ${c} 0%, ${c}cc 60%, ${c}88 100%)`;
        d.style.boxShadow  = "0 1px 4px rgba(0,0,0,0.4)";
      }
    }
  }

  private unsub: (() => void) | null = null;

  start() {
    if (this.alive) return;
    this.alive = true;
    this.wrapper.style.display = "block";
    this.syncStyle();
    if (!this.unsub) this.unsub = store.subscribe(() => this.syncStyle());
    let last = performance.now();
    const loop = (now: number) => {
      if (!this.alive) return;
      const dt = Math.min((now - last) / 1000, 0.05);
      last = now;
      const tx = store.target_x;
      const ty = store.target_y;
      for (let i = 0; i < this.springs.length; i++) {
        const s = this.springs[i];
        s[2] += (-this.K * (s[0] - tx) - this.D * s[2]) * dt;
        s[3] += (-this.K * (s[1] - ty) - this.D * s[3]) * dt;
        s[0] += s[2] * dt;
        s[1] += s[3] * dt;
        this.dots[i].style.transform = "translate3d(" + s[0].toFixed(1) + "px," + s[1].toFixed(1) + "px,0)";
      }
      this.raf = requestAnimationFrame(loop);
    };
    this.raf = requestAnimationFrame(loop);
  }

  stop() {
    this.alive = false;
    cancelAnimationFrame(this.raf);
    this.springs.forEach((spring, index) => {
      spring.fill(0);
      this.dots[index].style.transform = "translate3d(0,0,0)";
    });
    this.wrapper.style.display = "none";
  }

  destroy() {
    this.stop();
    if (this.unsub) { this.unsub(); this.unsub = null; }
    this.wrapper.remove();
  }
}
