/* ==========================================================================
 * 一加13 音效 v3.0 — MOONDROP 风格中性灰声学调音台
 * ========================================================================== */
(function () {
  'use strict';

  var MOD_ID = 'spk_eq_master';
  var MAX_SLOTS = 16;
  var MAX_HISTORY = 30;
  var GAIN_MIN = -15, GAIN_MAX = 12;
  var GEQ_MIN = -12, GEQ_MAX = 12;
  var BIN_CANDIDATES = [
    '/data/adb/modules/' + MOD_ID + '/bin/spkeq',
    '/data/adb/modules_update/' + MOD_ID + '/bin/spkeq'
  ];

  var BUILTIN_PRESETS = [
    { id: 'k1_evo',   name: 'K1 进化版' },
    { id: 'bass',     name: '澎湃低音' },
    { id: 'balanced', name: '均衡自然' },
    { id: 'punch',    name: '高能饱满' },
    { id: 'vocal',    name: '清澈人声' }
  ];

  var FILTER_TYPES = [
    { id: 'PK', label: '峰值滤波器',     short: '峰值',     svg: 'M1 9.5 C3.8 9.5 4.8 2.5 7 2.5 C9.2 2.5 10.2 9.5 13 9.5' },
    { id: 'LP', label: '低通滤波器',     short: '低通',     svg: 'M1 3.5 L6.5 3.5 C9.5 3.5 11.2 6 12.8 10' },
    { id: 'HP', label: '高通滤波器',     short: '高通',     svg: 'M1.2 10 C2.8 6 4.5 3.5 7.5 3.5 L13 3.5' },
    { id: 'LS', label: '低频搁架滤波器', short: '低频搁架', svg: 'M1 3.5 L4.2 3.5 C6.5 3.5 7.5 9 9.8 9 L13 9' },
    { id: 'HS', label: '高频搁架滤波器', short: '高频搁架', svg: 'M1 9 L4.2 9 C6.5 9 7.5 3.5 9.8 3.5 L13 3.5' }
  ];

  /* 一加13 (PJZ110) 官方 OplusAudioX 原厂电域 EQ Biquad 系数（48kHz，Q30/Q31 解码并归一通带增益）
   * 来源：/odm/etc/audio/audiox_param/SPK_MUSIC_lvl3.bin & SPK_COMMON_lvl3.bin（真机实测 MD5 一致） */
  var STOCK_BIQUADS = {
    music: {
      name: '原厂音乐',
      L: [
        [0.994189, -1.988377, 0.994189, -1.988323, 0.988432],
        [0.456854,  0.913708, 0.456854,  0.505771, 0.321644],
        [0.993470, -1.986941, 0.993470, -1.986886, 0.986995],
        [0.975442, -1.462000, 0.856385, -1.462000, 0.831827],
        [0.996885, -1.985541, 0.990625, -1.985541, 0.987509],
        [0.975980, -1.249050, 0.790444, -1.249050, 0.766424],
        [0.991664, -1.951689, 0.970242, -1.951689, 0.961906],
        [0.960400, -0.661589, 0.768415, -0.661589, 0.728815],
        [0.888817, -0.612838, 0.166214, -0.770037, 0.212230]
      ],
      R: [
        [0.994189, -1.988377, 0.994189, -1.988323, 0.988432],
        [0.456854,  0.913708, 0.456854,  0.505771, 0.321644],
        [0.993470, -1.986941, 0.993470, -1.986886, 0.986995],
        [0.982066, -1.824448, 0.920741, -1.824448, 0.902806],
        [0.978254, -1.600653, 0.872826, -1.600653, 0.851079],
        [0.996885, -1.985541, 0.990625, -1.985541, 0.987509],
        [0.975980, -1.249050, 0.790444, -1.249050, 0.766424],
        [0.992292, -1.956056, 0.972484, -1.956056, 0.964776],
        [0.960400, -0.661589, 0.768415, -0.661589, 0.728815],
        [0.888817, -0.612838, 0.166214, -0.770037, 0.212230]
      ]
    },
    common: {
      name: '原厂通用',
      L: [
        [0.992738, -1.985476, 0.992738, -1.985391, 0.985561],
        [0.456854,  0.913708, 0.456854,  0.505771, 0.321644],
        [0.975442, -1.462000, 0.856385, -1.462000, 0.831827],
        [0.975980, -1.249050, 0.790444, -1.249050, 0.766424],
        [0.973471, -0.666645, 0.768557, -0.666645, 0.742028],
        [0.993357, -1.953770, 0.970641, -1.953770, 0.963998],
        [0.854585, -0.577427, 0.156216, -0.783043, 0.216417]
      ],
      R: [
        [0.992738, -1.985476, 0.992738, -1.985391, 0.985561],
        [0.456854,  0.913708, 0.456854,  0.505771, 0.321644],
        [0.978254, -1.600653, 0.872826, -1.600653, 0.851079],
        [0.975980, -1.249050, 0.790444, -1.249050, 0.766424],
        [0.973471, -0.666645, 0.768557, -0.666645, 0.742028],
        [0.993858, -1.957985, 0.972855, -1.957985, 0.966713],
        [0.854585, -0.577427, 0.156216, -0.783043, 0.216417]
      ]
    }
  };

  var MOCK_APPS = [
    { p: 'com.netease.cloudmusic',   n: '网易云音乐',   s: false },
    { p: 'com.tencent.qqmusic',      n: 'QQ音乐',       s: false },
    { p: 'com.dragon.read',          n: '番茄免费小说', s: false },
    { p: 'tv.danmaku.bili',          n: '哔哩哔哩',     s: false },
    { p: 'com.ss.android.ugc.aweme', n: '抖音',         s: false },
    { p: 'com.tencent.tmgp.pubgmhd', n: '和平精英',     s: false },
    { p: 'com.heytap.music',         n: '音乐',         s: true }
  ];

  var GEQ_FREQS = [32, 64, 125, 190, 315, 500, 735, 1000, 2000, 4000, 8000, 16000];
  var GEQ_LABELS = ['32', '64', '125', '190', '315', '500', '735', '1k', '2k', '4k', '8k', '16k'];

  var PRESET_BLUEPRINTS = {
    k1_evo: [
      { f: 188,   g:  5.6, q: 1.35, t: 'PK', on: true },
      { f: 560,   g: -3.2, q: 1.60, t: 'PK', on: true },
      { f: 735,   g: -5.6, q: 2.10, t: 'PK', on: true },
      { f: 1950,  g:  3.2, q: 1.45, t: 'PK', on: true },
      { f: 3300,  g:  3.8, q: 1.90, t: 'PK', on: true },
      { f: 4500,  g:  1.0, q: 2.80, t: 'PK', on: true },
      { f: 5350,  g: -3.4, q: 2.40, t: 'PK', on: true },
      { f: 8000,  g:  5.4, q: 1.65, t: 'PK', on: true },
      { f: 13000, g:  2.0, q: 1.30, t: 'HS', on: true }
    ],
    bass: [
      { f: 180,   g:  5.8, q: 0.95, t: 'PK', on: true },
      { f: 290,   g:  4.2, q: 1.10, t: 'PK', on: true },
      { f: 920,   g: -2.6, q: 1.45, t: 'PK', on: true },
      { f: 2250,  g:  0.8, q: 1.35, t: 'PK', on: true },
      { f: 3800,  g: -1.5, q: 1.40, t: 'PK', on: true },
      { f: 9500,  g: -2.2, q: 1.10, t: 'HS', on: true }
    ],
    balanced: [
      { f: 210,   g:  4.2, q: 0.98, t: 'PK', on: true },
      { f: 390,   g:  2.0, q: 1.10, t: 'PK', on: true },
      { f: 920,   g: -2.2, q: 1.55, t: 'PK', on: true },
      { f: 2250,  g:  2.0, q: 1.25, t: 'PK', on: true },
      { f: 5500,  g:  2.0, q: 2.00, t: 'PK', on: true },
      { f: 8950,  g:  3.2, q: 1.50, t: 'PK', on: true },
      { f: 12200, g:  1.2, q: 1.15, t: 'HS', on: true }
    ],
    punch: [
      { f: 185,   g:  6.0, q: 1.00, t: 'PK', on: true },
      { f: 310,   g:  2.8, q: 1.15, t: 'PK', on: true },
      { f: 950,   g: -3.0, q: 1.25, t: 'PK', on: true },
      { f: 1550,  g: -1.8, q: 1.35, t: 'PK', on: true },
      { f: 5400,  g:  3.2, q: 1.50, t: 'PK', on: true },
      { f: 8800,  g:  5.2, q: 1.40, t: 'PK', on: true },
      { f: 12000, g:  3.5, q: 1.15, t: 'HS', on: true }
    ],
    vocal: [
      { f: 180,   g: -2.2, q: 1.05, t: 'PK', on: true },
      { f: 420,   g: -2.4, q: 1.30, t: 'PK', on: true },
      { f: 1900,  g:  3.8, q: 1.20, t: 'PK', on: true },
      { f: 2850,  g:  4.2, q: 1.35, t: 'PK', on: true },
      { f: 6500,  g: -2.8, q: 1.70, t: 'PK', on: true },
      { f: 11000, g: -3.2, q: 1.15, t: 'HS', on: true }
    ]
  };

  var state = {
    bin: null,
    bridgeName: null,
    bridgeForm: null,
    data: null,
    preset: 'k1_evo',
    abComparing: false,
    wbTab: 'peq',

    /* 对照曲线与图例显示 */
    refCurve: 'music',    // 'music' | 'common' | 'flat' | 'none'
    showRef: true,
    showRefBot: true,
    showBot: true,
    stackView: false,     // true = 显示原厂 + 当前音效串联总电域响应
    legendVisible: true,

    /* 自定义多槽位 */
    slots: [],
    previewSlotSeq: 0,
    legacyConf: '',
    nodes: [],
    selIdx: 0,
    loadedSlotKey: null,
    editingCustom: false,
    justSavedUntil: 0,
    draggingIdx: -1,
    faderDragging: false,
    saveTimer: null,
    delSlotPendingId: null,
    delSlotTimer: null,

    /* 撤销 / 重做栈 */
    undoStack: [],
    redoStack: [],

    /* 滤波器浮动下拉菜单 */
    menuBandIdx: -1,

    /* 槽位弹窗 */
    slotModalMode: 'create',
    slotModalTargetId: null,
    slotModalTpl: 'flat',

    /* 应用专属音效 */
    appAuto: true,
    appRules: [],
    appsList: null,
    appsLoading: false,
    showSysApps: false,
    pickedApp: null,

    /* 硬件 PA 确认与轮询防抖 */
    paPendingTier: null,
    paConfirmTimer: null,
    pollTimer: null,
    holdPollUntil: 0
  };

  function $(id) { return document.getElementById(id); }

  function filterMeta(id) {
    for (var i = 0; i < FILTER_TYPES.length; i++) {
      if (FILTER_TYPES[i].id === id) return FILTER_TYPES[i];
    }
    return FILTER_TYPES[0];
  }

  function makeFilterSvg(id) {
    var meta = filterMeta(id);
    var ns = 'http://www.w3.org/2000/svg';
    var svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', '0 0 14 12');
    svg.setAttribute('class', 'ft-ico');
    var path = document.createElementNS(ns, 'path');
    path.setAttribute('d', meta.svg);
    svg.appendChild(path);
    return svg;
  }

  function isSlotPreset(p) { return typeof p === 'string' && p.indexOf('slot:') === 0 && p.length > 5; }
  function isCustomPreset(p) { return p === 'custom' || isSlotPreset(p); }
  function slotIdOf(p) { return isSlotPreset(p) ? p.slice(5) : null; }
  function findSlot(id) {
    for (var i = 0; i < state.slots.length; i++) {
      if (state.slots[i].id === id) return state.slots[i];
    }
    return null;
  }
  function getPresetLabel(p) {
    if (p === 'bypass') return '原厂直出';
    if (p === 'custom') return '经典自定义';
    for (var i = 0; i < BUILTIN_PRESETS.length; i++) {
      if (BUILTIN_PRESETS[i].id === p) return BUILTIN_PRESETS[i].name;
    }
    if (isSlotPreset(p)) {
      var s = findSlot(slotIdOf(p));
      return s ? s.name : ('自定义 ' + slotIdOf(p));
    }
    return p || 'K1 进化版';
  }
  function frameLabel(fm) {
    if (fm === 10) return '低延迟';
    if (fm === 40) return '高解析';
    if (fm === 20) return '均衡';
    return '';
  }
  function mbcModeLabel(m) {
    if (m === 'night') return '夜间均衡';
    if (m === 'cinema') return '影院对白';
    if (m === 'standard') return '标准';
    return '';
  }
  function fmtBalance(val, isLand) {
    var n = Number(val || 0);
    if (Math.abs(n) < 0.05) return '居中';
    var side = isLand ? (n > 0 ? '左 +' : '右 +') : (n > 0 ? '上 +' : '下 +');
    return side + Math.abs(n).toFixed(1) + ' dB';
  }
  function avatarChar(label) {
    var s = String(label || '?').trim();
    if (!s) return '?';
    return String.fromCodePoint(s.codePointAt(0)).toUpperCase();
  }
  function showToast(msg, cls) {
    var el = $('toast');
    el.textContent = msg;
    el.className = 'toast' + (cls ? ' ' + cls : '');
    clearTimeout(el._t);
    el._t = setTimeout(function () { el.classList.add('hidden'); }, 3000);
  }

  /* ========================================================= 主题与参考曲线偏好 */
  function initPrefs() {
    var savedTheme = null, savedRef = null, savedStack = null, savedLegend = null;
    try {
      savedTheme = localStorage.getItem('spkeq_theme');
      savedRef = localStorage.getItem('spkeq_ref_curve');
      savedStack = localStorage.getItem('spkeq_stack_view');
      savedLegend = localStorage.getItem('spkeq_legend_show');
    } catch (_) {}
    if (!savedTheme) {
      savedTheme = (window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches) ? 'light' : 'dark';
    }
    if (savedRef && ['music', 'common', 'flat', 'none'].indexOf(savedRef) >= 0) {
      state.refCurve = savedRef;
    }
    if (savedStack === '1') state.stackView = true;
    if (savedLegend === '0') state.legendVisible = false;
    $('selRefCurve').value = state.refCurve;
    applyTheme(savedTheme);
  }

  function applyTheme(t) {
    document.documentElement.setAttribute('data-theme', t);
    $('btnTheme').textContent = t === 'dark' ? '☀' : '☾';
    try { localStorage.setItem('spkeq_theme', t); } catch (_) {}
    drawCanvas();
  }

  /* ========================================================= 撤销 / 重做 */
  function cloneNodes(list) {
    return (list || []).map(function (n) {
      return { f: n.f, g: n.g, q: n.q, t: n.t || 'PK', on: n.on !== false };
    });
  }
  function resetHistory() {
    state.undoStack = [];
    state.redoStack = [];
    syncUndoButtons();
  }
  function pushHistory() {
    var snap = JSON.stringify(state.nodes);
    if (state.undoStack.length && state.undoStack[state.undoStack.length - 1] === snap) return;
    state.undoStack.push(snap);
    if (state.undoStack.length > MAX_HISTORY) state.undoStack.shift();
    state.redoStack = [];
    syncUndoButtons();
  }
  function doUndo() {
    if (!state.undoStack.length) return;
    state.redoStack.push(JSON.stringify(state.nodes));
    state.nodes = JSON.parse(state.undoStack.pop());
    if (state.selIdx >= state.nodes.length) state.selIdx = Math.max(0, state.nodes.length - 1);
    syncUndoButtons();
    renderWorkbench();
    drawCanvas();
    saveNodesNow();
  }
  function doRedo() {
    if (!state.redoStack.length) return;
    state.undoStack.push(JSON.stringify(state.nodes));
    state.nodes = JSON.parse(state.redoStack.pop());
    if (state.selIdx >= state.nodes.length) state.selIdx = Math.max(0, state.nodes.length - 1);
    syncUndoButtons();
    renderWorkbench();
    drawCanvas();
    saveNodesNow();
  }
  function syncUndoButtons() {
    $('btnUndo').disabled = state.undoStack.length === 0;
    $('btnRedo').disabled = state.redoStack.length === 0;
  }

  /* ========================================================= Root 桥接 */
  function findBridgeObj() {
    var names = ['ksu', 'KsuBridge', 'apatch', 'mmrl'];
    for (var i = 0; i < names.length; i++) {
      var o = window[names[i]];
      if (o && typeof o.exec === 'function') return { name: names[i], obj: o };
    }
    return null;
  }

  var cbSeq = 0;
  function rawExec(cmd, form, bridgeObj, timeoutMs) {
    return new Promise(function (resolve) {
      var settled = false;
      function finish(code, stdout, stderr) {
        if (settled) return;
        settled = true;
        resolve({ code: Number(code || 0), stdout: String(stdout || ''), stderr: String(stderr || '') });
      }
      var timer = setTimeout(function () { finish(-99, '', 'timeout'); }, timeoutMs || 6000);
      function done(code, out, err) {
        clearTimeout(timer);
        if (typeof code === 'object' && code !== null) {
          finish(code.errno != null ? code.errno : code.code, code.stdout || code.out, code.stderr || code.err);
        } else {
          finish(code, out, err);
        }
      }
      try {
        if (form === 'name3-json') {
          var cbName = '__spkeq_cb_' + (++cbSeq) + '_' + Date.now();
          window[cbName] = function (c, o, e) {
            try { delete window[cbName]; } catch (_) {}
            done(c, o, e);
          };
          bridgeObj.exec(cmd, '{"cwd":"/"}', cbName);
        } else if (form === 'fn3-json') {
          bridgeObj.exec(cmd, '{"cwd":"/"}', done);
        } else if (form === 'fn2') {
          bridgeObj.exec(cmd, done);
        } else if (form === 'obj3') {
          bridgeObj.exec(cmd, { cwd: '/' }, done);
        } else {
          var r = bridgeObj.exec(cmd);
          if (r && typeof r.then === 'function') r.then(done, function (e) { done(-1, '', String(e)); });
          else if (typeof r === 'string') done(0, r, '');
        }
      } catch (e) {
        clearTimeout(timer);
        finish(-1, '', String(e));
      }
    });
  }

  async function initBridge() {
    var b = findBridgeObj();
    if (!b) {
      $('bridgeInfo').textContent = '预览模式（未检测到 KernelSU / APatch Root 桥接）';
      $('statusSub').textContent = '本地预览 · 可直接体验曲线与调音台';
      return false;
    }
    var forms = ['name3-json', 'fn3-json', 'fn2', 'obj3', 'direct'];
    for (var i = 0; i < forms.length; i++) {
      var res = await rawExec('echo SPKEQ_OK', forms[i], b.obj, 5000);
      if (res.code === 0 && res.stdout.indexOf('SPKEQ_OK') >= 0) {
        state.bridgeName = b.name;
        state.bridgeForm = forms[i];
        break;
      }
    }
    if (!state.bridgeForm) {
      $('bridgeInfo').textContent = 'Root 桥接握手失败';
      return false;
    }
    var probeCmd = 'for p in ' + BIN_CANDIDATES.join(' ') + '; do [ -x "$p" ] && echo "$p" && break; done';
    var pr = await execShell(probeCmd);
    var p = pr.stdout.trim().split('\n')[0];
    if (p) state.bin = p;
    $('bridgeInfo').textContent = '已连接 ' + state.bridgeName + ' (' + state.bridgeForm + ')';
    return !!state.bin;
  }

  function execShell(cmd, timeoutMs) {
    var b = findBridgeObj();
    if (!b || !state.bridgeForm) return Promise.resolve({ code: -1, stdout: '', stderr: 'no bridge' });
    return rawExec(cmd, state.bridgeForm, b.obj, timeoutMs);
  }
  function spkeq(args, timeoutMs) {
    if (!state.bin) return Promise.resolve({ code: -1, stdout: '', stderr: 'preview' });
    return execShell('sh "' + state.bin + '" ' + args, timeoutMs);
  }
  function toBase64(str) {
    var bytes = new TextEncoder().encode(str);
    var bin = '';
    for (var i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin);
  }

  /* ========================================================= Biquad 原厂参考曲线求值 */
  function evalBiquadChainDb(chain, f) {
    var w = 2 * Math.PI * f / 48000;
    var c1 = Math.cos(w), s1 = -Math.sin(w);
    var c2 = Math.cos(2 * w), s2 = -Math.sin(2 * w);
    var mag2 = 1.0;
    for (var i = 0; i < chain.length; i++) {
      var b = chain[i];
      var nr = b[0] + b[1] * c1 + b[2] * c2;
      var ni = b[1] * s1 + b[2] * s2;
      var dr = 1.0 + b[3] * c1 + b[4] * c2;
      var di = b[3] * s1 + b[4] * s2;
      var num = nr * nr + ni * ni;
      var den = dr * dr + di * di;
      mag2 *= num / Math.max(den, 1e-24);
    }
    return 10 * Math.log10(Math.max(mag2, 1e-18));
  }

  function evalStockDb(mode, f, which) {
    var entry = STOCK_BIQUADS[mode];
    if (!entry) return 0;
    if (which === 'top') return evalBiquadChainDb(entry.L, f);
    if (which === 'bot') return evalBiquadChainDb(entry.R, f);
    return 0.5 * (evalBiquadChainDb(entry.L, f) + evalBiquadChainDb(entry.R, f));
  }

  var stockGridCache = {};
  var DENSE_STEPS = 200;
  function getDenseFreqs() {
    if (!stockGridCache._f) {
      var arr = new Float64Array(DENSE_STEPS + 1);
      for (var i = 0; i <= DENSE_STEPS; i++) {
        arr[i] = Math.pow(10, LOG_MIN + (i / DENSE_STEPS) * (LOG_MAX - LOG_MIN));
      }
      stockGridCache._f = arr;
    }
    return stockGridCache._f;
  }
  function getStockDense(mode, which) {
    var key = mode + '_' + (which || 'avg');
    if (!stockGridCache[key]) {
      var fs = getDenseFreqs();
      var out = new Float64Array(fs.length);
      for (var i = 0; i < fs.length; i++) out[i] = evalStockDb(mode, fs[i], which);
      stockGridCache[key] = out;
    }
    return stockGridCache[key];
  }

  /* ========================================================= PEQ 数学求值（与 Java 引擎一致） */
  function evalSingleNode(n, f) {
    if (n.on === false) return 0;
    var fs = Math.max(f, 1);
    var fc = Math.max(n.f, 15);
    var q = Math.max(0.3, n.q || 1.4);
    var t = n.t || 'PK';
    if (t === 'PK') {
      if (Math.abs(n.g) < 1e-4) return 0;
      var x = q * (fs / fc - fc / fs);
      return n.g / (1 + x * x);
    }
    if (t === 'LS') {
      if (Math.abs(n.g) < 1e-4) return 0;
      var uL = (Math.log(fc / fs) / Math.LN2) * q * 2;
      return n.g * 0.5 * (1 + Math.tanh(uL));
    }
    if (t === 'HS') {
      if (Math.abs(n.g) < 1e-4) return 0;
      var uH = (Math.log(fs / fc) / Math.LN2) * q * 2;
      return n.g * 0.5 * (1 + Math.tanh(uH));
    }
    if (t === 'HP') {
      var r = fc / fs, r4 = r * r; r4 *= r4;
      return Math.max(-24, 20 * Math.log10(1 / Math.sqrt(1 + r4) + 1e-12));
    }
    if (t === 'LP') {
      var r2 = fs / fc, r4p = r2 * r2; r4p *= r4p;
      return Math.max(-24, 20 * Math.log10(1 / Math.sqrt(1 + r4p) + 1e-12));
    }
    return 0;
  }

  function evalAllNodes(nodes, f) {
    var sum = 0;
    for (var i = 0; i < nodes.length; i++) sum += evalSingleNode(nodes[i], f);
    return Math.max(-24, Math.min(15, sum));
  }

  /* 支持解析：#OFF 禁用行 / 水月雨 APO / AutoEQ / 原生 freq:gain[:Q[:type]] */
  function parseEqText(txt) {
    var out = [];
    var lines = String(txt || '').split('\n');
    for (var i = 0; i < lines.length; i++) {
      var ln = lines[i].trim();
      if (!ln) continue;

      var isMutedLine = false;
      if (ln.indexOf('#OFF ') === 0 || ln.indexOf('#OFF\t') === 0) {
        isMutedLine = true;
        ln = ln.slice(5).trim();
      } else if (ln.charAt(0) === '#') {
        continue;
      }

      var m = ln.match(/Filter\s+\d+\s*:\s*(ON|OFF)\s+(PK|LSC|LS|HSC|HS|HP|LP)\s+Fc\s+([\d.]+)\s*Hz(?:\s+Gain\s+([-\d.]+)\s*dB)?(?:\s+Q\s+([\d.]+))?/i);
      if (m) {
        var ty = m[2].toUpperCase();
        if (ty === 'LSC') ty = 'LS';
        if (ty === 'HSC') ty = 'HS';
        out.push({
          f: Math.max(20, Math.min(20000, Math.round(parseFloat(m[3])))),
          g: Math.max(GAIN_MIN, Math.min(GAIN_MAX, parseFloat(m[4] || '0'))),
          q: Math.max(0.3, Math.min(10, parseFloat(m[5] || '1.4'))),
          t: ty,
          on: !isMutedLine && m[1].toUpperCase() === 'ON'
        });
        continue;
      }

      var parts = ln.split(':');
      if (parts.length >= 2) {
        var f = parseFloat(parts[0].trim());
        var g = parseFloat(parts[1].trim());
        if (!isFinite(f) || !isFinite(g) || f < 15 || f > 24000) continue;
        var q = parts.length >= 3 && parts[2].trim() ? parseFloat(parts[2].trim()) : 1.4;
        var t = parts.length >= 4 && parts[3].trim() ? parts[3].trim().toUpperCase() : 'PK';
        if (['PK', 'LS', 'HS', 'HP', 'LP'].indexOf(t) < 0) t = 'PK';
        out.push({
          f: Math.max(20, Math.min(20000, Math.round(f))),
          g: Math.max(GAIN_MIN, Math.min(GAIN_MAX, g)),
          q: Math.max(0.3, Math.min(10, isFinite(q) ? q : 1.4)),
          t: t,
          on: !isMutedLine
        });
      }
    }
    return out.slice(0, 20);
  }

  function serializeNodesConf(nodes) {
    return nodes.map(function (n) {
      var prefix = (n.on === false) ? '#OFF ' : '';
      return prefix + Math.round(n.f) + ':' + Number(n.g).toFixed(1) + ':' + Number(n.q).toFixed(2) + ':' + (n.t || 'PK');
    }).join('\n') + '\n';
  }

  function serializeNodesApo(nodes) {
    return nodes.map(function (n, idx) {
      return 'Filter ' + (idx + 1) + ': ' + (n.on === false ? 'OFF ' : 'ON ')
        + (n.t || 'PK') + ' Fc ' + Math.round(n.f)
        + ' Hz Gain ' + Number(n.g).toFixed(1) + ' dB Q ' + Number(n.q).toFixed(2);
    }).join('\n');
  }

  function cloneBlueprint(name) {
    if (name === 'flat') return make12BandFlat();
    return cloneNodes(PRESET_BLUEPRINTS[name] || PRESET_BLUEPRINTS.k1_evo);
  }

  function make12BandFlat() {
    return GEQ_FREQS.map(function (f) { return { f: f, g: 0, q: 1.4, t: 'PK', on: true }; });
  }

  function fmtFreq(f) {
    if (f >= 1000) return (f / 1000).toFixed(f >= 10000 ? 1 : 2).replace(/\.?0+$/, '') + 'k';
    return Math.round(f) + '';
  }

  function freqStepFor(f) {
    if (f < 100) return 1;
    if (f < 500) return 5;
    if (f < 2000) return 10;
    if (f < 8000) return 50;
    return 100;
  }

  function loadNodesForPreset(presetKey, force) {
    if (!isCustomPreset(presetKey)) return;
    if (!force && state.loadedSlotKey === presetKey && state.nodes.length > 0) return;
    var raw = '';
    if (isSlotPreset(presetKey)) {
      var s = findSlot(slotIdOf(presetKey));
      raw = s ? (s.conf || '') : '';
    } else {
      raw = state.legacyConf || '';
    }
    var parsed = parseEqText(raw);
    state.nodes = parsed.length ? parsed : make12BandFlat();
    state.selIdx = 0;
    state.loadedSlotKey = presetKey;
    resetHistory();
  }

  /* 与 DynEqService.computeDsp 严格一致的实时预设净频响求值（方案 A：切预设 0ms 无跳变直出双扬曲线） */
  function dspBell(f, fc, g, q) {
    var fs = Math.max(f, 1);
    var x = q * (fs / fc - fc / fs);
    return g / (1 + x * x);
  }
  function dspHighShelf(f, fc, g, slope) {
    var u = (Math.log(Math.max(f, 1) / fc) / Math.LN2) * slope * 2;
    return g * 0.5 * (1 + Math.tanh(u));
  }
  function dspHpf4(f, fc) {
    if (fc <= 1) return 0;
    if (f < 1) return -24;
    var r = fc / f, r8 = r * r; r8 *= r8; r8 *= r8;
    return Math.max(-24, 20 * Math.log10(1 / Math.sqrt(1 + r8) + 1e-12));
  }
  function dspPreEqDb(f, speakerMode, hpfFc, preset) {
    var fc = (hpfFc > 1 && speakerMode === 1) ? (hpfFc + 10) : hpfFc;
    var g = dspHpf4(f, fc);
    if (preset === 'k1_evo') {
      if (speakerMode === 1) return g + dspBell(f, 760, -5.8, 2.2) + dspBell(f, 560, -3.2, 1.6) + dspBell(f, 3600, -0.4, 1.4);
      if (speakerMode === 2) return g + dspBell(f, 715, -5.5, 2.2) + dspBell(f, 540, -3.5, 1.6);
      return g + dspBell(f, 735, -5.6, 2.1) + dspBell(f, 550, -3.4, 1.6);
    }
    if (speakerMode === 1) {
      return g + dspBell(f, 460, 2.0, 0.90) + dspBell(f, 1380, -0.9, 1.55)
        + dspBell(f, 3600, 2.1, 1.45) + dspBell(f, 5400, -2.0, 2.55)
        + dspBell(f, 9550, 3.0, 2.75) + dspBell(f, 12600, -1.2, 2.20);
    }
    if (speakerMode === 2) {
      return g + dspBell(f, 450, -2.4, 0.90) + dspBell(f, 885, -2.9, 2.65)
        + dspBell(f, 3880, -3.1, 1.95) + dspBell(f, 5420, 3.0, 2.40)
        + dspBell(f, 9600, -2.6, 2.55) + dspHighShelf(f, 11600, 2.4, 1.20);
    }
    return g + dspBell(f, 455, -0.2, 0.90) + dspBell(f, 885, -1.5, 2.60)
      + dspBell(f, 3800, -0.6, 1.80) + dspBell(f, 5410, 0.6, 2.40);
  }
  function dspPostEqDb(f, preset) {
    if (preset === 'bass') {
      return dspBell(f, 180, 5.8, 0.95) + dspBell(f, 290, 4.2, 1.10) + dspBell(f, 920, -2.6, 1.45)
        + dspBell(f, 2250, 0.8, 1.35) + dspBell(f, 3800, -1.5, 1.40) + dspHighShelf(f, 9500, -2.2, 1.10);
    }
    if (preset === 'balanced') {
      return dspBell(f, 210, 4.2, 0.98) + dspBell(f, 390, 2.0, 1.10) + dspBell(f, 920, -2.2, 1.55)
        + dspBell(f, 2250, 2.0, 1.25) + dspBell(f, 5500, 2.0, 2.00)
        + dspBell(f, 8950, 3.2, 1.50) + dspHighShelf(f, 12200, 1.2, 1.15);
    }
    if (preset === 'punch') {
      return dspBell(f, 185, 6.0, 1.00) + dspBell(f, 310, 2.8, 1.15)
        + dspBell(f, 950, -3.0, 1.25) + dspBell(f, 1550, -1.8, 1.35)
        + dspBell(f, 5400, 3.2, 1.50) + dspBell(f, 8800, 5.2, 1.40) + dspHighShelf(f, 12000, 3.5, 1.15);
    }
    if (preset === 'vocal') {
      return dspBell(f, 180, -2.2, 1.05) + dspBell(f, 420, -2.4, 1.30)
        + dspBell(f, 1900, 3.8, 1.20) + dspBell(f, 2850, 4.2, 1.35)
        + dspBell(f, 6500, -2.8, 1.70) + dspHighShelf(f, 11000, -3.2, 1.15);
    }
    return dspBell(f, 188, 5.8, 1.35) + dspBell(f, 340, 0.8, 1.8)
      + dspBell(f, 1950, 3.2, 1.45) + dspBell(f, 3300, 3.8, 1.9)
      + dspBell(f, 4500, 1.0, 2.8) + dspBell(f, 5350, -3.4, 2.4)
      + dspBell(f, 8000, 5.4, 1.65) + dspHighShelf(f, 13000, 2.0, 1.3);
  }
  function evalPresetNetDb(preset, f, speakerMode, st) {
    var s = st || {};
    var maxVol = (s.maxVolume > 0) ? s.maxVolume : 160;
    var vol = (s.volume != null) ? s.volume : 110;
    var v160 = Math.max(0, Math.min(160, vol * 160 / maxVol));
    var baseHpf = (s.hpfHz != null) ? Number(s.hpfHz) : 115;
    if (preset === 'vocal' && baseHpf > 0 && baseHpf < 135) baseHpf = 135;
    else if (preset === 'bass' && baseHpf > 95) baseHpf = Math.max(95, baseHpf - 20);

    var isExt = !!s.externalRoute;
    var volAdapt = !isExt && (s.volAdapt !== false);
    var effHpf = isExt ? 0 : baseHpf, lowF = 0, hiF = 0;
    if (volAdapt) {
      if (v160 < 95) lowF = Math.max(0, Math.min(1, (95 - v160) / 65));
      else if (v160 > 102) {
        hiF = Math.max(0, Math.min(1, (v160 - 102) / 58));
        if (effHpf > 0) effHpf += (preset === 'bass' ? 38 : 28) * hiF;
      }
    }
    var pre = isExt ? 0 : Math.max(-24, Math.min(12, dspPreEqDb(f, speakerMode, effHpf, preset)));
    var post = dspPostEqDb(f, preset);
    var isK1 = (preset === 'k1_evo');
    var adaptLoF = isK1 ? 185 : (preset === 'bass' ? 180 : 210);
    var adaptHiF = isK1 ? 8200 : 9000;
    var adaptCutLoF = isK1 ? 175 : (preset === 'bass' ? 170 : 200);
    var adaptCutHiF = isK1 ? 8000 : 9000;
    if (lowF > 0) {
      post += lowF * (dspBell(f, adaptLoF, preset === 'bass' ? 2.2 : 2.5, 1.1) + dspBell(f, adaptHiF, 1.4, 1.2));
    } else if (hiF > 0) {
      post -= hiF * (dspBell(f, adaptCutLoF, preset === 'bass' ? 2.8 : 2.2, 1.1) + dspBell(f, adaptCutHiF, 1.6, 1.35));
      if (isK1) post -= hiF * dspBell(f, 3300, 1.4, 1.8);
    }
    var bt = Number(s.bassTrim || 0), mt = Number(s.midTrim || 0), tt = Number(s.trebleTrim || 0);
    if (Math.abs(bt) > 0.01) post += dspBell(f, 190, bt, 1.05);
    if (Math.abs(mt) > 0.01) post += dspBell(f, 2200, mt, 0.85);
    if (Math.abs(tt) > 0.01) post += dspHighShelf(f, 6500, tt, 1.0);
    post = Math.max(-18, Math.min(14, post));
    return pre + post;
  }
  function isCustomEditing() {
    return isCustomPreset(state.preset) && state.editingCustom;
  }
  function evalCustomNetDb(nodes, f, speakerMode, st) {
    var s = st || {};
    var maxVol = (s.maxVolume > 0) ? s.maxVolume : 160;
    var vol = (s.volume != null) ? s.volume : 110;
    var v160 = Math.max(0, Math.min(160, vol * 160 / maxVol));
    var isExt = !!s.externalRoute;
    var effHpf = isExt ? 0 : ((s.hpfHz != null) ? Number(s.hpfHz) : 115);
    var volAdapt = !isExt && (s.volAdapt !== false);
    var lowF = 0, hiF = 0;
    if (volAdapt) {
      if (v160 < 95) lowF = Math.max(0, Math.min(1, (95 - v160) / 65));
      else if (v160 > 102) {
        hiF = Math.max(0, Math.min(1, (v160 - 102) / 58));
        if (effHpf > 0) effHpf += 28 * hiF;
      }
    }
    var preRaw = isExt ? 0 : ((speakerMode === 0) ? dspHpf4(f, effHpf) : dspPreEqDb(f, speakerMode, effHpf, 'custom'));
    var pre = Math.max(-24, Math.min(12, preRaw));
    var post = evalAllNodes(nodes, f);
    if (lowF > 0) {
      post += lowF * (dspBell(f, 210, 2.5, 1.1) + dspBell(f, 9000, 1.4, 1.2));
    } else if (hiF > 0) {
      post -= hiF * (dspBell(f, 200, 2.2, 1.1) + dspBell(f, 9000, 1.6, 1.35));
    }
    var bt = Number(s.bassTrim || 0), mt = Number(s.midTrim || 0), tt = Number(s.trebleTrim || 0);
    if (Math.abs(bt) > 0.01) post += dspBell(f, 190, bt, 1.05);
    if (Math.abs(mt) > 0.01) post += dspBell(f, 2200, mt, 0.85);
    if (Math.abs(tt) > 0.01) post += dspHighShelf(f, 6500, tt, 1.0);
    post = Math.max(-18, Math.min(14, post));
    return pre + post;
  }

  /* ========================================================= Canvas 坐标与 MOONDROP 精密绘制 */
  var PAD = { l: 34, r: 12, t: 15, b: 22 };
  var F_MIN = 20, F_MAX = 20000;
  var LOG_MIN = Math.log10(F_MIN), LOG_MAX = Math.log10(F_MAX);

  function dbRange() {
    var isStock = (state.refCurve === 'music' || state.refCurve === 'common');
    if (isStock && state.stackView) return { min: -20, max: 12, ticks: [-18, -12, -6, 0, 6, 12] };
    return { min: -16, max: 12, ticks: [-12, -6, 0, 6, 12] };
  }

  function canvasGeom() {
    var cv = $('eqCanvas');
    var w = cv.clientWidth || 320;
    var h = cv.clientHeight || 236;
    var rng = dbRange();
    return { cv: cv, w: w, h: h, pw: w - PAD.l - PAD.r, ph: h - PAD.t - PAD.b, min: rng.min, max: rng.max, ticks: rng.ticks };
  }
  function xOf(f, g) {
    var lf = Math.log10(Math.max(F_MIN, Math.min(F_MAX, f)));
    return PAD.l + g.pw * (lf - LOG_MIN) / (LOG_MAX - LOG_MIN);
  }
  function fOf(x, g) {
    var frac = Math.max(0, Math.min(1, (x - PAD.l) / g.pw));
    return Math.pow(10, LOG_MIN + frac * (LOG_MAX - LOG_MIN));
  }
  function yOf(db, g) {
    return PAD.t + g.ph * (g.max - db) / (g.max - g.min);
  }
  function dbOf(y, g) {
    var frac = Math.max(0, Math.min(1, (y - PAD.t) / g.ph));
    return g.max - frac * (g.max - g.min);
  }
  function cssVar(name) {
    return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  }

  var MINOR_TICKS = [30, 40, 60, 70, 80, 90, 300, 400, 600, 700, 800, 900, 3000, 4000, 6000, 7000, 8000, 9000];
  var MAJOR_TICKS = [
    [20, '20Hz'], [50, '50Hz'], [100, '100Hz'], [200, '200Hz'],
    [500, '500Hz'], [1000, '1kHz'], [2000, '2kHz'], [5000, '5kHz'],
    [10000, '10kHz'], [20000, '20kHz']
  ];

  function syncLegendUi() {
    var isEditing = isCustomEditing();
    var hasRef = state.refCurve !== 'none';
    var isStock = (state.refCurve === 'music' || state.refCurve === 'common');
    var st = (state.data && state.data.status) || {};

    $('btnStackView').classList.toggle('hidden', !isStock);
    $('btnStackView').classList.toggle('active', isStock && state.stackView);
    $('btnLegendShow').classList.toggle('active', state.legendVisible);

    $('lgRefItem').classList.toggle('hidden', !hasRef);
    $('lgRefItem').classList.toggle('muted', !state.showRef);
    $('lgRefText').textContent = isStock ? '原厂上扬' : '平直 0dB';

    $('lgRefBotItem').classList.toggle('hidden', !isStock);
    $('lgRefBotItem').classList.toggle('muted', !state.showRefBot);

    var isExt = !!st.externalRoute;
    var showBotOption = !isEditing && !isExt && st.asym !== false;
    $('lgBotItem').classList.toggle('hidden', !showBotOption);
    $('lgBotItem').classList.toggle('muted', !state.showBot);

    if (isStock && state.stackView) {
      $('lgMainText').textContent = isEditing ? '叠加目标' : (showBotOption ? '叠加 (上扬)' : '叠加总响应');
    } else {
      $('lgMainText').textContent = isEditing ? '目标 EQ' : (isExt ? '耳机纯净 EQ' : (showBotOption ? '上扬校准' : '当前音效'));
    }
    $('floatLegend').classList.toggle('hidden', !state.legendVisible);
  }

  function interpSample(xs, ys, f) {
    if (f <= xs[0]) return ys[0];
    var last = xs.length - 1;
    if (f >= xs[last]) return ys[last];
    var lo = 0, hi = last;
    while (hi - lo > 1) {
      var mid = (lo + hi) >> 1;
      if (xs[mid] <= f) lo = mid; else hi = mid;
    }
    var t = (Math.log(f) - Math.log(xs[lo])) / Math.max(1e-9, Math.log(xs[hi]) - Math.log(xs[lo]));
    return ys[lo] + (ys[hi] - ys[lo]) * t;
  }

  function drawCanvas() {
    syncLegendUi();
    var g = canvasGeom();
    var cv = g.cv;
    var dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    if (cv.width !== Math.round(g.w * dpr) || cv.height !== Math.round(g.h * dpr)) {
      cv.width = Math.round(g.w * dpr);
      cv.height = Math.round(g.h * dpr);
    }
    var ctx = cv.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, g.w, g.h);

    var cMajor = cssVar('--grid-major');
    var cMinor = cssVar('--grid-minor');
    var cZero = cssVar('--grid-zero');
    var cText = cssVar('--text-3');
    var cMain = cssVar('--curve-main');
    var cMainFill = cssVar('--curve-main-fill');
    var cMainFillMid = cssVar('--curve-main-fill-mid');
    var cNodeFill = cssVar('--curve-node-fill');
    var cBot = cssVar('--curve-bot');
    var cRef = cssVar('--curve-ref');
    var cRefBot = cssVar('--curve-ref-bot') || cRef;
    var cGraph = cssVar('--graph-bg');
    var cInkInv = cssVar('--ink-inv');

    // 1) 对数次网格虚线（还原 MOONDROP 精密声学网格）
    ctx.save();
    ctx.lineWidth = 1;
    ctx.strokeStyle = cMinor;
    ctx.setLineDash([2, 4]);
    MINOR_TICKS.forEach(function (ft) {
      var x = Math.round(xOf(ft, g)) + 0.5;
      ctx.beginPath();
      ctx.moveTo(x, PAD.t);
      ctx.lineTo(x, PAD.t + g.ph);
      ctx.stroke();
    });

    // 2) 主垂直对数网格与刻度
    ctx.font = '9.5px ui-monospace, Menlo, monospace';
    ctx.fillStyle = cText;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    MAJOR_TICKS.forEach(function (t, idx) {
      var x = Math.round(xOf(t[0], g)) + 0.5;
      ctx.beginPath();
      ctx.strokeStyle = (idx === 0 || idx === MAJOR_TICKS.length - 1) ? cMajor : cMajor;
      ctx.setLineDash((idx === 0) ? [] : [3, 3]);
      ctx.moveTo(x, PAD.t);
      ctx.lineTo(x, PAD.t + g.ph);
      ctx.stroke();
      // 窄屏统一去掉 Hz 后缀保持间距清爽一致
      ctx.textAlign = (idx === 0) ? 'left' : (idx === MAJOR_TICKS.length - 1 ? 'right' : 'center');
      var lbl = (g.w < 440) ? t[1].replace('Hz', '') : t[1];
      ctx.fillText(lbl, x, PAD.t + g.ph + 5);
    });

    // 3) 水平 dB 虚线网格与刻度
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    g.ticks.forEach(function (d) {
      var y = Math.round(yOf(d, g)) + 0.5;
      ctx.beginPath();
      ctx.strokeStyle = (d === 0) ? cZero : cMajor;
      ctx.setLineDash((d === 0) ? [] : [3, 3]);
      ctx.moveTo(PAD.l, y);
      ctx.lineTo(g.w - PAD.r, y);
      ctx.stroke();
      ctx.fillText((d > 0 ? '+' : '') + d, PAD.l - 5, y);
    });
    ctx.restore();

    // 裁剪绘图区域，让原厂 <60Hz 滚降自然平滑滑出底边
    ctx.save();
    ctx.beginPath();
    ctx.rect(PAD.l, PAD.t, g.pw, g.ph);
    ctx.clip();

    var denseF = getDenseFreqs();
    var isStockRef = (state.refCurve === 'music' || state.refCurve === 'common');
    var stackOn = isStockRef && state.stackView;

    // 4) 可选对照曲线（原厂音乐/通用：独立上下扬双线；或平直 0dB）
    if (state.refCurve === 'flat' && state.showRef) {
      ctx.save();
      var y0 = yOf(0, g);
      ctx.beginPath();
      ctx.moveTo(PAD.l, y0);
      ctx.lineTo(PAD.l + g.pw, y0);
      ctx.strokeStyle = cRef;
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.restore();
    } else if (isStockRef) {
      if (state.showRefBot) {
        var refBotArr = getStockDense(state.refCurve, 'bot');
        ctx.save();
        ctx.beginPath();
        for (var rb = 0; rb < denseF.length; rb++) {
          var rbx = xOf(denseF[rb], g);
          var rby = yOf(refBotArr[rb], g);
          if (rb === 0) ctx.moveTo(rbx, rby); else ctx.lineTo(rbx, rby);
        }
        ctx.setLineDash([2, 3]);
        ctx.strokeStyle = cRefBot;
        ctx.lineWidth = 1.3;
        ctx.lineJoin = 'round';
        ctx.stroke();
        ctx.restore();
      }
      if (state.showRef) {
        var refTopArr = getStockDense(state.refCurve, 'top');
        ctx.save();
        ctx.beginPath();
        for (var r = 0; r < denseF.length; r++) {
          var rx = xOf(denseF[r], g);
          var ry = yOf(refTopArr[r], g);
          if (r === 0) ctx.moveTo(rx, ry); else ctx.lineTo(rx, ry);
        }
        ctx.setLineDash([5, 4]);
        ctx.strokeStyle = cRef;
        ctx.lineWidth = 1.55;
        ctx.lineJoin = 'round';
        ctx.stroke();
        ctx.restore();
      }
    }

    var isCustom = isCustomPreset(state.preset);
    var isEditing = isCustomEditing();
    var st = (state.data && state.data.status) || null;

    if (isEditing && state.nodes.length > 0) {
      var stockAvg = stackOn ? getStockDense(state.refCurve, 'avg') : null;
      var sel = state.nodes[state.selIdx];

      // 选中单段滤波器阴影贡献
      if (sel && sel.on !== false) {
        ctx.beginPath();
        for (var i = 0; i < denseF.length; i++) {
          var baseS = stockAvg ? stockAvg[i] : 0;
          var xi = xOf(denseF[i], g);
          var yi = yOf(baseS + evalSingleNode(sel, denseF[i]), g);
          if (i === 0) ctx.moveTo(xi, yi); else ctx.lineTo(xi, yi);
        }
        for (var ib = denseF.length - 1; ib >= 0; ib--) {
          ctx.lineTo(xOf(denseF[ib], g), yOf(stockAvg ? stockAvg[ib] : 0, g));
        }
        ctx.closePath();
        ctx.fillStyle = cNodeFill;
        ctx.fill();
      }

      // 合成主曲线 + 柔和渐变填充
      ctx.beginPath();
      for (var j = 0; j < denseF.length; j++) {
        var valJ = evalAllNodes(state.nodes, denseF[j]) + (stockAvg ? stockAvg[j] : 0);
        var xj = xOf(denseF[j], g);
        var yj = yOf(valJ, g);
        if (j === 0) ctx.moveTo(xj, yj); else ctx.lineTo(xj, yj);
      }
      ctx.strokeStyle = cMain;
      ctx.lineWidth = 2.3;
      ctx.lineJoin = 'round';
      ctx.stroke();

      if (!stackOn) {
        var grad = ctx.createLinearGradient(0, PAD.t, 0, PAD.t + g.ph);
        grad.addColorStop(0, cMainFill);
        grad.addColorStop(0.65, cMainFillMid);
        grad.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.lineTo(xOf(F_MAX, g), yOf(0, g));
        ctx.lineTo(xOf(F_MIN, g), yOf(0, g));
        ctx.closePath();
        ctx.fillStyle = grad;
        ctx.fill();
      }

      ctx.restore(); // 解除裁剪以便边缘节点圆圈完整显示

      // 绘制可拖拽编号节点
      for (var k = 0; k < state.nodes.length; k++) {
        var nd = state.nodes[k];
        var isOff = (nd.on === false);
        var isSel = (k === state.selIdx);
        var nx = xOf(nd.f, g);
        var rawYDb = ((nd.t === 'HP' || nd.t === 'LP') ? 0 : nd.g)
          + (stackOn ? evalStockDb(state.refCurve, nd.f, 'avg') : 0);
        var clampedDb = Math.max(g.min + 0.8, Math.min(g.max - 0.8, rawYDb));
        var ny = yOf(clampedDb, g);
        var rad = isSel ? 10 : 7.5;

        ctx.save();
        if (isOff) ctx.globalAlpha = 0.32;
        if (isSel) {
          ctx.beginPath();
          ctx.arc(nx, ny, 15.5, 0, Math.PI * 2);
          ctx.fillStyle = cNodeFill;
          ctx.fill();
        }
        ctx.beginPath();
        ctx.arc(nx, ny, rad, 0, Math.PI * 2);
        ctx.fillStyle = isSel ? cMain : cGraph;
        ctx.fill();
        ctx.lineWidth = isSel ? 2 : 1.7;
        ctx.strokeStyle = cMain;
        ctx.stroke();

        ctx.font = (isSel ? '700 9.5px ' : '600 8.5px ') + 'ui-monospace, -apple-system, sans-serif';
        ctx.fillStyle = isSel ? cInkInv : cMain;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(String(k + 1), nx, ny + 0.5);
        ctx.restore();
      }
      return;
    }

    // ---- 查看模式（内置预设 & 已保存锁定的自定义槽位）：直接以实时声学校准模型绘制，避免切预设时 0ms→650ms 二次跳变 ----
    var freqs = (st && st.plotFreqs) ? st.plotFreqs : null;
    var cTop = (st && st.curveTop) ? st.curveTop : null;
    var cBotArr = (st && st.curveBot) ? st.curveBot : null;
    var effBuiltIn = (!isCustom && st && st.activeAppPkg && st.activeAppTarget && !isCustomPreset(st.activeAppTarget) && st.activeAppTarget !== 'bypass')
      ? st.activeAppTarget : state.preset;
    var useInstantModel = !isCustom
      || !freqs || !cTop
      || (isCustom && state.nodes.length > 0);
    var asymOn = !st || (!st.externalRoute && st.asym !== false);

    var stockTop = stackOn ? getStockDense(state.refCurve, 'top') : null;
    var stockBot = stackOn ? getStockDense(state.refCurve, 'bot') : null;

    if (asymOn && state.showBot && (useInstantModel || cBotArr)) {
      ctx.beginPath();
      for (var b = 0; b < denseF.length; b++) {
        var bv = useInstantModel
          ? (isCustom ? evalCustomNetDb(state.nodes, denseF[b], 2, st) : evalPresetNetDb(effBuiltIn, denseF[b], 2, st))
          : interpSample(freqs, cBotArr, denseF[b]);
        bv += (stockBot ? stockBot[b] : 0);
        var bx = xOf(denseF[b], g);
        var by = yOf(bv, g);
        if (b === 0) ctx.moveTo(bx, by); else ctx.lineTo(bx, by);
      }
      ctx.strokeStyle = cBot;
      ctx.lineWidth = 1.6;
      ctx.lineJoin = 'round';
      ctx.stroke();
    }

    ctx.beginPath();
    for (var m = 0; m < denseF.length; m++) {
      var mv = useInstantModel
        ? (isCustom ? evalCustomNetDb(state.nodes, denseF[m], asymOn ? 1 : 0, st) : evalPresetNetDb(effBuiltIn, denseF[m], asymOn ? 1 : 0, st))
        : interpSample(freqs, cTop, denseF[m]);
      mv += (stockTop ? stockTop[m] : 0);
      var mx = xOf(denseF[m], g);
      var my = yOf(mv, g);
      if (m === 0) ctx.moveTo(mx, my); else ctx.lineTo(mx, my);
    }
    ctx.strokeStyle = cMain;
    ctx.lineWidth = 2.3;
    ctx.lineJoin = 'round';
    ctx.stroke();

    if (!stackOn) {
      var gradP = ctx.createLinearGradient(0, PAD.t, 0, PAD.t + g.ph);
      gradP.addColorStop(0, cMainFill);
      gradP.addColorStop(0.65, cMainFillMid);
      gradP.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.lineTo(xOf(F_MAX, g), yOf(0, g));
      ctx.lineTo(xOf(F_MIN, g), yOf(0, g));
      ctx.closePath();
      ctx.fillStyle = gradP;
      ctx.fill();
    }

    ctx.restore();
  }

  /* ========================================================= 画布触摸 / 鼠标直拖节点 */
  function pointerPos(e) {
    var rect = $('eqCanvas').getBoundingClientRect();
    var pt = (e.touches && e.touches.length) ? e.touches[0] : e;
    return { x: pt.clientX - rect.left, y: pt.clientY - rect.top };
  }

  function findHitNode(pos) {
    var g = canvasGeom();
    var stackOn = (state.refCurve === 'music' || state.refCurve === 'common') && state.stackView;
    var best = -1, bestD = 28;
    for (var i = 0; i < state.nodes.length; i++) {
      var n = state.nodes[i];
      var dx = xOf(n.f, g) - pos.x;
      var rawDb = ((n.t === 'HP' || n.t === 'LP') ? 0 : n.g)
        + (stackOn ? evalStockDb(state.refCurve, n.f, 'avg') : 0);
      var dy = yOf(Math.max(g.min + 0.8, Math.min(g.max - 0.8, rawDb)), g) - pos.y;
      var d = Math.hypot(dx, dy);
      if (d < bestD) { bestD = d; best = i; }
    }
    return best;
  }

  function updateHud(idx) {
    var n = state.nodes[idx];
    if (!n) return;
    $('hudIdx').textContent = '#' + (idx + 1);
    var isPass = (n.t === 'HP' || n.t === 'LP');
    $('hudVal').textContent = isPass
      ? (fmtFreq(n.f) + ' Hz · ' + filterMeta(n.t).short)
      : (fmtFreq(n.f) + ' Hz · ' + (n.g >= 0 ? '+' : '') + Number(n.g).toFixed(1) + ' dB · Q ' + Number(n.q).toFixed(2));
    $('dragHud').classList.remove('hidden');
  }

  function scrollColIntoView(idx) {
    var rack = $('peqRack');
    var col = rack.querySelector('[data-col="' + idx + '"]');
    if (col && typeof col.scrollIntoView === 'function') {
      col.scrollIntoView({ behavior: 'smooth', inline: 'nearest', block: 'nearest' });
    }
  }

  function onPointerDown(e) {
    if (!isCustomEditing()) return;
    var pos = pointerPos(e);
    var hit = findHitNode(pos);
    if (hit >= 0) {
      e.preventDefault();
      pushHistory();
      state.draggingIdx = hit;
      state.selIdx = hit;
      if (state.nodes[hit].on === false) state.nodes[hit].on = true;
      updateHud(hit);
      highlightSelectedCol();
      scrollColIntoView(hit);
      drawCanvas();
    }
  }

  function onPointerMove(e) {
    if (state.draggingIdx < 0) return;
    e.preventDefault();
    var pos = pointerPos(e);
    var g = canvasGeom();
    var stackOn = (state.refCurve === 'music' || state.refCurve === 'common') && state.stackView;
    var nd = state.nodes[state.draggingIdx];
    nd.f = Math.max(20, Math.min(20000, Math.round(fOf(pos.x, g))));
    if (nd.t !== 'HP' && nd.t !== 'LP') {
      var targetDb = dbOf(pos.y, g) - (stackOn ? evalStockDb(state.refCurve, nd.f, 'avg') : 0);
      nd.g = Math.max(GAIN_MIN, Math.min(GAIN_MAX, Math.round(targetDb * 10) / 10));
    }
    updateHud(state.draggingIdx);
    updatePeqColValues(state.draggingIdx);
    syncGeqBoard();
    drawCanvas();
    scheduleSaveNodes();
  }

  function onPointerUp() {
    if (state.draggingIdx < 0) return;
    state.draggingIdx = -1;
    $('dragHud').classList.add('hidden');
    saveNodesNow();
  }

  /* ========================================================= MOONDROP 胶囊竖向推子 */
  function positionCapsuleFader(el, val, minV, maxV) {
    var frac = (maxV - val) / (maxV - minV); // 0=top(+max), 1=bottom(-min)
    var zeroFrac = maxV / (maxV - minV);
    var topPct = Math.min(frac, zeroFrac) * 100;
    var hPct = Math.abs(frac - zeroFrac) * 100;
    var fill = el.querySelector('.mfader-fill');
    var thumb = el.querySelector('.mfader-thumb');
    var zero = el.querySelector('.mfader-zero');
    if (zero) zero.style.top = (zeroFrac * 100) + '%';
    if (fill) { fill.style.top = topPct + '%'; fill.style.height = hPct + '%'; }
    if (thumb) thumb.style.top = (frac * 100) + '%';
  }

  function createCapsuleFader(minV, maxV, step, initVal, onStart, onInput, onEnd) {
    var wrap = document.createElement('div');
    wrap.className = 'mfader';
    var track = document.createElement('div');
    track.className = 'mfader-track';
    var zero = document.createElement('div');
    zero.className = 'mfader-zero';
    var fill = document.createElement('div');
    fill.className = 'mfader-fill';
    var thumb = document.createElement('div');
    thumb.className = 'mfader-thumb';
    track.appendChild(zero);
    track.appendChild(fill);
    track.appendChild(thumb);
    wrap.appendChild(track);
    positionCapsuleFader(wrap, initVal, minV, maxV);

    var lastTap = 0;
    function valFromClientY(clientY) {
      var rect = track.getBoundingClientRect();
      var frac = Math.max(0, Math.min(1, (clientY - rect.top) / Math.max(1, rect.height)));
      var raw = maxV - frac * (maxV - minV);
      var snapped = Math.round(raw / step) * step;
      return Math.max(minV, Math.min(maxV, Number(snapped.toFixed(2))));
    }

    function startDrag(e) {
      e.preventDefault();
      e.stopPropagation();
      var now = Date.now();
      if (now - lastTap < 280) {
        // 双击推子快速归零
        lastTap = 0;
        if (onStart) onStart();
        positionCapsuleFader(wrap, 0, minV, maxV);
        if (onInput) onInput(0);
        if (onEnd) onEnd(0);
        return;
      }
      lastTap = now;
      state.faderDragging = true;
      if (onStart) onStart();
      var isTouch = (e.type === 'touchstart');
      var pt0 = isTouch ? e.touches[0] : e;
      var v0 = valFromClientY(pt0.clientY);
      positionCapsuleFader(wrap, v0, minV, maxV);
      if (onInput) onInput(v0);

      function move(ev) {
        ev.preventDefault();
        var pt = (ev.touches && ev.touches.length) ? ev.touches[0] : ev;
        var v = valFromClientY(pt.clientY);
        positionCapsuleFader(wrap, v, minV, maxV);
        if (onInput) onInput(v);
      }
      function end() {
        state.faderDragging = false;
        window.removeEventListener('mousemove', move);
        window.removeEventListener('mouseup', end);
        window.removeEventListener('touchmove', move);
        window.removeEventListener('touchend', end);
        window.removeEventListener('touchcancel', end);
        if (onEnd) onEnd();
      }
      if (isTouch) {
        window.addEventListener('touchmove', move, { passive: false });
        window.addEventListener('touchend', end);
        window.addEventListener('touchcancel', end);
      } else {
        window.addEventListener('mousemove', move);
        window.addEventListener('mouseup', end);
      }
    }

    wrap.addEventListener('mousedown', startDrag);
    wrap.addEventListener('touchstart', startDrag, { passive: false });
    return wrap;
  }

  /* ========================================================= 滤波器型号浮动菜单 */
  function closeFilterMenu() {
    state.menuBandIdx = -1;
    $('filterMenu').classList.add('hidden');
  }

  function openFilterMenu(idx, anchorBtn) {
    var menu = $('filterMenu');
    if (state.menuBandIdx === idx && !menu.classList.contains('hidden')) {
      closeFilterMenu();
      return;
    }
    state.menuBandIdx = idx;
    var nd = state.nodes[idx];
    if (!nd) return;
    menu.innerHTML = '';

    FILTER_TYPES.forEach(function (ft) {
      var opt = document.createElement('button');
      opt.type = 'button';
      var isCur = (nd.t || 'PK') === ft.id;
      opt.className = 'fm-opt' + (isCur ? ' active' : '');
      var left = document.createElement('span');
      left.className = 'fm-opt-l';
      left.appendChild(makeFilterSvg(ft.id));
      var lbl = document.createElement('span');
      lbl.textContent = ft.label;
      left.appendChild(lbl);
      opt.appendChild(left);
      if (isCur) {
        var chk = document.createElement('span');
        chk.className = 'fm-chk';
        chk.textContent = '✓';
        opt.appendChild(chk);
      }
      opt.addEventListener('click', function (ev) {
        ev.stopPropagation();
        pushHistory();
        nd.t = ft.id;
        state.selIdx = idx;
        closeFilterMenu();
        renderPeqRack();
        drawCanvas();
        saveNodesNow();
      });
      menu.appendChild(opt);
    });

    menu.classList.remove('hidden');
    var rect = anchorBtn.getBoundingClientRect();
    var mw = menu.offsetWidth || 164;
    var mh = menu.offsetHeight || 195;
    var leftPos = Math.max(10, Math.min(window.innerWidth - mw - 10, rect.left));
    var topPos = (rect.bottom + mh + 10 <= window.innerHeight) ? (rect.bottom + 5) : Math.max(10, rect.top - mh - 5);
    menu.style.left = leftPos + 'px';
    menu.style.top = topPos + 'px';
  }

  /* ========================================================= MOONDROP 竖向通道条 PEQ 渲染 */
  function highlightSelectedCol() {
    var cols = $('peqRack').querySelectorAll('.peq-col');
    for (var i = 0; i < cols.length; i++) {
      cols[i].classList.toggle('selected', Number(cols[i].getAttribute('data-col')) === state.selIdx);
    }
  }

  function updatePeqColValues(idx) {
    var col = $('peqRack').querySelector('[data-col="' + idx + '"]');
    var nd = state.nodes[idx];
    if (!col || !nd) return;
    var mf = col.querySelector('.mfader');
    if (mf) positionCapsuleFader(mf, nd.g, GAIN_MIN, GAIN_MAX);
    var gv = col.querySelector('.gs-val');
    if (gv) gv.textContent = (nd.g > 0 ? '+' : '') + Number(nd.g).toFixed(1) + ' dB';
    var fi = col.querySelector('.in-freq');
    if (fi && document.activeElement !== fi) fi.value = Math.round(nd.f);
    var qi = col.querySelector('.in-q');
    if (qi && document.activeElement !== qi) qi.value = Number(nd.q).toFixed(2);
    var sw = col.querySelector('.switch-mini');
    if (sw) sw.checked = nd.on !== false;
    col.classList.toggle('disabled', nd.on === false);
  }

  function renderPeqRack() {
    var rack = $('peqRack');
    var prevScroll = rack.scrollLeft;
    rack.innerHTML = '';

    var activeCnt = 0;
    state.nodes.forEach(function (nd, idx) {
      if (nd.on !== false) activeCnt++;
      var isPass = (nd.t === 'HP' || nd.t === 'LP');
      var col = document.createElement('div');
      col.className = 'peq-col' + (idx === state.selIdx ? ' selected' : '') + (nd.on === false ? ' disabled' : '');
      col.setAttribute('data-col', String(idx));
      col.addEventListener('click', function () {
        if (state.selIdx !== idx) {
          state.selIdx = idx;
          highlightSelectedCol();
          drawCanvas();
        }
      });

      // 顶行：#编号 + 删除
      var head = document.createElement('div');
      head.className = 'pc-head';
      var badge = document.createElement('span');
      badge.className = 'pc-idx';
      badge.textContent = String(idx + 1);
      head.appendChild(badge);
      if (state.nodes.length > 1) {
        var del = document.createElement('button');
        del.type = 'button';
        del.className = 'pc-del';
        del.title = '删除此频段';
        del.textContent = '×';
        del.addEventListener('click', function (ev) {
          ev.stopPropagation();
          pushHistory();
          state.nodes.splice(idx, 1);
          state.selIdx = Math.max(0, Math.min(state.selIdx, state.nodes.length - 1));
          renderWorkbench();
          drawCanvas();
          saveNodesNow();
        });
        head.appendChild(del);
      }
      col.appendChild(head);

      // 行 1：滤波器型号药丸下拉按钮（带 SVG 图标）
      var ftBtn = document.createElement('button');
      ftBtn.type = 'button';
      ftBtn.className = 'ft-btn pc-body-dim';
      var ftL = document.createElement('span');
      ftL.className = 'ft-btn-l';
      ftL.appendChild(makeFilterSvg(nd.t || 'PK'));
      var ftTxt = document.createElement('span');
      ftTxt.textContent = filterMeta(nd.t || 'PK').short;
      ftL.appendChild(ftTxt);
      var ftCh = document.createElement('span');
      ftCh.className = 'ft-chev';
      ftCh.textContent = '▾';
      ftBtn.appendChild(ftL);
      ftBtn.appendChild(ftCh);
      ftBtn.addEventListener('click', function (ev) {
        ev.stopPropagation();
        state.selIdx = idx;
        highlightSelectedCol();
        drawCanvas();
        openFilterMenu(idx, ftBtn);
      });
      col.appendChild(ftBtn);

      // 行 2：单段启用开关
      var swRow = document.createElement('div');
      swRow.className = 'pc-sw-row';
      var sw = document.createElement('input');
      sw.type = 'checkbox';
      sw.className = 'switch-mini';
      sw.checked = nd.on !== false;
      sw.setAttribute('aria-label', '启用频段 ' + (idx + 1));
      sw.addEventListener('change', function (ev) {
        ev.stopPropagation();
        pushHistory();
        nd.on = sw.checked;
        col.classList.toggle('disabled', !nd.on);
        updateBandSummary();
        drawCanvas();
        saveNodesNow();
      });
      swRow.appendChild(sw);
      col.appendChild(swRow);

      // 行 3：标志性 MOONDROP 胶囊竖向推子 + (− 2.6 dB +)
      var fw = document.createElement('div');
      fw.className = 'pc-fader-wrap pc-body-dim' + (isPass ? ' is-pass' : '');
      var gVal = document.createElement('span');
      gVal.className = 'gs-val';
      gVal.textContent = (nd.g > 0 ? '+' : '') + Number(nd.g).toFixed(1) + ' dB';

      var fader = createCapsuleFader(
        GAIN_MIN, GAIN_MAX, 0.1, nd.g,
        function () {
          pushHistory();
          state.selIdx = idx;
          highlightSelectedCol();
          if (nd.on === false) { nd.on = true; sw.checked = true; col.classList.remove('disabled'); updateBandSummary(); }
        },
        function (v) {
          nd.g = v;
          gVal.textContent = (v > 0 ? '+' : '') + v.toFixed(1) + ' dB';
          syncGeqBoard();
          drawCanvas();
          scheduleSaveNodes();
        },
        function () { saveNodesNow(); }
      );
      fw.appendChild(fader);

      var gStep = document.createElement('div');
      gStep.className = 'gain-step';
      var gm = document.createElement('button');
      gm.type = 'button'; gm.className = 'gs-btn'; gm.textContent = '−';
      var gp = document.createElement('button');
      gp.type = 'button'; gp.className = 'gs-btn'; gp.textContent = '+';
      function bumpGain(delta) {
        pushHistory();
        nd.g = Math.max(GAIN_MIN, Math.min(GAIN_MAX, Math.round((nd.g + delta) * 10) / 10));
        state.selIdx = idx;
        updatePeqColValues(idx);
        highlightSelectedCol();
        syncGeqBoard();
        drawCanvas();
        saveNodesNow();
      }
      gm.addEventListener('click', function (ev) { ev.stopPropagation(); bumpGain(-0.2); });
      gp.addEventListener('click', function (ev) { ev.stopPropagation(); bumpGain(0.2); });
      gStep.appendChild(gm);
      gStep.appendChild(gVal);
      gStep.appendChild(gp);
      fw.appendChild(gStep);
      col.appendChild(fw);

      // 行 4：频率药丸微调框
      var fStep = document.createElement('div');
      fStep.className = 'pill-step pc-body-dim';
      var fm = document.createElement('button');
      fm.type = 'button'; fm.className = 'ps-btn'; fm.textContent = '−';
      var fi = document.createElement('input');
      fi.type = 'number'; fi.className = 'ps-in in-freq';
      fi.min = '20'; fi.max = '20000'; fi.step = '1';
      fi.value = String(Math.round(nd.f));
      var fp = document.createElement('button');
      fp.type = 'button'; fp.className = 'ps-btn'; fp.textContent = '+';
      function setFreq(val) {
        pushHistory();
        nd.f = Math.max(20, Math.min(20000, Math.round(val)));
        fi.value = String(nd.f);
        state.selIdx = idx;
        highlightSelectedCol();
        drawCanvas();
        saveNodesNow();
      }
      fm.addEventListener('click', function (ev) { ev.stopPropagation(); setFreq(nd.f - freqStepFor(nd.f)); });
      fp.addEventListener('click', function (ev) { ev.stopPropagation(); setFreq(nd.f + freqStepFor(nd.f)); });
      fi.addEventListener('change', function () { setFreq(Number(fi.value) || nd.f); });
      fStep.appendChild(fm); fStep.appendChild(fi); fStep.appendChild(fp);
      col.appendChild(fStep);

      // 行 5：Q 值药丸微调框
      var qStep = document.createElement('div');
      qStep.className = 'pill-step pc-body-dim' + (isPass ? ' is-pass' : '');
      var qm = document.createElement('button');
      qm.type = 'button'; qm.className = 'ps-btn'; qm.textContent = '−';
      var qi = document.createElement('input');
      qi.type = 'number'; qi.className = 'ps-in in-q';
      qi.min = '0.3'; qi.max = '10'; qi.step = '0.05';
      qi.value = Number(nd.q).toFixed(2);
      var qp = document.createElement('button');
      qp.type = 'button'; qp.className = 'ps-btn'; qp.textContent = '+';
      function setQ(val) {
        pushHistory();
        nd.q = Math.max(0.3, Math.min(10, Math.round(val * 100) / 100));
        qi.value = nd.q.toFixed(2);
        state.selIdx = idx;
        highlightSelectedCol();
        drawCanvas();
        saveNodesNow();
      }
      qm.addEventListener('click', function (ev) { ev.stopPropagation(); setQ(nd.q - 0.1); });
      qp.addEventListener('click', function (ev) { ev.stopPropagation(); setQ(nd.q + 0.1); });
      qi.addEventListener('change', function () { setQ(Number(qi.value) || nd.q); });
      qStep.appendChild(qm); qStep.appendChild(qi); qStep.appendChild(qp);
      col.appendChild(qStep);

      rack.appendChild(col);
    });

    if (state.nodes.length < 20) {
      var addCol = document.createElement('button');
      addCol.type = 'button';
      addCol.className = 'peq-col-add';
      var ico = document.createElement('span');
      ico.className = 'plus-ico';
      ico.textContent = '+';
      var tx = document.createElement('span');
      tx.textContent = '加频段';
      addCol.appendChild(ico);
      addCol.appendChild(tx);
      addCol.addEventListener('click', function () {
        pushHistory();
        var candidates = [60, 120, 250, 500, 1000, 2500, 4000, 6000, 10000, 15000];
        var pick = 1000;
        for (var c = 0; c < candidates.length; c++) {
          var close = state.nodes.some(function (x) { return Math.abs(Math.log2(x.f / candidates[c])) < 0.22; });
          if (!close) { pick = candidates[c]; break; }
        }
        state.nodes.push({ f: pick, g: 0, q: 1.4, t: 'PK', on: true });
        state.selIdx = state.nodes.length - 1;
        renderWorkbench();
        scrollColIntoView(state.selIdx);
        drawCanvas();
        saveNodesNow();
      });
      rack.appendChild(addCol);
    }

    rack.scrollLeft = prevScroll;
    $('peqBandSummary').textContent = '已启用 ' + activeCnt + ' / ' + state.nodes.length + ' 段';
  }

  function updateBandSummary() {
    var activeCnt = state.nodes.filter(function (n) { return n.on !== false; }).length;
    $('peqBandSummary').textContent = '已启用 ' + activeCnt + ' / ' + state.nodes.length + ' 段';
  }

  /* ========================================================= 12 段推子（同款胶囊推子） */
  var geqFaders = [];
  function buildGeqBoardOnce() {
    var board = $('geqBoard');
    if (board.children.length > 0) return;
    geqFaders = [];
    GEQ_FREQS.forEach(function (freq, idx) {
      var col = document.createElement('div');
      col.className = 'geq-col';
      var valEl = document.createElement('div');
      valEl.className = 'geq-val';
      valEl.id = 'geqV' + idx;
      valEl.textContent = '0.0';

      var fader = createCapsuleFader(
        GEQ_MIN, GEQ_MAX, 0.5, 0,
        function () { pushHistory(); },
        function (v) {
          valEl.textContent = (v > 0 ? '+' : '') + v.toFixed(1);
          applyGeqSlider(idx, v);
        },
        function () { saveNodesNow(); }
      );
      geqFaders.push(fader);

      var freqEl = document.createElement('div');
      freqEl.className = 'geq-freq';
      freqEl.textContent = GEQ_LABELS[idx];

      col.appendChild(valEl);
      col.appendChild(fader);
      col.appendChild(freqEl);
      board.appendChild(col);
    });
  }

  function applyGeqSlider(idx, gainVal) {
    if (state.nodes.length !== GEQ_FREQS.length || !state.nodes.every(function (n, i) { return n.f === GEQ_FREQS[i]; })) {
      var prev = state.nodes.slice();
      state.nodes = GEQ_FREQS.map(function (f) {
        var curG = prev.length ? evalAllNodes(prev, f) : 0;
        return { f: f, g: Math.max(GEQ_MIN, Math.min(GEQ_MAX, Math.round(curG * 2) / 2)), q: 1.5, t: 'PK', on: true };
      });
    }
    state.nodes[idx].g = gainVal;
    state.nodes[idx].on = true;
    state.selIdx = idx;
    drawCanvas();
    scheduleSaveNodes();
  }

  function syncGeqBoard() {
    buildGeqBoardOnce();
    GEQ_FREQS.forEach(function (f, i) {
      var exact = state.nodes.find(function (n) { return n.on !== false && Math.abs(n.f - f) <= f * 0.08 && n.t === 'PK'; });
      var v = exact ? exact.g : evalAllNodes(state.nodes, f);
      v = Math.max(GEQ_MIN, Math.min(GEQ_MAX, Math.round(v * 2) / 2));
      if (geqFaders[i]) positionCapsuleFader(geqFaders[i], v, GEQ_MIN, GEQ_MAX);
      var ve = $('geqV' + i);
      if (ve) ve.textContent = (v > 0 ? '+' : '') + v.toFixed(1);
    });
  }

  /* ========================================================= 自定义工作台保存与渲染 */
  function scheduleSaveNodes() {
    $('saveBadge').textContent = '调音中…';
    clearTimeout(state.saveTimer);
    state.saveTimer = setTimeout(saveNodesNow, 380);
  }

  async function saveNodesNow() {
    clearTimeout(state.saveTimer);
    state.saveTimer = null;
    if (!state.nodes.length || !isCustomPreset(state.preset)) return;
    var targetKey = state.preset;
    var confTxt = serializeNodesConf(state.nodes);
    if (document.activeElement !== $('txtIo')) {
      $('txtIo').value = serializeNodesApo(state.nodes);
    }

    if (isSlotPreset(targetKey)) {
      var sid = slotIdOf(targetKey);
      var slotObj = findSlot(sid);
      if (slotObj) slotObj.conf = confTxt;
      renderSlotGrid();
      if (!state.bin) {
        $('saveBadge').textContent = '预览已保存';
        return;
      }
      state.holdPollUntil = Date.now() + 1400;
      $('saveBadge').textContent = '写入中…';
      var r = await spkeq('slot-save ' + sid + ' "' + toBase64(confTxt) + '"');
      if (r.code === 0 && r.stdout.indexOf('OK') === 0) {
        $('saveBadge').textContent = '已永久生效';
        setTimeout(function () { refresh(false); }, 550);
      } else {
        $('saveBadge').textContent = '写入失败';
        showToast('保存槽位曲线失败', 'err');
      }
      return;
    }

    state.legacyConf = confTxt;
    if (!state.bin) {
      $('saveBadge').textContent = '预览生效';
      return;
    }
    state.holdPollUntil = Date.now() + 1400;
    $('saveBadge').textContent = '写入中…';
    var r2 = await spkeq('set-conf-b64 "' + toBase64(confTxt) + '"');
    if (r2.code === 0 && r2.stdout.indexOf('OK') === 0) {
      $('saveBadge').textContent = '已永久生效';
      setTimeout(function () { refresh(false); }, 550);
    } else {
      $('saveBadge').textContent = '写入失败';
      showToast('保存自定义曲线失败', 'err');
    }
  }

  function renderWorkbench() {
    var isCustom = isCustomPreset(state.preset);
    var isEditing = isCustom && state.editingCustom;
    var isSlot = isSlotPreset(state.preset);
    var st = (state.data && state.data.status) || {};
    var curName = getPresetLabel(state.preset);

    $('customWorkbench').classList.toggle('hidden', !isEditing);
    $('canvasStage').style.touchAction = isEditing ? 'none' : 'pan-y';
    $('btnCopyToCustom').classList.toggle('hidden', isCustom);
    $('btnEditCustom').classList.toggle('hidden', !isCustom || isEditing);
    $('btnSaveCustom').classList.toggle('hidden', !isEditing);
    $('btnUndo').classList.toggle('hidden', !isEditing);
    $('btnRedo').classList.toggle('hidden', !isEditing);
    $('graphTitle').textContent = curName;

    if (isEditing) {
      if (st.activeAppPkg && st.activeAppTarget !== state.preset) {
        $('graphHint').textContent = '编辑中 · 当前正由「' + (st.activeAppLabel || st.activeAppPkg) + '」专属规则接管';
      } else {
        $('graphHint').textContent = '直拖圆点或滑推子实时试听 · 调完点右侧「保存」锁定';
      }
    } else if (isCustom) {
      var calTxt = st.externalRoute
        ? '耳机纯净 EQ（已自动跳过扬声器校准）'
        : ((st.asym !== false) ? '已自动叠加双扬声场校准' : '纯自定义曲线（双扬校准已关）');
      if (st.activeAppPkg && st.activeAppTarget !== state.preset) {
        $('graphHint').textContent = '已锁定防误触 · 当前由「' + (st.activeAppLabel || st.activeAppPkg) + '」接管';
      } else {
        $('graphHint').textContent = '已锁定防误触 · ' + calTxt;
      }
    } else if (st.activeAppPkg) {
      $('graphHint').textContent = '当前由「' + (st.activeAppLabel || st.activeAppPkg) + '」专属接管：' + getPresetLabel(st.activeAppTarget);
    } else {
      $('graphHint').textContent = '系统级常驻生效，免后台 · 插耳机自动避让';
    }

    if (isCustom && !state.nodes.length) loadNodesForPreset(state.preset, true);
    if (!isEditing) {
      closeFilterMenu();
      return;
    }

    $('slotBarTag').textContent = isSlot ? '自定义槽位' : '经典配置';
    $('slotBarName').textContent = curName;
    $('btnSlotRename').classList.toggle('hidden', !isSlot);
    $('btnSlotDelete').classList.toggle('hidden', !isSlot);
    $('btnSlotSaveAs').classList.toggle('hidden', isSlot);

    var delBtn = $('btnSlotDelete');
    var curSid = slotIdOf(state.preset);
    var confirming = isSlot && state.delSlotPendingId === curSid;
    delBtn.classList.toggle('confirm', confirming);
    delBtn.textContent = confirming ? '确认删除？' : '删除';

    if (!state.nodes.length) loadNodesForPreset(state.preset, true);
    if (state.selIdx >= state.nodes.length) state.selIdx = 0;

    syncUndoButtons();
    if (!state.faderDragging) {
      renderPeqRack();
      syncGeqBoard();
    }
    if (document.activeElement !== $('txtIo')) {
      $('txtIo').value = serializeNodesApo(state.nodes);
    }
  }

  /* ========================================================= 动态多槽位网格（奇偶对称） */
  function renderSlotGrid() {
    var grid = $('slotGrid');
    grid.innerHTML = '';
    $('slotCount').textContent = state.slots.length + ' / ' + MAX_SLOTS;

    if (state.preset === 'custom') {
      var leg = document.createElement('button');
      leg.type = 'button';
      leg.className = 'slot-card active';
      var lt = document.createElement('div'); lt.className = 'p-top';
      var ln = document.createElement('span'); ln.className = 'p-name'; ln.textContent = '经典自定义';
      var ltag = document.createElement('span'); ltag.className = 'p-tag custom'; ltag.textContent = '旧版';
      lt.appendChild(ln); lt.appendChild(ltag);
      var ld = document.createElement('div'); ld.className = 'p-desc'; ld.textContent = '沿用旧版配置，可另存为命名槽位';
      leg.appendChild(lt); leg.appendChild(ld);
      grid.appendChild(leg);
    }

    state.slots.forEach(function (s) {
      var key = 'slot:' + s.id;
      var isAct = (state.preset === key);
      var card = document.createElement('button');
      card.type = 'button';
      card.className = 'slot-card' + (isAct ? ' active' : '');
      card.setAttribute('data-slot', s.id);

      var top = document.createElement('div'); top.className = 'p-top';
      var nm = document.createElement('span'); nm.className = 'p-name'; nm.textContent = s.name;
      top.appendChild(nm);
      if (isAct) {
        var tg = document.createElement('span'); tg.className = 'p-tag custom'; tg.textContent = '使用中';
        top.appendChild(tg);
      }
      var desc = document.createElement('div'); desc.className = 'p-desc';
      var parsed = parseEqText(s.conf);
      var onCnt = parsed.filter(function (x) { return x.on !== false; }).length;
      desc.textContent = parsed.length > 0
        ? (onCnt + ' / ' + parsed.length + ' 段启用 · ' + (isAct ? (state.editingCustom ? '编辑中' : '已锁定，点上方编辑') : '点选切换'))
        : ('平直曲线 · ' + (isAct ? (state.editingCustom ? '编辑中' : '点上方编辑调音') : '点选切换'));

      card.appendChild(top);
      card.appendChild(desc);
      card.addEventListener('click', function () { selectPreset(key, s.name); });
      grid.appendChild(card);
    });

    if (state.slots.length < MAX_SLOTS) {
      var add = document.createElement('button');
      add.type = 'button';
      add.className = 'slot-add';
      var plus = document.createElement('span'); plus.className = 'plus-ico'; plus.textContent = '+';
      var txt = document.createElement('span'); txt.textContent = state.slots.length === 0 ? '新建自定义调音' : '新建槽位';
      add.appendChild(plus); add.appendChild(txt);
      if (state.slots.length === 0) {
        var sub = document.createElement('span'); sub.className = 'slot-add-sub'; sub.textContent = '20Hz–20kHz 自由调音';
        add.appendChild(sub);
      }
      add.addEventListener('click', function () { openSlotModal('create', null, 'flat', ''); });
      grid.appendChild(add);
    }
  }

  function highlightPresetCards() {
    var cards = $('presetGrid').querySelectorAll('.p-card');
    for (var i = 0; i < cards.length; i++) {
      cards[i].classList.toggle('active', cards[i].getAttribute('data-preset') === state.preset);
    }
    renderSlotGrid();
  }

  function selectPreset(presetKey, label) {
    if (state.saveTimer) saveNodesNow();
    state.delSlotPendingId = null;
    clearTimeout(state.delSlotTimer);
    closeFilterMenu();
    if (presetKey !== state.preset) state.editingCustom = false;
    state.preset = presetKey;
    if (isCustomPreset(presetKey)) loadNodesForPreset(presetKey, true);
    highlightPresetCards();
    renderWorkbench();
    drawCanvas();
    setParam('preset', presetKey, '已切换：' + (label || getPresetLabel(presetKey)));
  }

  /* ========================================================= 弹窗管理 */
  function openModal(id) {
    closeFilterMenu();
    $(id).classList.remove('hidden');
    document.body.classList.add('modal-open');
  }
  function closeModal(id) {
    $(id).classList.add('hidden');
    if ($('slotModal').classList.contains('hidden') && $('appModal').classList.contains('hidden')) {
      document.body.classList.remove('modal-open');
    }
  }

  function openSlotModal(mode, targetId, tpl, defaultName) {
    state.slotModalMode = mode;
    state.slotModalTargetId = targetId || null;
    state.slotModalTpl = tpl || 'flat';

    var isRename = (mode === 'rename');
    var isSaveAs = (mode === 'saveas');
    $('slotModalTitle').textContent = isRename ? '重命名调音槽位' : (isSaveAs ? '另存为新槽位' : '新建自定义调音');
    $('btnSlotModalConfirm').textContent = isRename ? '保存名称' : '创建并开始调音';
    $('slotTplWrap').classList.toggle('hidden', isRename || isSaveAs);
    $('inSlotName').value = defaultName || '';

    var pills = $('slotTplGrid').querySelectorAll('.tpl-pill');
    for (var i = 0; i < pills.length; i++) {
      pills[i].classList.toggle('active', pills[i].getAttribute('data-tpl') === state.slotModalTpl);
    }

    openModal('slotModal');
    setTimeout(function () { $('inSlotName').focus(); }, 60);
  }

  async function confirmSlotModal() {
    var name = $('inSlotName').value.replace(/[\r\n\t]/g, ' ').trim();
    if (state.slotModalMode === 'rename') {
      if (!name) { showToast('请输入槽位名称', 'warn'); return; }
      var sid = state.slotModalTargetId;
      var slot = findSlot(sid);
      if (!state.bin) {
        if (slot) slot.name = name;
        closeModal('slotModal');
        renderSlotGrid(); renderWorkbench(); renderAppRules();
        showToast('已重命名为：' + name + '（预览）');
        return;
      }
      state.holdPollUntil = Date.now() + 1500;
      var r = await spkeq('slot-rename ' + sid + ' "' + toBase64(name) + '"');
      if (r.code === 0 && r.stdout.indexOf('OK') === 0) {
        if (slot) slot.name = name;
        closeModal('slotModal');
        renderSlotGrid(); renderWorkbench(); renderAppRules();
        showToast('已重命名为：' + name);
        setTimeout(function () { refresh(false); }, 450);
      } else {
        showToast('重命名失败：' + (r.stdout || r.stderr), 'err');
      }
      return;
    }

    if (state.slots.length >= MAX_SLOTS) {
      showToast('最多可创建 ' + MAX_SLOTS + ' 个自定义槽位', 'warn');
      return;
    }
    var initNodes = (state.slotModalMode === 'saveas' && state.nodes.length)
      ? cloneNodes(state.nodes)
      : cloneBlueprint(state.slotModalTpl);
    var confTxt = serializeNodesConf(initNodes);
    var finalName = name || ('自定义 ' + (state.slots.length + 1));

    if (!state.bin) {
      var nid = 's' + (++state.previewSlotSeq);
      state.slots.push({ id: nid, name: finalName, conf: confTxt });
      state.preset = 'slot:' + nid;
      state.nodes = initNodes;
      state.selIdx = 0;
      state.loadedSlotKey = state.preset;
      state.editingCustom = true;
      resetHistory();
      closeModal('slotModal');
      highlightPresetCards(); renderWorkbench(); renderAppRules(); drawCanvas();
      showToast('已新建槽位：' + finalName + '（预览）');
      $('graphCard').scrollIntoView({ behavior: 'smooth', block: 'start' });
      return;
    }

    state.holdPollUntil = Date.now() + 1800;
    var rc = await spkeq('slot-create "' + toBase64(finalName) + '" "' + toBase64(confTxt) + '"');
    if (rc.code === 0 && rc.stdout.indexOf('OK ') === 0) {
      var createdId = rc.stdout.trim().split(/\s+/)[1];
      state.slots.push({ id: createdId, name: finalName, conf: confTxt });
      state.preset = 'slot:' + createdId;
      state.nodes = initNodes;
      state.selIdx = 0;
      state.loadedSlotKey = state.preset;
      state.editingCustom = true;
      resetHistory();
      closeModal('slotModal');
      highlightPresetCards(); renderWorkbench(); renderAppRules(); drawCanvas();
      showToast('已新建「' + finalName + '」，调完点右上角保存即可锁定');
      $('graphCard').scrollIntoView({ behavior: 'smooth', block: 'start' });
      setTimeout(function () { refresh(false); }, 650);
    } else {
      showToast('新建槽位失败：' + (rc.stdout || rc.stderr), 'err');
    }
  }

  async function handleDeleteActiveSlot() {
    var sid = slotIdOf(state.preset);
    if (!sid) return;
    if (state.delSlotPendingId !== sid) {
      state.delSlotPendingId = sid;
      renderWorkbench();
      showToast('再次点击「确认删除？」将移除该槽位及对应应用规则', 'warn');
      clearTimeout(state.delSlotTimer);
      state.delSlotTimer = setTimeout(function () {
        state.delSlotPendingId = null;
        renderWorkbench();
      }, 4000);
      return;
    }
    clearTimeout(state.delSlotTimer);
    state.delSlotPendingId = null;

    var slot = findSlot(sid);
    var delName = slot ? slot.name : sid;
    var dropKey = 'slot:' + sid;

    if (!state.bin) {
      state.slots = state.slots.filter(function (x) { return x.id !== sid; });
      state.appRules = state.appRules.filter(function (x) { return x.target !== dropKey; });
      state.preset = 'k1_evo';
      state.editingCustom = false;
      state.loadedSlotKey = null;
      highlightPresetCards(); renderWorkbench(); renderAppRules(); drawCanvas();
      showToast('已删除槽位：' + delName + '（预览）');
      return;
    }

    state.holdPollUntil = Date.now() + 1800;
    var rd = await spkeq('slot-delete ' + sid);
    if (rd.code === 0 && rd.stdout.indexOf('OK') === 0) {
      state.slots = state.slots.filter(function (x) { return x.id !== sid; });
      state.appRules = state.appRules.filter(function (x) { return x.target !== dropKey; });
      state.preset = 'k1_evo';
      state.editingCustom = false;
      state.loadedSlotKey = null;
      highlightPresetCards(); renderWorkbench(); renderAppRules(); drawCanvas();
      showToast('已删除「' + delName + '」，切回 K1 进化版');
      setTimeout(function () { refresh(false); }, 650);
    } else {
      showToast('删除失败：' + (rd.stdout || rd.stderr), 'err');
    }
  }

  /* ========================================================= 应用专属音效 UI */
  function fillTargetSelect(sel, selectedVal) {
    sel.innerHTML = '';
    var gBuiltin = document.createElement('optgroup');
    gBuiltin.label = '内置预设';
    BUILTIN_PRESETS.forEach(function (p) {
      var o = document.createElement('option');
      o.value = p.id; o.textContent = p.name;
      gBuiltin.appendChild(o);
    });
    sel.appendChild(gBuiltin);

    if (state.slots.length > 0) {
      var gSlots = document.createElement('optgroup');
      gSlots.label = '我的调音槽位';
      state.slots.forEach(function (s) {
        var o = document.createElement('option');
        o.value = 'slot:' + s.id; o.textContent = s.name;
        gSlots.appendChild(o);
      });
      sel.appendChild(gSlots);
    }

    if (selectedVal === 'custom') {
      var oLeg = document.createElement('option');
      oLeg.value = 'custom'; oLeg.textContent = '经典自定义';
      sel.appendChild(oLeg);
    }

    var gSpecial = document.createElement('optgroup');
    gSpecial.label = '直出模式';
    var oBp = document.createElement('option');
    oBp.value = 'bypass'; oBp.textContent = '原厂直出（暂停音效）';
    gSpecial.appendChild(oBp);
    sel.appendChild(gSpecial);

    sel.value = selectedVal || 'k1_evo';
    if (!sel.value) sel.value = 'k1_evo';
  }

  function renderAppRules() {
    var st = (state.data && state.data.status) || {};
    var activePkg = st.activeAppPkg || '';
    $('swAppAuto').checked = state.appAuto;
    $('appRulesBody').classList.toggle('paused', !state.appAuto);

    var pill = $('appLivePill');
    if (activePkg && state.appAuto) {
      var isBp = (st.activeAppTarget === 'bypass');
      var fTag = frameLabel(Number(st.activeAppFrameMs || 0));
      var vTag = (st.activeAppVolPct != null && Number(st.activeAppVolPct) >= 0) ? ('音量 ' + st.activeAppVolPct + '%') : '';
      var mTag = mbcModeLabel(st.activeAppMbcMode || '');
      $('appLiveText').textContent = '正在生效：' + (st.activeAppLabel || activePkg)
        + ' → ' + getPresetLabel(st.activeAppTarget)
        + (vTag ? (' · ' + vTag) : '')
        + (mTag ? (' · ' + mTag) : '')
        + (fTag ? (' · ' + fTag) : '');
      pill.className = 'app-live-pill' + (isBp ? ' bypass' : '');
    } else {
      pill.classList.add('hidden');
    }

    var box = $('appRuleList');
    if (document.activeElement && box.contains(document.activeElement) && document.activeElement.tagName === 'SELECT') {
      return;
    }
    box.innerHTML = '';

    if (!state.appRules.length) {
      var empty = document.createElement('div');
      empty.className = 'app-empty';
      empty.textContent = '暂未设置专属应用 · 可为音乐、听书、视频或游戏单独指定音效';
      box.appendChild(empty);
      return;
    }

    state.appRules.forEach(function (r) {
      var row = document.createElement('div');
      var isHit = (state.appAuto && activePkg && activePkg === r.pkg);
      row.className = 'app-rule-row' + (isHit ? ' matching' : '');

      var top = document.createElement('div'); top.className = 'arr-top';
      var idWrap = document.createElement('div'); idWrap.className = 'arr-id';
      var av = document.createElement('span'); av.className = 'app-avatar'; av.textContent = avatarChar(r.label || r.pkg);
      var meta = document.createElement('div'); meta.className = 'app-meta';
      var nl = document.createElement('div'); nl.className = 'app-name-line';
      var nm = document.createElement('span'); nm.className = 'app-name'; nm.textContent = r.label || r.pkg;
      nl.appendChild(nm);
      if (isHit) {
        var mb = document.createElement('span'); mb.className = 'match-badge'; mb.textContent = '生效中';
        nl.appendChild(mb);
      }
      var pk = document.createElement('div'); pk.className = 'app-pkg'; pk.textContent = r.pkg;
      meta.appendChild(nl); meta.appendChild(pk);
      idWrap.appendChild(av); idWrap.appendChild(meta);

      var del = document.createElement('button');
      del.type = 'button'; del.className = 'row-del-btn';
      del.setAttribute('aria-label', '删除规则'); del.textContent = '✕';
      del.addEventListener('click', function () { deleteAppRule(r.pkg, r.label); });
      top.appendChild(idWrap); top.appendChild(del);

      var rVol = (r.volPct != null && Number(r.volPct) >= 0) ? Number(r.volPct) : -1;
      var rMbc = r.mbcMode || '';
      var showFrame = isCompatFrameUiVisible();
      var ctrls = document.createElement('div');
      ctrls.className = 'arr-controls' + (showFrame ? '' : ' no-frame');
      var selT = document.createElement('select'); selT.className = 'pill-select';
      fillTargetSelect(selT, r.target);
      selT.addEventListener('change', function () {
        upsertAppRule(r.pkg, selT.value, r.frameMs || 0, r.label || r.pkg, rVol, rMbc);
      });

      var selF = document.createElement('select');
      selF.className = 'pill-select compact' + (showFrame ? '' : ' hidden');
      [[0, '延迟：跟随'], [10, '低延迟'], [20, '均衡'], [40, '高解析']].forEach(function (pair) {
        var o = document.createElement('option');
        o.value = String(pair[0]); o.textContent = pair[1];
        selF.appendChild(o);
      });
      selF.value = String(r.frameMs || 0);
      selF.addEventListener('change', function () {
        upsertAppRule(r.pkg, r.target, Number(selF.value), r.label || r.pkg, rVol, rMbc);
      });

      var selV = document.createElement('select'); selV.className = 'pill-select compact';
      var volOpts = [[-1, '音量：跟随'], [20, '音量 20%'], [30, '音量 30%'], [40, '音量 40%'],
        [50, '音量 50%'], [60, '音量 60%'], [70, '音量 70%'], [80, '音量 80%'], [90, '音量 90%'], [100, '音量 100%']];
      if (rVol >= 0 && !volOpts.some(function (x) { return x[0] === rVol; })) volOpts.push([rVol, '音量 ' + rVol + '%']);
      volOpts.forEach(function (pair) {
        var o = document.createElement('option');
        o.value = String(pair[0]); o.textContent = pair[1];
        selV.appendChild(o);
      });
      selV.value = String(rVol);
      selV.addEventListener('change', function () {
        upsertAppRule(r.pkg, r.target, r.frameMs || 0, r.label || r.pkg, Number(selV.value), rMbc);
      });

      var selM = document.createElement('select'); selM.className = 'pill-select compact';
      [['', '动态：跟随'], ['standard', '动态：标准'], ['night', '动态：夜间'], ['cinema', '动态：影院']].forEach(function (pair) {
        var o = document.createElement('option');
        o.value = pair[0]; o.textContent = pair[1];
        selM.appendChild(o);
      });
      selM.value = rMbc;
      selM.addEventListener('change', function () {
        upsertAppRule(r.pkg, r.target, r.frameMs || 0, r.label || r.pkg, rVol, selM.value);
      });

      ctrls.appendChild(selT); ctrls.appendChild(selF);
      ctrls.appendChild(selV); ctrls.appendChild(selM);
      row.appendChild(top); row.appendChild(ctrls);
      box.appendChild(row);
    });
  }

  async function upsertAppRule(pkg, target, frameMs, label, volPct, mbcMode) {
    var cleanLabel = String(label || pkg).replace(/[\r\n\t]/g, ' ').trim() || pkg;
    var fm = (frameMs === 10 || frameMs === 20 || frameMs === 40) ? frameMs : 0;
    var vp = (volPct != null && Number(volPct) >= 0 && Number(volPct) <= 100) ? Math.round(Number(volPct)) : -1;
    var mm = (mbcMode === 'standard' || mbcMode === 'night' || mbcMode === 'cinema') ? mbcMode : '';
    var item = { pkg: pkg, target: target, frameMs: fm, label: cleanLabel, volPct: vp, mbcMode: mm };

    function updateLocal() {
      var found = false;
      for (var i = 0; i < state.appRules.length; i++) {
        if (state.appRules[i].pkg === pkg) {
          state.appRules[i] = item;
          found = true; break;
        }
      }
      if (!found) state.appRules.push(item);
    }

    if (!state.bin) {
      updateLocal(); renderAppRules();
      showToast(cleanLabel + ' → ' + getPresetLabel(target) + '（预览）');
      return true;
    }

    state.holdPollUntil = Date.now() + 1500;
    var r = await spkeq('app-set "' + pkg + '" "' + target + '" ' + fm + ' "' + toBase64(cleanLabel) + '" ' + vp + ' "' + (mm || 'follow') + '"');
    if (r.code === 0 && r.stdout.indexOf('OK') === 0) {
      updateLocal(); renderAppRules();
      showToast('已设置：' + cleanLabel + ' → ' + getPresetLabel(target));
      setTimeout(function () { refresh(false); }, 550);
      return true;
    }
    showToast('保存规则失败：' + (r.stdout || r.stderr), 'err');
    return false;
  }

  async function deleteAppRule(pkg, label) {
    if (!state.bin) {
      state.appRules = state.appRules.filter(function (x) { return x.pkg !== pkg; });
      renderAppRules();
      showToast('已移除：' + (label || pkg) + '（预览）');
      return;
    }
    state.holdPollUntil = Date.now() + 1500;
    var r = await spkeq('app-del "' + pkg + '"');
    if (r.code === 0 && r.stdout.indexOf('OK') === 0) {
      state.appRules = state.appRules.filter(function (x) { return x.pkg !== pkg; });
      renderAppRules();
      showToast('已移除「' + (label || pkg) + '」专属音效');
      setTimeout(function () { refresh(false); }, 500);
    } else {
      showToast('移除失败：' + (r.stdout || r.stderr), 'err');
    }
  }

  /* ========================================================= 应用搜索选择器弹窗 */
  async function loadInstalledApps(forceRefresh) {
    if (state.appsLoading) return;
    if (!forceRefresh && Array.isArray(state.appsList) && state.appsList.length > 0) {
      renderAppPickerList(); return;
    }
    state.appsLoading = true;
    $('appPickCount').textContent = forceRefresh ? '正在重新扫描已安装应用…' : '正在读取应用列表…';
    $('appPickerList').innerHTML = '<div class="app-empty" style="margin-top:24px">正在读取手机上的应用列表，首次约需 1–3 秒…</div>';

    if (!state.bin) {
      state.appsList = MOCK_APPS.slice();
      state.appsLoading = false;
      renderAppPickerList();
      return;
    }

    var res = await spkeq(forceRefresh ? 'apps-refresh' : 'apps', 15000);
    state.appsLoading = false;
    if (res.code === 0 && res.stdout) {
      try {
        var parsed = JSON.parse(res.stdout);
        if (Array.isArray(parsed)) {
          state.appsList = parsed;
          renderAppPickerList();
          if (forceRefresh) showToast('已刷新，共读取 ' + parsed.length + ' 个应用');
          return;
        }
      } catch (_) {}
    }
    state.appsList = [];
    $('appPickCount').textContent = '读取失败，请点击右上角刷新重试';
    $('appPickerList').innerHTML = '<div class="app-empty" style="margin-top:24px">未能获取应用列表，请点击「↻ 刷新」重试</div>';
  }

  function renderAppPickerList() {
    var list = state.appsList || [];
    var q = $('inAppSearch').value.trim().toLowerCase();
    $('btnClearSearch').classList.toggle('hidden', !q);
    $('btnToggleSysApps').classList.toggle('active', state.showSysApps);

    var ruleMap = {};
    state.appRules.forEach(function (r) { ruleMap[r.pkg] = r; });

    var filtered = list.filter(function (a) {
      if (q) {
        return (a.n && a.n.toLowerCase().indexOf(q) >= 0)
            || (a.p && a.p.toLowerCase().indexOf(q) >= 0);
      }
      return state.showSysApps || !a.s;
    });

    $('appPickCount').textContent = q
      ? ('匹配到 ' + filtered.length + ' 个应用')
      : ('显示 ' + filtered.length + ' / ' + list.length + ' 个应用');

    var box = $('appPickerList');
    box.innerHTML = '';

    if (!filtered.length) {
      var empty = document.createElement('div');
      empty.className = 'app-empty';
      empty.style.marginTop = '24px';
      empty.textContent = q ? ('没有找到包含「' + $('inAppSearch').value.trim() + '」的应用') : '暂无可显示应用，可尝试点击「显示系统应用」或「刷新」';
      box.appendChild(empty);
      return;
    }

    var frag = document.createDocumentFragment();
    filtered.forEach(function (a) {
      var bound = ruleMap[a.p];
      var isSel = state.pickedApp && state.pickedApp.p === a.p;
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'app-pick-row' + (isSel ? ' selected' : '');

      var left = document.createElement('div'); left.className = 'arr-id';
      var av = document.createElement('span'); av.className = 'app-avatar'; av.textContent = avatarChar(a.n || a.p);
      var meta = document.createElement('div'); meta.className = 'app-meta';
      var nm = document.createElement('div'); nm.className = 'app-name'; nm.textContent = a.n || a.p;
      var pk = document.createElement('div'); pk.className = 'app-pkg'; pk.textContent = a.p;
      meta.appendChild(nm); meta.appendChild(pk);
      left.appendChild(av); left.appendChild(meta);
      btn.appendChild(left);

      if (bound) {
        var tag = document.createElement('span'); tag.className = 'app-pick-tag bound';
        tag.textContent = getPresetLabel(bound.target);
        btn.appendChild(tag);
      } else if (a.s) {
        var stag = document.createElement('span'); stag.className = 'app-pick-tag'; stag.textContent = '系统';
        btn.appendChild(stag);
      }

      btn.addEventListener('click', function () {
        state.pickedApp = a;
        $('assignAppName').textContent = a.n || a.p;
        $('assignAppPkg').textContent = a.p;
        fillTargetSelect($('selAssignTarget'), bound ? bound.target : (isCustomPreset(state.preset) ? state.preset : 'k1_evo'));
        $('selAssignFrame').value = String(bound ? (bound.frameMs || 0) : 0);
        $('selAssignVol').value = String((bound && bound.volPct != null) ? bound.volPct : -1);
        $('selAssignMbc').value = (bound && bound.mbcMode) ? bound.mbcMode : '';
        $('appAssignBar').classList.remove('hidden');
        renderAppPickerList();
      });
      frag.appendChild(btn);
    });
    box.appendChild(frag);
  }

  function openAppPicker() {
    state.pickedApp = null;
    $('inAppSearch').value = '';
    $('btnClearSearch').classList.add('hidden');
    $('appAssignBar').classList.add('hidden');
    openModal('appModal');
    loadInstalledApps(false);
    setTimeout(function () { $('inAppSearch').focus(); }, 100);
  }

  /* ========================================================= 主 UI 状态同步 */
  var ROUTE_ZH = {
    speaker: '内置扬声器', speaker_safe: '安全扬声器', bt_a2dp: '蓝牙耳机',
    ble_headset: '蓝牙 LE 耳机', bt_sco: '蓝牙通话', usb_headset: 'USB 耳机',
    usb_device: 'USB 解码/小尾巴', wired_headset: '有线耳麦', wired_headphones: '有线耳机',
    earpiece: '听筒', unknown: '内置扬声器'
  };
  var PA_ZH = {
    stock: '原厂未开启', active: '硬件增压中', standby_bypass: '耳机避让待机',
    low_batt_fallback: '低电自动回退原厂', watchdog_tripped: '过载保护已熔断',
    unavailable: '未检测到功放', write_failed: '写入未通过'
  };

  function isCompatFrameUiVisible() {
    var st = (state.data && state.data.status) || null;
    if (!st) return false;
    return st.engineMode === 'fft' || st.activeEngine === 'compat_fft' || !!st.nativeFused || st.nativeAvailable === false;
  }

  function syncFrameModeVisibility() {
    var show = isCompatFrameUiVisible();
    $('frameModeWrap').classList.toggle('hidden', !show);
    var af = $('selAssignFrame');
    if (af) {
      af.classList.toggle('hidden', !show);
      if (af.parentElement) af.parentElement.classList.toggle('no-frame', !show);
    }
  }

  function overlayEngineConf(st, confText) {
    if (!confText || typeof confText !== 'string') return st;
    var out = Object.assign({}, st);
    var map = {
      preset: ['preset', 's'], engine_mode: ['engineMode', 's'], mbc_mode: ['mbcMode', 's'],
      drive: ['drive', 'i'], vbass: ['vbass', 'i'], width: ['width', 'i'],
      hpf_hz: ['hpfHz', 'i'], frame_ms: ['frameMs', 'i'], pa_drive: ['paDrive', 'i'],
      mbc: ['mbc', 'b'], vol_adapt: ['volAdapt', 'b'], asym: ['asym', 'b'],
      smooth_custom: ['smoothCustom', 'b'], app_auto: ['appAuto', 'b'],
      notify_status: ['notifyStatus', 'b'],
      bal_port: ['balPort', 'f'], bal_land: ['balLand', 'f'],
      bass_trim: ['bassTrim', 'f'], mid_trim: ['midTrim', 'f'], treble_trim: ['trebleTrim', 'f']
    };
    var lines = confText.split(/\r?\n/);
    for (var i = 0; i < lines.length; i++) {
      var ln = lines[i].trim();
      if (!ln || ln.charAt(0) === '#') continue;
      var eq = ln.indexOf('=');
      if (eq <= 0) continue;
      var k = ln.slice(0, eq).trim(), v = ln.slice(eq + 1).trim();
      var spec = map[k];
      if (!spec) continue;
      if (spec[1] === 's') out[spec[0]] = v;
      else if (spec[1] === 'b') out[spec[0]] = (v !== '0' && v.toLowerCase() !== 'false' && v.toLowerCase() !== 'off');
      else if (spec[1] === 'i') { var iv = parseInt(v, 10); if (!isNaN(iv)) out[spec[0]] = iv; }
      else if (spec[1] === 'f') { var fv = parseFloat(v); if (!isNaN(fv)) out[spec[0]] = fv; }
    }
    return out;
  }

  function renderBundle(bundle) {
    state.data = bundle;
    var running = !!bundle.running;
    var st = running ? (bundle.status || {}) : overlayEngineConf(bundle.status || {}, bundle.engineConf);
    var off = !!bundle.masterOff;
    var active = running && !off && !!st.active;

    if (Array.isArray(bundle.slots)) state.slots = bundle.slots;
    if (Array.isArray(bundle.appRules)) state.appRules = bundle.appRules;
    if (typeof bundle.customConf === 'string') state.legacyConf = bundle.customConf;
    state.appAuto = (st.appAuto !== false);

    if (st.version) $('verTag').textContent = String(st.version).replace(/^v(\d+\.\d+)\.0$/, 'v$1');

    var dot = $('statusDot'), pBtn = $('btnMaster'), abBtn = $('btnAB');
    var isNativeLive = (st.activeEngine === 'native_iir');
    var engShort = isNativeLive ? '自研引擎 · 1.5 ms' : ('系统兼容 · ' + (st.effectiveFrameMs || st.frameMs || 20) + ' ms');
    if (!running) {
      dot.className = 'dot off'; pBtn.className = 'power-btn off'; $('masterTxt').textContent = '已停止';
      $('statusSub').textContent = '音效服务未运行，点击右上角开启';
    } else if (off) {
      dot.className = 'dot off'; pBtn.className = 'power-btn off'; $('masterTxt').textContent = '已关闭';
      $('statusSub').textContent = state.abComparing ? '原厂对比中 · 再次点击恢复调音' : '已暂停音效，当前为手机原厂声音';
    } else if (st.reason === 'CALL_MODE') {
      dot.className = 'dot bypass'; pBtn.className = 'power-btn on'; $('masterTxt').textContent = '开启';
      $('statusSub').textContent = '通话 / 语音通话中 · 已自动旁路原厂直出';
    } else if (st.reason === 'APP_BYPASS' && st.activeAppPkg) {
      dot.className = 'dot bypass'; pBtn.className = 'power-btn on'; $('masterTxt').textContent = '开启';
      $('statusSub').textContent = '正在播放 ' + (st.activeAppLabel || st.activeAppPkg) + ' · 原厂直出';
    } else if (!active) {
      dot.className = 'dot bypass'; pBtn.className = 'power-btn on'; $('masterTxt').textContent = '开启';
      $('statusSub').textContent = '检测到 ' + (ROUTE_ZH[st.routeName] || '外部音频') + '，已自动避让';
    } else if (st.activeAppPkg) {
      dot.className = 'dot on'; pBtn.className = 'power-btn on'; $('masterTxt').textContent = '开启';
      $('statusSub').textContent = (st.activeAppLabel || st.activeAppPkg) + ' → ' + getPresetLabel(st.activeAppTarget) + ' · ' + engShort;
    } else {
      dot.className = 'dot on'; pBtn.className = 'power-btn on'; $('masterTxt').textContent = '开启';
      $('statusSub').textContent = st.externalRoute
        ? ('纯净 EQ · ' + (ROUTE_ZH[st.routeName] || '外接音频') + '（已跳过扬声器校准）')
        : ('生效中 · ' + engShort);
    }

    state.abComparing = off;
    abBtn.classList.toggle('comparing', off);
    abBtn.textContent = off ? '切回调音' : '原厂对比';

    var curPreset = st.preset || 'k1_evo';
    if (Date.now() < state.holdPollUntil && curPreset !== state.preset) {
      curPreset = state.preset;
    }
    var presetChanged = (curPreset !== state.preset);
    if (presetChanged) state.editingCustom = false;
    state.preset = curPreset;
    if (isCustomPreset(curPreset) && state.draggingIdx < 0 && !state.faderDragging && !state.saveTimer) {
      if (presetChanged || state.loadedSlotKey !== curPreset) {
        loadNodesForPreset(curPreset, true);
      }
    }
    highlightPresetCards();
    renderAppRules();

    setSeg('segDrive', String(st.drive != null ? st.drive : 1));
    setSeg('segFrame', String(st.frameMs || 20));
    setSeg('segMbcMode', st.mbcMode || 'standard');
    setSeg('segEngine', st.engineMode || 'auto');
    setRange('slBass', 'valBass', st.bassTrim || 0, ' dB', false);
    setRange('slMid', 'valMid', st.midTrim || 0, ' dB', false);
    setRange('slTreble', 'valTreble', st.trebleTrim || 0, ' dB', false);
    setRange('slHpf', 'valHpf', st.hpfHz != null ? st.hpfHz : 115, ' Hz', true);

    var vb = (st.vbass != null) ? Number(st.vbass) : 50;
    var wd = (st.width != null) ? Number(st.width) : 60;
    if (document.activeElement !== $('slVbass')) $('slVbass').value = vb;
    if (document.activeElement !== $('slWidth')) $('slWidth').value = wd;
    paintRange($('slVbass'));
    paintRange($('slWidth'));
    $('valVbass').textContent = vb <= 0 ? '已关闭' : (Math.round(vb) + '%');
    $('valWidth').textContent = wd <= 0 ? '已关闭' : (Math.round(wd) + '%' + (isNativeLive && !st.isLandscape ? ' (待机)' : ''));
    var isExtLive = !!st.externalRoute;
    $('nativeFxBox').classList.toggle('inactive', isExtLive || (running && !isNativeLive && st.activeEngine === 'compat_fft'));
    $('nativeFxPill').textContent = isExtLive ? '耳机已跳过' : (isNativeLive ? '自研 1.5 ms' : '需自研引擎');
    $('tagVbass').className = 'mini-tag' + (!isExtLive && isNativeLive && vb > 0 ? ' live' : '');
    $('tagWidth').className = 'mini-tag' + (!isExtLive && isNativeLive && wd > 0 && st.isLandscape ? ' live' : '');
    $('tagVbass').textContent = isExtLive ? '已跳过' : (isNativeLive ? (vb > 0 ? '生效中' : '已关') : '未激活');
    $('tagWidth').textContent = isExtLive ? '已跳过' : (isNativeLive ? (wd <= 0 ? '已关' : (st.isLandscape ? '横屏生效' : '竖屏收回')) : '未激活');

    var bp = (st.balPort != null) ? Number(st.balPort) : 0;
    var bl = (st.balLand != null) ? Number(st.balLand) : 0;
    if (document.activeElement !== $('slBalPort')) $('slBalPort').value = bp;
    if (document.activeElement !== $('slBalLand')) $('slBalLand').value = bl;
    paintRange($('slBalPort'));
    paintRange($('slBalLand'));
    $('valBalPort').textContent = fmtBalance(bp, false);
    $('valBalLand').textContent = fmtBalance(bl, true);
    $('mbcModeWrap').style.opacity = (st.mbc === false) ? '0.48' : '';
    syncFrameModeVisibility();
    $('btnNativeReset').classList.toggle('hidden', !st.nativeFused);
    $('engineHint').textContent = st.nativeFused
      ? '已触发开机熔断，当前使用系统兼容'
      : (st.engineMode === 'fft'
        ? '已手动切至系统兼容（可随时切回）'
        : (st.nativeAvailable ? '自研低延迟引擎已就绪（1.5 ms）' : '重启后挂载自研引擎，当前使用系统兼容'));
    $('stEngine').textContent = isNativeLive
      ? '自研时域引擎 (1.5 ms)'
      : (st.activeEngine === 'compat_fft' ? ('系统兼容 (' + (st.effectiveFrameMs || st.frameMs || 20) + ' ms)') : '待机 / 已旁路');

    $('swMbc').checked = st.mbc !== false;
    $('swVolAdapt').checked = st.volAdapt !== false;
    $('swAsym').checked = st.asym !== false;
    if ($('swNotifyStatus')) $('swNotifyStatus').checked = st.notifyStatus !== false;
    $('swAllDev').checked = !!bundle.allDevices;

    var pa = st.pa || {};
    var chip = $('paChip');
    chip.textContent = PA_ZH[pa.status] || '原厂未开启';
    chip.className = 'pa-chip ' + (pa.watchdogTripped ? 'danger' : (pa.status === 'active' ? 'active' : (pa.status === 'low_batt_fallback' ? 'warn' : '')));
    setSeg('segPa', String(st.paDrive != null ? st.paDrive : 0), state.paPendingTier != null ? String(state.paPendingTier) : null);
    $('btnPaReset').classList.toggle('hidden', !pa.watchdogTripped);

    $('stRoute').textContent = ROUTE_ZH[st.routeName] || st.routeName || '—';
    $('stVol').textContent = st.volume != null ? (st.volume + ' / ' + (st.maxVolume || 160)) : '—';
    $('stRot').textContent = st.rotation != null ? (st.rotation + '°' + (st.swapped ? ' 镜像' : '')) : '—';
    $('stBatt').textContent = pa.battMv ? ((pa.battMv / 1000).toFixed(2) + ' V') : '—';
    $('stPaAtt').textContent = pa.topAtt != null ? (pa.topAtt + ' / ' + pa.botAtt) : '原厂';
    $('stPaErr').textContent = (pa.errL || 0) + ' / ' + (pa.errR || 0);
    if (bundle.logs) $('logBox').textContent = bundle.logs;

    var editingInput = document.activeElement && $('peqRack').contains(document.activeElement);
    if (state.draggingIdx < 0 && !state.faderDragging && !editingInput && state.menuBandIdx < 0) {
      renderWorkbench();
      drawCanvas();
    } else if (state.draggingIdx < 0 && !state.faderDragging) {
      drawCanvas();
    }
  }

  function paintRange(sl) {
    if (!sl) return;
    var min = Number(sl.min || 0), max = Number(sl.max || 100), val = Number(sl.value || 0);
    var span = Math.max(1e-6, max - min);
    var pct = Math.max(0, Math.min(100, (val - min) / span * 100));
    if (min < 0 && max > 0) {
      var mid = (0 - min) / span * 100;
      sl.style.setProperty('--fa', Math.min(mid, pct).toFixed(2) + '%');
      sl.style.setProperty('--fb', Math.max(mid, pct).toFixed(2) + '%');
    } else {
      sl.style.setProperty('--fa', '0%');
      sl.style.setProperty('--fb', pct.toFixed(2) + '%');
    }
  }

  function setRange(slId, valId, val, unit, zeroAsOff) {
    var sl = $(slId);
    if (document.activeElement !== sl) sl.value = val;
    paintRange(sl);
    var n = Number(val);
    $(valId).textContent = (zeroAsOff && n <= 0) ? '已关闭'
      : ((n > 0 && !zeroAsOff ? '+' : '') + (zeroAsOff ? Math.round(n) : n.toFixed(1)) + unit);
  }

  function setSeg(groupId, activeVal, confirmVal) {
    var btns = $(groupId).querySelectorAll('.seg');
    for (var i = 0; i < btns.length; i++) {
      var v = btns[i].getAttribute('data-val');
      btns[i].classList.toggle('active', v === activeVal);
      btns[i].classList.toggle('confirm', confirmVal != null && v === confirmVal && v !== activeVal);
    }
  }

  async function refresh(isAutoPoll) {
    if (!state.bin) return;
    if (isAutoPoll && (state.draggingIdx >= 0 || state.faderDragging || state.saveTimer || Date.now() < state.holdPollUntil)) return;
    var res = await spkeq('get');
    if (res.code === 0 && res.stdout) {
      try { renderBundle(JSON.parse(res.stdout)); } catch (_) {}
    }
  }

  async function setParam(key, val, tip) {
    state.holdPollUntil = Date.now() + 1400;
    if (!state.bin) {
      if (key === 'preset') { state.preset = val; highlightPresetCards(); renderWorkbench(); drawCanvas(); }
      if (key === 'app_auto') { state.appAuto = (val === '1'); renderAppRules(); }
      if (tip) showToast(tip + '（预览）');
      return;
    }
    var res = await spkeq('set ' + key + ' ' + val);
    if (res.code === 0 && res.stdout.indexOf('OK') === 0) {
      if (tip) showToast(tip);
      setTimeout(function () { refresh(false); }, 650);
    } else {
      showToast('设置失败：' + (res.stdout || res.stderr), 'err');
    }
  }

  /* ========================================================= 事件绑定 */
  function bindEvents() {
    $('btnTheme').addEventListener('click', function () {
      document.documentElement.classList.add('theme-anim');
      var cur = document.documentElement.getAttribute('data-theme');
      applyTheme(cur === 'dark' ? 'light' : 'dark');
    });

    // 对照曲线 / 叠加视图 / 悬浮图例
    function setLegendVisible(vis) {
      state.legendVisible = !!vis;
      try { localStorage.setItem('spkeq_legend_show', state.legendVisible ? '1' : '0'); } catch (_) {}
      syncLegendUi();
    }
    ['mousedown', 'touchstart', 'pointerdown'].forEach(function (ev) {
      $('floatLegend').addEventListener(ev, function (e) { e.stopPropagation(); }, { passive: true });
    });
    $('selRefCurve').addEventListener('change', function () {
      state.refCurve = this.value;
      state.showRef = (this.value !== 'none');
      state.showRefBot = (this.value === 'music' || this.value === 'common');
      try { localStorage.setItem('spkeq_ref_curve', state.refCurve); } catch (_) {}
      drawCanvas();
    });
    $('btnStackView').addEventListener('click', function () {
      state.stackView = !state.stackView;
      try { localStorage.setItem('spkeq_stack_view', state.stackView ? '1' : '0'); } catch (_) {}
      drawCanvas();
      showToast(state.stackView ? '已切换：原厂 + 本模块叠加总响应' : '已切换：独立 EQ 曲线对照');
    });
    $('btnLegendShow').addEventListener('click', function () {
      setLegendVisible(!state.legendVisible);
    });
    $('btnLegendToggle').addEventListener('click', function (e) {
      e.stopPropagation();
      setLegendVisible(false);
    });
    $('lgRefItem').addEventListener('click', function () {
      state.showRef = !state.showRef;
      drawCanvas();
    });
    $('lgRefBotItem').addEventListener('click', function () {
      state.showRefBot = !state.showRefBot;
      drawCanvas();
    });
    $('lgBotItem').addEventListener('click', function () {
      state.showBot = !state.showBot;
      drawCanvas();
    });

    // 撤销 / 重做
    $('btnUndo').addEventListener('click', doUndo);
    $('btnRedo').addEventListener('click', doRedo);

    async function doToggleMaster() {
      if (!state.bin) { showToast('预览模式下无法切换硬件状态'); return; }
      state.holdPollUntil = Date.now() + 1400;
      var res = await spkeq('toggle');
      var isOn = res.stdout.indexOf('on') >= 0;
      showToast(isOn ? '已恢复音效调音' : '已切至原厂直出（随时可一键切回）');
      setTimeout(function () { refresh(false); }, 650);
    }
    $('btnMaster').addEventListener('click', doToggleMaster);
    $('btnAB').addEventListener('click', doToggleMaster);

    $('presetGrid').addEventListener('click', function (e) {
      var card = e.target.closest('.p-card');
      if (!card) return;
      selectPreset(card.getAttribute('data-preset'), card.querySelector('.p-name').textContent);
    });

    $('btnCopyToCustom').addEventListener('click', function () {
      var base = PRESET_BLUEPRINTS[state.preset] ? state.preset : 'k1_evo';
      openSlotModal('create', null, base, getPresetLabel(base) + ' · 微调');
    });
    $('btnEditCustom').addEventListener('click', function () {
      if (!isCustomPreset(state.preset)) return;
      state.holdPollUntil = Date.now() + 1600;
      if (!state.nodes.length) loadNodesForPreset(state.preset, true);
      state.editingCustom = true;
      highlightPresetCards();
      renderWorkbench();
      drawCanvas();
    });
    $('btnSaveCustom').addEventListener('click', async function () {
      if (!isCustomPreset(state.preset)) return;
      await saveNodesNow();
      state.editingCustom = false;
      state.justSavedUntil = Date.now() + 2000;
      closeFilterMenu();
      highlightPresetCards();
      renderWorkbench();
      drawCanvas();
      var asymOn = !state.data || !state.data.status || state.data.status.asym !== false;
      showToast(asymOn ? '已保存并锁定，当前显示双扬校准曲线' : '已保存并锁定调音');
    });

    $('btnSlotRename').addEventListener('click', function () {
      var sid = slotIdOf(state.preset);
      var s = sid ? findSlot(sid) : null;
      if (s) openSlotModal('rename', sid, 'flat', s.name);
    });
    $('btnSlotDelete').addEventListener('click', handleDeleteActiveSlot);
    $('btnSlotSaveAs').addEventListener('click', function () {
      openSlotModal('saveas', null, 'flat', '我的调音');
    });

    $('slotTplGrid').addEventListener('click', function (e) {
      var b = e.target.closest('.tpl-pill');
      if (!b) return;
      state.slotModalTpl = b.getAttribute('data-tpl');
      var all = $('slotTplGrid').querySelectorAll('.tpl-pill');
      for (var i = 0; i < all.length; i++) all[i].classList.toggle('active', all[i] === b);
    });
    $('btnSlotModalConfirm').addEventListener('click', confirmSlotModal);
    $('inSlotName').addEventListener('keydown', function (e) {
      if (e.key === 'Enter') { e.preventDefault(); confirmSlotModal(); }
    });

    // 应用专属音效
    $('swAppAuto').addEventListener('change', function () {
      state.appAuto = this.checked;
      renderAppRules();
      setParam('app_auto', this.checked ? '1' : '0', this.checked ? '已开启应用专属音效自动切换' : '已暂停应用专属切换');
    });
    $('btnAddApp').addEventListener('click', openAppPicker);
    $('btnRefreshApps').addEventListener('click', function () { loadInstalledApps(true); });
    $('inAppSearch').addEventListener('input', renderAppPickerList);
    $('btnClearSearch').addEventListener('click', function () {
      $('inAppSearch').value = '';
      renderAppPickerList();
      $('inAppSearch').focus();
    });
    $('btnToggleSysApps').addEventListener('click', function () {
      state.showSysApps = !state.showSysApps;
      renderAppPickerList();
    });
    $('btnSaveAppRule').addEventListener('click', async function () {
      if (!state.pickedApp) return;
      var ok = await upsertAppRule(
        state.pickedApp.p,
        $('selAssignTarget').value,
        Number($('selAssignFrame').value || 0),
        state.pickedApp.n || state.pickedApp.p,
        Number($('selAssignVol').value),
        $('selAssignMbc').value || ''
      );
      if (ok) closeModal('appModal');
    });

    // 浮层与弹窗关闭
    document.addEventListener('click', function (e) {
      if (state.menuBandIdx >= 0 && !e.target.closest('#filterMenu') && !e.target.closest('.ft-btn')) {
        closeFilterMenu();
      }
      var target = e.target.closest('[data-close]');
      if (target) closeModal(target.getAttribute('data-close'));
    });
    $('peqRack').addEventListener('scroll', closeFilterMenu, { passive: true });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') {
        closeFilterMenu();
        closeModal('slotModal');
        closeModal('appModal');
      }
    });

    $('btnFlatCurve').addEventListener('click', async function () {
      pushHistory();
      state.nodes = make12BandFlat();
      state.selIdx = 0;
      renderWorkbench();
      drawCanvas();
      await saveNodesNow();
      showToast('已重置为 12 段全频平直曲线');
    });

    $('wbTabs').addEventListener('click', function (e) {
      var tab = e.target.closest('.wb-tab');
      if (!tab) return;
      closeFilterMenu();
      var k = tab.getAttribute('data-tab');
      state.wbTab = k;
      var all = $('wbTabs').querySelectorAll('.wb-tab');
      for (var i = 0; i < all.length; i++) all[i].classList.toggle('active', all[i] === tab);
      $('panePeq').classList.toggle('hidden', k !== 'peq');
      $('paneGeq').classList.toggle('hidden', k !== 'geq');
      $('paneIo').classList.toggle('hidden', k !== 'io');
      if (k === 'peq') renderPeqRack();
      if (k === 'geq') syncGeqBoard();
      if (k === 'io') $('txtIo').value = serializeNodesApo(state.nodes);
    });

    var cv = $('eqCanvas');
    cv.addEventListener('mousedown', onPointerDown);
    window.addEventListener('mousemove', onPointerMove);
    window.addEventListener('mouseup', onPointerUp);
    cv.addEventListener('touchstart', onPointerDown, { passive: false });
    cv.addEventListener('touchmove', onPointerMove, { passive: false });
    cv.addEventListener('touchend', onPointerUp);
    cv.addEventListener('touchcancel', onPointerUp);

    $('btnImportIo').addEventListener('click', async function () {
      var parsed = parseEqText($('txtIo').value);
      if (!parsed.length) {
        showToast('未能识别有效频点，请检查格式', 'err');
        return;
      }
      pushHistory();
      state.nodes = parsed;
      state.selIdx = 0;
      renderWorkbench();
      drawCanvas();
      await saveNodesNow();
      showToast('已导入 ' + parsed.length + ' 个频段并实时生效');
    });

    $('btnCopyShare').addEventListener('click', function () {
      var txt = serializeNodesApo(state.nodes);
      $('txtIo').value = txt;
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(txt).then(function () {
          showToast('已复制 PEQ 曲线文本，可直接分享');
        }, function () {
          $('txtIo').select();
          showToast('已生成分享文本，可全选复制');
        });
      } else {
        $('txtIo').select();
        showToast('已生成分享文本，可全选复制');
      }
    });

    $('segDrive').addEventListener('click', function (e) {
      var b = e.target.closest('.seg'); if (!b) return;
      setParam('drive', b.getAttribute('data-val'), '响度增强：' + b.textContent);
    });
    $('segFrame').addEventListener('click', function (e) {
      var b = e.target.closest('.seg'); if (!b) return;
      setParam('frame_ms', b.getAttribute('data-val'), '已切换：' + b.textContent);
    });
    $('segMbcMode').addEventListener('click', function (e) {
      var b = e.target.closest('.seg'); if (!b) return;
      setParam('mbc_mode', b.getAttribute('data-val'), '动态风格：' + b.textContent);
    });
    $('segEngine').addEventListener('click', function (e) {
      var b = e.target.closest('.seg'); if (!b) return;
      var v = b.getAttribute('data-val');
      if (state.data && state.data.status) {
        state.data.status.engineMode = v;
        if (v === 'auto' && state.data.status.nativeAvailable && !state.data.status.nativeFused) {
          state.data.status.activeEngine = 'native_iir';
        } else if (v === 'fft') {
          state.data.status.activeEngine = 'compat_fft';
        }
      }
      setSeg('segEngine', v);
      syncFrameModeVisibility();
      renderAppRules();
      setParam('engine_mode', v, v === 'auto' ? '已设为自研低延迟引擎（1.5 ms）' : '已切换为系统兼容模式');
    });
    $('btnNativeReset').addEventListener('click', async function () {
      await spkeq('native-reset');
      showToast('已清除原生引擎熔断标记，重启后重新启用');
      setTimeout(function () { refresh(false); }, 550);
    });

    function bindPctRange(id, valId, key) {
      var el = $(id);
      paintRange(el);
      el.addEventListener('input', function () {
        paintRange(el);
        var n = Math.round(Number(el.value));
        $(valId).textContent = n <= 0 ? '已关闭' : (n + '%');
      });
      el.addEventListener('change', function () {
        setParam(key, String(Math.round(Number(el.value))));
      });
    }
    bindPctRange('slVbass', 'valVbass', 'vbass');
    bindPctRange('slWidth', 'valWidth', 'width');
    $('btnResetFx').addEventListener('click', async function () {
      state.holdPollUntil = Date.now() + 1400;
      $('slVbass').value = 50; $('slWidth').value = 60;
      paintRange($('slVbass')); paintRange($('slWidth'));
      $('valVbass').textContent = '50%'; $('valWidth').textContent = '60%';
      if (!state.bin) { showToast('空间与低音已恢复推荐值（预览）'); return; }
      await spkeq('set-multi vbass=50 width=60');
      showToast('空间与低音已恢复推荐（50% / 60%）');
      setTimeout(function () { refresh(false); }, 500);
    });

    function bindBalRange(id, valId, key, isLand) {
      var el = $(id);
      paintRange(el);
      el.addEventListener('input', function () {
        paintRange(el);
        $(valId).textContent = fmtBalance(el.value, isLand);
      });
      el.addEventListener('change', function () {
        setParam(key, Number(el.value).toFixed(1));
      });
      el.addEventListener('dblclick', function () {
        el.value = 0; paintRange(el); $(valId).textContent = '居中';
        setParam(key, '0.0');
      });
    }
    bindBalRange('slBalPort', 'valBalPort', 'bal_port', false);
    bindBalRange('slBalLand', 'valBalLand', 'bal_land', true);
    $('btnResetBal').addEventListener('click', async function () {
      state.holdPollUntil = Date.now() + 1400;
      $('slBalPort').value = 0; $('slBalLand').value = 0;
      paintRange($('slBalPort')); paintRange($('slBalLand'));
      $('valBalPort').textContent = '居中'; $('valBalLand').textContent = '居中';
      if (!state.bin) { showToast('横竖屏平衡已归中（预览）'); return; }
      await spkeq('set-multi bal_port=0.0 bal_land=0.0');
      showToast('横竖屏平衡已归中');
      setTimeout(function () { refresh(false); }, 500);
    });

    function bindRange(id, valId, key, unit, zeroAsOff) {
      var el = $(id);
      paintRange(el);
      el.addEventListener('input', function () {
        paintRange(el);
        var n = Number(el.value);
        $(valId).textContent = (zeroAsOff && n <= 0) ? '已关闭'
          : ((n > 0 && !zeroAsOff ? '+' : '') + (zeroAsOff ? Math.round(n) : n.toFixed(1)) + unit);
      });
      el.addEventListener('change', function () {
        var v = zeroAsOff
          ? (Number(el.value) > 0 && Number(el.value) < 60 ? 60 : Math.round(Number(el.value)))
          : Number(el.value).toFixed(1);
        if (zeroAsOff) { el.value = v; paintRange(el); }
        setParam(key, v);
      });
      if (!zeroAsOff) {
        el.addEventListener('dblclick', function () {
          el.value = 0; paintRange(el); $(valId).textContent = '0.0' + unit;
          setParam(key, '0.0');
        });
      }
    }
    bindRange('slBass', 'valBass', 'bass_trim', ' dB', false);
    bindRange('slMid', 'valMid', 'mid_trim', ' dB', false);
    bindRange('slTreble', 'valTreble', 'treble_trim', ' dB', false);
    bindRange('slHpf', 'valHpf', 'hpf_hz', ' Hz', true);

    $('btnResetTrim').addEventListener('click', async function () {
      state.holdPollUntil = Date.now() + 1400;
      if (!state.bin) {
        setRange('slBass', 'valBass', 0, ' dB', false);
        setRange('slMid', 'valMid', 0, ' dB', false);
        setRange('slTreble', 'valTreble', 0, ' dB', false);
        showToast('三频微调已恢复归零（预览）');
        return;
      }
      await spkeq('set-multi bass_trim=0.0 mid_trim=0.0 treble_trim=0.0');
      showToast('三频微调已恢复归零');
      setTimeout(function () { refresh(false); }, 500);
    });

    $('swMbc').addEventListener('change', function () { setParam('mbc', this.checked ? '1' : '0'); });
    $('swVolAdapt').addEventListener('change', function () { setParam('vol_adapt', this.checked ? '1' : '0'); });
    $('swAsym').addEventListener('change', function () {
      var on = this.checked;
      if (state.data && state.data.status) state.data.status.asym = on;
      state.justSavedUntil = Date.now() + 1400;
      renderWorkbench();
      drawCanvas();
      setParam('asym', on ? '1' : '0');
    });
    if ($('swNotifyStatus')) {
      $('swNotifyStatus').addEventListener('change', function () {
        setParam('notify_status', this.checked ? '1' : '0',
          this.checked ? '已开启状态栏常驻通知' : '已关闭状态栏常驻通知');
      });
    }
    $('swAllDev').addEventListener('change', async function () {
      state.holdPollUntil = Date.now() + 1400;
      await spkeq('all-devices ' + (this.checked ? '1' : '0'));
      showToast(this.checked ? '耳机连接时也将保持生效' : '已恢复插耳机自动避让');
      setTimeout(function () { refresh(false); }, 550);
    });

    $('segPa').addEventListener('click', function (e) {
      var b = e.target.closest('.seg'); if (!b) return;
      var tier = Number(b.getAttribute('data-val'));
      var cur = (state.data && state.data.status) ? Number(state.data.status.paDrive || 0) : 0;
      if (tier === 0) {
        state.paPendingTier = null;
        clearTimeout(state.paConfirmTimer);
        setParam('pa_drive', '0', '已关闭硬件增压，恢复原厂状态');
        return;
      }
      if (tier === cur) return;
      if (state.paPendingTier !== tier) {
        state.paPendingTier = tier;
        setSeg('segPa', String(cur), String(tier));
        showToast('请 5 秒内再次点击「' + b.textContent + '」确认开启硬件增压', 'warn');
        clearTimeout(state.paConfirmTimer);
        state.paConfirmTimer = setTimeout(function () {
          state.paPendingTier = null;
          setSeg('segPa', String(cur), null);
        }, 5000);
      } else {
        state.paPendingTier = null;
        clearTimeout(state.paConfirmTimer);
        setParam('pa_drive', String(tier), '硬件增压已开启：' + b.textContent);
      }
    });

    $('btnPaReset').addEventListener('click', async function () {
      await spkeq('pa-reset');
      showToast('已解除保护锁止并恢复原厂');
      setTimeout(function () { refresh(false); }, 650);
    });

    $('btnRefresh').addEventListener('click', function () { refresh(false); showToast('状态已刷新'); });
    $('btnRestart').addEventListener('click', async function () {
      showToast('正在重启音效服务…');
      await spkeq('restart');
      setTimeout(function () { refresh(false); }, 1100);
    });
    $('btnResetAll').addEventListener('click', async function () {
      state.holdPollUntil = Date.now() + 1800;
      await spkeq('reset');
      state.loadedSlotKey = null;
      showToast('已恢复默认推荐设置（自定义槽位与应用规则已保留）');
      setTimeout(function () { refresh(false); }, 800);
    });

    window.addEventListener('resize', function () { closeFilterMenu(); drawCanvas(); });
  }

  /* ========================================================= 启动 */
  initPrefs();
  state.nodes = cloneBlueprint('k1_evo');
  bindEvents();
  highlightPresetCards();
  renderAppRules();
  renderWorkbench();
  drawCanvas();

  initBridge().then(function (ok) {
    if (ok) {
      refresh(false);
      state.pollTimer = setInterval(function () { refresh(true); }, 2500);
    }
  });
})();
