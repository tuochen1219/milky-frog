#!/bin/bash
# 重新导出美术图集：改了 PixelArt.ts 或 tools/art/override/ 下的图之后跑一次
# 产物：assets/resources/art/atlas.png + frames.json（运行时按它取帧）
# 用法：tools/art/regen.sh [--split]   加 --split 会把每帧拆成单张 PNG 到 tools/art/src/
# 换图：把 <帧名>.png 放进 tools/art/override/（帧名参考 src/），派生帧会跟着重算；
#       src/ 只是查看用快照，改 src/ 无效，加 --split 还会覆盖它。
set -e
cd "$(dirname "$0")/../.."
npx -y esbuild@0.23 tools/art/export.ts --bundle --platform=node --format=esm \
  --outfile=tools/art/out/export.mjs --log-level=warning
node tools/art/out/export.mjs "$@"
node tools/art/verify.mjs
