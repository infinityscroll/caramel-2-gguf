#!/bin/sh
set -eu
cd "$(dirname "$0")"
mkdir -p bundle
esbuild worker.ts --bundle --minify --target=es2022 --outfile=bundle/worker.js
esbuild app.ts --bundle --minify --target=es2022 --global-name=Caramel --define:PERSONAL=false --outfile=bundle/app.js
esbuild app.ts --bundle --minify --target=es2022 --global-name=Caramel --define:PERSONAL=true --outfile=bundle/personal.js
