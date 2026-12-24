#!/bin/bash
# Mengambil Node.js untuk Android dan runtime C++ dari npm (tidak disimpan di repo karena besar)
set -euo pipefail
cd "$(dirname "$0")"; mkdir -p vendor; T=$(mktemp -d); trap 'rm -rf "$T"' EXIT
(cd "$T" && npm pack --silent nodejs-mobile-react-native@18.20.4 react-native@0.70.15)
tar xzf "$T"/nodejs-mobile-react-native-18.20.4.tgz -C "$T" package/android/libnode/bin/arm64-v8a/libnode.so
cp "$T"/package/android/libnode/bin/arm64-v8a/libnode.so vendor/
A=package/android/com/facebook/react/react-native/0.70.15/react-native-0.70.15-release.aar
tar xzf "$T"/react-native-0.70.15.tgz -C "$T" $A
unzip -ojq "$T/$A" jni/arm64-v8a/libc++_shared.so -d vendor
(cd vendor && sha256sum -c ../vendor.sha256)
