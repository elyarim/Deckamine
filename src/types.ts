export type DeckamineSettings = {
  enabled: boolean;
  sensitivity: number;
  deadzone: number;
  invert_x: boolean;
  invert_y: boolean;
  dot_size: number;
  dot_color: string;
  dot_opacity: number;
};

export type SensorStatus = { status: string; message: string | null; sensor: string | null; code?: string | null };
export type MotionEvent = { x: number; y: number; active: boolean };
