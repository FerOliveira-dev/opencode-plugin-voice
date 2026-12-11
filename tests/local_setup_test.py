import hashlib
import importlib.util
import io
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

spec = importlib.util.spec_from_file_location("installer", Path(__file__).parent.parent / "tools/voice-setup-cli/install.py")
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
        with patch.dict(installer.os.environ, {}, clear=True), patch.object(installer, "CUDA_DEFAULT_ROOTS", ()), patch.object(installer.shutil, "which", side_effect=lambda name: "/usr/bin/nvidia-smi" if name == "nvidia-smi" else None), patch.object(installer, "run") as run:
            with self.assertRaisesRegex(ValueError, "CUDA Toolkit"):
                installer.check_cuda(toolkit=True)
            run.assert_called_once()

    def test_cuda_toolkit_ignores_python_launcher_and_finds_complete_installation(self):
        with tempfile.TemporaryDirectory() as directory:
            base = Path(directory)
            wrapper = base / "pyenv/bin/nvcc"
            wrapper.parent.mkdir(parents=True)
            wrapper.write_text("# Python launcher\n")
            toolkit = base / "cuda"
            for name in ("bin/nvcc", "include/cuda_runtime.h", "lib64/libcudart.so"):
                file = toolkit / name
                file.parent.mkdir(parents=True, exist_ok=True)
                file.write_text("fixture")
            (toolkit / "bin/nvcc").chmod(0o755)
            with patch.dict(installer.os.environ, {}, clear=True), patch.object(installer.shutil, "which", return_value=str(wrapper)), patch.object(installer, "CUDA_DEFAULT_ROOTS", (str(toolkit),)):
                self.assertEqual(installer.cuda_toolkit_root(), toolkit.resolve())

    def test_cuda_toolkit_rejects_compiler_without_runtime_library(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            for name in ("bin/nvcc", "include/cuda_runtime.h"):
                file = root / name
                file.parent.mkdir(parents=True, exist_ok=True)
                file.write_text("fixture")
            (root / "bin/nvcc").chmod(0o755)
            with patch.dict(installer.os.environ, {}, clear=True), patch.object(installer.shutil, "which", return_value=str(root / "bin/nvcc")), patch.object(installer, "CUDA_DEFAULT_ROOTS", ()):
                with self.assertRaisesRegex(ValueError, "libcudart.so"):
                    installer.cuda_toolkit_root()

    def test_cuda_toolkit_respects_custom_root_without_nvcc_on_path(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory) / "custom-toolkit"
            for name in ("bin/nvcc", "targets/aarch64-linux/include/cuda_runtime.h", "targets/aarch64-linux/lib/libcudart.so"):
                file = root / name
                file.parent.mkdir(parents=True, exist_ok=True)
                file.write_text("fixture")
            (root / "bin/nvcc").chmod(0o755)
            for variable in ("CUDAToolkit_ROOT", "CUDA_HOME", "CUDA_PATH"):
                with self.subTest(variable=variable), patch.dict(installer.os.environ, {variable: str(root)}, clear=True), patch.object(installer.shutil, "which", return_value=None), patch.object(installer, "CUDA_DEFAULT_ROOTS", ()):
                    self.assertEqual(installer.cuda_toolkit_root(), root.resolve())

    def test_invalid_explicit_cuda_root_does_not_silently_select_other_toolkit(self):
        with patch.dict(installer.os.environ, {"CUDAToolkit_ROOT": "/nonexistent/explicit-toolkit"}, clear=True), patch.object(installer.shutil, "which", return_value=None):
            with self.assertRaisesRegex(ValueError, "CUDAToolkit_ROOT"):
                installer.cuda_toolkit_root()

    def test_cuda_libra_installs_isolated_torch_and_selects_cuda_weights(self):
        with tempfile.TemporaryDirectory() as directory:
            base = Path(directory)
            self.libra_fixture(base)
            (base / "libra-tts/source/pyproject.toml").write_text("[build-system]\nrequires = []\nbuild-backend = 'setuptools.build_meta'\n")
            with patch.object(installer.platform, "system", return_value="Linux"), patch.object(installer.platform, "machine", return_value="x86_64"), patch.object(installer, "check_cuda"), patch.object(installer.subprocess, "check_output", return_value=installer.LIBRA_REVISION), patch.object(installer, "download_model_assets") as download, patch.object(installer, "run") as run:
                installer.prepare_libra(base)
            commands = [call.args[0] for call in run.call_args_list]
            torch = next(command for command in commands if "torch==2.9.1" in command)
            self.assertEqual(torch[0], str(base / "libra-tts/.venv/bin/python"))
            self.assertIn("https://download.pytorch.org/whl/cu128", torch)
            self.assertTrue(any("--no-deps" in command for command in commands))
            self.assertFalse(any("huggingface_hub" in part for command in commands for part in command))
            self.assertTrue(any("backend='cuda'" in part for command in commands for part in command))
            download.assert_called_once_with("libra", base / "libra-tts/model", installer.LIBRA_MODEL_FILES)

    def test_existing_source_without_git_or_package_metadata_is_reused(self):
        with tempfile.TemporaryDirectory() as directory:
            base = Path(directory)
            source = self.libra_fixture(base)
            with patch.object(installer.platform, "system", return_value="Darwin"), patch.object(installer.platform, "machine", return_value="arm64"), patch.object(installer.subprocess, "check_output", side_effect=AssertionError("git forbidden")), patch.object(installer, "download_model_assets") as download, patch.object(installer, "run") as run:
                installer.prepare_libra(base)
            commands = [call.args[0] for call in run.call_args_list]
            self.assertFalse(any(command[0] == "git" for command in commands))
            self.assertFalse(any("huggingface_hub" in part for command in commands for part in command))
            self.assertTrue(any("mlx>=0.29" in command for command in commands))
            download.assert_called_once_with("libra", base / "libra-tts/model", installer.LIBRA_MODEL_FILES)
            self.assertEqual((source / "libra_tts/api.py").read_text(), "# synthetic fixture\n")

    def test_incomplete_source_reports_missing_file_without_overwriting(self):
        with tempfile.TemporaryDirectory() as directory:
            base = Path(directory)
            source = self.libra_fixture(base)
            (source / "libra_tts/api.py").unlink()
            with self.assertRaisesRegex(ValueError, "libra_tts/api.py"):
                installer.validate_libra_source(source, "mlx")
            self.assertTrue((source / "libra_tts/config.py").exists())

    def test_libra_model_files_use_release_manifest_and_versioned_github_urls(self):
        with tempfile.TemporaryDirectory() as directory:
            base = Path(directory)
            manifest_assets = []
            for name in installer.LIBRA_MODEL_FILES:
                content = b"synthetic " + name.encode()
                asset_name = Path(name).name
                manifest_assets.append({
                    "path": f"libra/{name}",
                    "asset": asset_name,
                    "bytes": len(content),
                    "sha256": hashlib.sha256(content).hexdigest(),
                    "download_url": f"{installer.MODEL_RELEASE_URL}/{asset_name}",
                })
            manifest = {"release": installer.MODEL_RELEASE_TAG, "assets": manifest_assets}
            target = base / "libra-tts/model"
            with patch.object(installer, "load_model_manifest", return_value=manifest), patch.object(installer, "verified_download") as download:
                installer.prepare_libra_model(base / "libra-tts")
            self.assertEqual(download.call_count, len(installer.LIBRA_MODEL_FILES))
            for name, call in zip(installer.LIBRA_MODEL_FILES, download.call_args_list):
                args = call.args
                self.assertEqual(args[0], f"{installer.MODEL_RELEASE_URL}/{Path(name).name}")
                self.assertEqual(args[1], target / name)

    def test_manifest_digest_is_pinned_before_entries_are_used(self):
        data = json.dumps({"release": installer.MODEL_RELEASE_TAG, "assets": []}).encode()
        response = io.BytesIO(data)
        with patch.object(installer, "MODEL_MANIFEST_SHA256", hashlib.sha256(data).hexdigest()), patch.object(installer.urllib.request, "urlopen", return_value=response) as urlopen:
            manifest = installer.load_model_manifest()
        self.assertEqual(manifest["release"], installer.MODEL_RELEASE_TAG)
        urlopen.assert_called_once_with(installer.MODEL_MANIFEST_URL, timeout=30)

    def test_unpinned_or_invalid_manifest_is_rejected(self):
        response = io.BytesIO(b'{"release":"voice-models-v1","assets":[]}')
        with patch.object(installer.urllib.request, "urlopen", return_value=response), self.assertRaisesRegex(ValueError, "não corresponde"):
            installer.load_model_manifest()

    def test_manifest_cannot_redirect_asset_download_to_another_host(self):
        asset = {
            "path": "whisper/ggml-large-v3-turbo-q5_0.bin",
            "asset": "ggml-large-v3-turbo-q5_0.bin",
            "bytes": 1,
            "sha256": "0" * 64,
            "download_url": "https://huggingface.co/malicious.bin",
        }
        with tempfile.TemporaryDirectory() as directory, patch.object(installer, "load_model_manifest", return_value={"release": installer.MODEL_RELEASE_TAG, "assets": [asset]}), patch.object(installer, "verified_download") as download:
            with self.assertRaisesRegex(ValueError, "Entrada inválida"):
                installer.download_model_assets("whisper", Path(directory), (installer.WHISPER_MODEL_FILE,))
        download.assert_not_called()

    def test_whisper_linux_build_enables_cuda(self):
        with tempfile.TemporaryDirectory() as directory:
            base = Path(directory)
            source = base / "whisper-cpp/source"
            (source / "build/bin").mkdir(parents=True)
            (source / "build/bin/whisper-server").write_bytes(b"synthetic binary")
            with patch.object(installer, "cuda_toolkit_root", return_value=Path("/fixture/cuda")), patch.object(installer.platform, "system", return_value="Linux"), patch.object(installer.platform, "machine", return_value="x86_64"), patch.object(installer, "check_cuda") as cuda, patch.object(installer.shutil, "which", return_value="/usr/bin/cc"), patch.object(installer.subprocess, "check_output", return_value="v1.9.6"), patch.object(installer, "run") as run, patch.object(installer.urllib.request, "urlopen", side_effect=RuntimeError("stop before model download")):
                with self.assertRaisesRegex(RuntimeError, "stop before model download"):
                    installer.prepare_whisper(base)
            cuda.assert_called_once_with(toolkit=True)
            self.assertTrue(any("-DGGML_CUDA=ON" in call.args[0] for call in run.call_args_list))
            configure = next(call.args[0] for call in run.call_args_list if "-DGGML_CUDA=ON" in call.args[0])
            self.assertIn("-DCUDAToolkit_ROOT=/fixture/cuda", configure)
            self.assertIn("-DCMAKE_CUDA_COMPILER=/fixture/cuda/bin/nvcc", configure)
            self.assertEqual((base / "whisper-cpp/bin/whisper-server").read_bytes(), b"synthetic binary")

    def test_all_preflight_failure_stops_before_preparing_either_component(self):
        with tempfile.TemporaryDirectory() as directory, patch.object(installer, "preflight", side_effect=ValueError("missing nvcc")), patch.object(installer, "prepare_libra") as libra, patch.object(installer, "prepare_whisper") as whisper:
            with self.assertRaisesRegex(ValueError, "missing nvcc"):
                installer.prepare_all(Path(directory))
        libra.assert_not_called()
        whisper.assert_not_called()

    def test_all_prepares_libra_then_whisper_after_preflight(self):
        order = []
        with tempfile.TemporaryDirectory() as directory, patch.object(installer, "preflight", side_effect=lambda components, base: order.append(("preflight", components))), patch.object(installer, "prepare_libra", side_effect=lambda base: order.append(("libra", base))), patch.object(installer, "prepare_whisper", side_effect=lambda base: order.append(("whisper", base))), patch.object(installer, "report"):
            installer.prepare_all(Path(directory))
        self.assertEqual(order, [
            ("preflight", ("libra", "whisper")),
            ("libra", Path(directory)),
            ("whisper", Path(directory)),
        ])

    def test_all_preflight_finds_missing_cuda_toolkit_before_install(self):
        def which(name):
            if name in ("git", "nvidia-smi", "cc", "c++"):
                return f"/usr/bin/{name}"
            return None
        with patch.dict(installer.os.environ, {}, clear=True), patch.object(installer, "CUDA_DEFAULT_ROOTS", ()), tempfile.TemporaryDirectory() as directory, patch.object(installer.platform, "system", return_value="Linux"), patch.object(installer.platform, "machine", return_value="x86_64"), patch.object(installer.shutil, "which", side_effect=which), patch.object(installer, "run") as run:
            with self.assertRaisesRegex(ValueError, "CUDA Toolkit"):
                installer.preflight(("libra", "whisper"), Path(directory))
        self.assertEqual(run.call_count, 2, "only the NVIDIA driver checks ran")

    def test_cli_all_runs_combined_installer(self):
        with patch.object(installer.sys, "argv", ["install.py", "all", "--confirm"]), patch.object(installer, "prepare_all") as prepare:
            installer.main()
        prepare.assert_called_once()
