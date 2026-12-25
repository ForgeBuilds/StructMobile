#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
TASK="${1:-build}"

JAVA_HOME="${JAVA_HOME:-$HOME/Android/jdk}"
ANDROID_HOME="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-$HOME/Android/sdk}}"
NDK_HOME="${NDK_HOME:-$ANDROID_HOME/ndk/27.2.12479018}"

if [[ ! -x "$JAVA_HOME/bin/java" ]]; then
  echo "JDK 17 not found at $JAVA_HOME" >&2
  exit 1
fi
if [[ ! -d "$ANDROID_HOME/platform-tools" ]]; then
  echo "Android SDK not found at $ANDROID_HOME" >&2
  exit 1
fi

export JAVA_HOME ANDROID_HOME ANDROID_SDK_ROOT="$ANDROID_HOME" NDK_HOME
export PATH="$JAVA_HOME/bin:$ANDROID_HOME/platform-tools:$ANDROID_HOME/cmdline-tools/latest/bin:$PATH"

cd "$ROOT"

for target in aarch64-linux-android armv7-linux-androideabi i686-linux-android x86_64-linux-android; do
  rustup target list --installed | grep -qx "$target" || rustup target add "$target"
done

case "$TASK" in
  env)
    echo "JAVA_HOME=$JAVA_HOME"
    echo "ANDROID_HOME=$ANDROID_HOME"
    echo "NDK_HOME=$NDK_HOME"
    ;;
  init)
    npx tauri android init
    ;;
  dev)
    npx tauri android dev
    ;;
  build)
    npm run build
    npx tauri android build --apk
    unsigned_apk="$(find "$ROOT/src-tauri/gen/android/app/build/outputs/apk" -path '*universal/release/app-universal-release-unsigned.apk' -print -quit)"
    if [[ -n "$unsigned_apk" ]]; then
      cp -f "$unsigned_apk" "$ROOT/StructMobile-release-unsigned.apk"
      echo "Copied unsigned release APK to $ROOT/StructMobile-release-unsigned.apk"
    fi
    ;;
  *)
    echo "Usage: $0 [env|init|dev|build]" >&2
    exit 2
    ;;
esac
