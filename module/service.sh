#!/system/bin/sh
# ==============================================================================
# 开机自启：一加13 扬声器音效 v2.0 常驻服务
# ==============================================================================
MODDIR=${0%/*}
D=/data/adb/spk-eq
LOG=$D/boot.log
mkdir -p "$D"

log() { echo "$(date '+%m-%d %H:%M:%S')  $*" >> "$LOG"; }

eq_pids() {
  grep -la '^app_process' /proc/[0-9]*/cmdline 2>/dev/null \
    | xargs -r grep -la 'DynEqService' 2>/dev/null \
    | while read -r f; do
        p=${f#/proc/}; echo "${p%/cmdline}"
      done
}

# 轮转 boot.log（超过 32KB 截断保留后半）
if [ -f "$LOG" ] && [ "$(wc -c < "$LOG" 2>/dev/null || echo 0)" -gt 32768 ]; then
  tail -n 120 "$LOG" > "$LOG.tmp" && mv -f "$LOG.tmp" "$LOG"
fi

log "=== 一加13扬声器音效 v2.0 启动 ==="

if [ -f "$D/off" ]; then
  log "总开关=关（$D/off 存在），本次开机不启动服务"
  log "在 WebUI 打开或点模块卡片「执行」按钮即可恢复"
  exit 0
fi

# 等 boot_completed（最多 120 秒）
i=0
while [ "$(getprop sys.boot_completed)" != "1" ] && [ $i -lt 120 ]; do
  sleep 1; i=$((i+1))
done
log "boot_completed 就绪（${i}s）"

# 等待 audioserver 就绪后再留 15 秒缓冲（确保 AudioFlinger 与 OplusAudioX 稳定挂载）
j=0
while [ -z "$(pidof audioserver 2>/dev/null)" ] && [ $j -lt 30 ]; do
  sleep 1; j=$((j+1))
done
sleep 15

# 清理残留实例（模块更新会留下旧进程）
for round in 1 2 3; do
  pids=$(eq_pids)
  [ -z "$pids" ] && break
  for p in $pids; do
    kill -9 "$p" 2>/dev/null && log "清理旧实例 pid=$p"
  done
  sleep 1
done

cd "$D" || { log "ERROR: 无法进入 $D"; exit 1; }
nohup sh -c "CLASSPATH=$MODDIR/spk-eq.dex app_process /system/bin DynEqService" \
  > /data/local/tmp/spkeq.out 2>&1 < /dev/null &
log "服务已拉起 pid=$!"

sleep 3
if [ -n "$(eq_pids)" ]; then
  log "确认存活 OK (pid=$(eq_pids | tr '\n' ' '))"
else
  log "ERROR: 服务没起来"
  cat /data/local/tmp/spkeq.out >> "$LOG" 2>/dev/null
fi
