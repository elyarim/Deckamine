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

const PROFILES = [
  { id: "custom", label: "profileCustom", preset: null },
  { id: "car", label: "profileCar", preset: { sensitivity: 5, deadzone: 200, dot_density: 0.8 } },
  { id: "train", label: "profileTrain", preset: { sensitivity: 7, deadzone: 100, dot_density: 0.6 } },
  { id: "plane", label: "profilePlane", preset: { sensitivity: 4, deadzone: 300, dot_density: 0.5 } },
] as const;
const SHAPE_IDS = ['solid', 'ring', 'soft', 'star', 'moon', 'heart', 'coin', 'diamond', 'dpad', 'triangle', 'square', 'bolt', 'ghost'];
const SHAPE_LABELS: Record<string, string> = { solid: "styleSolid", ring: "styleRing", soft: "styleSoft" };
const SHAPE_OPTIONS = () => SHAPE_IDS.map((id) => ({ label: t((SHAPE_LABELS[id] ?? "shape_" + id) as any), data: id }));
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

  const applyProfile = (id: string) => {
    const profile = PROFILES.find((p) => p.id === id);
    if (profile) save({ ...(profile.preset ?? {}), profile: profile.id });
  };

  const handleTest = () => {
    store.test_until = performance.now() + 4000;
    for (let i = 0; i < 6; i++) {
      setTimeout(() => store.setMotionDirect(i % 2 ? -38 : 38, 0), i * 650);
    }
    setTimeout(() => store.setMotionDirect(0, 0), 6 * 650);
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
      <PanelSection title={t("sectionFeatures")}>
        <PanelSectionRow>
          <DropdownItem label={t("language")} rgOptions={[{ label: t("langAuto"), data: "auto" }, { label: "English", data: "en" }, { label: "Español", data: "es" }]} selectedOption={store.language} onChange={(o) => save({ language: o.data })} />
        </PanelSectionRow>
        <PanelSectionRow>
          <DropdownItem label={t("profile")} rgOptions={PROFILES.map((p) => ({ label: t(p.label), data: p.id }))} selectedOption={store.profile} onChange={(o) => applyProfile(o.data)} />
        </PanelSectionRow>
        <PanelSectionRow>
          <ToggleField label={t("gyro")} description={t("gyroDesc")} checked={store.use_gyro} onChange={(v) => save({ use_gyro: v })} />
        </PanelSectionRow>
        <PanelSectionRow>
          <ToggleField label={t("nonlinear")} description={t("nonlinearDesc")} checked={store.nonlinear} onChange={(v) => save({ nonlinear: v })} />
        </PanelSectionRow>
        <PanelSectionRow>
          <ToggleField label={t("idleFade")} description={t("idleFadeDesc")} checked={store.idle_fade} onChange={(v) => save({ idle_fade: v })} />
        </PanelSectionRow>
        <PanelSectionRow>
          <ToggleField label={t("autoActivate")} description={t("autoActivateDesc")} checked={store.auto_activate} onChange={(v) => save({ auto_activate: v })} />
        </PanelSectionRow>
      </PanelSection>
      <PanelSection title={t("sectionVisual")}>
        <PanelSectionRow>
          <SliderField label={t("size")} value={store.dot_size} min={8} max={22} step={1} showValue onChange={(v) => save({ dot_size: v })} />
        </PanelSectionRow>
        <PanelSectionRow>
          <SliderField label={t("sideWidth")} value={store.side_width} min={4} max={16} step={1} showValue onChange={(v) => save({ side_width: v })} />
        </PanelSectionRow>
        <PanelSectionRow>
          <SliderField label={t("bandHeight")} value={store.band_height} min={6} max={20} step={1} showValue onChange={(v) => save({ band_height: v })} />
        </PanelSectionRow>
        <PanelSectionRow>
          <DropdownItem label={t("style")} rgOptions={SHAPE_OPTIONS()} selectedOption={store.dot_style} onChange={(o) => save({ dot_style: o.data })} />
        </PanelSectionRow>
        <PanelSectionRow>
          <SliderField label={t("density")} value={Math.round(store.dot_density * 100)} min={20} max={100} step={5} showValue onChange={(v) => save({ dot_density: v / 100 })} />
          <SliderField label={t("opacity")} value={Math.round(store.dot_opacity * 100)} min={30} max={100} step={5} showValue onChange={(v) => save({ dot_opacity: v / 100 })} />
        </PanelSectionRow>
        <PanelSectionRow>
          <DropdownItem label={t("colorMode")} rgOptions={[{ label: t("modeSingle"), data: "single" }, { label: t("modeBicolor"), data: "bicolor" }, { label: t("modeContrast"), data: "contrast" }]} selectedOption={store.color_mode} onChange={(o) => save({ color_mode: o.data })} />
        </PanelSectionRow>
        <PanelSectionRow>
          <SliderField label={t("hue")} value={store.hue} min={0} max={360} step={5} showValue onChange={(v) => save({ hue: v })} />
        </PanelSectionRow>
        {store.color_mode === "bicolor" && (
          <PanelSectionRow>
            <SliderField label={t("hue2")} value={store.hue2} min={0} max={360} step={5} showValue onChange={(v) => save({ hue2: v })} />
          </PanelSectionRow>
        )}
        <PanelSectionRow>
          <SliderField label={t("saturation")} value={store.saturation} min={0} max={100} step={5} showValue onChange={(v) => save({ saturation: v })} />
        </PanelSectionRow>
        <PanelSectionRow>
          <SliderField label={t("brightness")} value={store.brightness} min={30} max={100} step={5} showValue onChange={(v) => save({ brightness: v })} />
        </PanelSectionRow>
      </PanelSection>
    </div>
  );
}
