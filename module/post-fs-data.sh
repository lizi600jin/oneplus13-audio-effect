#!/system/bin/sh
# ==============================================================================
# post-fs-data: 在 audiohalservice 启动前于全局命名空间无损挂载原生时域引擎
#
# 安全设计（绝不卡开机 / 绝不永久失声）：
#   1. 全程不修改 /odm /vendor 分区，动态基于当前原厂 audio_effects_config.xml 注入；
#   2. 若存在 native_disabled 或用户指定 engine_mode=fft，直接跳过挂载；
#   3. 开机双次熔断：连续 2 次未正常进入桌面并通过音频 HAL 健康检查，自动熔断并回退兼容引擎；
#   4. 全部挂载步骤受有界 timeout 保护，脚本末尾无条件 exit 0。
# ==============================================================================
MODDIR="${0%/*}"
SO_SRC="$MODDIR/lib64/libspkeqaidl.so"
D="/data/adb/spk-eq"
LOG="$D/native_mount.log"
PENDING="$D/native_boot_pending"
DISABLED="$D/native_disabled"
EC="$D/engine.conf"
STAGE="/dev/spkeq_stage"
XML_ORIG="/odm/etc/audio_effects_config.xml"
FX_DIR="/odm/lib64/soundfx"

# 在 PID 1 全局 mount namespace 执行（兼容无 metamodule 的 KernelSU）
if [ "$SPKEQ_IN_NS" != "1" ] && command -v nsenter >/dev/null 2>&1; then
  export SPKEQ_IN_NS=1
  if command -v timeout >/dev/null 2>&1; then
    timeout 10 nsenter -t 1 -m -- /system/bin/sh "$0" >/dev/null 2>&1
  else
    nsenter -t 1 -m -- /system/bin/sh "$0" >/dev/null 2>&1
  fi
  exit 0
fi

mkdir -p "$D" 2>/dev/null
log() { echo "$(date '+%m-%d %H:%M:%S' 2>/dev/null || echo boot)  $*" >> "$LOG" 2>/dev/null; }

# 轮转日志
if [ -f "$LOG" ] && [ "$(wc -c < "$LOG" 2>/dev/null || echo 0)" -gt 16384 ]; then
  tail -n 60 "$LOG" > "$LOG.tmp" 2>/dev/null && mv -f "$LOG.tmp" "$LOG" 2>/dev/null
fi

if [ ! -f "$SO_SRC" ]; then
  log "SKIP: missing $SO_SRC"
  exit 0
fi

if [ ! -f "$XML_ORIG" ] || [ ! -d "$FX_DIR" ]; then
  log "SKIP: missing $XML_ORIG or $FX_DIR"
  exit 0
fi

if [ -f "$DISABLED" ]; then
  log "SKIP: native fuse disabled ($DISABLED exists)"
  exit 0
fi

if [ -f "$EC" ]; then
  emode=$(awk -F '=' '/^[[:space:]]*engine_mode[[:space:]]*=/{ v=$2; gsub(/[[:space:]\r]/, "", v); print tolower(v) }' "$EC" 2>/dev/null | tail -n 1)
  if [ "$emode" = "fft" ]; then
    log "SKIP: engine_mode=fft configured"
    exit 0
  fi
fi

# 2-strike 开机熔断计数（service.sh 确认 audiohalservice 与 audioserver 稳定存活后清除）
if [ "$SPKEQ_LIVE_MOUNT" != "1" ]; then
  cnt=0
  [ -f "$PENDING" ] && cnt=$(tr -dc '0-9' < "$PENDING" 2>/dev/null)
  [ -n "$cnt" ] || cnt=0
  if [ "$cnt" -ge 2 ]; then
    printf 'fused_after_%s_incomplete_boots\n' "$cnt" > "$DISABLED" 2>/dev/null
    rm -f "$PENDING" 2>/dev/null
    log "FUSE TRIPPED: $cnt consecutive incomplete boots -> fallback to compat_fft"
    exit 0
  fi
  printf '%s\n' "$((cnt + 1))" > "$PENDING" 2>/dev/null
  sync 2>/dev/null
fi

# 准备独立 tmpfs 暂存目录（避免 f2fs/sdcardfs 作为 overlay lowerdir 的兼容性与标签问题）
umount -l "$XML_ORIG" 2>/dev/null || true
umount -l "$FX_DIR" 2>/dev/null || true
umount -l "$STAGE" 2>/dev/null || true
rm -rf "$STAGE" 2>/dev/null
mkdir -p "$STAGE" 2>/dev/null
mount -t tmpfs -o size=8M,mode=0755 tmpfs "$STAGE" 2>/dev/null || {
  log "FAIL: tmpfs mount on $STAGE"
  exit 0
}
mkdir -p "$STAGE/so" 2>/dev/null
cp -f "$SO_SRC" "$STAGE/so/libspkeqaidl.so" 2>/dev/null || {
  log "FAIL: copy libspkeqaidl.so"
  umount -l "$STAGE" 2>/dev/null || true
  exit 0
}
chown 0:0 "$STAGE/so" "$STAGE/so/libspkeqaidl.so" 2>/dev/null
chmod 0755 "$STAGE/so" 2>/dev/null
chmod 0644 "$STAGE/so/libspkeqaidl.so" 2>/dev/null
chcon u:object_r:vendor_file:s0 "$STAGE/so" "$STAGE/so/libspkeqaidl.so" 2>/dev/null || true

# 1) 挂载 /odm/lib64/soundfx（优先只读 overlay，失败则回退 tmpfs 逐文件 bind 镜像）
FX_MOUNTED=0
if mount -t overlay overlay -o "ro,lowerdir=$STAGE/so:$FX_DIR" "$FX_DIR" 2>/dev/null; then
  FX_MOUNTED=1
  log "OK: overlay mounted on $FX_DIR"
else
  mkdir -p "$STAGE/mirror" 2>/dev/null
  cp -f "$SO_SRC" "$STAGE/mirror/libspkeqaidl.so" 2>/dev/null
  chmod 0644 "$STAGE/mirror/libspkeqaidl.so" 2>/dev/null
  chcon u:object_r:vendor_file:s0 "$STAGE/mirror" "$STAGE/mirror/libspkeqaidl.so" 2>/dev/null || true
  for f in "$FX_DIR"/*.so; do
    [ -f "$f" ] || continue
    bn="${f##*/}"
    [ "$bn" = "libspkeqaidl.so" ] && continue
    : > "$STAGE/mirror/$bn"
    mount --bind "$f" "$STAGE/mirror/$bn" 2>/dev/null
  done
  if mount --bind "$STAGE/mirror" "$FX_DIR" 2>/dev/null; then
    FX_MOUNTED=1
    log "OK: bind-mirror mounted on $FX_DIR"
  fi
fi

if [ "$FX_MOUNTED" -ne 1 ] || [ ! -f "$FX_DIR/libspkeqaidl.so" ]; then
  log "FAIL: could not expose libspkeqaidl.so in $FX_DIR"
  umount -l "$FX_DIR" 2>/dev/null || true
  umount -l "$STAGE" 2>/dev/null || true
  exit 0
fi

# 2) 动态基于原厂 /odm/etc/audio_effects_config.xml 注入 spkeq_native 声明
XML_NEW="$STAGE/audio_effects_config.xml"
awk '
  /<\/libraries>/ && !lib_done {
    print "        <library name=\"spkeq_native\" path=\"libspkeqaidl.so\"/>"
    lib_done = 1
  }
  /<\/effects>/ && !eff_done {
    print "        <effect name=\"spkeq_native\" library=\"spkeq_native\" uuid=\"e5a71301-5b2e-11ef-8a01-0242ac130002\" type=\"e5a71300-5b2e-11ef-8a01-0242ac130002\"/>"
    eff_done = 1
  }
  { print }
' "$XML_ORIG" > "$XML_NEW" 2>/dev/null

orig_sz=$(wc -c < "$XML_ORIG" 2>/dev/null || echo 0)
new_sz=$(wc -c < "$XML_NEW" 2>/dev/null || echo 0)
if [ "$new_sz" -le "$orig_sz" ] \
   || ! grep -q 'libspkeqaidl.so' "$XML_NEW" 2>/dev/null \
   || ! grep -q 'e5a71301-5b2e-11ef-8a01-0242ac130002' "$XML_NEW" 2>/dev/null \
   || ! grep -q '</audio_effects_conf>' "$XML_NEW" 2>/dev/null; then
  log "FAIL: XML patch sanity check failed (orig=$orig_sz new=$new_sz)"
  umount -l "$FX_DIR" 2>/dev/null || true
  umount -l "$STAGE" 2>/dev/null || true
  exit 0
fi

chown 0:0 "$XML_NEW" 2>/dev/null
chmod 0644 "$XML_NEW" 2>/dev/null
chcon u:object_r:vendor_configs_file:s0 "$XML_NEW" 2>/dev/null || true

if mount --bind "$XML_NEW" "$XML_ORIG" 2>/dev/null; then
  printf '1\n' > "$STAGE/mounted" 2>/dev/null
  log "OK: native AIDL config bound on $XML_ORIG (orig=$orig_sz new=$new_sz)"
else
  log "FAIL: mount --bind on $XML_ORIG"
  umount -l "$FX_DIR" 2>/dev/null || true
  umount -l "$STAGE" 2>/dev/null || true
fi

exit 0
