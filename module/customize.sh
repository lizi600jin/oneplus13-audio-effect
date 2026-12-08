#!/system/bin/sh
# ==============================================================================
# 安装脚本（KernelSU / Magisk 刷入时执行一次）
# ==============================================================================
SKIPUNZIP=0

ui_print " "
ui_print "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
ui_print "  一加13 扬声器音效 · v2.0"
ui_print "  作者：600斤的立子"
ui_print "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
ui_print " "

if [ ! -f "$MODPATH/spk-eq.dex" ] || [ ! -f "$MODPATH/bin/spkeq" ]; then
  ui_print "  ✗ 安装包不完整，已终止刷入"
  abort "! 安装包校验失败"
fi
ui_print "  ✓ 音效引擎与可视化调音台校验通过"

CONF_DIR=/data/adb/spk-eq
mkdir -p "$CONF_DIR"

# 判断是否为从 v1.x 升级
UPGRADE_FROM_V1=0
[ ! -f "$CONF_DIR/engine.conf" ] && [ -f "$CONF_DIR/conf" ] && UPGRADE_FROM_V1=1

if [ ! -f "$CONF_DIR/engine.conf" ]; then
  cat > "$CONF_DIR/engine.conf" <<'EOF'
# 一加13 扬声器音效 v2.0 配置（修改后 1 秒内热生效，推荐直接用 WebUI 调整）
# 预设: k1_evo(K1进化) | bass(澎湃低音) | balanced(均衡自然) | punch(高能饱满) | vocal(清澈人声) | custom | slot:s<N>
preset=k1_evo

# 听感响度增强: 0=柔和自然 | 1=标准增强(默认) | 2=强劲饱满
drive=1

# 人声分离与防刺耳: 1=开 | 0=关
mbc=1

# 智能音量补偿（小音量补厚 + 大音量防破音）: 1=开 | 0=关
vol_adapt=1

# 双扬声场校准（上下喇叭独立优化 + 跟随屏幕旋转）: 1=开 | 0=关
asym=1

# 低频防破音滤波 Hz: 0=关 | 60..180(默认115)
hpf_hz=115

# 延迟与音质模式: 10=游戏低延迟 | 20=均衡推荐 | 40=高解析听歌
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
  ui_print "  ✓ 已初始化默认配置（K1 进化版 · 均衡推荐）"
else
  ui_print "  ✓ 检测到已有配置，已完整保留你的设置"
fi

# 自定义全频曲线（兼容旧版，也支持 WebUI 自由拖拽的 PEQ 格式）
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
set_perm "$MODPATH/service.sh" 0 0 0755
set_perm "$MODPATH/action.sh" 0 0 0755
set_perm "$MODPATH/uninstall.sh" 0 0 0755
set_perm "$MODPATH/bin/spkeq" 0 0 0755
for f in engine.conf conf mbc limiter; do
  [ -f "$CONF_DIR/$f" ] && chmod 644 "$CONF_DIR/$f"
done

ui_print " "
ui_print "  ✦ 刷入完成！重启手机即可生效"
ui_print "  ✦ 图形调音台：模块页点击「打开」自由拉曲线、建多槽位"
ui_print "  ✦ 应用专属音效：支持中文搜索 App 绑定预设，后台自动切"
ui_print "  ✦ 快捷开关：模块卡片点击「执行」一键对比原厂声音"
ui_print "  ✦ 耳机避让：插蓝牙 / USB 耳机自动暂停，拔掉自动恢复"
ui_print " "
