type Strings = {
  state: string;
  sensor: string;
  sensorStarting: string;
  sensorReady: string;
  sensorUnavailable: string;
  sensorError: string;
  enable: string;
  enableDescription: string;
  calibrate: string;
  calibrating: string;
  calibrateHold: string;
  calibrateDone: string;
  calibrateFailed: string;
  calibrateStartFailed: string;
  calibrateRejected: string;
  testMotion: string;
  dynamics: string;
  sensitivity: string;
  deadzone: string;
  invertX: string;
  invertY: string;
  visual: string;
  size: string;
  opacity: string;
  color: string;
  colorWhite: string;
  colorNeonWhite: string;
  colorCyan: string;
  colorAmber: string;
  colorGreen: string;
  sensorQueryFailed: string;
  settingsLoadFailed: string;
  settingsSaveFailed: string;
  readError: string;
};

const en: Strings = {
  state: "Status",
  sensor: "Sensor",
  sensorStarting: "Waiting for readings",
  sensorReady: "Available",
  sensorUnavailable: "Not detected",
  sensorError: "Read error",
  enable: "Enable Motion Cues",
  enableDescription: "Edge dots that help reduce motion discomfort.",
  calibrate: "Calibrate Position",
  calibrating: "Calibrating...",
  calibrateHold: "Hold the device in your natural position...",
  calibrateDone: "Calibration complete.",
  calibrateFailed: "Calibration failed",
  calibrateStartFailed: "Could not start calibration",
  calibrateRejected: "the sensor did not accept the calibration",
  testMotion: "Test Motion",
  dynamics: "Dynamics",
  sensitivity: "Sensitivity",
  deadzone: "Deadzone",
  invertX: "Invert X",
  invertY: "Invert Y",
  visual: "Visual",
  size: "Size",
  opacity: "Opacity",
  color: "Color",
  colorWhite: "Bicolor (Recommended)",
  colorNeonWhite: "Neon White",
  colorCyan: "Cyan",
  colorAmber: "Amber",
  colorGreen: "Green",
  sensorQueryFailed: "Could not query the sensor",
  settingsLoadFailed: "Could not load settings",
  settingsSaveFailed: "Could not save settings",
  readError: "sensor read error",
};

const es: Strings = {
  state: "Estado",
  sensor: "Sensor",
  sensorStarting: "Esperando lecturas",
  sensorReady: "Disponible",
  sensorUnavailable: "No detectado",
  sensorError: "Error de lectura",
  enable: "Activar Motion Cues",
  enableDescription: "Puntos en bordes para reducir las molestias por movimiento.",
  calibrate: "Calibrar Posición",
  calibrating: "Calibrando...",
  calibrateHold: "Mantén la consola en tu postura natural...",
  calibrateDone: "Calibración completada.",
  calibrateFailed: "Falló la calibración",
  calibrateStartFailed: "No se pudo iniciar la calibración",
  calibrateRejected: "el sensor no aceptó la calibración",
  testMotion: "Probar Movimiento",
  dynamics: "Dinámica",
  sensitivity: "Sensibilidad",
  deadzone: "Zona muerta",
  invertX: "Invertir X",
  invertY: "Invertir Y",
  visual: "Visual",
  size: "Tamaño",
  opacity: "Opacidad",
  color: "Color",
  colorWhite: "Bicolor (Recomendado)",
  colorNeonWhite: "Blanco Neón",
  colorCyan: "Cian",
  colorAmber: "Ámbar",
  colorGreen: "Verde",
  sensorQueryFailed: "No se pudo consultar el sensor",
  settingsLoadFailed: "No se pudieron cargar los ajustes",
  settingsSaveFailed: "No se pudieron guardar los ajustes",
  readError: "error de lectura del sensor",
};

const language = (typeof navigator !== "undefined" && navigator.language) || "en";

export const t: Strings = language.toLowerCase().startsWith("es") ? es : en;
