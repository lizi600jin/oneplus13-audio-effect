#!/system/bin/sh
# ==============================================================================
# 安装脚本（KernelSU / Magisk 刷入时执行一次）
# ==============================================================================
SKIPUNZIP=0

ui_print " "
ui_print "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
ui_print "  一加13 扬声器音效 · v3.0"
ui_print "  作者：600斤的立子"
ui_print "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
ui_print " "

if [ ! -f "$MODPATH/spk-eq.dex" ] || [ ! -f "$MODPATH/bin/spkeq" ]; then
  ui_print "  ✗ 安装包不完整，已终止刷入"
  abort "! 安装包校验失败"
fi
if [ -f "$MODPATH/lib64/libspkeqaidl.so" ]; then
  ui_print "  ✓ 原生时域低延迟引擎 + 调音台校验通过"
else
  ui_print "  ✓ 兼容音效引擎 + 调音台校验通过"
fi

CONF_DIR=/data/adb/spk-eq
mkdir -p "$CONF_DIR"

# 刷入新版本时清除旧熔断计数，让新版本有机会完整自检
rm -f "$CONF_DIR/native_boot_pending" "$CONF_DIR/native_disabled"

UPGRADE_FROM_V1=0
[ ! -f "$CONF_DIR/engine.conf" ] && [ -f "$CONF_DIR/conf" ] && UPGRADE_FROM_V1=1

if [ ! -f "$CONF_DIR/engine.conf" ]; then
  cat > "$CONF_DIR/engine.conf" <<'EOF'
# 一加13 扬声器音效 v3.0 配置（修改后实时无爆音生效，推荐在 WebUI 中调整）
# 底层引擎: auto=原生低延迟优先(1.5ms，异常自动回退) | fft=兼容模式
engine_mode=auto

# 预设: k1_evo(K1进化) | bass(澎湃低音) | balanced(均衡自然) | punch(高能饱满) | vocal(清澈人声) | custom | slot:s<N>
preset=k1_evo

# 听感响度增强: 0=柔和自然 | 1=标准增强(默认) | 2=强劲饱满
drive=1

# 虚拟低音强度（0..100%，原生引擎生效）
vbass=50

# 横屏立体声拓宽（0..100%，原生引擎生效，竖屏自动收回）
width=60

# 人声分离与防刺耳: 1=开 | 0=关
mbc=1

# 动态风格: standard(标准) | night(夜间均衡) | cinema(影院对白)
mbc_mode=standard

# 智能音量补偿（小音量补厚 + 大音量防破音）: 1=开 | 0=关
vol_adapt=1

# 双扬声场校准（基于实测声学曲线独立调校 + 跟随屏幕旋转）: 1=开 | 0=关
asym=1

# 竖屏/横屏双扬平衡（-3.0 .. +3.0 dB）
bal_port=0.0
bal_land=0.0

# 低频防破音滤波 Hz: 0=关 | 60..180(默认115)
hpf_hz=115

# 兼容模式延迟与解析: 10=低延迟 | 20=均衡推荐 | 40=高解析（原生引擎固定 1.5ms）
frame_ms=20

# 功放硬件增压（进阶，默认关闭，带电量/异常自动保护）: 0=原厂 | 1=+1.5dB | 2=+2.25dB | 3=+3.0dB
pa_drive=0

# 传统 conf 曲线平滑开关: 1=开 | 0=关
smooth_custom=1

# 应用专属音效自动切换（后台/息屏同样生效）: 1=开 | 0=关
app_auto=1

# 三频快捷微调（-6.0 .. +6.0 dB）
bass_trim=0.0
mid_trim=0.0
treble_trim=0.0

# 限幅防削波: auto=智能防破音(推荐)
limiter=auto
EOF
  ui_print "  ✓ 已初始化默认配置（K1 进化版 · 原生低延迟优先）"
else
  ui_print "  ✓ 检测到已有配置，已完整保留你的设置、槽位与应用规则"
fi

if [ ! -f "$CONF_DIR/conf" ]; then
  cat > "$CONF_DIR/conf" <<'CONFEOF'
188:5.6:1.35:PK
560:-3.2:1.60:PK
735:-5.6:2.10:PK
1950:3.2:1.45:PK
3300:3.8:1.90:PK
4500:1.0:2.80:PK
5350:-3.4:2.40:PK
8000:5.4:1.65:PK
13000:2.0:1.30:HS
CONFEOF
  ui_print "  ✓ 已写入全频自定义初始曲线"
else
  ui_print "  ✓ 检测到已有自定义曲线，保留不覆盖"
fi

[ -f "$CONF_DIR/mbc" ] || : > "$CONF_DIR/mbc"

if [ $UPGRADE_FROM_V1 -eq 1 ] && [ -f "$CONF_DIR/limiter" ]; then
  old_lim=$(tr -d ' \t\r\n' < "$CONF_DIR/limiter" 2>/dev/null)
  if [ "$old_lim" = "-1" ] || [ "$old_lim" = "-1.0" ]; then
    printf 'auto\n' > "$CONF_DIR/limiter"
    ui_print "  ✓ 已将 v1.x 旧限幅配置平滑升级为智能防破音"
  fi
fi
[ -f "$CONF_DIR/limiter" ] || printf 'auto\n' > "$CONF_DIR/limiter"

set_perm_recursive "$MODPATH" 0 0 0755 0644
set_perm "$MODPATH/post-fs-data.sh" 0 0 0755
set_perm "$MODPATH/service.sh" 0 0 0755
set_perm "$MODPATH/action.sh" 0 0 0755
set_perm "$MODPATH/uninstall.sh" 0 0 0755
set_perm "$MODPATH/bin/spkeq" 0 0 0755
for f in engine.conf conf mbc limiter; do
  [ -f "$CONF_DIR/$f" ] && chmod 644 "$CONF_DIR/$f"
done

ui_print " "
ui_print "  ✦ 刷入完成！重启手机即可启用原生 1.5 ms 时域引擎"
ui_print "  ✦ 实测精校：已按真机双麦扫频对齐上下扬频响（K1 保持原味）"
ui_print "  ✦ 全新增强：虚拟低音、横屏立体声拓宽、夜间/影院动态与横竖屏平衡"
ui_print "  ✦ 双重兜底：内置开机熔断，任何异常自动回退原厂挂载与兼容引擎"
ui_print " "
