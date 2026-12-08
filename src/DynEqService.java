import android.content.Intent;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.media.audiofx.AudioEffect;
import android.media.audiofx.DynamicsProcessing;
import java.io.*;
import java.lang.reflect.Method;
import java.nio.channels.FileLock;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.text.Collator;
import java.util.*;

/**
 * DynEqService v2.0 —— 一加13（PJZ110）四级母带级扬声器音效引擎
 *
 * 完整信号链（全部运行于 AOSP DynamicsProcessing AIDL 引擎，零额外延迟与外部依赖）：
 *   InputGain（软推力 & 动态余量）
 *     -> PreEq（67~96 段平滑曲线：4阶次声高通 HPF + 上扬1012 f0=758Hz / 下扬1115E f0=714Hz 独立陷波 + 跟随屏幕旋转）
 *     -> MBC（5 段软拐点多段压缩：紧致冲击 / 动态去糊 / 人声核心软推力 / 2.5ms 齿音去嘶 / 空气感稳定）
 *     -> PostEq（67~96 段平滑音乐调音：5 套内置预设 + 多槽位自定义 PEQ/样条平滑 + ISO-226 音量自适应 + 三频快调）
 *     -> Linked Limiter（立体声联动、按音量与峰均比标定的 RMS 限幅防削波）
 *     -> OutputGain（AudioFlinger 自动接管系统媒体音量）
 *
 * 可选硬件层（默认关闭）：
 *   AW88461 (aw_pid_2308) reg 0x05 低 10 位热写（0.09375 dB/档，严格保持出厂 16 档左右差与 >=16 安全红线），
 *   内置 PA_ERR / Vbatlow / 电池电压实时看门狗，任何异常或低压立即自动回滚原厂 64/48。
 */
public class DynEqService {

    static final String VERSION = "v2.0.0";
    static final int SESSION = 0;
    static final int CHANNELS = 2;
    static final int MAX_CUSTOM_POINTS = 64;
    static final int MAX_ENGINE_BANDS = 120; // 真机 libdynamicsprocessingaidl.so 实测上限 128

    static final String DIR = "/data/adb/spk-eq";
    static final String ENGINE_CONF = DIR + "/engine.conf";
    static final String CONF = DIR + "/conf";
    static final String SLOTS_DIR = DIR + "/slots";
    static final String APP_RULES_CONF = DIR + "/app_rules.conf";
    static final String APPS_CACHE_JSON = DIR + "/apps_cache.json";
    static final String MBC_CONF = DIR + "/mbc";
    static final String LIM_CONF = DIR + "/limiter";
    static final String ALL_DEVICES_FLAG = DIR + "/all_devices";
    static final String OFF_FLAG = DIR + "/off";
    static final String PA_RESET_FLAG = DIR + "/pa_reset_watchdog";
    static final String STATUS_JSON = DIR + "/status.json";
    static final String LOG = DIR + "/service.log";
    static final String LOCK = DIR + "/service.lock";
    static final long APP_HOLDOVER_MS = 3000L;
    static final long APPS_CACHE_TTL_MS = 24L * 3600L * 1000L;

    static final long MAX_LOG_BYTES = 64 * 1024;
    static final int KEEP_LOG_BYTES = 32 * 1024;

    static final int TYPE_BUILTIN_SPEAKER = 2;
    static final int TYPE_BUILTIN_SPEAKER_SAFE = 24;

    // -------------------------------------------------------------------------
    // 日志（带自动轮转，防止长期运行无限膨胀）
    // -------------------------------------------------------------------------
    static boolean logToFile = true;
    static boolean quietStdout = false;

    static synchronized void log(String s) {
        String line = new java.text.SimpleDateFormat("HH:mm:ss", Locale.US).format(new Date()) + "  " + s;
        if (!quietStdout) System.out.println(line);
        if (!logToFile) return;
        try {
            File f = new File(LOG);
            if (f.exists() && f.length() > MAX_LOG_BYTES) {
                byte[] all = Files.readAllBytes(f.toPath());
                int start = Math.max(0, all.length - KEEP_LOG_BYTES);
                while (start < all.length && all[start] != '\n') start++;
                if (start < all.length) start++;
                try (FileOutputStream fos = new FileOutputStream(f, false)) {
                    fos.write(all, start, all.length - start);
                }
            }
            try (FileWriter w = new FileWriter(f, true)) {
                w.write(line + "\n");
            }
        } catch (Throwable ignored) {}
    }

    // -------------------------------------------------------------------------
    // 单实例内核文件锁（kill -9 自动释放）
    // -------------------------------------------------------------------------
    static RandomAccessFile lockRaf = null;
    static FileLock lockObj = null;

    static boolean acquireLock() {
        try {
            new File(DIR).mkdirs();
            lockRaf = new RandomAccessFile(LOCK, "rw");
            lockObj = lockRaf.getChannel().tryLock();
            if (lockObj == null) {
                String other = "";
                try {
                    lockRaf.seek(0);
                    byte[] b = new byte[32];
                    int r = lockRaf.read(b);
                    if (r > 0) other = new String(b, 0, r, StandardCharsets.UTF_8).trim();
                } catch (Throwable ignored) {}
                log("已有实例在运行 (pid=" + (other.isEmpty() ? "?" : other) + ")，本进程退出");
                return false;
            }
            lockRaf.seek(0);
            lockRaf.setLength(0);
            lockRaf.write((android.os.Process.myPid() + "\n").getBytes(StandardCharsets.UTF_8));
            lockRaf.getChannel().force(true);
            return true;
        } catch (Throwable t) {
            log("lock 异常（降级无锁运行）: " + t.getClass().getSimpleName());
            return true;
        }
    }

    // -------------------------------------------------------------------------
    // 配置模型
    // -------------------------------------------------------------------------
    static boolean isValidSlotId(String id) {
        if (id == null || id.isEmpty() || id.length() > 24) return false;
        for (int i = 0; i < id.length(); i++) {
            char ch = id.charAt(i);
            boolean ok = (ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z')
                    || (ch >= '0' && ch <= '9') || ch == '_' || ch == '-';
            if (!ok) return false;
        }
        return true;
    }

    static boolean isValidSlotPreset(String p) {
        return p != null && p.startsWith("slot:") && isValidSlotId(p.substring(5));
    }

    static boolean isBuiltinPreset(String p) {
        return "k1_evo".equals(p) || "bass".equals(p) || "balanced".equals(p)
                || "punch".equals(p) || "vocal".equals(p);
    }

    static boolean isCustomPreset(String p) {
        return "custom".equals(p) || isValidSlotPreset(p);
    }

    static boolean isValidPresetValue(String p) {
        return isBuiltinPreset(p) || isCustomPreset(p);
    }

    static boolean isValidAppTarget(String t) {
        return "bypass".equals(t) || isValidPresetValue(t);
    }

    static String resolveCustomEqPath(String preset) {
        if (isValidSlotPreset(preset)) {
            return SLOTS_DIR + "/" + preset.substring(5) + ".conf";
        }
        return CONF;
    }

    static String jsonEscape(String s) {
        if (s == null || s.isEmpty()) return "";
        StringBuilder sb = new StringBuilder(s.length() + 8);
        for (int i = 0; i < s.length(); i++) {
            char ch = s.charAt(i);
            switch (ch) {
                case '\\': sb.append("\\\\"); break;
                case '"':  sb.append("\\\""); break;
                case '\b': sb.append("\\b"); break;
                case '\f': sb.append("\\f"); break;
                case '\n': sb.append("\\n"); break;
                case '\r': sb.append("\\r"); break;
                case '\t': sb.append("\\t"); break;
                default:
                    if (ch < 0x20) {
                        sb.append(String.format(Locale.US, "\\u%04x", (int) ch));
                    } else {
                        sb.append(ch);
                    }
            }
        }
        return sb.toString();
    }

    static final class AppRule {
        final String pkg;
        final String target;  // k1_evo|bass|balanced|punch|vocal|custom|slot:<id>|bypass
        final int frameMs;    // 0=跟随全局, 10|20|40
        final String label;

        AppRule(String pkg, String target, int frameMs, String label) {
            this.pkg = pkg;
            this.target = target;
            this.frameMs = frameMs;
            this.label = (label == null || label.isEmpty()) ? pkg : label;
        }
    }

    static Map<String, AppRule> loadAppRules() {
        return loadAppRulesFromFile(APP_RULES_CONF);
    }

    static Map<String, AppRule> loadAppRulesFromFile(String path) {
        Map<String, AppRule> map = new LinkedHashMap<>();
        File f = new File(path);
        if (!f.exists() || f.length() == 0) return map;
        String txt = readText(path);
        if (txt == null) return map;
        for (String raw : txt.split("\n")) {
            String line = raw.replace("\r", "").trim();
            if (line.isEmpty() || line.startsWith("#")) continue;
            String[] parts = line.split("\t", 4);
            if (parts.length < 2) continue;
            String pkg = parts[0].trim();
            String target = parts[1].trim().toLowerCase(Locale.US);
            if (pkg.isEmpty() || !isValidAppTarget(target)) continue;
            int fm = 0;
            if (parts.length >= 3 && !parts[2].trim().isEmpty()) {
                try {
                    int parsed = Integer.parseInt(parts[2].trim());
                    if (parsed == 10 || parsed == 20 || parsed == 40) fm = parsed;
                } catch (Throwable ignored) {}
            }
            String label = (parts.length >= 4) ? parts[3].trim() : "";
            map.put(pkg, new AppRule(pkg, target, fm, label));
        }
        return map;
    }

    static final class EngineConfig {
        String preset = "k1_evo";       // k1_evo | bass | balanced | punch | vocal | custom | slot:<id>
        int drive = 1;                  // 0=保守, 1=标准软推力, 2=强效软推力
        boolean mbcEnabled = true;      // 5段软拐点 MBC
        boolean volAdapt = true;        // ISO-226 音量自适应 + 高音量冲程/削波保护
        boolean asym = true;            // 上扬1012 / 下扬1115E 独立补偿 + 旋转镜像
        float hpfHz = 115f;             // 次声高通截止频率 (0=关, 60..180)
        int frameMs = 20;               // 10 | 20 | 40 ms
        int paDrive = 0;                // 0=关(原厂64/48), 1=+1.5dB, 2=+2.25dB, 3=+3.0dB
        boolean smoothCustom = true;    // custom 模式下 2 字段 conf 是否 64 段单调样条平滑
        boolean appAuto = true;         // 应用专属音效自动切换总开关
        float bassTrim = 0f;            // -6..+6 dB
        float midTrim = 0f;             // -6..+6 dB
        float trebleTrim = 0f;          // -6..+6 dB

        // 自定义 EQ：兼容旧版 freq:gain，也支持全频参数均衡 PEQ (freq:gain:Q[:PK|LS|HS|HP|LP])
        boolean customIsPeq = false;
        float[] customFreq = new float[0];
        float[] customGain = new float[0];
        float[] customQ = new float[0];
        int[] customType = new int[0];  // 0=PK, 1=LS, 2=HS, 3=HP, 4=LP
        List<float[]> customMbc = new ArrayList<>(); // [fq, thr, ratio, att, rel, knee, preG, postG]
        boolean limiterSetInEngine = false;
        boolean limiterOverride = false;
        boolean limiterEnabled = true;
        float limiterThreshold = -1f;

        boolean forceOff = false;
        boolean allDevices = false;

        EngineConfig deriveWith(String overridePreset, int overrideFrameMs) {
            EngineConfig d = new EngineConfig();
            d.preset = overridePreset;
            d.drive = this.drive;
            d.mbcEnabled = this.mbcEnabled;
            d.volAdapt = this.volAdapt;
            d.asym = this.asym;
            d.hpfHz = this.hpfHz;
            d.frameMs = (overrideFrameMs == 10 || overrideFrameMs == 20 || overrideFrameMs == 40)
                    ? overrideFrameMs : this.frameMs;
            d.paDrive = this.paDrive;
            d.smoothCustom = this.smoothCustom;
            d.appAuto = this.appAuto;
            d.bassTrim = this.bassTrim;
            d.midTrim = this.midTrim;
            d.trebleTrim = this.trebleTrim;
            d.customMbc = this.customMbc;
            d.limiterSetInEngine = this.limiterSetInEngine;
            d.limiterOverride = this.limiterOverride;
            d.limiterEnabled = this.limiterEnabled;
            d.limiterThreshold = this.limiterThreshold;
            d.forceOff = this.forceOff;
            d.allDevices = this.allDevices;
            if (isCustomPreset(overridePreset)) {
                if (overridePreset.equals(this.preset)) {
                    d.customIsPeq = this.customIsPeq;
                    d.customFreq = this.customFreq;
                    d.customGain = this.customGain;
                    d.customQ = this.customQ;
                    d.customType = this.customType;
                } else {
                    loadCustomEqFromFile(d, resolveCustomEqPath(overridePreset));
                }
            }
            return d;
        }

        String signature() {
            StringBuilder sb = new StringBuilder(192);
            sb.append(preset).append("|d=").append(drive)
              .append("|m=").append(mbcEnabled ? 1 : 0)
              .append("|v=").append(volAdapt ? 1 : 0)
              .append("|a=").append(asym ? 1 : 0)
              .append("|hp=").append(Math.round(hpfHz))
              .append("|fm=").append(frameMs)
              .append("|pa=").append(paDrive)
              .append("|sm=").append(smoothCustom ? 1 : 0)
              .append("|aa=").append(appAuto ? 1 : 0)
              .append(String.format(Locale.US, "|tr=%.1f,%.1f,%.1f", bassTrim, midTrim, trebleTrim))
              .append("|off=").append(forceOff ? 1 : 0)
              .append("|all=").append(allDevices ? 1 : 0);
            if (limiterOverride) {
                sb.append("|lim=").append(limiterEnabled ? String.format(Locale.US, "%.1f", limiterThreshold) : "OFF");
            } else {
                sb.append("|lim=AUTO");
            }
            if (isCustomPreset(preset)) {
                sb.append(customIsPeq ? "|peq=" : "|c=");
                for (int i = 0; i < customFreq.length; i++) {
                    sb.append(Math.round(customFreq[i])).append(':')
                      .append(String.format(Locale.US, "%.2f", customGain[i]));
                    if (customIsPeq) {
                        sb.append(':').append(String.format(Locale.US, "%.2f", customQ[i]))
                          .append(':').append(customType[i]);
                    }
                    sb.append(',');
                }
            }
            if (!customMbc.isEmpty()) {
                sb.append("|cmbc=");
                for (float[] m : customMbc) {
                    sb.append(Math.round(m[0])).append(':')
                      .append(String.format(Locale.US, "%.1f:%.1f:%.1f:%.1f:%.1f:%.1f;",
                              m[1], m[2], m[3], m[4], m[5], m[7]));
                }
            }
            return sb.toString();
        }
    }

    static float clamp(float v, float lo, float hi) {
        return Math.max(lo, Math.min(hi, v));
    }

    static int clampInt(int v, int lo, int hi) {
        return Math.max(lo, Math.min(hi, v));
    }

    static String readText(String path) {
        try {
            File f = new File(path);
            if (!f.exists() || !f.isFile()) return null;
            return new String(Files.readAllBytes(f.toPath()), StandardCharsets.UTF_8);
        } catch (Throwable t) {
            return null;
        }
    }

    static EngineConfig loadConfig() {
        EngineConfig c = new EngineConfig();
        c.forceOff = new File(OFF_FLAG).exists();
        c.allDevices = new File(ALL_DEVICES_FLAG).exists();

        String ec = readText(ENGINE_CONF);
        if (ec != null) {
            for (String raw : ec.split("\n")) {
                String line = raw.trim();
                if (line.isEmpty() || line.startsWith("#")) continue;
                int eq = line.indexOf('=');
                if (eq <= 0) continue;
                String k = line.substring(0, eq).trim().toLowerCase(Locale.US);
                String v = line.substring(eq + 1).trim();
                try {
                    switch (k) {
                        case "preset":
                            String lv = v.toLowerCase(Locale.US);
                            if (isValidPresetValue(lv)) {
                                c.preset = lv;
                            }
                            break;
                        case "drive":
                            c.drive = clampInt(Integer.parseInt(v), 0, 2);
                            break;
                        case "mbc":
                            c.mbcEnabled = !v.equals("0") && !v.equalsIgnoreCase("false") && !v.equalsIgnoreCase("off");
                            break;
                        case "vol_adapt":
                            c.volAdapt = !v.equals("0") && !v.equalsIgnoreCase("false") && !v.equalsIgnoreCase("off");
                            break;
                        case "asym":
                            c.asym = !v.equals("0") && !v.equalsIgnoreCase("false") && !v.equalsIgnoreCase("off");
                            break;
                        case "hpf_hz":
                            float hp = Float.parseFloat(v);
                            c.hpfHz = (hp <= 0f) ? 0f : clamp(hp, 60f, 180f);
                            break;
                        case "frame_ms":
                            int fm = Integer.parseInt(v);
                            c.frameMs = (fm <= 12) ? 10 : (fm >= 30 ? 40 : 20);
                            break;
                        case "pa_drive":
                            c.paDrive = clampInt(Integer.parseInt(v), 0, 3);
                            break;
                        case "smooth_custom":
                            c.smoothCustom = !v.equals("0") && !v.equalsIgnoreCase("false");
                            break;
                        case "app_auto":
                            c.appAuto = !v.equals("0") && !v.equalsIgnoreCase("false") && !v.equalsIgnoreCase("off");
                            break;
                        case "bass_trim":
                            c.bassTrim = clamp(Float.parseFloat(v), -6f, 6f);
                            break;
                        case "mid_trim":
                            c.midTrim = clamp(Float.parseFloat(v), -6f, 6f);
                            break;
                        case "treble_trim":
                            c.trebleTrim = clamp(Float.parseFloat(v), -6f, 6f);
                            break;
                        case "limiter":
                            c.limiterSetInEngine = true;
                            String lt = v.toLowerCase(Locale.US);
                            if (lt.equals("auto") || lt.isEmpty()) {
                                c.limiterOverride = false;
                                c.limiterEnabled = true;
                            } else if (lt.equals("-99") || lt.equals("off")) {
                                c.limiterOverride = true;
                                c.limiterEnabled = false;
                            } else {
                                c.limiterThreshold = clamp(Float.parseFloat(lt), -24f, 0f);
                                c.limiterOverride = true;
                                c.limiterEnabled = true;
                            }
                            break;
                    }
                } catch (Throwable ignored) {}
            }
        }

        // 解析自定义曲线（custom 读 conf，slot:<id> 读 slots/<id>.conf）
        loadCustomEqFromFile(c, resolveCustomEqPath(c.preset));
        // 解析自定义 mbc（可选覆盖内置 5 段 MBC）
        parseCustomMbc(c);
        // 解析旧版 limiter 独立文件（仅当 engine.conf 未显式声明 limiter 时回退）
        if (!c.limiterSetInEngine) {
            String limTxt = readText(LIM_CONF);
            if (limTxt != null) {
                String t = limTxt.trim().toLowerCase(Locale.US);
                if (!t.isEmpty() && !t.equals("auto")) {
                    if (t.equals("-99") || t.equals("off")) {
                        c.limiterOverride = true;
                        c.limiterEnabled = false;
                    } else {
                        try {
                            c.limiterThreshold = clamp(Float.parseFloat(t), -24f, 0f);
                            c.limiterOverride = true;
                            c.limiterEnabled = true;
                        } catch (Throwable ignored) {}
                    }
                }
            }
        }
        return c;
    }

    static int parseFilterType(String s) {
        if (s == null) return 0;
        String u = s.trim().toUpperCase(Locale.US);
        if (u.equals("LS") || u.equals("LSC") || u.equals("LOWSHELF")) return 1;
        if (u.equals("HS") || u.equals("HSC") || u.equals("HIGHSHELF")) return 2;
        if (u.equals("HP") || u.equals("HPF") || u.equals("HIGHPASS")) return 3;
        if (u.equals("LP") || u.equals("LPF") || u.equals("LOWPASS")) return 4;
        return 0; // PK / Bell
    }

    static void parseCustomEq(EngineConfig c) {
        loadCustomEqFromFile(c, resolveCustomEqPath(c.preset));
    }

    static void loadCustomEqFromFile(EngineConfig c, String path) {
        c.customIsPeq = false;
        c.customFreq = new float[0];
        c.customGain = new float[0];
        c.customQ = new float[0];
        c.customType = new int[0];
        String txt = readText(path);
        if (txt == null) return;
        float[] fr = new float[MAX_CUSTOM_POINTS];
        float[] gn = new float[MAX_CUSTOM_POINTS];
        float[] qv = new float[MAX_CUSTOM_POINTS];
        int[] tp = new int[MAX_CUSTOM_POINTS];
        boolean hasPeq = false;
        int n = 0;
        for (String raw : txt.split("\n")) {
            if (n >= MAX_CUSTOM_POINTS) break;
            String line = raw.trim();
            if (line.isEmpty() || line.startsWith("#")) continue;
            String[] parts = line.split(":");
            if (parts.length < 2) continue;
            try {
                float f = Float.parseFloat(parts[0].trim());
                float g = Float.parseFloat(parts[1].trim());
                float q = 1.4f;
                int t = 0;
                if (parts.length >= 3 && !parts[2].trim().isEmpty()) {
                    q = clamp(Float.parseFloat(parts[2].trim()), 0.3f, 12.0f);
                    hasPeq = true;
                }
                if (parts.length >= 4 && !parts[3].trim().isEmpty()) {
                    t = parseFilterType(parts[3]);
                    hasPeq = true;
                }
                if (f >= 15f && f <= 24000f) {
                    fr[n] = f;
                    gn[n] = clamp(g, -24f, 15f);
                    qv[n] = q;
                    tp[n] = t;
                    n++;
                }
            } catch (Throwable ignored) {}
        }
        c.customIsPeq = hasPeq;
        if (!hasPeq) {
            // 传统 freq:gain 样条点：升序排序并去重
            for (int i = 1; i < n; i++) {
                float kf = fr[i], kg = gn[i];
                int j = i - 1;
                while (j >= 0 && fr[j] > kf) { fr[j + 1] = fr[j]; gn[j + 1] = gn[j]; j--; }
                fr[j + 1] = kf; gn[j + 1] = kg;
            }
            int m = 0;
            for (int i = 0; i < n; i++) {
                if (m > 0 && Math.abs(fr[i] - fr[m - 1]) < 1f) { gn[m - 1] = gn[i]; continue; }
                fr[m] = fr[i]; gn[m] = gn[i]; qv[m] = 1.4f; tp[m] = 0; m++;
            }
            n = m;
        }
        c.customFreq = Arrays.copyOf(fr, n);
        c.customGain = Arrays.copyOf(gn, n);
        c.customQ = Arrays.copyOf(qv, n);
        c.customType = Arrays.copyOf(tp, n);
    }

    static void parseCustomMbc(EngineConfig c) {
        String txt = readText(MBC_CONF);
        if (txt == null) return;
        List<float[]> list = new ArrayList<>();
        for (String raw : txt.split("\n")) {
            if (list.size() >= 14) break;
            String ln = raw.trim();
            if (ln.isEmpty() || ln.startsWith("#")) continue;
            String[] p = ln.split(":");
            if (p.length < 3) continue;
            try {
                float fq = clamp(Float.parseFloat(p[0].trim()), 40f, 24000f);
                float th = clamp(Float.parseFloat(p[1].trim()), -60f, 0f);
                float ra = clamp(Float.parseFloat(p[2].trim()), 1f, 30f);
                float at = p.length > 3 ? clamp(Float.parseFloat(p[3].trim()), 0.5f, 200f) : 5f;
                float rl = p.length > 4 ? clamp(Float.parseFloat(p[4].trim()), 10f, 1000f) : 70f;
                float kn = p.length > 5 ? clamp(Float.parseFloat(p[5].trim()), 0f, 24f) : 8f;
                float pg = p.length > 6 ? clamp(Float.parseFloat(p[6].trim()), -12f, 12f) : 0f;
                float og = p.length > 7 ? clamp(Float.parseFloat(p[7].trim()), -12f, 12f) : 0f;
                list.add(new float[]{fq, th, ra, at, rl, kn, pg, og});
            } catch (Throwable ignored) {}
        }
        list.sort((a, b) -> Float.compare(a[0], b[0]));
        // 严格递增去重
        for (float[] row : list) {
            if (!c.customMbc.isEmpty() && Math.abs(row[0] - c.customMbc.get(c.customMbc.size() - 1)[0]) < 10f) {
                c.customMbc.set(c.customMbc.size() - 1, row);
            } else {
                c.customMbc.add(row);
            }
        }
    }

    // -------------------------------------------------------------------------
    // 数学 DSP 核心（与 Python 仿真逐项对齐）
    // -------------------------------------------------------------------------
    static final class FreqGrid {
        final float[] cutoffHz;
        final float[] centerHz;
        final float binWidthHz;
        final int bandCount;

        FreqGrid(int frameMs) {
            // 在 48kHz 与 384kHz（hifi_src_bypass）下，FFT 块长按 2 的幂等比缩放，
            // 故单 bin 宽度完全一致：10ms=93.75Hz, 20ms=46.875Hz, 40ms=23.4375Hz
            int refBlock = (frameMs <= 12) ? 512 : (frameMs >= 30 ? 2048 : 1024);
            float fs = 48000f;
            float bw = fs / refBlock;
            int half = refBlock / 2;
            int linearEnd = (refBlock == 512) ? 16 : (refBlock == 2048 ? 39 : 24);
            int logTarget = (refBlock == 512) ? 32 : (refBlock == 2048 ? 56 : 42);

            List<Integer> stops = new ArrayList<>();
            for (int b = 0; b <= linearEnd; b++) stops.add(b);
            double fStart = (linearEnd + 1) * (double) bw;
            double fEnd = fs / 2.0;
            for (int i = 0; i < logTarget; i++) {
                double frac = (double) i / Math.max(1, logTarget - 1);
                double fl = fStart * Math.pow(fEnd / fStart, frac);
                int b = (int) (0.5 + fl * refBlock / fs);
                if (b > stops.get(stops.size() - 1) && b < half) {
                    stops.add(b);
                }
            }
            if (stops.get(stops.size() - 1) < half - 1) {
                stops.add(half - 1);
            }
            int n = Math.min(stops.size(), MAX_ENGINE_BANDS);
            this.bandCount = n;
            this.binWidthHz = bw;
            this.cutoffHz = new float[n];
            this.centerHz = new float[n];
            int prev = -1;
            for (int i = 0; i < n; i++) {
                int bs = stops.get(i);
                int b0 = prev + 1;
                // 使用精确 bin 中心作为 cutoff，确保 DPFrequency int(0.5 + f*N/fs) == bs
                // 最后一段设为 24000Hz 兜底覆盖高频
                this.cutoffHz[i] = (i == n - 1) ? 24000f : (bs * bw);
                this.centerHz[i] = 0.5f * (b0 + bs) * bw;
                prev = bs;
            }
        }
    }

    static double bell(double f, double fc, double gainDb, double q) {
        double fs = Math.max(f, 1.0);
        double x = q * (fs / fc - fc / fs);
        return gainDb / (1.0 + x * x);
    }

    static double highShelf(double f, double fc, double gainDb, double slope) {
        double fs = Math.max(f, 1.0);
        double u = (Math.log(fs / fc) / Math.log(2.0)) * slope * 2.0;
        return gainDb * (0.5 * (1.0 + Math.tanh(u)));
    }

    static double lowShelf(double f, double fc, double gainDb, double slope) {
        double fs = Math.max(f, 1.0);
        double u = (Math.log(fc / fs) / Math.log(2.0)) * slope * 2.0;
        return gainDb * (0.5 * (1.0 + Math.tanh(u)));
    }

    static double hpfDb(double f, double fc) {
        if (fc <= 1.0) return 0.0;
        if (f < 1.0) return -24.0;
        double r = fc / f;
        double r8 = r * r; r8 *= r8; r8 *= r8; // 4阶 Butterworth: (fc/f)^8
        double mag = 1.0 / Math.sqrt(1.0 + r8);
        return Math.max(-24.0, 20.0 * Math.log10(mag + 1e-12));
    }

    /**
     * 单调三次 Hermite 样条（PCHIP，Fritsch-Carlson）在 log2(f) 空间平滑插值
     * 保证精确穿过用户设定点且绝不产生过冲振铃。
     */
    static float[] buildPchipLogCurve(float[] ptFreq, float[] ptGain, float[] evalFreq) {
        int n = ptFreq.length;
        float[] out = new float[evalFreq.length];
        if (n == 0) return out;
        if (n == 1) {
            Arrays.fill(out, ptGain[0]);
            return out;
        }
        double[] x = new double[n];
        double[] y = new double[n];
        for (int i = 0; i < n; i++) {
            x[i] = Math.log(Math.max(ptFreq[i], 20.0)) / Math.log(2.0);
            y[i] = ptGain[i];
        }
        double[] h = new double[n - 1];
        double[] d = new double[n - 1];
        for (int i = 0; i < n - 1; i++) {
            h[i] = Math.max(1e-6, x[i + 1] - x[i]);
            d[i] = (y[i + 1] - y[i]) / h[i];
        }
        double[] m = new double[n];
        m[0] = d[0];
        m[n - 1] = d[n - 2];
        for (int i = 1; i < n - 1; i++) {
            if (d[i - 1] * d[i] <= 0.0) {
                m[i] = 0.0;
            } else {
                double w1 = 2.0 * h[i] + h[i - 1];
                double w2 = h[i] + 2.0 * h[i - 1];
                m[i] = (w1 + w2) / (w1 / d[i - 1] + w2 / d[i]);
            }
        }
        for (int k = 0; k < evalFreq.length; k++) {
            double xq = Math.log(Math.max(evalFreq[k], 20.0)) / Math.log(2.0);
            if (xq <= x[0]) {
                out[k] = (float) y[0];
            } else if (xq >= x[n - 1]) {
                out[k] = (float) y[n - 1];
            } else {
                int i = 0;
                while (i < n - 2 && xq > x[i + 1]) i++;
                double t = (xq - x[i]) / h[i];
                double t2 = t * t, t3 = t2 * t;
                double h00 = 2 * t3 - 3 * t2 + 1;
                double h10 = t3 - 2 * t2 + t;
                double h01 = -2 * t3 + 3 * t2;
                double h11 = t3 - t2;
                double val = h00 * y[i] + h10 * h[i] * m[i] + h01 * y[i + 1] + h11 * h[i] * m[i + 1];
                out[k] = (float) clamp((float) val, -24f, 15f);
            }
        }
        return out;
    }

    /** 一次完整的声学计算快照（供写入 DynamicsProcessing 与生成 status.json） */
    static final class ComputedDsp {
        int frameMs;
        int bandCount;
        float binWidthHz;
        boolean rawStaircase;
        float[] cutoffs;
        float[] centers;
        float[] preCh0;
        float[] preCh1;
        float[] postCh0;
        float[] postCh1;
        float inputGainDb;
        float effectiveHpfHz;
        boolean mbcEnabled;
        List<float[]> mbcBands; // [cut, thr, ratio, att, rel, knee, preG, postG]
        boolean limEnabled;
        float limThresholdDb;
        float limRatio;
        float limAttackMs;
        float limReleaseMs;
        boolean swapped; // true = 180/270度 HAL 镜像声道

        String archKey() {
            return frameMs + ":" + bandCount + ":" + (mbcEnabled ? mbcBands.size() : 0)
                    + ":" + (rawStaircase ? 1 : 0) + ":" + (limEnabled ? 1 : 0);
        }
    }

    static double preEqPhysicalDb(double f, int speakerMode, double hpfFc) {
        return preEqPhysicalDb(f, speakerMode, hpfFc, "k1_evo");
    }

    static double preEqPhysicalDb(double f, int speakerMode, double hpfFc, String preset) {
        // speakerMode: 0=sym, 1=top(1012, f0=758Hz), 2=bottom(1115E, f0=714Hz)
        double fc = (hpfFc > 1.0 && speakerMode == 1) ? (hpfFc + 10.0) : hpfFc;
        double g = hpfDb(f, fc);
        if ("k1_evo".equals(preset)) {
            // K1 进化版保持原版签名陷波不变
            if (speakerMode == 1) {
                g += bell(f, 760.0, -5.8, 2.2) + bell(f, 560.0, -3.2, 1.6) + bell(f, 3600.0, -0.4, 1.4);
            } else if (speakerMode == 2) {
                g += bell(f, 715.0, -5.5, 2.2) + bell(f, 540.0, -3.5, 1.6);
            } else {
                g += bell(f, 735.0, -5.6, 2.1) + bell(f, 550.0, -3.4, 1.6);
            }
            return g;
        }
        // 其余 4 套预设配合串联前置的官方 OplusAudioX（已切上扬 766Hz/-4.8dB、下扬 707Hz/-5.1dB）
        // 改为残余物理校准比例，避免 714/758Hz 叠加出现 -12dB 过度深坑导致中频空心
        double sf = 1.0, sm = 1.0;
        if ("balanced".equals(preset)) { sf = 0.38; sm = 0.52; }
        else if ("vocal".equals(preset)) { sf = 0.42; sm = 0.65; }
        else if ("bass".equals(preset)) { sf = 0.56; sm = 0.72; }
        else if ("punch".equals(preset)) { sf = 0.62; sm = 0.68; }
        if (speakerMode == 1) {
            g += bell(f, 760.0, -5.8 * sf, 2.2) + bell(f, 560.0, -3.2 * sm, 1.6);
        } else if (speakerMode == 2) {
            g += bell(f, 715.0, -5.5 * sf, 2.2) + bell(f, 540.0, -3.5 * sm, 1.6);
        } else {
            g += bell(f, 735.0, -5.6 * sf, 2.1) + bell(f, 550.0, -3.4 * sm, 1.6);
        }
        return g;
    }

    static double lpfDb(double f, double fc) {
        if (fc <= 1.0) return 0.0;
        double r = Math.max(f, 1.0) / fc;
        double r4 = r * r; r4 *= r4; // 2阶 Butterworth
        double mag = 1.0 / Math.sqrt(1.0 + r4);
        return Math.max(-24.0, 20.0 * Math.log10(mag + 1e-12));
    }

    static double hpf2Db(double f, double fc) {
        if (fc <= 1.0) return 0.0;
        if (f < 1.0) return -24.0;
        double r = fc / f;
        double r4 = r * r; r4 *= r4; // 2阶 Butterworth
        double mag = 1.0 / Math.sqrt(1.0 + r4);
        return Math.max(-24.0, 20.0 * Math.log10(mag + 1e-12));
    }

    /** 精确求值全频参数均衡 PEQ（所有 PK/LS/HS/HP/LP 滤波器叠加） */
    static float[] evalPeqCurve(float[] freq, float[] gain, float[] q, int[] type, float[] evalFreq) {
        float[] out = new float[evalFreq.length];
        for (int k = 0; k < evalFreq.length; k++) {
            double f = evalFreq[k];
            double sum = 0.0;
            for (int i = 0; i < freq.length; i++) {
                double fc = freq[i];
                double g = gain[i];
                double qi = q[i];
                int t = type[i];
                if (t == 0) {
                    if (Math.abs(g) > 1e-4) sum += bell(f, fc, g, qi);
                } else if (t == 1) {
                    if (Math.abs(g) > 1e-4) sum += lowShelf(f, fc, g, Math.max(0.4, qi));
                } else if (t == 2) {
                    if (Math.abs(g) > 1e-4) sum += highShelf(f, fc, g, Math.max(0.4, qi));
                } else if (t == 3) {
                    sum += hpf2Db(f, fc);
                } else if (t == 4) {
                    sum += lpfDb(f, fc);
                }
            }
            out[k] = clamp((float) sum, -24f, 15f);
        }
        return out;
    }

    static double postEqPresetDb(double f, String preset) {
        switch (preset) {
            case "bass":
                // 澎湃低音（协同 OplusAudioX）：152Hz+255Hz 双峰弹性下潜 + 温和过渡原厂 337Hz 洼地 + 避免 5.4kHz 双重深切 + 8.8kHz 补空气感
                return bell(f, 152.0, 6.6, 1.20)
                        + bell(f, 255.0, 3.4, 1.35)
                        + bell(f, 2050.0, 2.0, 1.25)
                        + bell(f, 3300.0, 1.4, 1.55)
                        + bell(f, 5450.0, -0.8, 2.2)
                        + bell(f, 8800.0, 3.0, 1.40)
                        + highShelf(f, 12200.0, 1.2, 1.2);
            case "balanced":
                // 均衡自然（协同 OplusAudioX）：消除 714/758Hz 双挖空心，补回原厂 8.9kHz 衰减，155Hz–12kHz 平顺耐听
                return bell(f, 182.0, 3.4, 1.25)
                        + bell(f, 285.0, 1.0, 1.40)
                        + bell(f, 1950.0, 1.6, 1.15)
                        + bell(f, 3200.0, 1.1, 1.45)
                        + bell(f, 5500.0, -0.6, 2.2)
                        + bell(f, 8900.0, 3.2, 1.35)
                        + highShelf(f, 12200.0, 1.4, 1.2);
            case "punch":
                // 高能饱满（协同 OplusAudioX）：紧实鼓点 + 饱满中低频鼓腔 + 鲜活人声与 8.6kHz 通透亮度
                return bell(f, 172.0, 6.2, 1.22)
                        + bell(f, 290.0, 2.2, 1.40)
                        + bell(f, 2250.0, 3.2, 1.20)
                        + bell(f, 3500.0, 1.5, 1.55)
                        + bell(f, 5450.0, -1.0, 2.2)
                        + bell(f, 8600.0, 4.2, 1.40)
                        + highShelf(f, 12200.0, 1.8, 1.2);
            case "vocal":
                // 清澈人声（协同 OplusAudioX）：去 500Hz 胸腔浑浊同时保留人声厚度，不再过度双切 5.4k/9k 导致闷暗
                return bell(f, 195.0, 1.2, 1.35)
                        + bell(f, 275.0, 1.4, 1.40)
                        + bell(f, 1750.0, 2.6, 1.25)
                        + bell(f, 2950.0, 3.0, 1.55)
                        + bell(f, 5600.0, -1.1, 2.2)
                        + bell(f, 8900.0, 1.0, 1.40)
                        + highShelf(f, 11800.0, -1.4, 1.2);
            case "k1_evo":
            default:
                return bell(f, 188.0, 5.8, 1.35)
                        + bell(f, 340.0, 0.8, 1.8)
                        + bell(f, 1950.0, 3.2, 1.45)
                        + bell(f, 3300.0, 3.8, 1.9)
                        + bell(f, 4500.0, 1.0, 2.8)
                        + bell(f, 5350.0, -3.4, 2.4)
                        + bell(f, 8000.0, 5.4, 1.65)
                        + highShelf(f, 13000.0, 2.0, 1.3);
        }
    }

    static ComputedDsp computeDsp(EngineConfig cfg, int volIdx, int maxVol, int rotation) {
        ComputedDsp out = new ComputedDsp();
        out.frameMs = cfg.frameMs;
        // 旋转 180(2) 或 270(3) 度时，OnePlus 13 HAL 会执行声道对调（resourcemanager.xml: cmds=0x02）
        out.swapped = (rotation == 2 || rotation == 3);

        // 归一化音量到 0..160 标尺
        float v160 = (maxVol > 0) ? (volIdx * 160f / maxVol) : 110f;
        v160 = clamp(v160, 0f, 160f);

        // ---- 1. 软推力与音量自适应参数 ----
        float driveIn = (cfg.drive == 0) ? 0.0f : (cfg.drive == 1 ? 1.5f : 2.8f);
        float driveMk = (cfg.drive == 0) ? -1.0f : (cfg.drive == 1 ? 0.0f : 1.2f);
        if ("punch".equals(cfg.preset)) {
            driveIn += 0.6f;
            driveMk += 0.6f;
        }
        float baseHpf = cfg.hpfHz;
        if ("vocal".equals(cfg.preset) && baseHpf > 0f && baseHpf < 135f) {
            baseHpf = 135f;
        } else if ("bass".equals(cfg.preset) && baseHpf > 95f) {
            baseHpf = Math.max(95f, baseHpf - 20f); // 澎湃低音模式放宽下潜至 95Hz，仍过滤无效直流
        }

        float effHpf = baseHpf;
        float effInGain = driveIn;
        float effLimThr = -3.0f;
        float lowFactor = 0f;
        float hiFactor = 0f;

        if (cfg.volAdapt) {
            if (v160 < 95f) {
                lowFactor = clamp((95f - v160) / 65f, 0f, 1f);
                effInGain += 2.2f * lowFactor;
                effLimThr = -2.5f;
            } else if (v160 > 125f) {
                hiFactor = clamp((v160 - 125f) / 35f, 0f, 1f);
                if (effHpf > 0f) effHpf += ("bass".equals(cfg.preset) ? 38f : 28f) * hiFactor;
                effInGain -= ("bass".equals(cfg.preset) ? 1.4f : 1.2f) * hiFactor;
                effLimThr = -3.0f - ("bass".equals(cfg.preset) ? 6.2f : 6.0f) * hiFactor;
            }
        }
        out.inputGainDb = effInGain;
        out.effectiveHpfHz = effHpf;

        // ---- 2. Limiter 参数 ----
        if (cfg.limiterOverride) {
            out.limEnabled = cfg.limiterEnabled;
            out.limThresholdDb = cfg.limiterThreshold;
        } else {
            out.limEnabled = true;
            out.limThresholdDb = effLimThr;
        }
        out.limRatio = 16.0f;
        out.limAttackMs = 1.5f;
        out.limReleaseMs = 50.0f;

        // ---- 3. MBC 多段软拐点压缩 ----
        out.mbcBands = new ArrayList<>();
        if (cfg.mbcEnabled) {
            if (!cfg.customMbc.isEmpty()) {
                out.mbcBands.addAll(cfg.customMbc);
            } else if ("bass".equals(cfg.preset)) {
                // 澎湃低音专用 5 段 MBC：低频 8ms 放过鼓头瞬态 + +2.8dB 弹性补偿
                out.mbcBands.add(new float[]{280f,   -16.5f, 2.3f, 8.0f, 70.0f,  8.0f, 0f, 2.8f + driveMk * 0.8f});
                out.mbcBands.add(new float[]{900f,   -22.0f, 2.5f, 8.0f, 80.0f,  8.0f, 0f, 0.0f + driveMk * 0.2f});
                out.mbcBands.add(new float[]{3600f,  -16.5f, 2.0f, 6.0f, 75.0f, 10.0f, 0f, 1.8f + driveMk * 0.8f});
                out.mbcBands.add(new float[]{6800f,  -19.0f, 2.8f, 2.5f, 45.0f,  6.0f, 0f, 0.8f + driveMk * 0.4f});
                out.mbcBands.add(new float[]{24000f, -21.0f, 2.0f, 4.0f, 60.0f,  8.0f, 0f, 1.0f + driveMk * 0.5f});
            } else {
                // 经真机 DPFrequency 数学仿真标定的 5 段软拐点 MBC
                out.mbcBands.add(new float[]{280f,   -17.0f, 2.2f, 6.0f, 65.0f,  8.0f, 0f, 1.8f + driveMk * 0.7f});
                out.mbcBands.add(new float[]{900f,   -22.0f, 2.5f, 8.0f, 80.0f,  8.0f, 0f, 0.0f + driveMk * 0.2f});
                out.mbcBands.add(new float[]{3600f,  -16.5f, 2.0f, 6.0f, 75.0f, 10.0f, 0f, 2.2f + driveMk * 1.0f});
                out.mbcBands.add(new float[]{6800f,  -19.0f, 2.8f, 2.5f, 45.0f,  6.0f, 0f, 1.0f + driveMk * 0.5f});
                out.mbcBands.add(new float[]{24000f, -21.0f, 2.0f, 4.0f, 60.0f,  8.0f, 0f, 1.5f + driveMk * 0.6f});
            }
            out.mbcEnabled = !out.mbcBands.isEmpty();
        } else {
            out.mbcEnabled = false;
        }

        // ---- 4. PreEq & PostEq ----
        boolean rawCustom = isCustomPreset(cfg.preset) && !cfg.customIsPeq && !cfg.smoothCustom && cfg.customFreq.length > 0;
        if (rawCustom) {
            // 原版硬台阶直通模式（便于与 v1.2 A/B 盲听对比）
            out.rawStaircase = true;
            int n = cfg.customFreq.length;
            out.bandCount = n;
            out.binWidthHz = 48000f / ((cfg.frameMs <= 12) ? 512f : (cfg.frameMs >= 30 ? 2048f : 1024f));
            out.cutoffs = Arrays.copyOf(cfg.customFreq, n);
            out.centers = Arrays.copyOf(cfg.customFreq, n);
            out.preCh0 = new float[n];
            out.preCh1 = new float[n];
            out.postCh0 = Arrays.copyOf(cfg.customGain, n);
            out.postCh1 = Arrays.copyOf(cfg.customGain, n);
            return out;
        }

        out.rawStaircase = false;
        FreqGrid grid = new FreqGrid(cfg.frameMs);
        int n = grid.bandCount;
        out.bandCount = n;
        out.binWidthHz = grid.binWidthHz;
        out.cutoffs = grid.cutoffHz;
        out.centers = grid.centerHz;
        out.preCh0 = new float[n];
        out.preCh1 = new float[n];
        out.postCh0 = new float[n];
        out.postCh1 = new float[n];

        float[] customInterp = null;
        if (isCustomPreset(cfg.preset) && cfg.customFreq.length > 0) {
            if (cfg.customIsPeq) {
                customInterp = evalPeqCurve(cfg.customFreq, cfg.customGain, cfg.customQ, cfg.customType, grid.centerHz);
            } else {
                customInterp = buildPchipLogCurve(cfg.customFreq, cfg.customGain, grid.centerHz);
            }
        }

        // 决定 Ch0 与 Ch1 对应的物理喇叭（0=对称, 1=上扬1012, 2=下扬1115E）
        int modeCh0 = !cfg.asym ? 0 : (out.swapped ? 2 : 1);
        int modeCh1 = !cfg.asym ? 0 : (out.swapped ? 1 : 2);

        for (int i = 0; i < n; i++) {
            double f = grid.centerHz[i];

            // PreEq：物理喇叭校正（在 custom 模式下仅做次声高通 + 轻微非对称微差，避免重复叠加用户自己的 650Hz 凹口）
            if (customInterp != null) {
                double hp0 = hpfDb(f, (effHpf > 1.0 && modeCh0 == 1) ? effHpf + 10.0 : effHpf);
                double hp1 = hpfDb(f, (effHpf > 1.0 && modeCh1 == 1) ? effHpf + 10.0 : effHpf);
                out.preCh0[i] = (float) clamp((float) hp0, -24f, 12f);
                out.preCh1[i] = (float) clamp((float) hp1, -24f, 12f);
            } else {
                out.preCh0[i] = (float) clamp((float) preEqPhysicalDb(f, modeCh0, effHpf, cfg.preset), -24f, 12f);
                out.preCh1[i] = (float) clamp((float) preEqPhysicalDb(f, modeCh1, effHpf, cfg.preset), -24f, 12f);
            }

            // PostEq：音乐调音 + ISO-226 音量自适应 + 三频快调
            double post = (customInterp != null) ? customInterp[i] : postEqPresetDb(f, cfg.preset);
            if (lowFactor > 0f) {
                post += lowFactor * (bell(f, "bass".equals(cfg.preset) ? 165.0 : 185.0,
                        "bass".equals(cfg.preset) ? 2.2 : 2.5, 1.1) + bell(f, 8200.0, 1.4, 1.2));
            } else if (hiFactor > 0f) {
                post -= hiFactor * (bell(f, "bass".equals(cfg.preset) ? 155.0 : 175.0,
                        "bass".equals(cfg.preset) ? 2.8 : 2.2, 1.1) + bell(f, 8000.0, 0.8, 1.4));
            }
            if (Math.abs(cfg.bassTrim) > 0.01f) {
                post += bell(f, 190.0, cfg.bassTrim, 1.05);
            }
            if (Math.abs(cfg.midTrim) > 0.01f) {
                post += bell(f, 2200.0, cfg.midTrim, 0.85);
            }
            if (Math.abs(cfg.trebleTrim) > 0.01f) {
                post += highShelf(f, 6500.0, cfg.trebleTrim, 1.0);
            }
            float pf = (float) clamp((float) post, -18f, 14f);
            out.postCh0[i] = pf;
            out.postCh1[i] = pf;
        }
        return out;
    }

    // -------------------------------------------------------------------------
    // DynamicsProcessing 构建与零爆音热更新
    // -------------------------------------------------------------------------
    static DynamicsProcessing buildEffect(ComputedDsp d) {
        int bands = Math.max(1, Math.min(MAX_ENGINE_BANDS, d.bandCount));
        int mbcN = d.mbcEnabled ? d.mbcBands.size() : 0;

        DynamicsProcessing.Config.Builder bb = new DynamicsProcessing.Config.Builder(
                DynamicsProcessing.VARIANT_FAVOR_FREQUENCY_RESOLUTION,
                CHANNELS,
                true, bands,
                mbcN > 0, mbcN,
                true, bands,
                d.limEnabled);
        bb.setPreferredFrameDuration((float) d.frameMs);

        for (int c = 0; c < CHANNELS; c++) {
            DynamicsProcessing.Channel ch = new DynamicsProcessing.Channel(
                    d.inputGainDb, true, bands, mbcN > 0, mbcN, true, bands, d.limEnabled);

            float[] pre = (c == 0) ? d.preCh0 : d.preCh1;
            float[] post = (c == 0) ? d.postCh0 : d.postCh1;
            ch.getPreEq().setEnabled(true);
            ch.getPostEq().setEnabled(true);
            for (int i = 0; i < bands; i++) {
                ch.getPreEq().setBand(i, new DynamicsProcessing.EqBand(true, d.cutoffs[i], pre[i]));
                ch.getPostEq().setBand(i, new DynamicsProcessing.EqBand(true, d.cutoffs[i], post[i]));
            }
            if (mbcN > 0) {
                ch.getMbc().setEnabled(true);
                for (int i = 0; i < mbcN; i++) {
                    float[] m = d.mbcBands.get(i);
                    ch.getMbc().setBand(i, new DynamicsProcessing.MbcBand(
                            true, m[0], m[3], m[4], m[2], m[1],
                            m[5], -70f, 1f, m[6], m[7]));
                }
            }
            if (d.limEnabled) {
                ch.getLimiter().setEnabled(true);
                ch.getLimiter().setLinkGroup(0); // 立体声联动，防声像偏移
                ch.getLimiter().setAttackTime(d.limAttackMs);
                ch.getLimiter().setReleaseTime(d.limReleaseMs);
                ch.getLimiter().setRatio(d.limRatio);
                ch.getLimiter().setThreshold(d.limThresholdDb);
                ch.getLimiter().setPostGain(0f);
            }
            bb.setChannelTo(c, ch);
        }
        return new DynamicsProcessing(0, SESSION, bb.build());
    }

    /** 同结构下原地热更新变化参数（差分发送，无需 release/new，完全无爆音中断） */
    static void updateEffectInPlace(DynamicsProcessing dp, ComputedDsp prev, ComputedDsp d) {
        int bands = d.bandCount;
        int mbcN = d.mbcEnabled ? d.mbcBands.size() : 0;
        for (int c = 0; c < CHANNELS; c++) {
            if (prev == null || Math.abs(prev.inputGainDb - d.inputGainDb) > 0.01f) {
                dp.setInputGainbyChannel(c, d.inputGainDb);
            }
            float[] pre = (c == 0) ? d.preCh0 : d.preCh1;
            float[] post = (c == 0) ? d.postCh0 : d.postCh1;
            float[] pPre = (prev == null) ? null : ((c == 0) ? prev.preCh0 : prev.preCh1);
            float[] pPost = (prev == null) ? null : ((c == 0) ? prev.postCh0 : prev.postCh1);
            for (int i = 0; i < bands; i++) {
                if (pPre == null || Math.abs(pPre[i] - pre[i]) > 0.02f || Math.abs(prev.cutoffs[i] - d.cutoffs[i]) > 0.5f) {
                    dp.setPreEqBandByChannelIndex(c, i, new DynamicsProcessing.EqBand(true, d.cutoffs[i], pre[i]));
                }
                if (pPost == null || Math.abs(pPost[i] - post[i]) > 0.02f || Math.abs(prev.cutoffs[i] - d.cutoffs[i]) > 0.5f) {
                    dp.setPostEqBandByChannelIndex(c, i, new DynamicsProcessing.EqBand(true, d.cutoffs[i], post[i]));
                }
            }
            for (int i = 0; i < mbcN; i++) {
                float[] m = d.mbcBands.get(i);
                float[] pm = (prev != null && prev.mbcBands != null && i < prev.mbcBands.size()) ? prev.mbcBands.get(i) : null;
                boolean mbcDiff = (pm == null);
                if (!mbcDiff) {
                    for (int k = 0; k < m.length; k++) {
                        if (Math.abs(pm[k] - m[k]) > 0.02f) { mbcDiff = true; break; }
                    }
                }
                if (mbcDiff) {
                    dp.setMbcBandByChannelIndex(c, i, new DynamicsProcessing.MbcBand(
                            true, m[0], m[3], m[4], m[2], m[1],
                            m[5], -70f, 1f, m[6], m[7]));
                }
            }
            if (d.limEnabled && (prev == null || Math.abs(prev.limThresholdDb - d.limThresholdDb) > 0.02f
                    || Math.abs(prev.limRatio - d.limRatio) > 0.05f)) {
                dp.setLimiterByChannelIndex(c, new DynamicsProcessing.Limiter(
                        true, true, 0, d.limAttackMs, d.limReleaseMs,
                        d.limRatio, d.limThresholdDb, 0f));
            }
        }
    }

    // -------------------------------------------------------------------------
    // 系统探测（路由 + 媒体音量 + 屏幕旋转 + 活跃播放应用），反射句柄全部缓存
    // -------------------------------------------------------------------------
    static final class DeviceProbe {
        android.content.Context sysContext;
        PackageManager pm;
        Object audioManager;
        Object mediaAttrs;
        Method mGetDevicesForAttr;
        Method mGetStreamVolume;
        Method mGetStreamMaxVolume;
        Method mGetActivePlaybackConfigs;
        Method mDevGetType;
        Method mApcGetClientUid;
        Method mApcGetPlayerState;
        Method mApcGetAudioAttributes;
        Method mAaGetUsage;
        boolean apcMethodsChecked = false;

        final Map<Integer, String[]> uidPkgCache = new HashMap<>();
        long lastUidCacheClearMs = 0;

        Object displayObj;
        Method mGetRotation;
        boolean inited = false;

        void init() {
            if (inited) return;
            inited = true;
            try { android.os.Looper.prepare(); } catch (Throwable ignored) {}
            try {
                Class<?> atCls = Class.forName("android.app.ActivityThread");
                Object at = atCls.getMethod("systemMain").invoke(null);
                android.content.Context ctx =
                        (android.content.Context) atCls.getMethod("getSystemContext").invoke(at);
                sysContext = ctx;
                try { pm = ctx.getPackageManager(); } catch (Throwable ignored) {}

                audioManager = ctx.getSystemService(android.content.Context.AUDIO_SERVICE);
                if (audioManager != null) {
                    Class<?> aaCls = Class.forName("android.media.AudioAttributes");
                    mGetDevicesForAttr = audioManager.getClass().getMethod("getDevicesForAttributes", aaCls);
                    mGetStreamVolume = audioManager.getClass().getMethod("getStreamVolume", int.class);
                    mGetStreamMaxVolume = audioManager.getClass().getMethod("getStreamMaxVolume", int.class);
                    try {
                        mGetActivePlaybackConfigs = audioManager.getClass().getMethod("getActivePlaybackConfigurations");
                    } catch (Throwable ignored) {}

                    Object b = Class.forName("android.media.AudioAttributes$Builder").getConstructor().newInstance();
                    b = b.getClass().getMethod("setUsage", int.class).invoke(b, 1);       // USAGE_MEDIA
                    b = b.getClass().getMethod("setContentType", int.class).invoke(b, 2); // CONTENT_TYPE_MUSIC
                    mediaAttrs = b.getClass().getMethod("build").invoke(b);
                }

                // 屏幕旋转探测（用于 180°/270° 声道自动镜像补偿）
                try {
                    Object dm = ctx.getSystemService(android.content.Context.DISPLAY_SERVICE);
                    if (dm != null) {
                        displayObj = dm.getClass().getMethod("getDisplay", int.class).invoke(dm, 0);
                        if (displayObj != null) {
                            mGetRotation = displayObj.getClass().getMethod("getRotation");
                        }
                    }
                } catch (Throwable ignored) {}

                log("probe ready (AudioManager=" + (audioManager != null)
                        + ", Display=" + (displayObj != null)
                        + ", AppMatch=" + (mGetActivePlaybackConfigs != null && pm != null) + ")");
            } catch (Throwable t) {
                Throwable c = t;
                while (c.getCause() != null) c = c.getCause();
                log("probe init 失败: " + c.getClass().getSimpleName() + ": " + c.getMessage());
            }
        }

        String[] packagesForUid(int uid) {
            if (pm == null || uid <= 0) return null;
            long now = System.currentTimeMillis();
            if (now - lastUidCacheClearMs > 60000L || uidPkgCache.size() > 256) {
                uidPkgCache.clear();
                lastUidCacheClearMs = now;
            }
            if (uidPkgCache.containsKey(uid)) {
                return uidPkgCache.get(uid);
            }
            try {
                String[] pkgs = pm.getPackagesForUid(uid);
                uidPkgCache.put(uid, pkgs);
                return pkgs;
            } catch (Throwable t) {
                return null;
            }
        }

        /** 检测当前正在发声（PLAYER_STATE_STARTED=2）且命中用户规则的应用；无规则时零开销直接跳过 */
        AppRule findActiveMatchedRule(Map<String, AppRule> rules) {
            if (rules == null || rules.isEmpty()) return null;
            if (!inited) init();
            if (audioManager == null || mGetActivePlaybackConfigs == null || pm == null) return null;
            try {
                List<?> configs = (List<?>) mGetActivePlaybackConfigs.invoke(audioManager);
                if (configs == null || configs.isEmpty()) return null;
                AppRule fallback = null;
                for (Object apc : configs) {
                    if (apc == null) continue;
                    if (!apcMethodsChecked) {
                        apcMethodsChecked = true;
                        Class<?> cls = apc.getClass();
                        try { mApcGetClientUid = cls.getMethod("getClientUid"); } catch (Throwable ignored) {}
                        try { mApcGetPlayerState = cls.getMethod("getPlayerState"); } catch (Throwable ignored) {}
                        try { mApcGetAudioAttributes = cls.getMethod("getAudioAttributes"); } catch (Throwable ignored) {}
                    }
                    if (mApcGetClientUid == null || mApcGetPlayerState == null) return null;
                    int state = ((Integer) mApcGetPlayerState.invoke(apc)).intValue();
                    if (state != 2) continue; // 仅匹配 PLAYER_STATE_STARTED (2)

                    int usage = 1;
                    if (mApcGetAudioAttributes != null) {
                        Object aa = mApcGetAudioAttributes.invoke(apc);
                        if (aa != null) {
                            if (mAaGetUsage == null) {
                                try { mAaGetUsage = aa.getClass().getMethod("getUsage"); } catch (Throwable ignored) {}
                            }
                            if (mAaGetUsage != null) {
                                usage = ((Integer) mAaGetUsage.invoke(aa)).intValue();
                            }
                        }
                    }
                    // 忽略短促按键音(13)、辅助提示(11)、通知提示音(5/7/8/9/10)，避免打断正在播放的音乐音效
                    if (usage == 13 || usage == 11 || usage == 5
                            || (usage >= 7 && usage <= 10)) {
                        continue;
                    }

                    int uid = ((Integer) mApcGetClientUid.invoke(apc)).intValue();
                    String[] pkgs = packagesForUid(uid);
                    if (pkgs == null) continue;
                    for (String pkg : pkgs) {
                        AppRule r = rules.get(pkg);
                        if (r != null) {
                            if (usage == 1 || usage == 14) { // USAGE_MEDIA / USAGE_GAME 最高优先级
                                return r;
                            }
                            if (fallback == null) fallback = r;
                        }
                    }
                }
                return fallback;
            } catch (Throwable t) {
                return null;
            }
        }

        int routeType() {
            if (!inited) init();
            if (audioManager == null || mGetDevicesForAttr == null || mediaAttrs == null) return -1;
            try {
                List<?> devs = (List<?>) mGetDevicesForAttr.invoke(audioManager, mediaAttrs);
                if (devs == null || devs.isEmpty()) return -1;
                Object d0 = devs.get(0);
                if (mDevGetType == null) mDevGetType = d0.getClass().getMethod("getType");
                return ((Integer) mDevGetType.invoke(d0)).intValue();
            } catch (Throwable t) {
                return -1;
            }
        }

        int musicVolume() {
            if (!inited) init();
            if (audioManager == null || mGetStreamVolume == null) return 110;
            try {
                return ((Integer) mGetStreamVolume.invoke(audioManager, 3)).intValue(); // STREAM_MUSIC=3
            } catch (Throwable t) {
                return 110;
            }
        }

        int musicMaxVolume() {
            if (!inited) init();
            if (audioManager == null || mGetStreamMaxVolume == null) return 160;
            try {
                int m = ((Integer) mGetStreamMaxVolume.invoke(audioManager, 3)).intValue();
                return m > 0 ? m : 160;
            } catch (Throwable t) {
                return 160;
            }
        }

        int rotation() {
            if (!inited) init();
            if (displayObj == null || mGetRotation == null) return 0;
            try {
                return ((Integer) mGetRotation.invoke(displayObj)).intValue();
            } catch (Throwable t) {
                return 0;
            }
        }
    }

    static String routeName(int t) {
        switch (t) {
            case -1: return "unknown";
            case 0:  return "none";
            case 1:  return "earpiece";
            case 2:  return "speaker";
            case 3:  return "wired_headset";
            case 4:  return "wired_headphones";
            case 7:  return "bt_sco";
            case 8:  return "bt_a2dp";
            case 9:  return "hdmi";
            case 11: return "usb_device";
            case 12: return "usb_accessory";
            case 22: return "usb_headset";
            case 23: return "hearing_aid";
            case 24: return "speaker_safe";
            case 26: return "ble_headset";
            case 27: return "ble_speaker";
            default: return "type" + t;
        }
    }

    // -------------------------------------------------------------------------
    // AW88461 (aw_pid_2308) 硬件 PA 推力与安全看门狗（默认完全关闭，零写入）
    // -------------------------------------------------------------------------
    static final class PaController {
        static final int STOCK_TOP_ATT = 64;   // 0xc040 (-6.00 dB)
        static final int STOCK_BOT_ATT = 48;   // 0xc030 (-4.50 dB)
        static final int LOW_BATT_FALLBACK_MV = 3720; // 与原厂 pa_vdd_gain_mapping 第一档一致
        static final int LOW_BATT_RECOVER_MV  = 3760;

        // 4 档：严格保持原厂 16 档左右差值，下扬永不低于安全红线 16
        static final int[] TOP_TIERS = {64, 48, 40, 32};
        static final int[] BOT_TIERS = {48, 32, 24, 16};
        static final float[] BOOST_DB = {0.0f, 1.50f, 2.25f, 3.00f};

        String topRwPath = "/sys/devices/platform/soc/9c0000.qcom,qupv3_i2c_geni_se/990000.i2c/i2c-4/4-0034/rw";
        String botRwPath = "/sys/devices/platform/soc/9c0000.qcom,qupv3_i2c_geni_se/990000.i2c/i2c-4/4-0035/rw";
        boolean pathsChecked = false;
        boolean hwAvailable = false;

        int topReg = -1, botReg = -1;
        int topAtt = STOCK_TOP_ATT, botAtt = STOCK_BOT_ATT;
        int errL = 0, errR = 0, vbatL = 0, vbatR = 0;
        int baseVbatL = -1, baseVbatR = -1;
        int battMv = 4000;
        boolean lowBattGuard = false;
        boolean watchdogTripped = false;
        boolean everWritten = false;
        int appliedTier = 0;
        String paStatus = "stock";
        long lastPollMs = 0;
        long lastTinymixMs = 0;

        void discoverPaths() {
            if (pathsChecked) return;
            pathsChecked = true;
            if (new File(topRwPath).exists() && new File(botRwPath).exists()) {
                hwAvailable = true;
                return;
            }
            // 动态探测备选路径
            File drv = new File("/sys/bus/i2c/drivers/aw882xx_smartpa");
            File[] kids = drv.listFiles();
            if (kids != null) {
                List<String> found = new ArrayList<>();
                for (File k : kids) {
                    File rw = new File(k, "rw");
                    if (rw.exists()) found.add(rw.getAbsolutePath());
                }
                Collections.sort(found);
                if (found.size() >= 2) {
                    topRwPath = found.get(0);
                    botRwPath = found.get(1);
                    hwAvailable = true;
                }
            }
        }

        int readReg05(String rwPath) {
            try {
                try (FileWriter w = new FileWriter(rwPath)) { w.write("0x05\n"); }
                String s = readText(rwPath);
                if (s == null) return -1;
                int eq = s.indexOf('=');
                if (eq < 0) return -1;
                String hex = s.substring(eq + 1).trim();
                if (hex.startsWith("0x") || hex.startsWith("0X")) hex = hex.substring(2);
                int sp = hex.indexOf(' ');
                if (sp > 0) hex = hex.substring(0, sp);
                return Integer.parseInt(hex, 16);
            } catch (Throwable t) {
                return -1;
            }
        }

        boolean writeReg05Att(String rwPath, int targetAtt) {
            if (targetAtt < 16 || targetAtt > 1023) return false;
            int cur = readReg05(rwPath);
            if (cur < 0) return false;
            int highBits = cur & 0xFC00; // 严格保留原厂高 6 位
            int nextVal = highBits | (targetAtt & 0x3FF);
            if (nextVal == cur) return true;
            try {
                try (FileWriter w = new FileWriter(rwPath)) {
                    w.write(String.format(Locale.US, "0x05 0x%04x\n", nextVal));
                }
                int verify = readReg05(rwPath);
                return verify == nextVal;
            } catch (Throwable t) {
                return false;
            }
        }

        int readBatteryMv() {
            String s = readText("/sys/class/power_supply/battery/voltage_now");
            if (s == null) return battMv;
            try {
                long uv = Long.parseLong(s.trim());
                return (int) (uv > 100000 ? uv / 1000 : uv);
            } catch (Throwable t) {
                return battMv;
            }
        }

        void pollTinymixHealth() {
            try {
                Process p = Runtime.getRuntime().exec(new String[]{
                        "/system/bin/sh", "-c",
                        "tinymix -a 2>/dev/null | grep -E 'PA_ERR_CHECK_FEEDBACK|PA Vbatlow Count'"
                });
                BufferedReader br = new BufferedReader(new InputStreamReader(p.getInputStream()));
                String ln;
                while ((ln = br.readLine()) != null) {
                    int val = parseTinymixInt(ln);
                    if (val < 0) continue;
                    if (ln.contains("SpkrLeft") && ln.contains("PA_ERR")) errL = val;
                    else if (ln.contains("SpkrRight") && ln.contains("PA_ERR")) errR = val;
                    else if (ln.contains("SpkrLeft") && ln.contains("Vbatlow")) vbatL = val;
                    else if (ln.contains("SpkrRight") && ln.contains("Vbatlow")) vbatR = val;
                }
                p.waitFor();
                if (baseVbatL < 0) { baseVbatL = vbatL; baseVbatR = vbatR; }
            } catch (Throwable ignored) {}
        }

        static int parseTinymixInt(String line) {
            // 例: 294 INT 1 SpkrLeft PA_ERR_CHECK_FEEDBACK  0 (dsrange 0->255)
            int idx = line.indexOf("(dsrange");
            String sub = (idx > 0 ? line.substring(0, idx) : line).trim();
            String[] toks = sub.split("\\s+");
            if (toks.length == 0) return -1;
            try { return Integer.parseInt(toks[toks.length - 1]); } catch (Throwable t) { return -1; }
        }

        void revertToStock(String reason) {
            if (!hwAvailable) return;
            if (everWritten || topAtt != STOCK_TOP_ATT || botAtt != STOCK_BOT_ATT) {
                writeReg05Att(topRwPath, STOCK_TOP_ATT);
                writeReg05Att(botRwPath, STOCK_BOT_ATT);
                topReg = readReg05(topRwPath);
                botReg = readReg05(botRwPath);
                if (topReg >= 0) topAtt = topReg & 0x3FF;
                if (botReg >= 0) botAtt = botReg & 0x3FF;
                appliedTier = 0;
                log("PA 恢复原厂 64/48 (" + reason + ")");
            }
        }

        /** 周期调用：维护 PA 状态与安全看门狗。pa_drive==0 时只读遥测，绝不写寄存器。 */
        void tick(int desiredTier, boolean speakerActive, boolean forcePoll) {
            discoverPaths();
            long now = System.currentTimeMillis();

            // 允许 WebUI / 用户手动清除看门狗锁止
            File resetF = new File(PA_RESET_FLAG);
            if (resetF.exists()) {
                resetF.delete();
                watchdogTripped = false;
                baseVbatL = vbatL;
                baseVbatR = vbatR;
                log("PA 看门狗锁止已清除");
            }

            if (!forcePoll && now - lastPollMs < 2500) return;
            lastPollMs = now;

            battMv = readBatteryMv();
            if (!hwAvailable) {
                paStatus = "unavailable";
                return;
            }

            topReg = readReg05(topRwPath);
            botReg = readReg05(botRwPath);
            if (topReg >= 0) topAtt = topReg & 0x3FF;
            if (botReg >= 0) botAtt = botReg & 0x3FF;

            // 低压保护滞回
            if (battMv > 0 && battMv < LOW_BATT_FALLBACK_MV) lowBattGuard = true;
            else if (battMv >= LOW_BATT_RECOVER_MV) lowBattGuard = false;

            // 仅在启用硬件推力或首次检查时读取 tinymix 错误计数（降低开销）
            if (desiredTier > 0 || baseVbatL < 0 || (forcePoll && now - lastTinymixMs > 4000)) {
                if (now - lastTinymixMs >= 4500 || baseVbatL < 0 || forcePoll) {
                    lastTinymixMs = now;
                    pollTinymixHealth();
                }
            }

            // 看门狗判定：任意 PA 错误或 Vbatlow 递增 → 立即回滚并锁止
            if (errL > 0 || errR > 0 || (baseVbatL >= 0 && (vbatL > baseVbatL || vbatR > baseVbatR))) {
                if (!watchdogTripped) {
                    watchdogTripped = true;
                    log("WATCHDOG 触发！PA_ERR=" + errL + "/" + errR
                            + " Vbatlow=" + vbatL + "/" + vbatR + "，立即回滚原厂保护喇叭");
                }
                revertToStock("watchdog");
                paStatus = "watchdog_tripped";
                return;
            }

            if (watchdogTripped) {
                paStatus = "watchdog_tripped";
                return;
            }

            if (desiredTier <= 0 || !speakerActive) {
                if (everWritten && (topAtt != STOCK_TOP_ATT || botAtt != STOCK_BOT_ATT)) {
                    revertToStock(desiredTier <= 0 ? "tier=0" : "bypass");
                }
                appliedTier = 0;
                paStatus = (desiredTier <= 0) ? "stock" : "standby_bypass";
                return;
            }

            if (lowBattGuard) {
                revertToStock("low_batt=" + battMv + "mV");
                paStatus = "low_batt_fallback";
                return;
            }

            int t = clampInt(desiredTier, 1, 3);
            int wantTop = TOP_TIERS[t];
            int wantBot = BOT_TIERS[t];
            if (topAtt != wantTop || botAtt != wantBot || appliedTier != t) {
                boolean ok1 = writeReg05Att(topRwPath, wantTop);
                boolean ok2 = writeReg05Att(botRwPath, wantBot);
                everWritten = true;
                topReg = readReg05(topRwPath);
                botReg = readReg05(botRwPath);
                if (topReg >= 0) topAtt = topReg & 0x3FF;
                if (botReg >= 0) botAtt = botReg & 0x3FF;
                if (ok1 && ok2) {
                    if (appliedTier != t) {
                        log(String.format(Locale.US, "PA 推力档 %d (+%.2fdB) 已生效: 上扬=%d 下扬=%d (batt=%dmV)",
                                t, BOOST_DB[t], topAtt, botAtt, battMv));
                    }
                    appliedTier = t;
                    paStatus = "active";
                } else {
                    log("PA 写入校验未通过，保持原厂安全状态");
                    revertToStock("verify_fail");
                    paStatus = "write_failed";
                }
            } else {
                paStatus = "active";
            }
        }
    }

    // -------------------------------------------------------------------------
    // 原子写出 status.json（供 WebUI 实时绘制频响曲线与状态遥测）
    // -------------------------------------------------------------------------
    static final float[] PLOT_FREQS = {
        20, 25, 32, 40, 50, 63, 80, 95, 115, 140, 165, 190, 225, 270, 330, 400, 480,
        560, 640, 714, 758, 850, 1000, 1250, 1550, 1950, 2400, 3000, 3500,
        4200, 4600, 5350, 6200, 7200, 8000, 9500, 11500, 14000, 17000, 20000
    };

    static float sampleNetDb(ComputedDsp d, boolean ch0, float freq) {
        if (d == null || d.bandCount == 0) return 0f;
        float[] pre = ch0 ? d.preCh0 : d.preCh1;
        float[] post = ch0 ? d.postCh0 : d.postCh1;
        int best = 0;
        float bestDist = Float.MAX_VALUE;
        for (int i = 0; i < d.bandCount; i++) {
            float dist = Math.abs(d.centers[i] - freq);
            if (dist < bestDist) { bestDist = dist; best = i; }
        }
        return pre[best] + post[best];
    }

    // -------------------------------------------------------------------------
    // 快速已安装桌面应用索引（仅扫描可启动应用 + 缓存至 apps_cache.json）
    // -------------------------------------------------------------------------
    static final class AppEntry {
        final String pkg;
        final String label;
        final boolean system;

        AppEntry(String pkg, String label, boolean system) {
            this.pkg = pkg;
            this.label = label;
            this.system = system;
        }
    }

    static int dumpLaunchableAppsJson(DeviceProbe probe, String outPath) {
        if (!probe.inited) probe.init();
        if (probe.pm == null) return -1;
        try {
            PackageManager pm = probe.pm;
            Intent intent = new Intent(Intent.ACTION_MAIN);
            intent.addCategory(Intent.CATEGORY_LAUNCHER);
            List<ResolveInfo> resolved = pm.queryIntentActivities(intent, 0);
            Map<String, AppEntry> dedup = new LinkedHashMap<>();
            if (resolved != null) {
                for (ResolveInfo ri : resolved) {
                    if (ri == null || ri.activityInfo == null) continue;
                    String pkg = ri.activityInfo.packageName;
                    if (pkg == null || pkg.isEmpty() || dedup.containsKey(pkg)) continue;
                    String label = "";
                    try {
                        CharSequence cs = ri.loadLabel(pm);
                        if (cs != null) label = cs.toString().replace('\t', ' ').replace('\n', ' ').replace('\r', ' ').trim();
                    } catch (Throwable ignored) {}
                    if (label.isEmpty()) {
                        try {
                            ApplicationInfo ai = ri.activityInfo.applicationInfo;
                            if (ai != null) {
                                CharSequence cs = pm.getApplicationLabel(ai);
                                if (cs != null) label = cs.toString().replace('\t', ' ').replace('\n', ' ').replace('\r', ' ').trim();
                            }
                        } catch (Throwable ignored) {}
                    }
                    if (label.isEmpty()) label = pkg;
                    ApplicationInfo ai = ri.activityInfo.applicationInfo;
                    boolean isSys = false;
                    if (ai != null) {
                        boolean sysFlag = (ai.flags & ApplicationInfo.FLAG_SYSTEM) != 0;
                        boolean updFlag = (ai.flags & ApplicationInfo.FLAG_UPDATED_SYSTEM_APP) != 0;
                        isSys = sysFlag && !updFlag;
                    }
                    dedup.put(pkg, new AppEntry(pkg, label, isSys));
                }
            }
            List<AppEntry> list = new ArrayList<>(dedup.values());
            Collator coll = null;
            try { coll = Collator.getInstance(Locale.CHINA); } catch (Throwable ignored) {}
            final Collator finalColl = coll;
            list.sort((a, b) -> {
                if (a.system != b.system) return a.system ? 1 : -1;
                if (finalColl != null) {
                    int c = finalColl.compare(a.label, b.label);
                    if (c != 0) return c;
                }
                int c = a.label.compareToIgnoreCase(b.label);
                return c != 0 ? c : a.pkg.compareTo(b.pkg);
            });

            StringBuilder sb = new StringBuilder(Math.max(256, list.size() * 64));
            sb.append('[');
            for (int i = 0; i < list.size(); i++) {
                AppEntry e = list.get(i);
                if (i > 0) sb.append(',');
                sb.append("{\"p\":\"").append(jsonEscape(e.pkg))
                  .append("\",\"n\":\"").append(jsonEscape(e.label))
                  .append("\",\"s\":").append(e.system ? "true" : "false").append('}');
            }
            sb.append("]\n");

            File outFile = new File(outPath);
            File parent = outFile.getParentFile();
            if (parent != null && !parent.exists()) parent.mkdirs();
            File tmp = new File(outPath + ".tmp." + android.os.Process.myPid());
            try (FileOutputStream fos = new FileOutputStream(tmp)) {
                fos.write(sb.toString().getBytes(StandardCharsets.UTF_8));
            }
            tmp.setReadable(true, false);
            if (!tmp.renameTo(outFile)) {
                Files.write(outFile.toPath(), sb.toString().getBytes(StandardCharsets.UTF_8));
                tmp.delete();
            }
            return list.size();
        } catch (Throwable t) {
            return -1;
        }
    }

    static boolean isCustomEmptyOrZero(EngineConfig cfg) {
        if (!isCustomPreset(cfg.preset)) return false;
        if (cfg.customFreq.length == 0) return true;
        boolean az = true;
        for (int i = 0; i < cfg.customGain.length; i++) {
            if (Math.abs(cfg.customGain[i]) > 0.01f
                    || (cfg.customIsPeq && (cfg.customType[i] == 3 || cfg.customType[i] == 4))) {
                az = false;
                break;
            }
        }
        return az && !cfg.mbcEnabled && cfg.hpfHz <= 0f
                && Math.abs(cfg.bassTrim) < 0.01f
                && Math.abs(cfg.midTrim) < 0.01f
                && Math.abs(cfg.trebleTrim) < 0.01f;
    }

    static void writeStatusJson(EngineConfig cfg, EngineConfig effCfg, AppRule activeRule,
                                ComputedDsp dsp, PaController pa,
                                boolean active, String reason, int routeType,
                                int vol, int maxVol, int rotation) {
        try {
            StringBuilder sb = new StringBuilder(2048);
            sb.append("{\n");
            sb.append("  \"version\": \"").append(VERSION).append("\",\n");
            sb.append("  \"pid\": ").append(android.os.Process.myPid()).append(",\n");
            sb.append("  \"active\": ").append(active).append(",\n");
            sb.append("  \"reason\": \"").append(jsonEscape(reason)).append("\",\n");
            sb.append("  \"routeType\": ").append(routeType).append(",\n");
            sb.append("  \"routeName\": \"").append(jsonEscape(routeName(routeType))).append("\",\n");
            sb.append("  \"masterOff\": ").append(cfg.forceOff).append(",\n");
            sb.append("  \"allDevices\": ").append(cfg.allDevices).append(",\n");
            sb.append("  \"preset\": \"").append(jsonEscape(cfg.preset)).append("\",\n");
            sb.append("  \"appAuto\": ").append(cfg.appAuto).append(",\n");
            String effPreset = (activeRule != null && "bypass".equals(activeRule.target))
                    ? "bypass" : effCfg.preset;
            sb.append("  \"effectivePreset\": \"").append(jsonEscape(effPreset)).append("\",\n");
            sb.append("  \"activeAppPkg\": \"").append(jsonEscape(activeRule != null ? activeRule.pkg : "")).append("\",\n");
            sb.append("  \"activeAppLabel\": \"").append(jsonEscape(activeRule != null ? activeRule.label : "")).append("\",\n");
            sb.append("  \"activeAppTarget\": \"").append(jsonEscape(activeRule != null ? activeRule.target : "")).append("\",\n");
            sb.append("  \"activeAppFrameMs\": ").append(activeRule != null ? activeRule.frameMs : 0).append(",\n");
            sb.append("  \"drive\": ").append(cfg.drive).append(",\n");
            sb.append("  \"mbc\": ").append(cfg.mbcEnabled).append(",\n");
            sb.append("  \"volAdapt\": ").append(cfg.volAdapt).append(",\n");
            sb.append("  \"asym\": ").append(cfg.asym).append(",\n");
            sb.append("  \"hpfHz\": ").append(Math.round(cfg.hpfHz)).append(",\n");
            sb.append("  \"frameMs\": ").append(cfg.frameMs).append(",\n");
            sb.append("  \"effectiveFrameMs\": ").append(effCfg.frameMs).append(",\n");
            sb.append("  \"paDrive\": ").append(cfg.paDrive).append(",\n");
            sb.append("  \"smoothCustom\": ").append(cfg.smoothCustom).append(",\n");
            sb.append(String.format(Locale.US, "  \"bassTrim\": %.1f,\n", cfg.bassTrim));
            sb.append(String.format(Locale.US, "  \"midTrim\": %.1f,\n", cfg.midTrim));
            sb.append(String.format(Locale.US, "  \"trebleTrim\": %.1f,\n", cfg.trebleTrim));
            sb.append("  \"volume\": ").append(vol).append(",\n");
            sb.append("  \"maxVolume\": ").append(maxVol).append(",\n");
            sb.append("  \"rotation\": ").append(rotation * 90).append(",\n");
            sb.append("  \"swapped\": ").append(dsp != null && dsp.swapped).append(",\n");
            if (dsp != null) {
                sb.append("  \"bandCount\": ").append(dsp.bandCount).append(",\n");
                sb.append(String.format(Locale.US, "  \"binWidthHz\": %.3f,\n", dsp.binWidthHz));
                sb.append(String.format(Locale.US, "  \"effectiveInputGain\": %.2f,\n", dsp.inputGainDb));
                sb.append(String.format(Locale.US, "  \"effectiveHpfHz\": %.1f,\n", dsp.effectiveHpfHz));
                sb.append("  \"limEnabled\": ").append(dsp.limEnabled).append(",\n");
                sb.append(String.format(Locale.US, "  \"effectiveLimThr\": %.2f,\n", dsp.limThresholdDb));
            }
            sb.append("  \"pa\": {\n");
            sb.append("    \"available\": ").append(pa.hwAvailable).append(",\n");
            sb.append("    \"status\": \"").append(jsonEscape(pa.paStatus)).append("\",\n");
            sb.append("    \"appliedTier\": ").append(pa.appliedTier).append(",\n");
            sb.append(String.format(Locale.US, "    \"boostDb\": %.2f,\n", PaController.BOOST_DB[pa.appliedTier]));
            sb.append("    \"topAtt\": ").append(pa.topAtt).append(",\n");
            sb.append("    \"botAtt\": ").append(pa.botAtt).append(",\n");
            sb.append(String.format(Locale.US, "    \"topReg\": \"0x%04x\",\n", Math.max(0, pa.topReg)));
            sb.append(String.format(Locale.US, "    \"botReg\": \"0x%04x\",\n", Math.max(0, pa.botReg)));
            sb.append("    \"errL\": ").append(pa.errL).append(",\n");
            sb.append("    \"errR\": ").append(pa.errR).append(",\n");
            sb.append("    \"vbatlowL\": ").append(pa.vbatL).append(",\n");
            sb.append("    \"vbatlowR\": ").append(pa.vbatR).append(",\n");
            sb.append("    \"battMv\": ").append(pa.battMv).append(",\n");
            sb.append("    \"watchdogTripped\": ").append(pa.watchdogTripped).append("\n");
            sb.append("  },\n");

            // 绘制用的采样曲线（固定返回物理上扬 1012 与物理下扬 1115E 的净频响）
            boolean topIsCh0 = (dsp == null || !dsp.swapped);
            sb.append("  \"plotFreqs\": [");
            for (int i = 0; i < PLOT_FREQS.length; i++) {
                if (i > 0) sb.append(',');
                sb.append(Math.round(PLOT_FREQS[i]));
            }
            sb.append("],\n  \"curveTop\": [");
            for (int i = 0; i < PLOT_FREQS.length; i++) {
                if (i > 0) sb.append(',');
                sb.append(String.format(Locale.US, "%.2f", sampleNetDb(dsp, topIsCh0, PLOT_FREQS[i])));
            }
            sb.append("],\n  \"curveBot\": [");
            for (int i = 0; i < PLOT_FREQS.length; i++) {
                if (i > 0) sb.append(',');
                sb.append(String.format(Locale.US, "%.2f", sampleNetDb(dsp, !topIsCh0, PLOT_FREQS[i])));
            }
            sb.append("],\n");
            sb.append("  \"updatedAt\": ").append(System.currentTimeMillis()).append("\n");
            sb.append("}\n");

            File tmp = new File(STATUS_JSON + ".tmp");
            try (FileOutputStream fos = new FileOutputStream(tmp)) {
                fos.write(sb.toString().getBytes(StandardCharsets.UTF_8));
            }
            tmp.setReadable(true, false);
            tmp.renameTo(new File(STATUS_JSON));
        } catch (Throwable ignored) {}
    }

    // -------------------------------------------------------------------------
    // 主事件循环
    // -------------------------------------------------------------------------
    public static void main(String[] args) {
        // 独立工具模式：导出已安装可启动应用列表（不抢占 service.lock，不写 service.log）
        if (args != null && args.length > 0 && "--dump-apps".equals(args[0])) {
            logToFile = false;
            quietStdout = true;
            String outPath = (args.length >= 2 && args[1] != null && !args[1].isEmpty())
                    ? args[1] : APPS_CACHE_JSON;
            DeviceProbe p = new DeviceProbe();
            int count = dumpLaunchableAppsJson(p, outPath);
            if (count >= 0) {
                System.out.println("OK " + count);
            } else {
                System.out.println("ERR dump_apps");
                System.exit(1);
            }
            return;
        }

        if (!acquireLock()) {
            System.out.println("已存在运行中的实例，退出");
            return;
        }
        log("=== DynEqService " + VERSION + " 启动 (67+平滑段 / 5段软拐点MBC / ISO-226自适应 / 旋转声道补偿 / 应用专属音效) pid="
                + android.os.Process.myPid() + " ===");

        final DeviceProbe probe = new DeviceProbe();
        probe.init();
        PaController pa = new PaController();

        // 低优先级异步预热已安装应用列表缓存（仅当缺失或超过 24 小时）
        File cacheFile = new File(APPS_CACHE_JSON);
        if (!cacheFile.exists() || cacheFile.length() < 4
                || (System.currentTimeMillis() - cacheFile.lastModified() > APPS_CACHE_TTL_MS)) {
            Thread warmer = new Thread(() -> {
                try { Thread.sleep(5000L); } catch (Throwable ignored) {}
                int n = dumpLaunchableAppsJson(probe, APPS_CACHE_JSON);
                if (n >= 0) log("应用列表缓存已就绪 (" + n + " 个应用)");
            }, "spkeq-app-index");
            warmer.setDaemon(true);
            warmer.setPriority(Thread.MIN_PRIORITY);
            warmer.start();
        }

        DynamicsProcessing dp = null;
        ComputedDsp lastDsp = null;
        String lastArch = null;
        String lastFullSig = null;
        int lastRoute = Integer.MIN_VALUE;
        int lastVol = Integer.MIN_VALUE;
        int lastRot = Integer.MIN_VALUE;
        boolean lastActive = false;
        long lastStatusMs = 0;
        AppRule lastMatchedRule = null;
        long lastMatchMs = 0;
        String lastMatchLogKey = "";

        // 退出时优雅恢复硬件 PA 寄存器与释放 effect
        final DynamicsProcessing[] dpRef = new DynamicsProcessing[1];
        Runtime.getRuntime().addShutdownHook(new Thread(() -> {
            try { if (dpRef[0] != null) dpRef[0].release(); } catch (Throwable ignored) {}
            try { pa.revertToStock("shutdown"); } catch (Throwable ignored) {}
        }));

        while (true) {
            try {
                long loopNow = System.currentTimeMillis();
                EngineConfig cfg = loadConfig();
                int rt = cfg.allDevices ? TYPE_BUILTIN_SPEAKER : probe.routeType();
                boolean routeOk;
                if (cfg.forceOff) {
                    routeOk = false;
                } else if (cfg.allDevices) {
                    routeOk = true;
                } else {
                    routeOk = (rt == TYPE_BUILTIN_SPEAKER
                            || rt == TYPE_BUILTIN_SPEAKER_SAFE
                            || rt == -1);
                }
                if (!cfg.forceOff && !cfg.allDevices && rt != lastRoute) {
                    log("路由变化 -> " + routeName(rt) + "(" + rt + ") " + (routeOk ? "生效" : "旁路"));
                    lastRoute = rt;
                }

                // 应用专属音效匹配（未启用或无规则时零开销；3 秒切歌保持防闪烁；删改规则立即生效）
                AppRule activeRule = null;
                if (cfg.appAuto && !cfg.forceOff && routeOk) {
                    Map<String, AppRule> rules = loadAppRules();
                    if (!rules.isEmpty()) {
                        AppRule hit = probe.findActiveMatchedRule(rules);
                        if (hit != null) {
                            lastMatchedRule = hit;
                            lastMatchMs = loopNow;
                        } else if (lastMatchedRule != null) {
                            AppRule fresh = rules.get(lastMatchedRule.pkg);
                            if (fresh == null || (loopNow - lastMatchMs > APP_HOLDOVER_MS)) {
                                lastMatchedRule = null;
                            } else {
                                lastMatchedRule = fresh;
                            }
                        }
                        if (lastMatchedRule != null) {
                            // 若规则指向已删除的自定义槽位文件，安全回退全局默认预设
                            if (isValidSlotPreset(lastMatchedRule.target)
                                    && !new File(resolveCustomEqPath(lastMatchedRule.target)).exists()) {
                                activeRule = null;
                            } else {
                                activeRule = lastMatchedRule;
                            }
                        }
                    } else {
                        lastMatchedRule = null;
                    }
                } else {
                    lastMatchedRule = null;
                }

                String matchKey = (activeRule == null) ? ""
                        : (activeRule.pkg + "->" + activeRule.target + "@" + activeRule.frameMs);
                if (!matchKey.equals(lastMatchLogKey)) {
                    if (activeRule != null) {
                        log("APP匹配 " + activeRule.label + " (" + activeRule.pkg + ") -> "
                                + activeRule.target + (activeRule.frameMs > 0 ? (" [" + activeRule.frameMs + "ms]") : ""));
                    } else if (!lastMatchLogKey.isEmpty()) {
                        log("APP恢复默认 -> " + cfg.preset);
                    }
                    lastMatchLogKey = matchKey;
                }

                boolean appBypass = (activeRule != null && "bypass".equals(activeRule.target));
                EngineConfig effCfg = (activeRule != null && !appBypass)
                        ? cfg.deriveWith(activeRule.target, activeRule.frameMs)
                        : cfg;

                int vol = probe.musicVolume();
                int maxVol = probe.musicMaxVolume();
                int rot = effCfg.asym ? probe.rotation() : 0;

                // 若在 custom / slot 模式下曲线为空或全 0（且无 MBC/HPF/微调），则视作旁路
                boolean customEmptyOrZero = isCustomEmptyOrZero(effCfg);

                boolean wantActive = routeOk && !appBypass && !customEmptyOrZero;
                String reason = cfg.forceOff ? "MASTER_OFF"
                        : (!routeOk ? "ROUTE_OFF"
                        : (appBypass ? "APP_BYPASS"
                        : (customEmptyOrZero ? "ALL_ZERO" : "APPLY")));

                // audioserver 重启 / effect 失效自愈探测
                boolean needRecover = false;
                if (dp != null && wantActive) {
                    try {
                        if (!dp.getEnabled() || !dp.hasControl()) {
                            needRecover = true;
                        }
                    } catch (Throwable t) {
                        needRecover = true;
                    }
                }

                // 组合完整签名（音量仅在 volAdapt 开启时影响参数；旋转仅在 asym 开启时影响参数）
                int sigVol = effCfg.volAdapt ? vol : -1;
                int sigRot = effCfg.asym ? ((rot == 2 || rot == 3) ? 1 : 0) : 0;
                String effSig = effCfg.signature();
                String fullSig = effSig + "|gp=" + cfg.preset + "|app=" + matchKey
                        + "|act=" + (wantActive ? 1 : 0)
                        + "|v=" + sigVol + "|r=" + sigRot + "|rsn=" + reason;

                ComputedDsp dsp = computeDsp(effCfg, vol, maxVol, rot);
                boolean stateChanged = !fullSig.equals(lastFullSig) || needRecover;

                if (stateChanged) {
                    if (!wantActive) {
                        if (dp != null) {
                            try { dp.release(); } catch (Throwable ignored) {}
                            dp = null;
                            dpRef[0] = null;
                            lastDsp = null;
                            lastArch = null;
                        }
                        if (lastActive || lastFullSig == null) {
                            log(cfg.forceOff
                                    ? "BYPASS (总开关已关闭模块，已卸载 effect)"
                                    : (!routeOk ? "BYPASS (非扬声器输出，已卸载 effect)"
                                    : (appBypass ? "BYPASS (应用专属原厂直出: " + activeRule.label + "，已卸载 effect)"
                                                 : "BYPASS (自定义曲线为空或全零)")));
                        }
                    } else {
                        String arch = dsp.archKey();
                        boolean structuralChange = (dp == null) || needRecover || !arch.equals(lastArch);
                        if (structuralChange) {
                            if (needRecover) log("检测到 audioserver 重建/effect 失控，自动重建恢复");
                            if (dp != null) {
                                try { dp.release(); } catch (Throwable ignored) {}
                                dp = null;
                                dpRef[0] = null;
                            }
                            dp = buildEffect(dsp);
                            dp.setEnabled(true);
                            dpRef[0] = dp;
                            lastDsp = dsp;
                            lastArch = arch;
                            AudioEffect.Descriptor desc = dp.getDescriptor();
                            log(String.format(Locale.US,
                                    "APPLY preset=%s drive=%d mbc=%d(%d段) adapt=%d asym=%d hpf=%.0fHz frame=%dms(%d段/%.1fHz) in=%+.1fdB lim=%.1fdB (%s)",
                                    effCfg.preset, effCfg.drive, dsp.mbcEnabled ? 1 : 0, dsp.mbcBands.size(),
                                    effCfg.volAdapt ? 1 : 0, effCfg.asym ? 1 : 0, dsp.effectiveHpfHz,
                                    dsp.frameMs, dsp.bandCount, dsp.binWidthHz,
                                    dsp.inputGainDb, dsp.limThresholdDb, desc.name));
                        } else {
                            // 零爆音原地热更新（音量滑动/屏幕旋转/切换同段数预设/微调滑块/应用切换）
                            try {
                                updateEffectInPlace(dp, lastDsp, dsp);
                                lastDsp = dsp;
                                String prevEff = (lastFullSig != null && lastFullSig.contains("|gp="))
                                        ? lastFullSig.substring(0, lastFullSig.indexOf("|gp=")) : "";
                                if (vol != lastVol && rot == lastRot && effSig.equals(prevEff)) {
                                    // 仅音量变动不刷屏日志，静默平滑更新
                                } else {
                                    log(String.format(Locale.US,
                                            "UPDATE preset=%s drive=%d vol=%d/%d rot=%d° hpf=%.0fHz in=%+.1fdB lim=%.1fdB",
                                            effCfg.preset, effCfg.drive, vol, maxVol, rot * 90,
                                            dsp.effectiveHpfHz, dsp.inputGainDb, dsp.limThresholdDb));
                                }
                            } catch (Throwable t) {
                                log("热更新异常，降级重建: " + t.getClass().getSimpleName());
                                try { dp.release(); } catch (Throwable ignored) {}
                                dp = buildEffect(dsp);
                                dp.setEnabled(true);
                                dpRef[0] = dp;
                                lastDsp = dsp;
                                lastArch = arch;
                            }
                        }
                    }
                    lastFullSig = fullSig;
                    lastActive = wantActive;
                    lastVol = vol;
                    lastRot = rot;
                }

                // 硬件 PA 推力与看门狗维护（pa_drive==0 时完全只读）
                pa.tick(cfg.paDrive, wantActive, stateChanged);

                // 定期刷新遥测 JSON（状态变化立写，或每 2 秒更新电量/音量/PA 读数）
                long now = System.currentTimeMillis();
                if (stateChanged || vol != lastVol || rot != lastRot || now - lastStatusMs >= 2000) {
                    writeStatusJson(cfg, effCfg, activeRule, dsp, pa, wantActive, reason, rt, vol, maxVol, rot);
                    lastStatusMs = now;
                    lastVol = vol;
                    lastRot = rot;
                }
            } catch (Throwable t) {
                log("loop error: " + t.getClass().getSimpleName() + ": " + t.getMessage());
            }
            try { Thread.sleep(400); } catch (Throwable ignored) {}
        }
    }
}
