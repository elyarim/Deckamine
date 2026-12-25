import os
import glob
import json
import math
import re
import struct
import time
import asyncio
import decky

STEAM_DECK_HID_ID = "0003:000028DE:00001205"
DECK_REPORT_SIZE = 64
DECK_STATE_REPORT_TYPE = 0x09
# Accelerometer offset in the Deck state report (same layout as the kernel hid-steam driver).
DECK_ACCEL_OFFSET = 24
# Accelerometer, gyro and orientation fields; all zero while the controller's IMU is switched off.
DECK_IMU_BLOCK = slice(24, 44)
# Feature report: ID_SET_SETTINGS_VALUES, length, SETTING_IMU_MODE, raw accel | raw gyro
# (same command the kernel hid-steam driver uses).
DECK_IMU_ON = bytes([0x00, 0x87, 0x03, 0x30, 0x18, 0x00]).ljust(DECK_REPORT_SIZE + 1, b"\0")
HIDIOCSFEATURE = 0xC0004806 | (len(DECK_IMU_ON) << 16)
DECK_IMU_RETRY_SECONDS = 1.0

GRAVITY_MS2 = 9.80665
# Internal acceleration unit: 1/4096 g, so the slider ranges are device independent.
UNITS_PER_G = 4096.0
IDENTITY_MATRIX = ((1.0, 0.0, 0.0), (0.0, 1.0, 0.0), (0.0, 0.0, 1.0))
MAX_OFFSET = 42.0
GYRO_ASSUMED_SPEED = 15.0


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
        "dot_density": (0.2, 1.0),
        "side_width": (4, 16),
        "band_height": (6, 20),
        "hue": (0, 360),
        "hue2": (0, 360),
        "saturation": (0, 100),
        "brightness": (30, 100),
    }

    BOOL_SETTINGS = ("enabled", "invert_x", "invert_y", "use_gyro", "nonlinear", "idle_fade", "auto_activate")
    INT_SETTINGS = ("hue", "hue2", "saturation", "brightness")
    ENUM_SETTINGS = {
        "profile": ("custom", "car", "train", "plane"),
        "color_mode": ("single", "bicolor", "contrast"),
        "language": ("auto", "en", "es"),
        "dot_style": ('solid', 'ring', 'soft', 'star', 'moon', 'heart', 'coin', 'diamond', 'dpad', 'triangle', 'square', 'bolt', 'ghost'),
    }

    def __init__(self):
        self.sensor_info = None
        self.running = False
        self.loop = None
        self.task = None
        self.evdev_fd = -1
        self.hidraw_fds = []
        self.last_imu_enable = None
        
        self.enabled = False
        self.sensitivity = 5.0
        self.deadzone = 200.0
        self.invert_x = False
        self.invert_y = False
        self.dot_size = 14
        self.dot_color = "#ffffff"
        self.dot_opacity = 0.95
        self.dot_density = 1.0
        self.side_width = 8
        self.band_height = 12
        self.use_gyro = False
        self.nonlinear = True
        self.idle_fade = True
        self.auto_activate = False
        self.color_mode = "contrast"
        self.hue = 0
        self.hue2 = 200
        self.language = "auto"
        self.saturation = 0
        self.brightness = 100
        self.profile = "custom"
        self.dot_style = "solid"
        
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
                    has_gyro = all(os.path.isfile(os.path.join(dev, f"in_anglvel_{axis}_raw")) for axis in ("x", "y", "z"))
                    gyro_scale = self._read_float(os.path.join(dev, "in_anglvel_scale"), 0.0) if has_gyro else 0.0
                    decky.logger.info(f"[Deckamine] IIO sensor detected: {name} at {dev} (gyro: {gyro_scale > 0})")
                    return {"type": "iio", "path": dev, "name": name, "scale": scale, "matrix": matrix, "gyro_scale": gyro_scale}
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

        # The Steam Deck IMU lives in the controller and is only reachable through hidraw.
        deck_paths = self.find_deck_hidraw()
        if deck_paths:
            decky.logger.info(f"[Deckamine] Steam Deck IMU (hidraw) candidates: {deck_paths}")
            return {"type": "hidraw", "path": deck_paths[0], "paths": deck_paths, "name": "Steam Deck IMU"}

        decky.logger.error("[Deckamine] No compatible IIO, evdev or hidraw accelerometer found")
        return None

    def find_deck_hidraw(self):
        paths = []
        for uevent in sorted(glob.glob("/sys/class/hidraw/hidraw*/device/uevent")):
            try:
                with open(uevent, "r") as f:
                    content = f.read().upper()
                if f"HID_ID={STEAM_DECK_HID_ID}" in content:
                    node = os.path.basename(os.path.dirname(os.path.dirname(uevent)))
                    paths.append(f"/dev/{node}")
            except Exception as e:
                decky.logger.error(f"[Deckamine] Error scanning hidraw {uevent}: {e}")
        return paths

    @staticmethod
    def parse_deck_imu_report(data):
        if (
            len(data) != DECK_REPORT_SIZE
            or data[0] != 1
            or data[1] != 0
            or data[2] != DECK_STATE_REPORT_TYPE
        ):
            return None
        ax, az, ay = struct.unpack_from("<hhh", data, DECK_ACCEL_OFFSET)
        return float(ax), float(ay), float(-az)

    def _open_hidraw(self):
        for path in self.sensor_info["paths"]:
            try:
                self.hidraw_fds.append(os.open(path, os.O_RDWR | os.O_NONBLOCK))
            except OSError as e:
                decky.logger.error(f"[Deckamine] Error opening hidraw {path}: {e}")
        if not self.hidraw_fds:
            raise OSError("Could not open the Steam Deck controller device (permission denied?)")

    def _close_hidraw(self):
        for fd in self.hidraw_fds:
            try:
                os.close(fd)
            except OSError:
                pass
        self.hidraw_fds = []

    def _read_deck_imu(self):
        # Several hidraw nodes share the Deck's ID; only the controller one emits state reports.
        latest = None
        for fd in self.hidraw_fds:
            for _ in range(64):
                try:
                    data = os.read(fd, DECK_REPORT_SIZE)
                except BlockingIOError:
                    break
                frame = self.parse_deck_imu_report(data)
                if frame is None:
                    continue
                if any(data[DECK_IMU_BLOCK]):
                    latest = frame
                else:
                    self._enable_deck_imu(fd)
        return latest

    def _enable_deck_imu(self, fd):
        # The IMU can be off in games whose Steam Input layout does not use the gyro.
        if not (self.enabled or self.calibrating):
            return
        now = time.monotonic()
        if self.last_imu_enable is not None and now - self.last_imu_enable < DECK_IMU_RETRY_SECONDS:
            return
        self.last_imu_enable = now
        import fcntl  # Linux only; imported here so the tests also run elsewhere
        fcntl.ioctl(fd, HIDIOCSFEATURE, DECK_IMU_ON)
        decky.logger.info("[Deckamine] Steam Deck IMU was off; switched it on")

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
        for key in self.BOOL_SETTINGS:
            if key in settings:
                if type(settings[key]) is not bool:
                    raise ValueError(f"{key} must be true or false")
                updated[key] = settings[key]

        for key in ("sensitivity", "deadzone", "dot_opacity", "dot_density"):
            if key in settings:
                value = settings[key]
                if isinstance(value, bool) or not isinstance(value, (int, float)):
                    raise ValueError(f"{key} must be a number")
                value = float(value)
                minimum, maximum = self.SETTINGS_RANGES[key]
                if not math.isfinite(value) or not minimum <= value <= maximum:
                    raise ValueError(f"{key} must be between {minimum} and {maximum}")
                updated[key] = value

        for key in ("dot_size", "side_width", "band_height", *self.INT_SETTINGS):
            if key in settings:
                value = settings[key]
                minimum, maximum = self.SETTINGS_RANGES[key]
                if type(value) is not int or not minimum <= value <= maximum:
                    raise ValueError(f"{key} must be an integer between {minimum} and {maximum}")
                updated[key] = value

        for key, options in self.ENUM_SETTINGS.items():
            if key in settings:
                if settings[key] not in options:
                    raise ValueError(f"{key} must be one of {options}")
                updated[key] = settings[key]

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
        self.dot_density = updated["dot_density"]
        for key in ("side_width", "band_height", *self.INT_SETTINGS, *self.BOOL_SETTINGS[3:], *self.ENUM_SETTINGS):
            setattr(self, key, updated[key])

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
            "dot_density": self.dot_density,
            **{key: getattr(self, key) for key in ("side_width", "band_height", *self.INT_SETTINGS, *self.BOOL_SETTINGS[3:], *self.ENUM_SETTINGS)},
        }

    async def _uninstall(self):
        for path in (self.settings_path, self.settings_path + ".tmp"):
            try:
                os.remove(path)
            except FileNotFoundError:
                pass
            except OSError as e:
                decky.logger.error(f"[Deckamine] Could not remove {path}: {e}")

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
        self._close_hidraw()
        decky.logger.info("[Deckamine] Service stopped")

    async def motion_loop(self):
        if self.sensor_info is None:
            await self._set_sensor_status("unavailable", "No compatible accelerometer detected.", "no_sensor")
            return

        is_iio = self.sensor_info["type"] == "iio"
        is_hidraw = self.sensor_info["type"] == "hidraw"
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
        values = [0.0, 0.0, 0.0]
        last_payload = None
        idle_delay = 0.033
        gyro_scale = self.sensor_info.get("gyro_scale", 0.0) if is_iio else 0.0
        gyro_files = [os.path.join(self.sensor_info["path"], f"in_anglvel_{a}_raw") for a in ("x", "y", "z")] if gyro_scale > 0 else []

        if is_iio:
            raw_x_file = os.path.join(self.sensor_info["path"], "in_accel_x_raw")
            raw_y_file = os.path.join(self.sensor_info["path"], "in_accel_y_raw")
            raw_z_file = os.path.join(self.sensor_info["path"], "in_accel_z_raw")
        elif not is_hidraw:
            try:
                self.evdev_fd = os.open(self.sensor_info["path"], os.O_RDONLY | os.O_NONBLOCK)
            except Exception as e:
                decky.logger.error(f"[Deckamine] Error opening evdev {self.sensor_info['path']}: {e}")

        while self.running:
            try:
                if is_hidraw:
                    if not self.hidraw_fds:
                        self._open_hidraw()
                    frame = self._read_deck_imu()
                    if frame is None:
                        await asyncio.sleep(0.033)
                        continue
                    rx, ry, rz = frame
                elif is_iio:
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
                        for _ in range(32):
                            data = os.read(self.evdev_fd, event_sz * 64)
                            if not data:
                                raise OSError("The sensor device was disconnected")
                            for offset in range(0, len(data) - event_sz + 1, event_sz):
                                _, _, ev_type, ev_code, ev_val = struct.unpack_from(event_fmt, data, offset)
                                if ev_type == 3 and ev_code in (0, 1, 2):
                                    values[ev_code] = float(ev_val)
                                    seen_axes.add(ev_code)
                    except BlockingIOError:
                        pass
                    except OSError:
                        try:
                            os.close(self.evdev_fd)
                        except OSError:
                            pass
                        self.evdev_fd = -1
                        seen_axes.clear()
                        raise
                    rx, ry, rz = values

                    if not {0, 1, 2}.issubset(seen_axes):
                        await asyncio.sleep(0.033)
                        continue

                await self._set_sensor_status("ready")

                gyro = None
                if self.use_gyro and gyro_files:
                    try:
                        raw = []
                        for path in gyro_files:
                            with open(path, "r") as gf:
                                raw.append(float(gf.read().strip()) * gyro_scale)
                        gyro = apply_matrix(matrix, raw)
                    except (OSError, ValueError):
                        gyro = None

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

                offset_x, offset_y = self._compute_offsets(sample, dt, auto_scale=not is_iio, gyro=gyro)
                if self.enabled:
                    payload = (round(offset_x, 1), round(offset_y, 1), True)
                else:
                    payload = (0.0, 0.0, False)
                if payload != last_payload:
                    last_payload = payload
                    await decky.emit("deckamine_motion", {"x": payload[0], "y": payload[1], "active": payload[2]})
                idle_delay = 0.033 if (self.enabled or self.calibrating) else 0.5

                last_sensor_error = None

            except Exception as e:
                error = str(e)
                if error != last_sensor_error:
                    decky.logger.error(f"[Deckamine] Error reading the sensor: {error}")
                    last_sensor_error = error
                self._close_hidraw()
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

                last_payload = None
                await asyncio.sleep(0.5)

            await asyncio.sleep(idle_delay)

    def _compute_offsets(self, sample, dt, auto_scale=False, gyro=None):
        linear = self.filter.update(sample, dt, auto_scale)
        ax, ay = linear[0], -linear[1]
        if gyro is not None:
            norm = math.sqrt(sum(v * v for v in self.filter.gravity))
            if norm > 1e-6:
                yaw = sum(gyro[i] * self.filter.gravity[i] for i in range(3)) / norm
                # Lateral acceleration in a turn is about speed * yaw rate; assume ~15 m/s.
                ax -= yaw * GYRO_ASSUMED_SPEED / GRAVITY_MS2 * UNITS_PER_G
        val_x = soft_deadzone(ax, self.deadzone)
        val_y = soft_deadzone(ay, self.deadzone)
        if self.invert_x:
            val_x = -val_x
        if self.invert_y:
            val_y = -val_y
        gain = (self.sensitivity / 5.0) * (38.0 / 1000.0)
        return (self._shape(-val_x * gain), self._shape(-val_y * gain))

    def _shape(self, value):
        n = value / MAX_OFFSET
        if self.nonlinear:
            n = math.copysign(abs(n) ** 1.5, n)
        return MAX_OFFSET * math.tanh(n)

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
