import hashlib
import importlib.util
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

spec = importlib.util.spec_from_file_location("installer", Path(__file__).parent.parent / "tools/local-setup/install.py")
installer = importlib.util.module_from_spec(spec)
spec.loader.exec_module(installer)


class InstallerTest(unittest.TestCase):
    def test_whisper_build_uses_private_runtime_not_homebrew(self):
        with tempfile.TemporaryDirectory() as directory:
            base = Path(directory)
            with patch.object(installer.shutil, "which", return_value=None):
                with self.assertRaisesRegex(ValueError, "ferramentas de desenvolvimento"):
                    installer.prepare_whisper(base)
            self.assertFalse((base / "whisper-cpp/bin/whisper-server").exists())
    def test_completed_file_is_reused_without_network(self):
        with tempfile.TemporaryDirectory() as directory:
            target = Path(directory) / "model.bin"
            target.write_bytes(b"synthetic")
            with patch.object(installer.urllib.request, "urlopen", side_effect=AssertionError("network forbidden")):
                installer.verified_download("https://example.invalid", target, hashlib.sha256(b"synthetic").hexdigest(), 9)

    def test_inconsistent_existing_file_is_preserved(self):
        with tempfile.TemporaryDirectory() as directory:
            target = Path(directory) / "model.bin"
            target.write_bytes(b"original")
            with self.assertRaises(ValueError):
                installer.verified_download("https://example.invalid", target, "0" * 64, 9)
            self.assertEqual(target.read_bytes(), b"original")
