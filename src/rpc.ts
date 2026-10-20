import { callable } from "@decky/api";
import type { DeckamineSettings, SensorStatus } from "./types";

export const rpcCalibrate = callable<[], boolean>("calibrate");
export const rpcGetSettings = callable<[], Partial<DeckamineSettings>>("get_settings");
export const rpcSetSettings = callable<[settings: Partial<DeckamineSettings>], boolean>("set_settings");
export const rpcGetSensorStatus = callable<[], SensorStatus>("get_sensor_status");
