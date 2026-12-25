import asyncio
import logging
import os
import sys
import tempfile
import types
import unittest
from unittest import mock


decky_stub = types.ModuleType("decky")
decky_stub.DECKY_PLUGIN_SETTINGS_DIR = tempfile.gettempdir()
decky_stub.logger = logging.getLogger("deckamine-test")


async def _emit(*_args, **_kwargs):
    pass


decky_stub.emit = _emit
sys.modules["decky"] = decky_stub
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from main import DECK_IMU_ON, IDENTITY_MATRIX, UNITS_PER_G, Plugin, parse_mount_matrix


class PluginSettingsTests(unittest.TestCase):
    def setUp(self):
        self.temp_dir = tempfile.TemporaryDirectory()
        self.plugin = Plugin()
        self.plugin.settings_path = os.path.join(self.temp_dir.name, "settings.json")

    def tearDown(self):
        self.temp_dir.cleanup()

    def test_settings_persist_and_load(self):
        settings = {
            "enabled": True,
            "sensitivity": 8.0,
            "deadzone": 350.0,
            "invert_y": True,
            "dot_size": 18,
            "dot_color": "#00E5FF",
            "dot_opacity": 0.75,
        }
        asyncio.run(self.plugin.set_settings(settings))

        restored = Plugin()
        restored.settings_path = self.plugin.settings_path
        restored._load_settings()

        saved = restored.get_settings_sync()
        self.assertTrue(saved["enabled"])
        self.assertEqual(saved["sensitivity"], 8.0)
        self.assertEqual(saved["deadzone"], 350.0)
        self.assertTrue(saved["invert_y"])
        self.assertEqual(saved["dot_size"], 18)
        self.assertEqual(saved["dot_color"], "#00e5ff")
        self.assertEqual(saved["dot_opacity"], 0.75)

    def test_invalid_values_are_rejected_without_mutating_settings(self):
        original = self.plugin.get_settings_sync()
        invalid_updates = (
            {"enabled": "true"},
            {"sensitivity": float("nan")},
            {"deadzone": 601},
            {"dot_size": 7},
            {"dot_color": "red"},
            {"dot_opacity": 0.2},
        )

        for update in invalid_updates:
            with self.subTest(update=update):
                with self.assertRaises(ValueError):
                    asyncio.run(self.plugin.set_settings(update))
                self.assertEqual(self.plugin.get_settings_sync(), original)

    def test_partial_settings_leave_other_values_unchanged(self):
        self.plugin._apply_settings({"sensitivity": 7})
        self.assertEqual(self.plugin.sensitivity, 7.0)
        self.assertEqual(self.plugin.deadzone, 200.0)

    def test_failed_save_does_not_apply_settings(self):
        with mock.patch.object(self.plugin, "_save_settings", side_effect=OSError("disk full")):
            with self.assertRaises(OSError):
                asyncio.run(self.plugin.set_settings({"enabled": True}))
        self.assertFalse(self.plugin.enabled)

    def test_iio_device_requires_all_three_accelerometer_channels(self):
        with mock.patch("main.glob.glob", side_effect=[
            ["/sys/bus/iio/devices/iio:device4"],
            [],
            [],
        ]), mock.patch("main.os.path.isfile", side_effect=lambda path: not path.endswith("_z_raw")):
            self.assertIsNone(self.plugin.find_sensor())

    def test_missing_sensor_is_reported_instead_of_using_fallback_path(self):
        with mock.patch("main.glob.glob", return_value=[]):
            self.assertIsNone(self.plugin.find_sensor())
        self.assertFalse(asyncio.run(self.plugin.calibrate()))


class MotionPhysicsTests(unittest.TestCase):
    GRAVITY = (0.0, 0.0, UNITS_PER_G)

    def setUp(self):
        self.plugin = Plugin()
        self.plugin.enabled = True
        self.plugin.deadzone = 100.0

    def run_samples(self, sample, seconds, dt=0.033):
        offsets = (0.0, 0.0)
        for _ in range(int(seconds / dt)):
            offsets = self.plugin._compute_offsets(sample, dt)
        return offsets

    def test_nonlinear_curve_suppresses_small_forces(self):
        self.plugin.nonlinear = False
        self.plugin.filter.set_gravity(self.GRAVITY)
        linear = self.run_samples((600.0, 0.0, 4096.0), 0.3)
        self.plugin.filter.set_gravity(self.GRAVITY)
        self.plugin.nonlinear = True
        curved = self.run_samples((600.0, 0.0, 4096.0), 0.3)
        self.assertLess(abs(curved[0]), abs(linear[0]))

    def test_new_settings_are_validated(self):
        updated = self.plugin._validate_settings({"profile": "car", "dot_style": "ring", "side_width": 10, "use_gyro": True})
        self.assertEqual(updated["profile"], "car")
        self.assertTrue(updated["use_gyro"])
        for bad in ({"profile": "boat"}, {"side_width": 99}, {"idle_fade": "yes"}):
            with self.assertRaises(ValueError):
                self.plugin._validate_settings(bad)
    def test_deck_hidraw_report_parsing(self):
        import struct
        report = bytearray(64)
        report[0], report[1], report[2] = 1, 0, 9
        struct.pack_into("<hhh", report, 24, 100, 200, 300)
        self.assertEqual(Plugin.parse_deck_imu_report(bytes(report)), (100.0, 300.0, -200.0))
        self.assertIsNone(Plugin.parse_deck_imu_report(b"\x00" * 64))
        self.assertIsNone(Plugin.parse_deck_imu_report(b"\x01"))

    def test_deck_imu_is_switched_on_only_when_off_and_needed(self):
        off = bytes([1, 0, 9]).ljust(64, b"\0")
        live = bytearray(off)
        live[24] = 100
        fcntl_stub = mock.Mock()
        self.plugin.hidraw_fds = [7]

        def read(report):
            with mock.patch("main.os.read", side_effect=[report, BlockingIOError]), \
                    mock.patch.dict(sys.modules, {"fcntl": fcntl_stub}):
                return self.plugin._read_deck_imu()

        self.plugin.enabled = False
        self.assertIsNone(read(off))
        fcntl_stub.ioctl.assert_not_called()

        self.plugin.enabled = True
        self.assertEqual(read(bytes(live)), (100.0, 0.0, 0.0))
        fcntl_stub.ioctl.assert_not_called()

        self.assertIsNone(read(off))
        self.assertIsNone(read(off))
        fcntl_stub.ioctl.assert_called_once_with(7, 0xC0414806, DECK_IMU_ON)

    def test_resting_and_tilting_slowly_do_not_move_dots(self):
        self.assertEqual(self.run_samples(self.GRAVITY, 2), (0.0, 0.0))
        for step in range(60):
            tilt = step * 3.0
            offsets = self.plugin._compute_offsets((tilt, 0.0, UNITS_PER_G), 0.033)
        self.assertLess(abs(offsets[0]), 3.0)

    def test_acceleration_moves_dots_opposite_and_returns_at_constant_speed(self):
        self.run_samples(self.GRAVITY, 3)
        pushed = self.run_samples((1200.0, 0.0, UNITS_PER_G), 0.6)
        self.assertLess(pushed[0], -10.0)
        self.assertEqual(pushed[1], 0.0)
        settled = self.run_samples(self.GRAVITY, 12)
        self.assertLess(abs(settled[0]), 0.5)

    def test_sensor_y_up_maps_to_screen_y_down(self):
        self.run_samples(self.GRAVITY, 3)
        offsets = self.run_samples((0.0, 1200.0, UNITS_PER_G), 0.6)
        self.assertGreater(offsets[1], 10.0)

    def test_offset_is_bounded_and_invert_flips_direction(self):
        self.run_samples(self.GRAVITY, 3)
        hard = self.run_samples((40000.0, 0.0, UNITS_PER_G), 1.0)
        self.assertGreaterEqual(hard[0], -42.0)
        self.plugin.filter.reset()
        self.plugin.invert_x = True
        self.run_samples(self.GRAVITY, 3)
        self.assertGreater(self.run_samples((1200.0, 0.0, UNITS_PER_G), 0.6)[0], 10.0)

    def test_unknown_units_are_normalized_with_gravity(self):
        raw_g = 16384.0
        self.plugin.filter.reset()
        for _ in range(100):
            self.plugin._compute_offsets((0.0, 0.0, raw_g), 0.033, auto_scale=True)
        offsets = (0.0, 0.0)
        for _ in range(18):
            offsets = self.plugin._compute_offsets((raw_g * 0.3, 0.0, raw_g), 0.033, auto_scale=True)
        self.assertLess(offsets[0], -10.0)

    def test_mount_matrix_parsing(self):
        self.assertEqual(parse_mount_matrix("1, 0, 0; 0, -1, 0; 0, 0, -1")[1][1], -1.0)
        self.assertEqual(parse_mount_matrix("garbage"), IDENTITY_MATRIX)


if __name__ == "__main__":
    unittest.main()
