import os
import glob
import json
import math
import re
import struct
import time
import asyncio
import decky

GRAVITY_MS2 = 9.80665
# Internal acceleration unit: 1/4096 g, so the slider ranges are device independent.
UNITS_PER_G = 4096.0
IDENTITY_MATRIX = ((1.0, 0.0, 0.0), (0.0, 1.0, 0.0), (0.0, 0.0, 1.0))
MAX_OFFSET = 42.0


def parse_mount_matrix(text):
    try:
        rows = tuple(tuple(float(v) for v in row.split(",")) for row in text.strip().split(";"))
        if len(rows) == 3 and all(len(row) == 3 for row in rows):
            return rows
    except ValueError:
        pass
    return IDENTITY_MATRIX


def apply_matrix(matrix, sample):
    return tuple(sum(matrix[r][c] * sample[c] for c in range(3)) for r in range(3))


def soft_deadzone(value, deadzone):
    if abs(value) <= deadzone:
        return 0.0
    return math.copysign(abs(value) - deadzone, value)


class MotionFilter:
    """Extracts vehicle acceleration from raw accelerometer samples.

    A slow low-pass filter tracks gravity (and therefore how the console is held);
    subtracting it leaves the linear acceleration of the vehicle. Constant speed
    produces no output, so the dots settle back to the center like Apple's cues.
    """

    GRAVITY_TAU = 2.5
    SMOOTH_TAU = 0.12

    def __init__(self):
        self.reset()

    def reset(self):
        self.gravity = None
        self.smooth = None

    def set_gravity(self, sample):
        self.gravity = list(sample)
        self.smooth = list(sample)

    def update(self, sample, dt, auto_scale=False):
        if self.gravity is None:
            self.set_gravity(sample)
        dt = max(dt, 1e-3)
        a_gravity = 1.0 - math.exp(-dt / self.GRAVITY_TAU)
        a_smooth = 1.0 - math.exp(-dt / self.SMOOTH_TAU)
        for i in range(3):
            self.gravity[i] += a_gravity * (sample[i] - self.gravity[i])
            self.smooth[i] += a_smooth * (sample[i] - self.smooth[i])
        linear = [self.smooth[i] - self.gravity[i] for i in range(3)]
        if auto_scale:
            norm = math.sqrt(sum(v * v for v in self.gravity))
            if norm > 1e-6:
                factor = UNITS_PER_G / norm
                linear = [v * factor for v in linear]
        return linear


class Plugin:
    SETTINGS_RANGES = {
        "sensitivity": (1.0, 10.0),
        "deadzone": (50.0, 600.0),
        "dot_size": (8, 22),
        "dot_opacity": (0.3, 1.0),
    }

    def __init__(self):
        self.sensor_info = None
        self.running = False
        self.loop = None
        self.task = None
        self.evdev_fd = -1
        
        self.enabled = False
        self.sensitivity = 5.0
        self.deadzone = 200.0
        self.invert_x = False
        self.invert_y = False
        self.dot_size = 14
        self.dot_color = "#ffffff"
        self.dot_opacity = 0.95
        
        self.filter = MotionFilter()
        self.calibrating = False
        self.calibration_samples = []
        self.settings_path = os.path.join(decky.DECKY_PLUGIN_SETTINGS_DIR, "settings.json")
        self.sensor_status = {"status": "starting", "message": None, "sensor": None, "code": None}

    @staticmethod
    def _read_float(path, default):
        try:
            with open(path, "r") as f:
                value = float(f.read().strip())
            return value if math.isfinite(value) and value > 0 else default
        except (OSError, ValueError):
            return default

    def find_sensor(self):
        for dev in sorted(glob.glob("/sys/bus/iio/devices/iio:device*")):
            try:
                channels = [
                    os.path.join(dev, f"in_accel_{axis}_raw")
                    for axis in ("x", "y", "z")
                ]
                if all(os.path.isfile(channel) for channel in channels):
                    name_file = os.path.join(dev, "name")
                    name = "accel"
                    if os.path.exists(name_file):
                        with open(name_file, "r") as f:
                            name = f.read().strip()
                    scale = self._read_float(os.path.join(dev, "in_accel_scale"), 1.0)
                    matrix = IDENTITY_MATRIX
                    matrix_file = os.path.join(dev, "in_accel_mount_matrix")
                    if os.path.isfile(matrix_file):
                        with open(matrix_file, "r") as f:
                            matrix = parse_mount_matrix(f.read())
                    decky.logger.info(f"[Deckamine] IIO sensor detected: {name} at {dev}")
                    return {"type": "iio", "path": dev, "name": name, "scale": scale, "matrix": matrix}
            except Exception as e:
                decky.logger.error(f"[Deckamine] Error explorando IIO {dev}: {e}")

        for name_path in sorted(glob.glob("/sys/class/input/event*/device/name")):
            try:
                with open(name_path, "r") as f:
                    dname = f.read().strip().lower()
                    if any(token in dname for token in ("motion", "imu", "accel")):
                        event_dir = os.path.basename(os.path.dirname(os.path.dirname(name_path)))
                        ev_path = f"/dev/input/{event_dir}"
                        if os.path.exists(ev_path):
                            decky.logger.info(f"[Deckamine] Evdev sensor detected: {dname} at {ev_path}")
                            return {"type": "evdev", "path": ev_path, "name": dname}
            except Exception as e:
                decky.logger.error(f"[Deckamine] Error scanning evdev {name_path}: {e}")

        decky.logger.error("[Deckamine] No compatible IIO or evdev accelerometer found")
        return None

    async def _main(self):
        self.loop = asyncio.get_event_loop()
        self._load_settings()
        self.sensor_info = self.find_sensor()
        if self.sensor_info is None:
            await self._set_sensor_status("unavailable", "No compatible accelerometer detected.", "no_sensor")
            return
        decky.logger.info(f"[Deckamine] Starting service ({self.sensor_info['type']}) at: {self.sensor_info['path']}")
        await self._set_sensor_status("starting", "Waiting for the first accelerometer readings.", "waiting")
        self.running = True
        self.task = self.loop.create_task(self.motion_loop())

    async def _set_sensor_status(self, status, message=None, code=None):
        sensor = self.sensor_info["name"] if self.sensor_info else None
        new_status = {"status": status, "message": message, "sensor": sensor, "code": code}
        if new_status == self.sensor_status:
            return
        self.sensor_status = new_status
        await decky.emit("deckamine_sensor_status", new_status)

    async def get_sensor_status(self) -> dict:
        return self.sensor_status

    def _load_settings(self):
        try:
            with open(self.settings_path, "r") as settings_file:
                settings = json.load(settings_file)
            if not isinstance(settings, dict):
                raise ValueError("The settings file must contain a JSON object")
            self._apply_settings(settings)
            decky.logger.info("[Deckamine] Persistent settings loaded")
        except FileNotFoundError:
            decky.logger.info("[Deckamine] No saved settings; using defaults")
        except (OSError, ValueError, TypeError, KeyError) as e:
            decky.logger.error(f"[Deckamine] Could not load settings: {e}")

    def _apply_settings(self, settings):
        updated = self._validate_settings(settings)
        self._assign_settings(updated)

    def _validate_settings(self, settings):
        if not isinstance(settings, dict):
            raise ValueError("Settings must be sent as an object")

        updated = self.get_settings_sync()
        for key in ("enabled", "invert_x", "invert_y"):
            if key in settings:
                if type(settings[key]) is not bool:
                    raise ValueError(f"{key} must be true or false")
                updated[key] = settings[key]

        for key in ("sensitivity", "deadzone", "dot_opacity"):
            if key in settings:
                value = settings[key]
                if isinstance(value, bool) or not isinstance(value, (int, float)):
                    raise ValueError(f"{key} must be a number")
                value = float(value)
                minimum, maximum = self.SETTINGS_RANGES[key]
                if not math.isfinite(value) or not minimum <= value <= maximum:
                    raise ValueError(f"{key} must be between {minimum} and {maximum}")
                updated[key] = value

        if "dot_size" in settings:
            value = settings["dot_size"]
            minimum, maximum = self.SETTINGS_RANGES["dot_size"]
            if type(value) is not int or not minimum <= value <= maximum:
                raise ValueError(f"dot_size must be an integer between {minimum} and {maximum}")
            updated["dot_size"] = value

        if "dot_color" in settings:
            value = settings["dot_color"]
            if not isinstance(value, str) or not re.fullmatch(r"#[0-9a-fA-F]{6}", value):
                raise ValueError("dot_color must be a six-digit hex color")
            updated["dot_color"] = value.lower()

        return updated

    def _assign_settings(self, updated):
        self.enabled = updated["enabled"]
        self.sensitivity = updated["sensitivity"]
        self.deadzone = updated["deadzone"]
        self.invert_x = updated["invert_x"]
        self.invert_y = updated["invert_y"]
        self.dot_size = updated["dot_size"]
        self.dot_color = updated["dot_color"]
        self.dot_opacity = updated["dot_opacity"]

    def _save_settings(self, settings):
        settings_dir = os.path.dirname(self.settings_path)
        os.makedirs(settings_dir, exist_ok=True)
        temp_path = self.settings_path + ".tmp"
        with open(temp_path, "w") as settings_file:
            json.dump(settings, settings_file)
            settings_file.flush()
            os.fsync(settings_file.fileno())
        os.replace(temp_path, self.settings_path)

    def get_settings_sync(self):
        return {
            "enabled": self.enabled,
            "sensitivity": self.sensitivity,
            "deadzone": self.deadzone,
            "invert_x": self.invert_x,
            "invert_y": self.invert_y,
            "dot_size": self.dot_size,
            "dot_color": self.dot_color,
            "dot_opacity": self.dot_opacity,
        }

    async def _unload(self):
        self.running = False
        if self.task and not self.task.done():
            self.task.cancel()
            try:
                await self.task
            except asyncio.CancelledError:
                pass
        if self.evdev_fd >= 0:
            try:
                os.close(self.evdev_fd)
            except Exception:
                pass
            self.evdev_fd = -1
        decky.logger.info("[Deckamine] Service stopped")

    async def motion_loop(self):
        if self.sensor_info is None:
            await self._set_sensor_status("unavailable", "No compatible accelerometer detected.", "no_sensor")
            return

        is_iio = self.sensor_info["type"] == "iio"
        rx, ry, rz = 0.0, 0.0, 0.0
        matrix = self.sensor_info.get("matrix", IDENTITY_MATRIX)
        to_units = self.sensor_info.get("scale", 1.0) / GRAVITY_MS2 * UNITS_PER_G
        last_time = time.monotonic()
        self.filter.reset()

        raw_x_file = ""
        raw_y_file = ""
        raw_z_file = ""
        event_fmt = "qqHHi"
        event_sz = struct.calcsize(event_fmt)
        last_sensor_error = None
        seen_axes = set()

        if is_iio:
            raw_x_file = os.path.join(self.sensor_info["path"], "in_accel_x_raw")
            raw_y_file = os.path.join(self.sensor_info["path"], "in_accel_y_raw")
            raw_z_file = os.path.join(self.sensor_info["path"], "in_accel_z_raw")
        else:
            try:
                self.evdev_fd = os.open(self.sensor_info["path"], os.O_RDONLY | os.O_NONBLOCK)
            except Exception as e:
                decky.logger.error(f"[Deckamine] Error opening evdev {self.sensor_info['path']}: {e}")

        while self.running:
            try:
                if is_iio:
                    channels = (raw_x_file, raw_y_file, raw_z_file)
                    missing = [path for path in channels if not os.path.isfile(path)]
                    if missing:
                        raise OSError(f"Missing accelerometer channel: {missing[0]}")
                    with open(raw_x_file, "r") as fx, open(raw_y_file, "r") as fy, open(raw_z_file, "r") as fz:
                        rx = float(fx.read().strip())
                        ry = float(fy.read().strip())
                        rz = float(fz.read().strip())
                else:
                    if self.evdev_fd < 0:
                        try:
                            self.evdev_fd = os.open(self.sensor_info["path"], os.O_RDONLY | os.O_NONBLOCK)
                            seen_axes.clear()
                        except OSError as e:
                            await self._set_sensor_status("error", f"Could not open the sensor: {e}", "open_failed")
                            await asyncio.sleep(1.0)
                            continue

                    try:
                        data = os.read(self.evdev_fd, event_sz * 32)
                        if not data:
                            os.close(self.evdev_fd)
                            self.evdev_fd = -1
                            seen_axes.clear()
                            raise OSError("The sensor device was disconnected")
                        for offset in range(0, len(data) - event_sz + 1, event_sz):
                            _, _, ev_type, ev_code, ev_val = struct.unpack_from(event_fmt, data, offset)
                            if ev_type == 3:
                                if ev_code == 0:
                                    rx = float(ev_val)
                                    seen_axes.add(0)
                                elif ev_code == 1:
                                    ry = float(ev_val)
                                    seen_axes.add(1)
                                elif ev_code == 2:
                                    rz = float(ev_val)
                                    seen_axes.add(2)
                    except BlockingIOError:
                        pass

                    if not {0, 1, 2}.issubset(seen_axes):
                        await asyncio.sleep(0.033)
                        continue

                await self._set_sensor_status("ready")

                now = time.monotonic()
                dt = now - last_time
                last_time = now
                sample = apply_matrix(matrix, (rx * to_units, ry * to_units, rz * to_units))

                if self.calibrating:
                    self.calibration_samples.append(sample)
                    if len(self.calibration_samples) >= 15:
                        count = len(self.calibration_samples)
                        avg = [sum(s[i] for s in self.calibration_samples) / count for i in range(3)]
                        self.filter.set_gravity(avg)
                        self.calibrating = False
                        self.calibration_samples = []
                        decky.logger.info(f"[Deckamine] Calibration complete: X={avg[0]:.0f}, Y={avg[1]:.0f}, Z={avg[2]:.0f}")
                        await decky.emit("deckamine_calibrated", {"status": "ok", "x": avg[0], "y": avg[1]})

                offset_x, offset_y = self._compute_offsets(sample, dt, auto_scale=not is_iio)
                if self.enabled:
                    await decky.emit("deckamine_motion", {
                        "x": round(offset_x, 2),
                        "y": round(offset_y, 2),
                        "raw_x": round(sample[0], 1),
                        "raw_y": round(sample[1], 1),
                        "active": True
                    })
                else:
                    await decky.emit("deckamine_motion", {
                        "x": 0.0,
                        "y": 0.0,
                        "raw_x": round(sample[0], 1),
                        "raw_y": round(sample[1], 1),
                        "active": False
                    })

                last_sensor_error = None

            except Exception as e:
                error = str(e)
                if error != last_sensor_error:
                    decky.logger.error(f"[Deckamine] Error reading the sensor: {error}")
                    last_sensor_error = error
                await self._set_sensor_status("error", f"Could not read the sensor: {error}", "read_failed")
                await decky.emit("deckamine_motion", {
                    "x": 0.0,
                    "y": 0.0,
                    "raw_x": round(rx, 1),
                    "raw_y": round(ry, 1),
                    "active": False,
                })
                if self.calibrating:
                    self.calibrating = False
                    self.calibration_samples = []
                    await decky.emit("deckamine_calibrated", {
                        "status": "error",
                        "message": error,
                    })

                await asyncio.sleep(0.5)

            await asyncio.sleep(0.033)

    def _compute_offsets(self, sample, dt, auto_scale=False):
        linear = self.filter.update(sample, dt, auto_scale)
        # Screen Y points down while the sensor frame's Y points up.
        ax, ay = linear[0], -linear[1]
        val_x = soft_deadzone(ax, self.deadzone)
        val_y = soft_deadzone(ay, self.deadzone)
        if self.invert_x:
            val_x = -val_x
        if self.invert_y:
            val_y = -val_y
        # Dots drift against the acceleration, like unrestrained objects in the cabin.
        gain = (self.sensitivity / 5.0) * (38.0 / 1000.0)
        return (
            MAX_OFFSET * math.tanh(-val_x * gain / MAX_OFFSET),
            MAX_OFFSET * math.tanh(-val_y * gain / MAX_OFFSET),
        )

    async def calibrate(self) -> bool:
        if not self.running or self.sensor_info is None:
            return False
        decky.logger.info("[Deckamine] Starting calibration...")
        self.calibration_samples = []
        self.calibrating = True
        return True

    async def get_settings(self) -> dict:
        return self.get_settings_sync()

    async def set_settings(self, settings: dict) -> bool:
        updated = self._validate_settings(settings)
        try:
            self._save_settings(updated)
        except OSError as e:
            decky.logger.error(f"[Deckamine] Could not save settings: {e}")
            raise
        self._assign_settings(updated)
        return True
