export type DeckamineSettings = {
  enabled: boolean;
  sensitivity: number;
  deadzone: number;
  invert_x: boolean;
  invert_y: boolean;
  dot_size: number;
  dot_color: string;
  dot_opacity: number;
  dot_density: number;
  side_width: number;
  band_height: number;
  use_gyro: boolean;
  nonlinear: boolean;
  idle_fade: boolean;
  auto_activate: boolean;
  color_mode: "single" | "bicolor" | "contrast";
  hue: number;
  language: "auto" | "en" | "es";
  hue2: number;
  saturation: number;
  brightness: number;
  profile: "custom" | "car" | "train" | "plane";
  dot_style: "solid" | "ring" | "soft" | "star" | "moon" | "heart" | "coin" | "diamond" | "dpad" | "triangle" | "square" | "bolt" | "ghost";
};

export type SensorStatus = { status: string; message: string | null; sensor: string | null; code?: string | null };
export type MotionEvent = { x: number; y: number; active: boolean };
