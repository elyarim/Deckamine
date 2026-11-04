const en = {
  title: "Deckamine",
  sectionStatus: "Status",
  sectionDynamics: "Dynamics",
  sectionVisual: "Visual",
  sensorLabel: "Sensor",
  statusStarting: "Waiting for readings",
  statusReady: "Ready",
  statusUnavailable: "Not detected",
  statusError: "Read error",
  codeNoSensor: "No compatible accelerometer detected.",
  codeWaiting: "Waiting for the first accelerometer readings.",
  codeOpenFailed: "Could not open the sensor.",
  codeReadFailed: "Could not read the sensor.",
  enable: "Enable Motion Cues",
  enableDesc: "Edge dots that react to vehicle acceleration to help reduce motion sickness.",
  calibrate: "Calibrate position",
  calibrating: "Calibrating...",
  test: "Test motion",
  sensitivity: "Sensitivity",
  deadzone: "Deadzone",
  invertX: "Invert X",
  invertY: "Invert Y",
  size: "Size",
  opacity: "Opacity",
  color: "Color",
  colorBicolor: "Bicolor (Recommended)",
  colorSoftWhite: "Soft white",
  colorCyan: "Cyan",
  colorAmber: "Amber",
  colorGreen: "Green",
  holdSteady: "Hold the console in your natural position...",
  calibrationDone: "Calibration complete.",
  calibrationFailed: "Calibration failed: {0}",
  calibrationStartFailed: "Could not start calibration: {0}",
  sensorQueryFailed: "Could not query the sensor: {0}",
  settingsLoadFailed: "Could not load settings: {0}",
  settingsSaveFailed: "Could not save settings: {0}",
  sensorRejected: "the sensor did not accept the calibration",
  sensorReadError: "sensor read error",
};

export type Messages = typeof en;

const es: Messages = {
  title: "Deckamine",
  sectionStatus: "Estado",
  sectionDynamics: "Dinámica",
  sectionVisual: "Visual",
  sensorLabel: "Sensor",
  statusStarting: "Esperando lecturas",
  statusReady: "Listo",
  statusUnavailable: "No detectado",
  statusError: "Error de lectura",
  codeNoSensor: "No se detectó un acelerómetro compatible.",
  codeWaiting: "Esperando las primeras lecturas del acelerómetro.",
  codeOpenFailed: "No se pudo abrir el sensor.",
  codeReadFailed: "No se pudo leer el sensor.",
  enable: "Activar Motion Cues",
  enableDesc: "Puntos en los bordes que reaccionan a la aceleración del vehículo para reducir el mareo.",
  calibrate: "Calibrar posición",
  calibrating: "Calibrando...",
  test: "Probar movimiento",
  sensitivity: "Sensibilidad",
  deadzone: "Zona muerta",
  invertX: "Invertir X",
  invertY: "Invertir Y",
  size: "Tamaño",
  opacity: "Opacidad",
  color: "Color",
  colorBicolor: "Bicolor (Recomendado)",
  colorSoftWhite: "Blanco suave",
  colorCyan: "Cian",
  colorAmber: "Ámbar",
  colorGreen: "Verde",
  holdSteady: "Mantén la consola en tu postura natural...",
  calibrationDone: "Calibración completada.",
  calibrationFailed: "Falló la calibración: {0}",
  calibrationStartFailed: "No se pudo iniciar la calibración: {0}",
  sensorQueryFailed: "No se pudo consultar el sensor: {0}",
  settingsLoadFailed: "No se pudieron cargar los ajustes: {0}",
  settingsSaveFailed: "No se pudieron guardar los ajustes: {0}",
  sensorRejected: "el sensor no aceptó la calibración",
  sensorReadError: "error de lectura del sensor",
};

function detectLanguage(): string {
  const steam = (window as any).LocalizationManager?.m_rgLocalesToUse?.[0];
  return String(steam || navigator.language || "en").toLowerCase();
}

function pickMessages(): Messages {
  const lang = detectLanguage();
  return lang.startsWith("es") || lang.includes("spanish") || lang.includes("latam") ? es : en;
}

export function t(key: keyof Messages, ...args: string[]): string {
  const text = pickMessages()[key];
  return args.reduce((out, arg, i) => out.replace(`{${i}}`, arg), text);
}
