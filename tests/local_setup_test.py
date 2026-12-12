import hashlib
import importlib.util
import io
import json
import tempfile
import unittest
import zipfile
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

    def test_whisper_prebuilt_does_not_require_git_compiler_or_nvcc(self):
        with tempfile.TemporaryDirectory() as directory:
            base = Path(directory)
            with patch.object(installer.platform, "system", return_value="Darwin"), patch.object(installer.platform, "machine", return_value="arm64"), patch.object(installer.shutil, "which", return_value=None):
                installer.preflight(("whisper",), base)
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

    def test_download_progress_and_checksum_are_reported(self):
        data = b"fixture download"
        response = io.BytesIO(data)
        response.status = 200
        with tempfile.TemporaryDirectory() as directory, patch.object(installer.urllib.request, "urlopen", return_value=response), patch.object(installer, "report") as report:
            target = Path(directory) / "asset.bin"
            installer.verified_download("https://example.invalid/asset.bin", target, hashlib.sha256(data).hexdigest(), len(data))
            self.assertEqual(target.read_bytes(), data)
            messages = [call.args[0] for call in report.call_args_list]
            self.assertTrue(any("100.0%" in message and "MiB/s" in message for message in messages))
            self.assertTrue(any("SHA-256" in message for message in messages))

    def test_bad_download_digest_never_activates_partial_file(self):
        response = io.BytesIO(b"bad")
        response.status = 200
        with tempfile.TemporaryDirectory() as directory, patch.object(installer.urllib.request, "urlopen", return_value=response):
            target = Path(directory) / "asset.bin"
            with self.assertRaisesRegex(ValueError, "checksum"):
                installer.verified_download("https://example.invalid", target, "0" * 64, 3)
            self.assertFalse(target.exists())
            self.assertTrue(target.with_name("asset.bin.part").exists())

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

    def test_whisper_cuda_does_not_require_toolkit(self):
        with patch.object(installer.shutil, "which", side_effect=lambda name: "/usr/bin/nvidia-smi" if name == "nvidia-smi" else None), patch.object(installer, "run") as run:
            installer.check_cuda()
            run.assert_called_once()

    def test_linux_arm64_stops_before_download_instead_of_building_or_using_cpu(self):
        with tempfile.TemporaryDirectory() as directory, patch.object(installer.platform, "system", return_value="Linux"), patch.object(installer.platform, "machine", return_value="aarch64"), patch.object(installer, "verified_download") as download:
            with self.assertRaisesRegex(ValueError, "pré-compilado"):
                installer.preflight(("libra", "whisper"), Path(directory))
            download.assert_not_called()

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
        for manifest_release_url in (installer.MODEL_RELEASE_URL, installer.LEGACY_MODEL_RELEASE_URL):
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
                        "download_url": f"{manifest_release_url}/{asset_name}",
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

    def test_whisper_activates_versioned_runtime_only_after_validation(self):
        with tempfile.TemporaryDirectory() as directory:
            base = Path(directory)
            executable = base / "whisper-cpp/runtimes/openwhispr-0.0.12-linux-x64-cuda/whisper-server"
            with patch.object(installer.platform, "system", return_value="Linux"), patch.object(installer.platform, "machine", return_value="x86_64"), patch.object(installer, "check_cuda"), patch.object(installer, "install_whisper_runtime", return_value=executable), patch.object(installer, "download_model_assets"), patch.object(installer, "run"), patch.object(installer, "validate_whisper_runtime") as validate:
                validate.side_effect = ValueError("incompatible GPU")
                with self.assertRaisesRegex(ValueError, "incompatible GPU"):
                    installer.prepare_whisper(base)
                self.assertFalse((base / "whisper-cpp/runtime.json").exists())
                validate.side_effect = None
                installer.prepare_whisper(base)
            manifest = json.loads((base / "whisper-cpp/runtime.json").read_text())
            self.assertEqual(manifest["version"], "0.0.12")
            self.assertEqual(manifest["transport"], "tcp")

    def test_runtime_archive_extraction_is_pinned_and_preserves_old_server(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            old = root / "bin/whisper-server"
            old.parent.mkdir()
            old.write_bytes(b"old server")
            def download(url, target, digest, size):
                target.parent.mkdir(parents=True, exist_ok=True)
                if url == installer.WHISPER_LICENSE_URL:
                    target.write_bytes(b"MIT fixture")
                else:
                    self.assertIn("/0.0.12/whisper-server-darwin-arm64.zip", url)
                    self.assertEqual(digest, installer.WHISPER_RUNTIMES[("Darwin", "arm64")][1])
                    with zipfile.ZipFile(target, "w") as package:
                        package.writestr("whisper-server-darwin-arm64", b"new server")
            with patch.object(installer, "verified_download", side_effect=download):
                executable = installer.install_whisper_runtime(root, installer.WHISPER_RUNTIMES[("Darwin", "arm64")])
                self.assertEqual(executable.read_bytes(), b"new server")
                self.assertEqual(old.read_bytes(), b"old server")
                self.assertEqual(installer.install_whisper_runtime(root, installer.WHISPER_RUNTIMES[("Darwin", "arm64")]), executable)
                executable.write_bytes(b"modified")
                with self.assertRaisesRegex(ValueError, "preservado"):
                    installer.install_whisper_runtime(root, installer.WHISPER_RUNTIMES[("Darwin", "arm64")])
                self.assertEqual(executable.read_bytes(), b"modified")

    def test_runtime_archive_rejects_traversal_before_extraction(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            def download(url, target, digest, size):
                target.parent.mkdir(parents=True, exist_ok=True)
                with zipfile.ZipFile(target, "w") as package:
                    package.writestr("../escape", b"bad")
            with patch.object(installer, "verified_download", side_effect=download):
                with self.assertRaisesRegex(ValueError, "Conteúdo inesperado"):
                    installer.install_whisper_runtime(root, installer.WHISPER_RUNTIMES[("Darwin", "arm64")])
            self.assertFalse((root / "escape").exists())

    def test_runtime_validation_requires_gpu_and_always_stops_the_process(self):
        for backend, diagnostic, succeeds in [("cuda", "using CUDA0 backend", True), ("cuda", "using CPU backend", False), ("mlx", "using Metal backend", True)]:
            with self.subTest(backend=backend, diagnostic=diagnostic):
                class Child:
                    stopped = False
                    def poll(self):
                        return None
                    def terminate(self):
                        self.stopped = True
                    def wait(self, timeout=None):
                        return 0
                child = Child()
                def start(args, **options):
                    options["stdout"].write(diagnostic)
                    options["stdout"].flush()
                    self.assertIn("127.0.0.1", args)
                    self.assertNotIn("SECRET", options["env"])
                    self.assertIn("--request-path", args)
                    return child
                with patch.dict(installer.os.environ, {"SECRET": "not forwarded"}), patch.object(installer.subprocess, "Popen", side_effect=start), patch.object(installer, "whisper_request", side_effect=[(200, "{}"), (404, ""), (200, '{"text":""}')]):
                    if succeeds:
                        installer.validate_whisper_runtime(Path("/fixture/whisper-server"), Path("/fixture/model"), backend)
                    else:
                        with self.assertRaisesRegex(ValueError, "fallback"):
                            installer.validate_whisper_runtime(Path("/fixture/whisper-server"), Path("/fixture/model"), backend)
                self.assertTrue(child.stopped)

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

    def test_all_preflight_accepts_driver_without_cuda_toolkit(self):
        def which(name):
            if name in ("git", "nvidia-smi", "cc", "c++"):
                return f"/usr/bin/{name}"
            return None
        with tempfile.TemporaryDirectory() as directory, patch.object(installer.platform, "system", return_value="Linux"), patch.object(installer.platform, "machine", return_value="x86_64"), patch.object(installer.shutil, "which", side_effect=which), patch.object(installer, "run") as run:
            installer.preflight(("libra", "whisper"), Path(directory))
        self.assertEqual(run.call_count, 2, "only the NVIDIA driver checks ran")

    def test_cli_all_runs_combined_installer(self):
        with patch.object(installer.sys, "argv", ["install.py", "all", "--confirm"]), patch.object(installer, "prepare_all") as prepare:
            installer.main()
        prepare.assert_called_once()
