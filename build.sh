#!/bin/bash
# Kebutuhan: Node/npm, JDK, clang+lld, dan paket Ubuntu: aapt apksigner zipalign dalvik-exchange android-sdk-platform-23
set -euo pipefail
cd "$(dirname "$0")"
JAR=/usr/lib/android-sdk/platforms/android-23/android.jar
JH=$(dirname "$(dirname "$(readlink -f "$(which javac)")")")
rm -rf build && mkdir -p build/{gen,classes,assets,stub,pkg/lib/arm64-v8a}
[ -f vendor/libnode.so ] || bash vendor.sh
# 1. Kode server + dependency
(cd app && npm ci --omit=dev)
if grep -nE 'node_modules/(@keyv/|keyv"|cacheable|cache-manager|flat-cache|file-entry-cache)' app/package-lock.json; then echo 'Ada paket yang dihindari'; exit 1; fi
cp -r app build/app
find build/app \( -name '*.d.ts' -o -name '*.d.cts' -o -name '*.d.mts' -o -name '*.map' -o -name '*.md' \) -delete
rm -rf build/app/node_modules/{@types,undici-types,.bin} build/app/node_modules/protobufjs/dist
(cd build/app && zip -qr9 ../assets/app.zip .)
# 2. Jembatan native
for l in c node; do echo | clang --target=aarch64-linux-android24 -shared -nostdlib -fuse-ld=lld -Wl,-soname,lib$l.so -x c - -o build/stub/lib$l.so; done
clang --target=aarch64-linux-android24 -shared -nostdlib -fuse-ld=lld -O2 -fPIC -ffreestanding -fno-stack-protector -fvisibility=hidden -Wall \
  -Inative/include -I"$JH/include" -I"$JH/include/linux" native/bridge.c -o build/pkg/lib/arm64-v8a/libbridge.so \
  -Wl,-soname,libbridge.so -Wl,--no-as-needed -Lbuild/stub -lnode -lc -Wl,--unresolved-symbols=ignore-all -Wl,-z,max-page-size=16384 -Wl,-z,now -Wl,--hash-style=both
cp vendor/*.so build/pkg/lib/arm64-v8a/
# 3. Java dan resource
aapt package -f -m -M AndroidManifest.xml -S res -I $JAR -J build/gen
javac -nowarn --release 8 -cp $JAR -d build/classes $(find java build/gen -name '*.java')
dalvik-exchange --dex --min-sdk-version=24 --output=build/pkg/classes.dex build/classes
aapt package -f -M AndroidManifest.xml -S res -A build/assets -I $JAR -0 arsc -F build/base.apk
(cd build/pkg && zip -qr9 ../base.apk classes.dex lib)
zipalign -f -p 4 build/base.apk build/aligned.apk
# 4. Tanda tangan. Simpan keystore: update hanya bisa dipasang kalau kuncinya sama.
[ -f signing.jks ] && [ -f signing.pass ] || { echo 'signing.jks dan signing.pass tidak ada. Salin dari cadangan Anda: update hanya bisa dipasang kalau kuncinya sama.'; exit 1; }
apksigner sign --ks signing.jks --ks-pass file:signing.pass --min-sdk-version 24 --out GatewayWA.apk build/aligned.apk
apksigner verify --verbose GatewayWA.apk | head -5
ls -lh GatewayWA.apk
