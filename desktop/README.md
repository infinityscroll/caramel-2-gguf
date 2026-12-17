# Caramel-2 Desktop

[Download the offline ZIP](https://github.com/infinityscroll/caramel-2-gguf/releases/download/v0.1.0/Caramel-2-Desktop.zip) · [Check the digest](https://github.com/infinityscroll/caramel-2-gguf/releases/download/v0.1.0/Caramel-2-Desktop.zip.sha256) · [Launch instructions](START.txt)

**One 988,909,827-byte ZIP** includes both model files, the local browser editor, launchers, notices and the speech tools from the unmodified [llama.cpp b13414 archives](../runtimes.json). It expands to about 1.2 GB. No account, installation or Python interpreter is needed to run the extracted app. Only the runtime for your machine runs.

Use an archive extractor that preserves Unix execute permissions on macOS and Linux. On Windows extract all files before starting the launcher. The ZIP, scripts and Mac executables do not carry a developer ID signature from this project. Download only from the [official project release](https://github.com/infinityscroll/caramel-2-gguf/releases/tag/v0.1.0), inspect the scripts and check the SHA-256. If local security policies prevent launch, use an approved llama.cpp installation with the [two model files](../README.md#already-have-llamacpp).

The launcher serves only the editor directory as static web content. The upstream speech API accepts text and optional audio locally at `http://127.0.0.1:8172/v1/audio/speech`. Keep this on a trusted, single-user machine. Nothing in this package needs network access beyond loopback. Press Ctrl+C to stop the server.

## Package contents

| Path | What it does |
| --- | --- |
| `Caramel.cmd` | Windows x64 or ARM64 launcher |
| `Caramel.command` | Apple Silicon and Linux x64 or ARM64 launcher |
| `editor/index.html` | The same local editor as [caramel.py](../caramel.py), generated from the voice names in the GGUF |
| `models/` | The released backbone and audio projector |
| `runtime/` | Server, TTS CLI and their libraries per architecture. The packaged files are unmodified. Shared library symlinks are resolved to regular files during assembly. |
| `licenses/` | Apache-2.0, Cloudy NOTICE, ggml MIT, third-party notices and provenance. LLVM OpenMP license files stay alongside the Windows libraries. |
| `SHA256SUMS` | Digests for every other file inside the bundle |

The automatic browser step waits for the local server to respond. If it doesn't open, navigate to [127.0.0.1:8172](http://127.0.0.1:8172/). The Unix launcher uses curl and open or xdg-open. The Windows launcher uses the included [helper](open.cmd) and system curl. Pass `--no-browser` to skip that step. The launcher never downloads software.

## Rebuild and verify

From a checkout with Python 3.12+, [tools/portable.py](../tools/portable.py) verifies both model files and the upstream release archives before unpacking and copying selected files. It defaults to all five targets. For a smaller single-platform package use `--platform current`. Leave room for the cache, expanded folder and ZIP. The public ZIP used [this assembly revision](https://github.com/infinityscroll/caramel-2-gguf/tree/869ce9a3c60c0562cfc5f51402675914f8d5a5e2). Compression library versions can affect the archive digest. Compare the internal manifest for per-file reproducibility.

```sh
python tools/portable.py build/desktop --zip build/Caramel-2-Desktop.zip
python tools/check_portable.py build/desktop
```

The [portable workflow](../.github/workflows/desktop.yml) rebuilds one target on each [native runner](https://github.com/infinityscroll/caramel-2-gguf/actions/runs/50060933692), extracts it with the system tools, checks every file hash and invokes the packaged launcher with browser opening suppressed. It retrieves the editor and generates two clips with the offline server. The separate [CPU test](../bench/platforms.md) exercises the CLI and both server paths with the original archives. The tests do not cover operating-system download warnings or permission dialogs.

`THIRD_PARTY_LLAMA.txt` includes the license report from `llama licenses` in the pinned Mac archive, with additional notices from the vendor sources. The main [model credit](../NOTICE) applies to this distribution.
