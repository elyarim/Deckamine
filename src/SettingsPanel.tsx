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
import { t } from "./i18n";
import type { DeckamineSettings, SensorStatus } from "./types";

const COLOR_PRESETS = [
  { label: () => t("colorBicolor"),   value: "#ffffff" },
  { label: () => t("colorSoftWhite"), value: "#e0e0e0" },
  { label: () => t("colorCyan"),      value: "#00e5ff" },
  { label: () => t("colorAmber"),     value: "#ffb300" },
  { label: () => t("colorGreen"),     value: "#00e676" },
];
const STATUS_KEYS = {
  starting: "statusStarting",
  ready: "statusReady",
  unavailable: "statusUnavailable",
  error: "statusError",
} as const;
const CODE_KEYS = {
  no_sensor: "codeNoSensor",
  waiting: "codeWaiting",
  open_failed: "codeOpenFailed",
  read_failed: "codeReadFailed",
} as const;

const statusLabel = (status: string) =>
  status in STATUS_KEYS ? t(STATUS_KEYS[status as keyof typeof STATUS_KEYS]) : status;
const codeLabel = (status: SensorStatus) =>
  status.code && status.code in CODE_KEYS ? t(CODE_KEYS[status.code as keyof typeof CODE_KEYS]) : status.message;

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
        toaster.toast({ title: "Deckamine", body: t("sensorQueryFailed", String(error)) });
      });
    return () => removeEventListener("deckamine_sensor_status", listener);
  }, []);

  useEffect(() => {
    (async () => {
      try {
        const s = await rpcGetSettings();
        if (s) store.setSettings(s);
      } catch (error) {
        toaster.toast({ title: "Deckamine", body: t("settingsLoadFailed", String(error)) });
      }
    })();
  }, []);

  const save = async (patch: Partial<DeckamineSettings>) => {
    try {
      await rpcSetSettings(patch);
      store.setSettings(patch);
    } catch (error) {
      toaster.toast({ title: "Deckamine", body: t("settingsSaveFailed", String(error)) });
    }
  };

  useEffect(() => {
    const calibrationListener = addEventListener<[data: { status: string; message?: string }]>(
      "deckamine_calibrated",
      (data) => {
        setCalibrating(false);
        if (data?.status === "ok") {
          toaster.toast({ title: "Deckamine", body: t("calibrationDone") });
        } else {
          toaster.toast({
            title: "Deckamine",
            body: t("calibrationFailed", data?.message || t("sensorReadError")),
          });
        }
      }
    );
    return () => removeEventListener("deckamine_calibrated", calibrationListener);
  }, []);

  const handleCalibrate = async () => {
    setCalibrating(true);
    toaster.toast({ title: "Deckamine", body: t("holdSteady") });
    try {
      const started = await rpcCalibrate();
      if (!started) throw new Error(t("sensorRejected"));
    } catch (error) {
      setCalibrating(false);
      toaster.toast({ title: "Deckamine", body: t("calibrationStartFailed", String(error)) });
    }
  };

  const handleTest = () => {
    store.setMotionDirect(38, 0);
    setTimeout(() => store.setMotionDirect(-38, 0), 350);
    setTimeout(() => store.setMotionDirect(0, 0),   700);
  };

  return (
    <div>
      <PanelSection title={t("sectionStatus")}>
        <PanelSectionRow>
          <div style={{ fontSize: "11px", opacity: 0.75, padding: "2px 0" }}>
            {t("sensorLabel")}: <strong>{sensorStatus.sensor || statusLabel(sensorStatus.status)}</strong>
            {sensorStatus.sensor ? ` (${statusLabel(sensorStatus.status)})` : ""}
            {codeLabel(sensorStatus) ? ` — ${codeLabel(sensorStatus)}` : ""}
          </div>
        </PanelSectionRow>
        <PanelSectionRow>
          <div style={{ display: "flex", justifyContent: "space-between", fontSize: "11px", opacity: 0.75, padding: "2px 0" }}>
            <span>X: <strong>{liveX.toFixed(1)}</strong></span>
            <span>Y: <strong>{liveY.toFixed(1)}</strong></span>
          </div>
        </PanelSectionRow>
        <PanelSectionRow>
          <ToggleField label={t("enable")} description={t("enableDesc")} checked={store.enabled} onChange={(v) => save({ enabled: v })} />
        </PanelSectionRow>
        <PanelSectionRow>
          <ButtonItem layout="below" onClick={handleCalibrate} disabled={calibrating}>
            {calibrating ? t("calibrating") : t("calibrate")}
          </ButtonItem>
        </PanelSectionRow>
        <PanelSectionRow>
          <ButtonItem layout="below" onClick={handleTest}>{t("test")}</ButtonItem>
        </PanelSectionRow>
      </PanelSection>
      <PanelSection title={t("sectionDynamics")}>
        <PanelSectionRow>
          <SliderField label={t("sensitivity")} value={store.sensitivity} min={1} max={10} step={1} showValue onChange={(v) => save({ sensitivity: v })} />
        </PanelSectionRow>
        <PanelSectionRow>
          <SliderField label={t("deadzone")} value={store.deadzone} min={50} max={600} step={25} showValue onChange={(v) => save({ deadzone: v })} />
        </PanelSectionRow>
        <PanelSectionRow>
          <ToggleField label={t("invertX")} checked={store.invert_x} onChange={(v) => save({ invert_x: v })} />
        </PanelSectionRow>
        <PanelSectionRow>
          <ToggleField label={t("invertY")} checked={store.invert_y} onChange={(v) => save({ invert_y: v })} />
        </PanelSectionRow>
      </PanelSection>
      <PanelSection title={t("sectionVisual")}>
        <PanelSectionRow>
          <SliderField label={t("size")} value={store.dot_size} min={8} max={22} step={1} showValue onChange={(v) => save({ dot_size: v })} />
        </PanelSectionRow>
        <PanelSectionRow>
          <SliderField label={t("opacity")} value={Math.round(store.dot_opacity * 100)} min={30} max={100} step={5} showValue onChange={(v) => save({ dot_opacity: v / 100 })} />
        </PanelSectionRow>
        <PanelSectionRow>
          <DropdownItem label={t("color")} rgOptions={COLOR_PRESETS.map((p) => ({ label: p.label(), data: p.value }))} selectedOption={store.dot_color} onChange={(o) => save({ dot_color: o.data })} />
        </PanelSectionRow>
      </PanelSection>
    </div>
  );
}
