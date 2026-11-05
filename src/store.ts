import type { DeckamineSettings } from "./types";

type Listener = () => void;

class DeckamineStore {
  private listeners = new Set<Listener>();
  enabled = false;
  sensitivity = 5;
  deadzone = 200;
  invert_x = false;
  invert_y = false;
  dot_size = 14;
  dot_color = "#ffffff";
  dot_opacity = 0.95;
  dot_density = 1.0;
  side_width = 8;
  band_height = 12;
  use_gyro = false;
  nonlinear = true;
  idle_fade = true;
  auto_activate = false;
  color_mode: DeckamineSettings["color_mode"] = "contrast";
  hue = 0;
  language: DeckamineSettings["language"] = "auto";
  hue2 = 200;
  saturation = 0;
  brightness = 100;
  profile: DeckamineSettings["profile"] = "custom";
  dot_style: DeckamineSettings["dot_style"] = "solid";
  test_until = 0;
  target_x = 0;
  target_y = 0;

  subscribe(l: Listener) { this.listeners.add(l); return () => { this.listeners.delete(l); }; }
  notify() { this.listeners.forEach((l) => l()); }
  setSettings(patch: Partial<DeckamineSettings>) { Object.assign(this, patch); this.notify(); }
  setMotionDirect(x: number, y: number) { this.target_x = x; this.target_y = y; }
}

export const store = new DeckamineStore();
