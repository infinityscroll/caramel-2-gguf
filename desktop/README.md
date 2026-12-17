# Caramel-2 Desktop

[Download the offline ZIP](https://github.com/infinityscroll/caramel-2-gguf/releases/download/v0.2.0/Caramel-2-Desktop.zip) · [Check the digest](https://github.com/infinityscroll/caramel-2-gguf/releases/download/v0.2.0/Caramel-2-Desktop.zip.sha256) · [Launch instructions](START.txt)

**One 989,120,801-byte ZIP** includes both model files, the local browser editor, voice builder, launchers, notices and the speech tools from the unmodified [llama.cpp b13414 archives](../runtimes.json). It expands to about 1.2 GB. No account, installation or Python interpreter is needed to run the extracted app. Only the runtime for your machine runs.

Use an archive extractor that preserves Unix execute permissions on macOS and Linux. On Windows extract all files before starting the launcher. The ZIP, scripts and Mac executables do not carry a developer ID signature from this project. Download only from the [official project release](https://github.com/infinityscroll/caramel-2-gguf/releases/tag/v0.2.0), inspect the scripts and check the SHA-256. If local security policies prevent launch, use an approved llama.cpp installation with the [two model files](../README.md#already-have-llamacpp).

The launcher serves only the editor directory as static web content. The upstream speech API accepts text and optional audio locally at `http://127.0.0.1:8172/v1/audio/speech`. Keep this on a trusted, single-user machine. Nothing in this package needs network access beyond loopback. Press Ctrl+C to stop the server.

## Package contents

| Path | What it does |
| --- | --- |
| `Caramel.cmd` | Windows x64 or ARM64 launcher |
| `Caramel.command` | Apple Silicon and Linux x64 or ARM64 launcher |
| `editor/index.html` | The same local editor as [caramel.py](../caramel.py), generated from the voice names in the GGUF |
| `editor/make.html` | [Offline voice compiler](../builder/README.md) in the full v0.2.0 release. Select the original ZIP as input. |
| `models/` | The released backbone and audio projector |
| `runtime/` | Server, TTS CLI and their libraries per architecture. The packaged files are unmodified. Shared library symlinks are resolved to regular files during assembly. |
| `licenses/` | Apache-2.0, Cloudy NOTICE, ggml MIT, third-party notices and provenance. LLVM OpenMP license files stay alongside the Windows libraries. |
| `SHA256SUMS` | Per-file digests of the base app. `BUILDER-SHA256` covers `editor/make.html` in the full release. |

The automatic browser step waits for the local server to respond. If it doesn't open, navigate to [127.0.0.1:8172](http://127.0.0.1:8172/). The Unix launcher uses curl and open or xdg-open. The Windows launcher uses the included [helper](open.cmd) and system curl. Pass `--no-browser` to skip that step. The launcher never downloads software.

## Rebuild and verify

From a checkout with Python 3.12+, [tools/portable.py](../tools/portable.py) verifies both model files and the upstream release archives before unpacking and copying selected files. It defaults to all five targets. For a smaller single-platform package use `--platform current`. Leave room for the cache, expanded folder and ZIP. The commands below create a runtime-only package. To include the WebAssembly voice builder, use the [two-stage packaging instructions](../builder/README.md#rebuild-or-test). Compression library versions can affect the archive digest. Compare the internal manifest for per-file reproducibility.

```sh
python tools/portable.py build/desktop --zip build/Caramel-2-Desktop.zip
python tools/check_portable.py build/desktop
```

The [portable workflow](../.github/workflows/desktop.yml) extracts the package using native tools, verifies the files, invokes the launcher with browser opening suppressed, retrieves the editor and tests offline speech. In published mode it also compiles a personal app and runs its launcher. The [v0.2.0 published ZIP and its personal export](https://github.com/infinityscroll/caramel-2-gguf/actions/runs/50075181944) passed on all five targets. [Listen to each system](../bench/platforms.md#desktop-020-and-its-personal-export). The [v0.1.0 download](https://github.com/infinityscroll/caramel-2-gguf/actions/runs/50063328350) and [rebuild with capped threads](https://github.com/infinityscroll/caramel-2-gguf/actions/runs/50064542133) both passed on five native targets. The separate [CPU test](../bench/platforms.md) exercises the CLI and both server paths with the original archives. These checks do not cover operating-system download warnings or permission dialogs.

On a three-vCPU macOS runner, the first launcher used six CPU threads. Two requests took about ten minutes with GPU offload disabled. A separate run with three threads completed both in about 42 seconds. The updated launchers cap threads at the smaller of six and the available processor count. CI timing varies with host load.

`THIRD_PARTY_LLAMA.txt` includes the license report from `llama licenses` in the pinned Mac archive, with additional notices from the vendor sources. The main [model credit](../NOTICE) applies to this distribution.

## Upgrade an existing 0.1.0 download

Keep the original ZIP intact. If you only want to build a voice, open [the standalone compiler](https://infinityscroll.github.io/caramel-2-gguf/make.html) and choose that ZIP directly. To get the **entire updated desktop archive** without a second large download, put [upgrade.py](../tools/upgrade.py) and the [235 kB patch](../tools/Desktop-0.1-to-0.2.patch) in one folder. From there use Python 3.11 or later with two different paths.

```sh
python upgrade.py /path/to/Caramel-2-Desktop.zip Caramel-2-Updated.zip
```

The script verifies the old file and the patch, copies the existing model and runtime data, and checks the new ZIP against the v0.2.0 release digest. It needs about 1 GB of free space, uses no network and refuses to overwrite files. This also reproduces the published archive on systems with different ZIP compressors.
