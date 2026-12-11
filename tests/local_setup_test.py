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
    def libra_fixture(self, base, model=True):
        source = base / "libra-tts/source"
        for name in [*installer.LIBRA_SOURCE_FILES, "mlx_backend.py", "torch_backend.py"]:
            file = source / "libra_tts" / name
            file.parent.mkdir(parents=True, exist_ok=True)
            file.write_text("# synthetic fixture\n")
        if model:
            for name in installer.LIBRA_MODEL_FILES:
                file = base / "libra-tts/model" / name
                file.parent.mkdir(parents=True, exist_ok=True)
                file.write_bytes(b"synthetic")
        return source

    def test_whisper_build_uses_private_runtime_not_homebrew(self):
        with tempfile.TemporaryDirectory() as directory:
            base = Path(directory)
            with patch.object(installer.platform, "system", return_value="Darwin"), patch.object(installer.platform, "machine", return_value="arm64"), patch.object(installer.shutil, "which", return_value=None):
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

    def test_backend_selection(self):
        for system, machine, expected in [("Darwin", "arm64", "mlx"), ("Linux", "x86_64", "cuda"), ("Linux", "aarch64", "cuda")]:
            with self.subTest(system=system, machine=machine):
                self.assertEqual(installer.backend_for(system, machine), expected)
        for system, machine in [("Windows", "AMD64"), ("Darwin", "x86_64"), ("Linux", "i686")]:
            with self.subTest(system=system, machine=machine), self.assertRaises(ValueError):
                installer.backend_for(system, machine)

    def test_cuda_missing_driver_stops_before_installation(self):
        with tempfile.TemporaryDirectory() as directory, patch.object(installer.platform, "system", return_value="Linux"), patch.object(installer.platform, "machine", return_value="x86_64"), patch.object(installer.shutil, "which", return_value=None), patch.object(installer, "run") as run:
            with self.assertRaisesRegex(ValueError, "Driver NVIDIA ausente"):
                installer.prepare_libra(Path(directory))
            run.assert_not_called()
            self.assertFalse((Path(directory) / "libra-tts").exists())

    def test_whisper_cuda_requires_toolkit(self):
        with patch.object(installer.shutil, "which", side_effect=lambda name: "/usr/bin/nvidia-smi" if name == "nvidia-smi" else None), patch.object(installer, "run") as run:
            with self.assertRaisesRegex(ValueError, "CUDA Toolkit"):
                installer.check_cuda(toolkit=True)
            run.assert_called_once()

    def test_cuda_libra_installs_isolated_torch_and_selects_cuda_weights(self):
        with tempfile.TemporaryDirectory() as directory:
            base = Path(directory)
            self.libra_fixture(base)
            with patch.object(installer.platform, "system", return_value="Linux"), patch.object(installer.platform, "machine", return_value="x86_64"), patch.object(installer, "check_cuda"), patch.object(installer.subprocess, "check_output", return_value=installer.LIBRA_REVISION), patch.object(installer, "run") as run:
                installer.prepare_libra(base)
            commands = [call.args[0] for call in run.call_args_list]
            torch = next(command for command in commands if "torch==2.9.1" in command)
            self.assertEqual(torch[0], str(base / "libra-tts/.venv/bin/python"))
            self.assertIn("https://download.pytorch.org/whl/cu128", torch)
            self.assertFalse(any("model_dir('Ekam/Libra-TTS'" in part for command in commands for part in command))
            self.assertTrue(any("backend='cuda'" in part for command in commands for part in command))

    def test_existing_source_without_git_or_package_metadata_is_reused(self):
        with tempfile.TemporaryDirectory() as directory:
            base = Path(directory)
            source = self.libra_fixture(base)
            with patch.object(installer.platform, "system", return_value="Darwin"), patch.object(installer.platform, "machine", return_value="arm64"), patch.object(installer.subprocess, "check_output", side_effect=AssertionError("git forbidden")), patch.object(installer, "run") as run:
                installer.prepare_libra(base)
            commands = [call.args[0] for call in run.call_args_list]
            self.assertFalse(any(command[0] == "git" for command in commands))
            self.assertFalse(any("model_dir('Ekam/Libra-TTS'" in part for command in commands for part in command))
            self.assertTrue(any("mlx>=0.29" in command for command in commands))
            self.assertEqual((source / "libra_tts/api.py").read_text(), "# synthetic fixture\n")

    def test_incomplete_source_reports_missing_file_without_overwriting(self):
        with tempfile.TemporaryDirectory() as directory:
            base = Path(directory)
            source = self.libra_fixture(base)
            (source / "libra_tts/api.py").unlink()
            with self.assertRaisesRegex(ValueError, "libra_tts/api.py"):
                installer.validate_libra_source(source, "mlx")
            self.assertTrue((source / "libra_tts/config.py").exists())

    def test_incomplete_model_downloads_only_missing_files(self):
        with tempfile.TemporaryDirectory() as directory:
            base = Path(directory)
            source = self.libra_fixture(base)
            model = base / "libra-tts/model"
            (model / "frontend/en_acronyms.txt").unlink()
            def download(command):
                compile(command[2], "download", "exec")
                self.assertEqual(command[5:], ["frontend/en_acronyms.txt"])
                (model / "frontend/en_acronyms.txt").write_bytes(b"downloaded")
            with patch.object(installer, "run", side_effect=download):
                installer.prepare_libra_model("python", source, base / "libra-tts", "mlx")
            self.assertEqual((model / "model.safetensors").read_bytes(), b"synthetic")

    def test_empty_local_model_is_preserved_without_downloading(self):
        with tempfile.TemporaryDirectory() as directory:
            base = Path(directory)
            source = self.libra_fixture(base)
            file = base / "libra-tts/model/model.safetensors"
            file.write_bytes(b"")
            with patch.object(installer, "run") as run, self.assertRaisesRegex(ValueError, "inconsistentes"):
                installer.prepare_libra_model("python", source, base / "libra-tts", "mlx")
            run.assert_not_called()
            self.assertEqual(file.read_bytes(), b"")

    def test_whisper_linux_build_enables_cuda(self):
        with tempfile.TemporaryDirectory() as directory:
            base = Path(directory)
            source = base / "whisper-cpp/source"
            (source / "build/bin").mkdir(parents=True)
            (source / "build/bin/whisper-server").write_bytes(b"synthetic binary")
            with patch.object(installer.platform, "system", return_value="Linux"), patch.object(installer.platform, "machine", return_value="x86_64"), patch.object(installer, "check_cuda") as cuda, patch.object(installer.shutil, "which", return_value="/usr/bin/cc"), patch.object(installer.subprocess, "check_output", return_value="v1.9.6"), patch.object(installer, "run") as run, patch.object(installer.urllib.request, "urlopen", side_effect=RuntimeError("stop before model download")):
                with self.assertRaisesRegex(RuntimeError, "stop before model download"):
                    installer.prepare_whisper(base)
            cuda.assert_called_once_with(toolkit=True)
            self.assertTrue(any("-DGGML_CUDA=ON" in call.args[0] for call in run.call_args_list))
            self.assertEqual((base / "whisper-cpp/bin/whisper-server").read_bytes(), b"synthetic binary")
