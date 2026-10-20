import {
  ButtonItem,
  PanelSection,
  PanelSectionRow,
  ToggleField,
  SliderField,
  DropdownItem,
} from "@decky/ui";
import { addEventListener, removeEventListener, toaster } from "@decky/api";
import { useState, useEffect } from "react";
import { store } from "./store";
import { rpcCalibrate, rpcGetSettings, rpcSetSettings, rpcGetSensorStatus } from "./rpc";
import type { DeckamineSettings, SensorStatus } from "./types";

const COLOR_PRESETS = [
  { label: "Bicolor (Recomendado)", value: "#ffffff" },
  { label: "Blanco Neon",          value: "#e0e0e0" },
  { label: "Cian",                 value: "#00e5ff" },
  { label: "Ambar",                value: "#ffb300" },
  { label: "Verde",                value: "#00e676" },
];
const SENSOR_STATUS_LABELS: Record<string, string> = {
  starting: "Esperando lecturas",
  ready: "Disponible",
  unavailable: "No detectado",
  error: "Error de lectura",
};

export function SettingsPanel() {
  const [, setTick] = useState(0);
  const [calibrating, setCalibrating] = useState(false);
  const [liveX, setLiveX] = useState(0);
  const [liveY, setLiveY] = useState(0);
  const [sensorStatus, setSensorStatus] = useState<SensorStatus>({
    status: "starting",
    message: null,
    sensor: null,
  });

  useEffect(() => { return store.subscribe(() => setTick((t) => t + 1)); }, []);

  useEffect(() => {
    const iv = setInterval(() => {
      setLiveX(parseFloat(store.target_x.toFixed(1)));
      setLiveY(parseFloat(store.target_y.toFixed(1)));
    }, 200);
    return () => clearInterval(iv);
  }, []);

  useEffect(() => {
    let receivedEvent = false;
    const listener = addEventListener<[data: SensorStatus]>("deckamine_sensor_status", (status) => {
      receivedEvent = true;
      setSensorStatus(status);
    });
    rpcGetSensorStatus()
      .then((status) => {
        if (!receivedEvent) setSensorStatus(status);
      })
      .catch((error) => {
        toaster.toast({ title: "Deckamine", body: `No se pudo consultar el sensor: ${String(error)}` });
      });
    return () => removeEventListener("deckamine_sensor_status", listener);
  }, []);

  useEffect(() => {
    (async () => {
      try {
        const s = await rpcGetSettings();
        if (s) store.setSettings(s);
      } catch (error) {
        toaster.toast({ title: "Deckamine", body: `No se pudieron cargar los ajustes: ${String(error)}` });
      }
    })();
  }, []);

  const save = async (patch: Partial<DeckamineSettings>) => {
    try {
      await rpcSetSettings(patch);
      store.setSettings(patch);
    } catch (error) {
      toaster.toast({ title: "Deckamine", body: `No se pudieron guardar los ajustes: ${String(error)}` });
    }
  };

  useEffect(() => {
    const calibrationListener = addEventListener<[data: { status: string; message?: string }]>(
      "deckamine_calibrated",
      (data) => {
        setCalibrating(false);
        if (data?.status === "ok") {
          toaster.toast({ title: "Deckamine", body: "Calibración completada." });
        } else {
          toaster.toast({
            title: "Deckamine",
            body: `Falló la calibración: ${data?.message || "error de lectura del sensor"}`,
          });
        }
      }
    );
    return () => removeEventListener("deckamine_calibrated", calibrationListener);
  }, []);

  const handleCalibrate = async () => {
    setCalibrating(true);
    toaster.toast({ title: "Deckamine", body: "Mantén la consola en tu postura natural..." });
    try {
      const started = await rpcCalibrate();
      if (!started) throw new Error("el sensor no aceptó la calibración");
    } catch (error) {
      setCalibrating(false);
      toaster.toast({ title: "Deckamine", body: `No se pudo iniciar la calibración: ${String(error)}` });
    }
  };

  const handleTest = () => {
    store.setMotionDirect(38, 0);
    setTimeout(() => store.setMotionDirect(-38, 0), 350);
    setTimeout(() => store.setMotionDirect(0, 0),   700);
  };

  return (
    <div>
      <PanelSection title="Estado">
        <PanelSectionRow>
          <div style={{ fontSize: "11px", opacity: 0.75, padding: "2px 0" }}>
            Sensor: <strong>{sensorStatus.sensor || SENSOR_STATUS_LABELS[sensorStatus.status] || sensorStatus.status}</strong>
            {sensorStatus.sensor ? ` (${SENSOR_STATUS_LABELS[sensorStatus.status] || sensorStatus.status})` : ""}
            {sensorStatus.message ? ` — ${sensorStatus.message}` : ""}
          </div>
        </PanelSectionRow>
        <PanelSectionRow>
          <div style={{ display: "flex", justifyContent: "space-between", fontSize: "11px", opacity: 0.75, padding: "2px 0" }}>
            <span>X: <strong>{liveX.toFixed(1)}</strong></span>
            <span>Y: <strong>{liveY.toFixed(1)}</strong></span>
          </div>
        </PanelSectionRow>
        <PanelSectionRow>
          <ToggleField label="Activar Motion Cues" description="Puntos en bordes para evitar mareos." checked={store.enabled} onChange={(v) => save({ enabled: v })} />
        </PanelSectionRow>
        <PanelSectionRow>
          <ButtonItem layout="below" onClick={handleCalibrate} disabled={calibrating}>
            {calibrating ? "Calibrando..." : "Calibrar Posicion"}
          </ButtonItem>
        </PanelSectionRow>
        <PanelSectionRow>
          <ButtonItem layout="below" onClick={handleTest}>Probar Movimiento</ButtonItem>
        </PanelSectionRow>
      </PanelSection>
      <PanelSection title="Dinamica">
        <PanelSectionRow>
          <SliderField label="Sensibilidad" value={store.sensitivity} min={1} max={10} step={1} showValue onChange={(v) => save({ sensitivity: v })} />
        </PanelSectionRow>
        <PanelSectionRow>
          <SliderField label="Deadzone" value={store.deadzone} min={50} max={600} step={25} showValue onChange={(v) => save({ deadzone: v })} />
        </PanelSectionRow>
        <PanelSectionRow>
          <ToggleField label="Invertir X" checked={store.invert_x} onChange={(v) => save({ invert_x: v })} />
        </PanelSectionRow>
        <PanelSectionRow>
          <ToggleField label="Invertir Y" checked={store.invert_y} onChange={(v) => save({ invert_y: v })} />
        </PanelSectionRow>
      </PanelSection>
      <PanelSection title="Visual">
        <PanelSectionRow>
          <SliderField label="Tamano" value={store.dot_size} min={8} max={22} step={1} showValue onChange={(v) => save({ dot_size: v })} />
        </PanelSectionRow>
        <PanelSectionRow>
          <SliderField label="Opacidad" value={Math.round(store.dot_opacity * 100)} min={30} max={100} step={5} showValue onChange={(v) => save({ dot_opacity: v / 100 })} />
        </PanelSectionRow>
        <PanelSectionRow>
          <DropdownItem label="Color" rgOptions={COLOR_PRESETS.map((p) => ({ label: p.label, data: p.value }))} selectedOption={store.dot_color} onChange={(o) => save({ dot_color: o.data })} />
        </PanelSectionRow>
      </PanelSection>
    </div>
  );
}
