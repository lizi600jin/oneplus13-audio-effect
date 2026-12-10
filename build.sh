#!/usr/bin/env bash
# 一键编译（原生 arm64-v8a AIDL 时域引擎 + Java 守护服务）+ 打包模块 zip
set -e
cd "$(dirname "$0")"

SDK_ROOT=${ANDROID_SDK_ROOT:-${ANDROID_HOME:-$HOME/.local/opt/android-sdk}}
AJ=${ANDROID_JAR:-$SDK_ROOT/platforms/android-36/android.jar}
[ -f "$AJ" ] || { echo "找不到 android.jar，设 ANDROID_JAR 环境变量"; exit 1; }

BT_DIR="$SDK_ROOT/build-tools/$(ls "$SDK_ROOT/build-tools/" 2>/dev/null | sort -V | tail -1)"
export PATH="$BT_DIR:$PATH"
command -v d8 >/dev/null || { echo "找不到 d8，请安装 Android SDK build-tools"; exit 1; }

if [ -d "$HOME/.local/opt/jdk/bin" ]; then
  export PATH="$HOME/.local/opt/jdk/bin:$PATH"
fi

NDK_DIR=${ANDROID_NDK_HOME:-}
if [ -z "$NDK_DIR" ] && [ -d "$SDK_ROOT/ndk" ]; then
  LATEST_NDK=$(ls "$SDK_ROOT/ndk" 2>/dev/null | sort -V | tail -1)
  [ -n "$LATEST_NDK" ] && NDK_DIR="$SDK_ROOT/ndk/$LATEST_NDK"
fi
NDK_BIN="$NDK_DIR/toolchains/llvm/prebuilt/linux-x86_64/bin"
CXX="$NDK_BIN/aarch64-linux-android35-clang++"
STRIP="$NDK_BIN/llvm-strip"
[ -x "$CXX" ] || { echo "找不到 NDK clang++ ($CXX)，请安装 Android NDK"; exit 1; }

echo "[1/5] 编译原生 arm64-v8a AIDL 时域 DSP 引擎 (libspkeqaidl.so)"
rm -rf /tmp/spkeq-out && mkdir -p /tmp/spkeq-out
"$CXX" -std=c++17 -O3 -Wall -Wextra -mbranch-protection=standard -fPIC -shared \
  -fvisibility=hidden -fvisibility-inlines-hidden -static-libstdc++ -Wl,--exclude-libs,ALL \
  -Wl,-z,max-page-size=16384 -Wl,-soname,libspkeqaidl.so \
  src/native/spkeq_effect_aidl.cpp \
  -o /tmp/spkeq-out/libspkeqaidl.so \
  -lbinder_ndk -llog -ldl -lm
"$STRIP" --strip-unneeded /tmp/spkeq-out/libspkeqaidl.so

echo "[2/5] 编译 Java 控制服务 (DynEqService.java)"
javac --release 17 -nowarn -cp "$AJ" -d /tmp/spkeq-out src/DynEqService.java

echo "[3/5] 转 dex（打包全部内部类）"
d8 --min-api 30 --output /tmp/spkeq-out /tmp/spkeq-out/*.class

echo "[4/5] 组装模块"
rm -rf /tmp/spkeq-pkg && mkdir -p /tmp/spkeq-pkg/bin /tmp/spkeq-pkg/lib64 /tmp/spkeq-pkg/webroot
cp module/*.sh module/module.prop /tmp/spkeq-pkg/
cp module/bin/spkeq /tmp/spkeq-pkg/bin/
cp -r module/webroot/* /tmp/spkeq-pkg/webroot/
cp /tmp/spkeq-out/classes.dex /tmp/spkeq-pkg/spk-eq.dex
cp /tmp/spkeq-out/libspkeqaidl.so /tmp/spkeq-pkg/lib64/libspkeqaidl.so
chmod 755 /tmp/spkeq-pkg/*.sh /tmp/spkeq-pkg/bin/spkeq
chmod 644 /tmp/spkeq-pkg/lib64/libspkeqaidl.so

echo "[5/5] 打包"
VER=$(grep '^version=' module/module.prop | cut -d= -f2)
OUT="spk-eq-${VER}.zip"
cd /tmp/spkeq-pkg
zip -r -q "/tmp/${OUT}" ./*
cd - >/dev/null
mv "/tmp/${OUT}" .
rm -rf /tmp/spkeq-out /tmp/spkeq-pkg
echo "完成: ${OUT}"
unzip -l "${OUT}"
sha256sum "${OUT}"
