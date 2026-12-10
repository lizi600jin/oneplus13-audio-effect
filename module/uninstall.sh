#!/system/bin/sh
# 卸载时安全停止常驻进程、卸载原生引擎挂载、恢复原厂 PA 寄存器并清理配置目录

for f in $(grep -la '^app_process' /proc/[0-9]*/cmdline 2>/dev/null | xargs -r grep -la 'DynEqService' 2>/dev/null); do
  p=${f#/proc/}; p=${p%/cmdline}
  kill "$p" 2>/dev/null
done
sleep 1
for f in $(grep -la '^app_process' /proc/[0-9]*/cmdline 2>/dev/null | xargs -r grep -la 'DynEqService' 2>/dev/null); do
  p=${f#/proc/}; p=${p%/cmdline}
  kill -9 "$p" 2>/dev/null
done

# 解除无损挂载（重启后也会自动消失）
if command -v nsenter >/dev/null 2>&1; then
  nsenter -t 1 -m -- /system/bin/sh -c 'umount -l /odm/etc/audio_effects_config.xml /odm/lib64/soundfx /dev/spkeq_stage 2>/dev/null || true'
fi

restore_reg05() {
  rw="$1"; att="$2"
  [ -w "$rw" ] || return 0
  echo "0x05" > "$rw" 2>/dev/null
  cur=$(cat "$rw" 2>/dev/null | sed -n 's/.*=0x\([0-9a-fA-F]*\).*/\1/p')
  [ -n "$cur" ] || return 0
  hi=$(( (0x$cur) & 0xFC00 ))
  val=$(( hi | att ))
  printf '0x05 0x%04x\n' "$val" > "$rw" 2>/dev/null
}
B=/sys/devices/platform/soc/9c0000.qcom,qupv3_i2c_geni_se/990000.i2c/i2c-4
restore_reg05 "$B/4-0034/rw" 64
restore_reg05 "$B/4-0035/rw" 48

rm -rf /data/adb/spk-eq
rm -f /data/vendor/audio/spkeq_params.bin /data/vendor/audio/spkeq_params.bin.tmp*
rm -f /data/local/tmp/spkeq.out
