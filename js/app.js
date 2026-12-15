/* 绿投 · 智能垃圾分类助手 —— 主逻辑
 * 模块：本地存储 / 模型加载 / 识别流程 / 状态机订阅 / 结果渲染 / 纠错闭环 / 统计 / 导出
 */
(function () {
  'use strict';

  const D = window.ECO_DATA;
  const M = window.EcoMachine;
  const E = window.EcoEval;
  /* 核心识别库与权重随项目提供，本地优先，避免评审网络下 CDN 不可达。
     仅当 assets/vendor 缺失（例如只复制 index.html）时才回退到 unpkg。 */
  const LOCAL = {
    tf: 'assets/vendor/tf.min.js',
    coco: 'assets/vendor/coco-ssd.min.js',
    mobilenet: 'assets/vendor/mobilenet.min.js',
    cocoModel: 'assets/vendor/ssdlite_mobilenet_v2/model.json'
  };
  const CDN = {
    tf: 'https://unpkg.com/@tensorflow/tfjs@4.22.0/dist/tf.min.js',
    coco: 'https://unpkg.com/@tensorflow-models/coco-ssd@2.2.3/dist/coco-ssd.min.js',
    mobilenet: 'https://unpkg.com/@tensorflow-models/mobilenet@2.1.1/dist/mobilenet.min.js'
  };
  const KEY_RECORDS = 'eco.records.v1';
  const KEY_OVERRIDES = 'eco.overrides.v1';
  const KEY_FIXES = 'eco.fixes.v1';

  const $ = function (id) { return document.getElementById(id); };
  const el = {
    modeBadge: $('modeBadge'), modeNote: $('modeNote'), notice: $('notice'), bootBanner: $('bootBanner'),
    fileInput: $('fileInput'), fileLabel: $('fileLabel'), cameraBtn: $('cameraBtn'), captureBtn: $('captureBtn'),
    dropzone: $('dropzone'), video: $('video'), canvas: $('canvas'),
    enableModelBtn: $('enableModelBtn'), cancelLoadBtn: $('cancelLoadBtn'), modelStatus: $('modelStatus'),
    stageEmpty: $('stageEmpty'), stageCaption: $('stageCaption'),
    manualInput: $('manualInput'), manualBtn: $('manualBtn'), quickTags: $('quickTags'),
    demoGrid: $('demoGrid'), threshold: $('threshold'), thresholdValue: $('thresholdValue'),
    compareMode: $('compareMode'), modelInfo: $('modelInfo'),
    resultEmpty: $('resultEmpty'), resultBody: $('resultBody'), resetBtn: $('resetBtn'),
    stateName: $('stateName'), stateUi: $('stateUi'), stateLog: $('stateLog'),
    metricTotal: $('metricTotal'), metricConf: $('metricConf'),
    metricFix: $('metricFix'), metricCo2: $('metricCo2'),
    catBars: $('catBars'), weekBars: $('weekBars'), exportBtn: $('exportBtn'),
    correctModal: $('correctModal'), modalNote: $('modalNote'), catOptions: $('catOptions'),
    cancelCorrect: $('cancelCorrect'), closeCorrect: $('closeCorrect'), saveCorrect: $('saveCorrect'),
    aboutItemCount: $('aboutItemCount'), aboutCocoCount: $('aboutCocoCount'),
    camHint: $('camHint'),
    evalSection: $('evalSection'), evalSource: $('evalSource'),
    evalDemoBtn: $('evalDemoBtn'), evalRealBtn: $('evalRealBtn'), evalRefreshBtn: $('evalRefreshBtn'),
    evalChain: $('evalChain'), evalCurve: $('evalCurve'), evalMetrics: $('evalMetrics'),
    evalCompare: $('evalCompare'), evalFlow: $('evalFlow'), evalMachine: $('evalMachine'),
    evalThreshold: $('evalThreshold'), evalThresholdValue: $('evalThresholdValue')
  };

  const ctx = el.canvas.getContext('2d');
  const machine = M.create({ threshold: parseFloat(el.threshold.value) });
  let mode = 'loading';           // loading | live | demo
  let cocoModel = null;
  let mobileModel = null;
  let records = readJSON(KEY_RECORDS, []);
  let overrides = readJSON(KEY_OVERRIDES, {});
  let fixes = readJSON(KEY_FIXES, 0);
  let currentResult = null;
  let selectedCat = null;
  let cameraStream = null;
  let modelLoading = false;
  let loadToken = 0;             // 加载代际：取消或超时后，迟到的结果一律丢弃
  let evalUseDemo = false;       // 评测面板是否临时切换到明确标注的模拟样本
  let demoMachine = null;        // 状态机演示用的独立实例，绝不改动主流程状态

  function readJSON(key, fallback) {
    try { const v = JSON.parse(localStorage.getItem(key)); return v === null ? fallback : v; }
    catch (e) { return fallback; }
  }
  function save(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch (e) { /* 隐私模式下忽略 */ }
  }
  function pct(v) { return Math.round(v * 100) + '%'; }
  function esc(s) {
    const str = String(s == null ? '' : s);
    return /[",\n]/.test(str) ? '"' + str.replace(/"/g, '""') + '"' : str;
  }

  /* ---------- 状态机驱动界面 ---------- */
  machine.subscribe(function (t) {
    const s = M.STATES[t.state];
    el.stateName.textContent = s.label;
    el.stateUi.textContent = s.ui;
    renderLog();

    /* 弹窗可见性必须与状态机一致：任何非 CORRECT 状态都不允许存在遮罩。
       这样即便样式层异常，也不会出现首屏被空白对话框锁死的情况。 */
    if (t.state !== 'CORRECT') el.correctModal.hidden = true;

    const busy = t.state === 'BOOT' || t.state === 'INFERRING';
    el.manualBtn.disabled = busy;
    /* 「重新识别」永远可用：识别中它变成取消按钮，是卡住时的强制退出入口 */
    el.resetBtn.disabled = false;
    el.resetBtn.textContent = t.state === 'INFERRING' ? '取消识别' : '重新识别';
    /* 演示模式下不真禁用摄像头按钮：改为可点击并说明原因，避免「点了没反应」被当成卡住 */
    el.cameraBtn.disabled = busy;
    el.cameraBtn.classList.toggle('is-disabled', mode === 'demo');
    el.cameraBtn.title = mode === 'demo'
      ? '需先启用实时识别；摄像头还要求 HTTPS 或 localhost' : '';
    el.captureBtn.disabled = busy || mode === 'demo' || !cameraStream;
    el.fileInput.disabled = busy;

    if (t.state === 'INFERRING') {
      el.stageCaption.textContent = '正在推理，输入已锁定…';
    } else if (t.state === 'IDLE') {
      el.stageCaption.textContent = mode === 'live'
        ? '摄像头与图片均在本机处理，不会上传到任何服务器。'
        : '当前为演示模式：手动查询与演示样例可完整体验全部功能。';
    }

    if (t.state === 'IDLE' && (t.ev === 'AGAIN' || t.ev === 'SAVED' || t.ev === 'CANCEL')) clearResult();
    if (t.ok && t.ev === 'DONE') renderResult(t.data.result);
  });

  function renderLog() {
    el.stateLog.innerHTML = machine.history.slice(0, 8).map(function (h) {
      if (!h.ok) {
        return '<div class="bad">× ' + h.time + ' ' + M.STATES[h.from].label + ' + ' + h.ev + ' → 已忽略</div>';
      }
      return '<div class="ok">· ' + h.time + ' ' + M.STATES[h.from].label + ' --' + h.ev + '--&gt; ' + M.STATES[h.to].label + '</div>';
    }).join('');
  }

  /* ---------- 模型加载（按需启用，全程可取消、可超时） ---------- */
  /* 任何异步步骤都必须有超时：否则 CDN 或 WebGL 挂起会把页面永远停在加载中 */
  function withTimeout(promise, ms, label) {
    let timer;
    const guard = new Promise(function (_, reject) {
      timer = setTimeout(function () { reject(new Error(label + '超时')); }, ms);
    });
    return Promise.race([promise, guard]).finally(function () { clearTimeout(timer); });
  }

  function loadScript(src, timeout) {
    return new Promise(function (resolve, reject) {
      const s = document.createElement('script');
      s.src = src; s.async = true;
      const timer = setTimeout(function () {
        s.onload = s.onerror = null; s.remove(); reject(new Error('加载超时'));
      }, timeout);
      s.onload = function () { clearTimeout(timer); resolve(); };
      s.onerror = function () {
        clearTimeout(timer); s.onload = s.onerror = null; s.remove(); reject(new Error('CDN 不可达'));
      };
      document.head.appendChild(s);
    });
  }

  function loadScriptWithFallback(localSrc, remoteSrc, timeout) {
    return loadScript(localSrc, timeout).catch(function () {
      return loadScript(remoteSrc, timeout);
    });
  }

  function resetToIdle() {
    const s = machine.state;
    if (s === 'BOOT') machine.send('LOADED');
    else if (s === 'ERROR') { machine.send('AGAIN'); machine.send('LOADED'); }
    else if (s === 'INFERRING') machine.send('CANCEL');
    else if (s === 'RESULT' || s === 'LOW' || s === 'CORRECT') machine.send('AGAIN');
  }

  function setReady(nextMode, note, noticeText) {
    mode = nextMode;
    resetToIdle();
    const demoOnly = nextMode !== 'live';
    el.modeBadge.textContent = demoOnly ? '演示模式' : '实时识别已就绪';
    el.modeBadge.classList.toggle('demo', demoOnly);
    el.modeNote.textContent = note || (demoOnly
      ? '默认演示模式，需要实时识别请点「启用实时识别」'
      : 'COCO-SSD 已在本机加载，可拍照或上传图片');
    el.modelInfo.textContent = demoOnly
      ? '主模型未启用，当前使用知识库 + 演示数据'
      : '主模型：COCO-SSD（可框出多个目标）';
    el.fileLabel.classList.toggle('is-disabled', demoOnly);
    el.fileLabel.title = demoOnly
      ? '启用实时识别后才能用图片识别；现在可用「手动查询」或「演示样例」' : '';
    /* setReady 时 resetToIdle 在 IDLE 下不产生状态转移，订阅不会触发，
       因此按钮的置灰样式必须在这里同步一次，否则切到 live 后仍像不可用 */
    el.cameraBtn.classList.toggle('is-disabled', demoOnly);
    el.cameraBtn.title = demoOnly
      ? '需先启用实时识别；摄像头还要求 HTTPS 或 localhost' : '';
    if (el.camHint) el.camHint.textContent = demoOnly
      ? '摄像头需先点「2 · 识别设置 → 启用实时识别」，且浏览器要求 HTTPS 或 localhost（用 file:// 直接打开时不可用）。'
      : '实时识别已就绪：点「开启摄像头」即可取景；若仍无法访问，请确认页面是 HTTPS / localhost 并允许摄像头权限。';
    if (!demoOnly) {
      el.modelStatus.textContent = '实时识别已就绪：COCO-SSD 在本机运行，可拍照或上传图片。';
      el.enableModelBtn.textContent = '重新加载模型';
    }
    showNotice(noticeText || '');
    renderStats();
  }

  function showNotice(text) {
    if (!text) { el.notice.hidden = true; el.notice.textContent = ''; return; }
    el.notice.hidden = false; el.notice.textContent = text;
  }

  /* 默认不加载模型：避免页面一打开就被境外 CDN 或 WebGL 初始化拖住。
     只有用户主动点「启用实时识别」才发请求，且随时可停止。 */
  async function enableModel() {
    if (modelLoading) return;
    const token = ++loadToken;
    modelLoading = true;
    el.enableModelBtn.disabled = true;
    el.cancelLoadBtn.hidden = false;
    el.modelStatus.textContent = '正在下载识别组件…（首次需联网，可随时点「停止加载」）';
    el.modeNote.textContent = '正在准备实时识别模型，演示功能仍可正常使用…';
    try {
      await loadScriptWithFallback(LOCAL.tf, CDN.tf, 8000);
      if (token !== loadToken) return;
      await loadScriptWithFallback(LOCAL.coco, CDN.coco, 8000);
      if (token !== loadToken) return;
      if (typeof window.tf === 'undefined' || typeof window.cocoSsd === 'undefined') {
        throw new Error('组件未就绪');
      }
      el.modelStatus.textContent = '组件已就绪，正在加载本地模型权重（约 18MB，首次可能需要 1 分钟，之后走浏览器缓存）…';
      let m;
      try {
        m = await withTimeout(
          window.cocoSsd.load({ base: 'lite_mobilenet_v2', modelUrl: LOCAL.cocoModel }),
          90000, '本地模型权重加载');
      } catch (localError) {
        if (token !== loadToken) return;
        el.modelStatus.textContent = '本地模型不可用，正在尝试远程权重…';
        m = await withTimeout(
          window.cocoSsd.load({ base: 'lite_mobilenet_v2' }),
          90000, '远程模型权重加载');
      }
      if (token !== loadToken || !m) return;   // 已被取消，迟到结果直接丢弃
      cocoModel = m;
      setReady('live');
    } catch (e) {
      if (token !== loadToken) return;
      el.modelStatus.textContent = '模型未就绪：' + e.message + '。已保持在演示模式，所有功能仍可使用。';
      el.modeNote.textContent = '模型不可用，手动查询与样例照常可用';
      showNotice('实时识别未启用（' + e.message + '）。当前为演示模式：手动查询、演示样例、投放知识库、人工纠错与统计均可正常使用，稍后可再点「启用实时识别」重试。');
    } finally {
      if (token === loadToken) {
        modelLoading = false;
        el.enableModelBtn.disabled = false;
        el.cancelLoadBtn.hidden = true;
      }
    }
  }

  function cancelLoad() {
    if (!modelLoading) return;
    loadToken += 1;                 // 让进行中的加载结果失效
    modelLoading = false;
    el.enableModelBtn.disabled = false;
    el.cancelLoadBtn.hidden = true;
    el.modelStatus.textContent = '已停止加载，保持演示模式；页面不会卡在加载状态。';
    el.modeNote.textContent = '默认演示模式，需要实时识别请点「启用实时识别」';
    showNotice('已停止加载模型，页面保持演示模式，所有功能仍可使用。');
  }

  async function ensureMobileNet() {
    if (mobileModel) return mobileModel;
    try {
      await loadScriptWithFallback(LOCAL.mobilenet, CDN.mobilenet, 8000);
      if (typeof window.mobilenet === 'undefined') return null;
      mobileModel = await withTimeout(
        window.mobilenet.load({ version: 2, alpha: 0.5 }), 15000, 'MobileNet 加载');
      return mobileModel;
    } catch (e) { return null; }
  }

  /* ---------- 识别流程 ---------- */
  function beginJob() {
    /* 允许在结果页 / 低置信度 / 校正页直接发起下一次识别：先合法地回到待机 */
    if (!machine.can('SUBMIT')) {
      const s = machine.state;
      if (s === 'RESULT' || s === 'LOW' || s === 'CORRECT') machine.send('AGAIN');
      else if (s === 'ERROR') { machine.send('AGAIN'); machine.send('LOADED'); }
      else if (s === 'INFERRING') machine.send('CANCEL');
      else if (s === 'BOOT') machine.send('LOADED');
    }
    if (!machine.can('SUBMIT')) return null;
    machine.send('SUBMIT');
    return machine.requestId;
  }

  function buildResult(item, conf, source, extra) {
    const r = {
      item: item, conf: conf, source: source,
      overridden: false, compare: null, boxes: [], low: false
    };
    if (overrides[item.name]) {
      r.overridden = true;
      r.item = Object.assign({}, item, { cat: overrides[item.name] });
    }
    if (extra) Object.assign(r, extra);
    return r;
  }

  function finishJob(id, result) {
    if (id !== null && id !== machine.requestId) return false;   // 丢弃迟到的旧结果
    /* 以状态机是否接受为准：被拒绝的转移不写记录 */
    if (!machine.send('DONE', { conf: result.conf, result: result })) return false;
    result.low = machine.state === 'LOW';
    /* 旧版本记录没有 model / ms / tops 等字段，评测层会用默认值兼容 */
    const rec = {
      ts: Date.now(), item: result.item.name, cat: result.item.cat,
      conf: result.conf, source: result.source, overridden: result.overridden,
      model: result.model || result.source,
      ms: result.ms || 0, tops: result.tops || [], chain: result.chain || null,
      fixed: 0, truthCat: null, simulated: !!result.simulated
    };
    records.unshift(rec);
    result.record = rec;          // 供人工纠错时回写「被改判」信号
    if (records.length > 500) records.pop();
    save(KEY_RECORDS, records);
    renderStats();
    renderEval();
    return true;
  }

  async function runImage(source, drawFn) {
    if (mode !== 'live' || !cocoModel) {
      showNotice('实时识别需要模型就绪，请先使用「手动查询」或「演示样例」。');
      return;
    }
    const id = beginJob();
    if (id === null) return;
    try {
      const t0 = performance.now();
      const predictions = await withTimeout(cocoModel.detect(source), 8000, '图像推理');
      const cocoMs = Math.round(performance.now() - t0);
      if (id !== machine.requestId) return;
      const boxes = [];
      let best = null;
      for (const p of predictions) {
        const item = D.fromCoco(p.class);
        boxes.push({ box: p.bbox, score: p.score, label: p.class, mapped: !!item });
        if (item && (!best || p.score > best.score)) best = { item: item, score: p.score, raw: p.class, source: 'coco-ssd' };
      }
      drawFn(boxes);
      let compare = null;
      if (el.compareMode.checked) compare = await runCompare(source, id);
      if (id !== machine.requestId) return;

      /* COCO-SSD 只覆盖 80 类常见物体。找不到垃圾映射时，自动用 MobileNet
         做一次补充分类；仍识别不出就明确告知，而不是让用户以为页面卡住。 */
      if (!best) {
        el.stageCaption.textContent = 'COCO-SSD 未找到可分类物品，正在尝试补充识别…';
        if (!compare) compare = await runCompare(source, id);
        if (id !== machine.requestId) return;
        if (compare) {
          const hit = compare.rows.find(function (row) {
            return row.item && row.prob >= 0.15;
          });
          if (hit) best = { item: hit.item, score: hit.prob, raw: hit.label, source: 'mobilenet' };
        }
      }

      if (!best) {
        const hint = compare && compare.rows.length
          ? ' 模型认为最接近的是：' + compare.rows.slice(0, 2).map(function (row) { return row.label; }).join('、') + '。'
          : '';
        showNotice('没有识别出可分类的物品。' + hint + '可以换一张主体更清晰、背景更简单的照片，或用「手动查询」。');
        machine.send('TIMEOUT');
        return;
      }
      /* 评测埋点：把模型原始输出、耗时与映射链路一并留在本机记录里，
         评测区所有指标都由这些真实字段推导，不写入任何预设准确率。 */
      const tops = predictions.slice(0, 5).map(function (p) {
        return { label: p.class, score: p.score, mapped: !!D.fromCoco(p.class) };
      });
      const chain = {
        raw: best.raw, item: best.item.name, cat: best.item.cat, via: best.source
      };
      const totalMs = cocoMs + (compare ? compare.ms : 0);
      const result = buildResult(best.item, best.score, best.source, {
        compare: compare, raw: best.raw, model: best.source, ms: totalMs,
        tops: tops, chain: chain
      });
      el.stageCaption.textContent = '识别完成：' + result.item.name + '（' + pct(result.conf) + '）';
      finishJob(id, result);
    } catch (e) {
      if (id === machine.requestId) machine.send('TIMEOUT');
      showNotice('识别过程出错：' + e.message);
    }
  }

  async function runCompare(source, id) {
    const t0 = performance.now();
    const net = await ensureMobileNet();
    if (!net || id !== machine.requestId) return null;
    try {
      const preds = await withTimeout(net.classify(source, 3), 8000, 'MobileNet 推理');
      const mapped = preds.map(function (p) {
        return { label: p.className, prob: p.probability, item: D.fromMobileNet(p.className) };
      });
      return { ms: Math.round(performance.now() - t0), rows: mapped };
    } catch (e) { return null; }
  }

  async function runDirect(name, conf, source) {
    const id = beginJob();
    if (id === null) return;
    const item = D.lookup(name);
    if (!item) {
      showNotice('知识库里暂时没有「' + name + '」。可以换个名称，或先按四分类原则自行判断。');
      machine.send('TIMEOUT');
      return;
    }
    await new Promise(function (r) { setTimeout(r, 260); });   // 让「识别中」状态可见
    if (id !== machine.requestId) return;
    const result = buildResult(item, conf, source);
    finishJob(id, result);
  }

  /* ---------- 画布 ---------- */
  function drawSource(img) {
    el.canvas.hidden = false;
    el.canvas.parentElement.classList.add('captured');
    const maxW = Math.max(320, Math.min(el.canvas.parentElement.clientWidth || 600, 760));
    const scale = Math.min(1, maxW / img.naturalWidth);
    const w = Math.round(img.naturalWidth * scale);
    const h = Math.round(img.naturalHeight * scale);
    el.canvas.width = w; el.canvas.height = h;
    ctx.drawImage(img, 0, 0, w, h);
    el.stageEmpty.hidden = true;
    el.video.hidden = true;
    return scale;
  }

  function drawBoxes(boxes, scale) {
    const k = scale || 1;
    ctx.lineWidth = 2;
    ctx.font = '12px sans-serif';
    boxes.forEach(function (b) {
      const x = b.box[0] * k, y = b.box[1] * k, w = (b.box[2] - b.box[0]) * k, h = (b.box[3] - b.box[1]) * k;
      ctx.strokeStyle = b.mapped ? '#15803d' : '#94a3b8';
      ctx.strokeRect(x, y, w, h);
      const label = (b.mapped ? '已匹配 ' : '未收录 ') + b.label;
      const tw = ctx.measureText(label).width + 10;
      ctx.fillStyle = b.mapped ? 'rgba(21,128,61,.9)' : 'rgba(100,116,139,.9)';
      ctx.fillRect(x, Math.max(0, y - 18), tw, 18);
      ctx.fillStyle = '#fff';
      ctx.fillText(label, x + 5, Math.max(12, y - 5));
    });
  }

  function loadFile(file) {
    if (!file || !file.type.startsWith('image/')) return;
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = function () {
      const scale = safeDraw(function () { return drawSource(img); });
      el.stageCaption.textContent = '图片已读取，正在本机识别…';
      runImage(img, function (boxes) { safeDraw(function () { drawBoxes(boxes, scale); }); });
      setTimeout(function () { URL.revokeObjectURL(url); }, 30000);
    };
    img.onerror = function () { showNotice('图片读取失败，请换一张试试。'); };
    img.src = url;
  }

  async function captureFrame() {
    if (!cameraStream) return;
    const v = el.video;
    const w = v.videoWidth, h = v.videoHeight;
    if (!w || !h) return;
    const maxW = Math.max(320, Math.min(el.canvas.parentElement.clientWidth || 600, 760));
    const scale = Math.min(1, maxW / w);
    el.canvas.hidden = false;
    el.canvas.parentElement.classList.add('captured');
    el.canvas.width = Math.round(w * scale);
    el.canvas.height = Math.round(h * scale);
    ctx.drawImage(v, 0, 0, el.canvas.width, el.canvas.height);
    el.stageEmpty.hidden = true;
    const frame = document.createElement('canvas');
    frame.width = el.canvas.width; frame.height = el.canvas.height;
    frame.getContext('2d').drawImage(v, 0, 0, frame.width, frame.height);
    runImage(frame, drawBoxes);
  }

  /* ---------- 结果渲染 ---------- */
  function clearResult() {
    currentResult = null;
    el.resultBody.hidden = true;
    el.resultEmpty.hidden = false;
  }

  function resetInputArea() {
    clearResult();
    el.fileInput.value = '';
    el.canvas.hidden = true;
    el.canvas.parentElement.classList.remove('captured');
    try { ctx.clearRect(0, 0, el.canvas.width, el.canvas.height); } catch (e) { /* 忽略画布复位异常 */ }
    if (cameraStream) {
      el.video.hidden = false;
      el.stageEmpty.hidden = true;
      el.stageCaption.textContent = '摄像头仍保持开启，可点击「拍照识别」。';
    } else {
      el.video.hidden = true;
      el.stageEmpty.hidden = false;
      el.stageCaption.textContent = mode === 'live'
        ? '请选择图片，或开启摄像头后拍照。'
        : '当前为演示模式：可使用「手动查询」或「演示样例」。';
    }
  }

  function restartRecognition() {
    const s = machine.state;
    if (s === 'BOOT') {
      showNotice('页面正在初始化，请稍等片刻再试。');
      return;
    }
    if (s === 'INFERRING') {
      machine.send('CANCEL');
      resetInputArea();
      showNotice('已取消本次识别，可以选择新的图片重新开始。');
      return;
    }
    if (s === 'RESULT' || s === 'LOW' || s === 'CORRECT') machine.send('AGAIN');
    else if (s === 'ERROR') { machine.send('AGAIN'); machine.send('LOADED'); }
    resetInputArea();
    switchTab('image');
    if (mode === 'live') {
      el.fileInput.value = '';
      el.fileInput.click();
    } else {
      showNotice('已重置。当前为演示模式，可先「启用实时识别」，或使用「手动查询」「演示样例」。');
    }
  }

  function renderResult(r) {
    if (!r) return;
    currentResult = r;
    const cat = D.CATEGORIES[r.item.cat] || D.CATEGORIES.other;
    const confText = r.source === 'manual' ? '手动查询' : pct(r.conf);
    let html = '';
    /* 状态机在 DONE 时可能把结果改判到 LOW，直接读当前状态比读缓存标记可靠 */
    if (r.low || machine.state === 'LOW') {
      html += '<div class="low-note">模型置信度低于当前阈值，以下结果仅供参考。建议改用手动查询，或调低阈值后再试。</div>';
    }
    if (r.overridden) {
      html += '<div class="low-note" style="background:#eaf6ee;border-color:#bfe3ca;color:#0f5c2e;">已应用你之前的纠错：该物品按「' + cat.name + '」投放。</div>';
    }
    html += '<div class="result-head">' +
      '<div class="cat-dot" style="background:' + cat.color + '">' + cat.badge + '</div>' +
      '<div class="result-title"><h3>' + cat.name + '</h3><div class="item-name">识别物品：' + r.item.name +
      (r.raw ? '（模型原始类别 ' + r.raw + '）' : '') + '</div></div>' +
      '<div class="conf">置信度 <strong>' + confText + '</strong></div></div>';

    html += '<div class="result-section"><h4>投放要点</h4><p>' + r.item.tip + '</p></div>';
    html += '<div class="result-section"><h4>常见误区</h4><div class="myth">' + r.item.myth + '</div></div>';
    html += '<div class="result-section"><h4>' + cat.name + '通用规则</h4><ul class="rule-list">' +
      cat.rules.map(function (x) { return '<li>' + x + '</li>'; }).join('') + '</ul></div>';
    html += '<div class="result-section"><h4>环境收益</h4><p>本次正确分类估算减少约 ' +
      r.item.co2.toFixed(2) + ' kg CO₂e（科普示意值）。</p></div>';

    if (r.compare && r.compare.rows && r.compare.rows.length) {
      html += '<div class="result-section"><h4>模型对比实验（MobileNet，耗时 ' + r.compare.ms + ' ms）</h4>' +
        '<table class="compare-table"><thead><tr><th>模型输出</th><th>概率</th><th>是否命中知识库</th></tr></thead><tbody>' +
        r.compare.rows.map(function (row) {
          return '<tr><td>' + esc(row.label.split(',')[0]) + '</td><td>' + pct(row.prob) + '</td><td>' +
            (row.item ? '命中 → ' + row.item.name : '未收录') + '</td></tr>';
        }).join('') + '</tbody></table></div>';
    }

    html += '<div class="result-actions">' +
      '<button class="btn btn-ghost" id="correctBtn">分类不对？我来纠正</button>' +
      '<button class="btn btn-ghost" id="viewChainBtn">查看决策链路</button>' +
      '<button class="btn" id="againBtn">重新识别</button></div>';

    el.resultBody.innerHTML = html;
    el.resultBody.hidden = false;
    el.resultEmpty.hidden = true;
    $('correctBtn').addEventListener('click', openCorrect);
    $('againBtn').addEventListener('click', restartRecognition);
    $('viewChainBtn').addEventListener('click', function () {
      if (el.evalSection.scrollIntoView) el.evalSection.scrollIntoView({ behavior: 'smooth', block: 'start' });
      showNotice('已跳到「4 · AI 实验与评测」：可查看模型原始输出、阈值实验与状态机演示。');
    });
  }

  /* ---------- 人工纠错闭环 ---------- */
  function openCorrect() {
    if (!currentResult) return;
    if (!machine.send('CORRECT')) return;
    selectedCat = currentResult.item.cat;
    el.modalNote.textContent = '当前判断：' + currentResult.item.name + ' → ' + D.CATEGORIES[selectedCat].name;
    el.catOptions.innerHTML = Object.keys(D.CATEGORIES).map(function (key) {
      const c = D.CATEGORIES[key];
      return '<button class="cat-option' + (key === selectedCat ? ' selected' : '') + '" data-cat="' + key + '">' +
        '<span class="swatch" style="background:' + c.color + '"></span>' + c.name + '</button>';
    }).join('');
    Array.prototype.forEach.call(el.catOptions.children, function (btn) {
      btn.addEventListener('click', function () {
        selectedCat = btn.dataset.cat;
        Array.prototype.forEach.call(el.catOptions.children, function (b) {
          b.classList.toggle('selected', b === btn);
        });
      });
    });
    el.correctModal.hidden = false;
  }

  function closeModal() { el.correctModal.hidden = true; }

  /* 统一的弹窗退出入口：× / 取消 / 点遮罩 / Esc 都走这里，保证状态一定回退 */
  function dismissCorrect() {
    closeModal();
    if (machine.state === 'CORRECT') machine.send('AGAIN');
  }

  function saveCorrect() {
    if (!currentResult || !selectedCat) return;
    /* 状态机转移到 IDLE 时会清空 currentResult，先保存需要的字段 */
    const itemName = currentResult.item.name;
    const catName = D.CATEGORIES[selectedCat].name;
    overrides[itemName] = selectedCat;
    save(KEY_OVERRIDES, overrides);
    fixes += 1;
    save(KEY_FIXES, fixes);
    /* 把「用户改判」回写到本次记录：它是评测中唯一可用的错误信号，
       因此纠错率只能称为「用户反馈近似真值」，不能叫标注准确率。 */
    const rec = currentResult.record;
    if (rec) {
      rec.fixed = 1;
      rec.truthCat = selectedCat;
      save(KEY_RECORDS, records);
    }
    closeModal();
    machine.send('SAVED');
    showNotice('已记住：' + itemName + ' 今后按「' + catName +
      '」投放。这就是作品从你的纠错中学习的方式。');
    renderStats();
    renderEval();
  }

  /* ---------- 统计 ---------- */
  function renderStats() {
    const total = records.length;
    el.metricTotal.textContent = String(total);
    el.metricFix.textContent = String(fixes);
    const withConf = records.filter(function (r) { return r.source !== 'manual'; });
    el.metricConf.textContent = withConf.length
      ? pct(withConf.reduce(function (a, r) { return a + r.conf; }, 0) / withConf.length) : '—';
    const co2 = records.reduce(function (a, r) {
      const item = D.ITEMS[r.item];
      return a + (item ? item.co2 : 0);
    }, 0);
    el.metricCo2.textContent = co2.toFixed(2) + ' kg';

    const counts = { recyclable: 0, hazardous: 0, kitchen: 0, other: 0 };
    records.forEach(function (r) { if (counts[r.cat] !== undefined) counts[r.cat] += 1; });
    el.catBars.innerHTML = Object.keys(D.CATEGORIES).map(function (key) {
      const c = D.CATEGORIES[key], n = counts[key];
      const w = total ? Math.round(n / total * 100) : 0;
      return '<div class="cat-bar"><div class="bar-head"><span>' + c.name + '</span><span>' + n +
        ' 次 · ' + w + '%</span></div><div class="bar-track"><div class="bar-fill" style="width:' +
        w + '%;background:' + c.color + '"></div></div></div>';
    }).join('');

    const days = [];
    const now = new Date(); now.setHours(0, 0, 0, 0);
    for (let i = 6; i >= 0; i--) {
      const start = new Date(now.getTime() - i * 86400000);
      const end = new Date(start.getTime() + 86400000);
      const n = records.filter(function (r) { return r.ts >= start.getTime() && r.ts < end.getTime(); }).length;
      days.push({ label: (start.getMonth() + 1) + '/' + start.getDate(), n: n });
    }
    const max = Math.max.apply(null, days.map(function (d) { return d.n; }).concat([1]));
    el.weekBars.innerHTML = days.map(function (d) {
      const h = Math.max(2, Math.round(d.n / max * 56));
      return '<div class="week-col"><div class="bar" style="height:' + h + 'px" title="' + d.label + '：' + d.n +
        ' 次"></div><span>' + d.label + '</span></div>';
    }).join('');

    el.aboutItemCount.textContent = String(D.itemCount);
    el.aboutCocoCount.textContent = String(D.cocoCount);
  }

  function exportCSV() {
    /* 导出字段与评测口径一致，可直接作为实验报告的原始数据表 */
    const head = '时间,物品,分类,置信度,来源,模型,推理耗时ms,是否应用纠错,是否被用户改判,用户改判为\n';
    const rows = records.map(function (r) {
      const cat = D.CATEGORIES[r.cat] ? D.CATEGORIES[r.cat].name : r.cat;
      return [new Date(r.ts).toLocaleString('zh-CN'), r.item, cat,
        r.source === 'manual' ? '手动查询' : pct(r.conf), r.source,
        r.model || r.source, (r.ms ? String(r.ms) : '—'),
        r.overridden ? '是' : '否', r.fixed ? '是' : '否',
        (r.truthCat && E.CAT_NAMES[r.truthCat]) ? E.CAT_NAMES[r.truthCat] : '—'].map(esc).join(',');
    }).join('\n');
    const blob = new Blob(['\ufeff' + head + rows], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = '垃圾分类识别记录.csv';
    a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 1000);
  }

  /* ---------- AI 实验与评测（全部指标由本机真实记录实时推导） ---------- */
  function evalSamples() {
    if (evalUseDemo) return E.demoSamples();
    return records.map(function (r) {
      return {
        ts: r.ts, item: r.item, cat: r.cat, conf: r.conf, source: r.source,
        model: r.model || r.source, ms: r.ms || 0, tops: r.tops || [],
        chain: r.chain || null, fixed: r.fixed || 0, truthCat: r.truthCat || null,
        simulated: !!r.simulated
      };
    });
  }

  function renderEval() {
    if (!el.evalSection) return;
    const samples = evalSamples();
    const sum = E.summary(samples);
    const flag = evalUseDemo
      ? '<span class="demo-flag">当前为 8 条模拟样本，仅演示实验方法，不代表模型真实表现</span>'
      : '';
    el.evalSource.innerHTML =
      '数据来源：本机 localStorage 中的识别记录 <b>' + sum.total + '</b> 条，' +
      '其中真实模型推理 <b>' + sum.real + '</b> 条、手动 / 演示 <b>' + sum.demo + '</b> 条。' +
      '所有指标由这些记录实时计算，没有预置准确率。' + flag +
      '<span class="tiny">口径：只有 COCO-SSD / MobileNet 的真实推理计入实验；「纠错率」以用户手动改判作为错误信号的近似，不是人工标注的准确率。浏览器端没有标注测试集，因此不提供准确率、召回率与混淆矩阵。</span>';
    renderEvalChain(samples);
    renderEvalCurve(samples);
    renderEvalCompare(samples);
    renderEvalFlow(samples);
    renderEvalMachine();
  }

  function renderEvalChain(samples) {
    const withTops = samples.filter(function (s) { return s.tops && s.tops.length; });
    const hit = withTops[0];
    if (!hit) {
      el.evalChain.innerHTML = '<div class="eval-empty">还没有真实推理的原始输出。' +
        '点「2 · 识别设置 → 启用实时识别」后上传一张图片，这里会显示模型的 Top-5 预测，以及「物体 → 垃圾条目 → 四分类」的映射链路。</div>';
      return;
    }
    const max = Math.max.apply(null, hit.tops.map(function (t) { return t.score || 0; }).concat([0.01]));
    const sim = !!hit.simulated;
    let html = '<div class="chain-cap">' +
      (sim ? '演示样例的模拟输出（仅展示链路结构）' : '最后一次真实识别') +
      '：' + esc(hit.item) + ' · 模型 ' + esc(hit.model || hit.source) +
      (hit.ms ? ' · 耗时 ' + hit.ms + ' ms' : '') +
      (sim ? ' <span class="demo-flag">模拟数据</span>' : '') +
      '</div><div class="top-list">';
    html += hit.tops.map(function (t) {
      const w = Math.max(2, Math.round((t.score || 0) / max * 100));
      const label = String(t.label || '').split(',')[0];
      return '<div class="top-row"><span class="top-label">' + esc(label) + '</span>' +
        '<div class="top-track"><div class="top-bar' + (t.mapped ? ' mapped' : '') +
        '" style="width:' + w + '%"></div></div>' +
        '<span class="top-score">' + pct(t.score || 0) + '</span>' +
        '<span class="top-tag">' + (t.mapped ? '已映射' : '未收录') + '</span></div>';
    }).join('') + '</div>';
    if (hit.chain) {
      const c = hit.chain;
      html += '<div class="chain-flow">' +
        '<div class="chain-step"><span>① 模型输出</span><strong>' + esc(c.raw || '—') + '</strong></div>' +
        '<div class="chain-arrow">→</div>' +
        '<div class="chain-step"><span>② 知识库映射</span><strong>' + esc(c.item || '—') + '</strong></div>' +
        '<div class="chain-arrow">→</div>' +
        '<div class="chain-step"><span>③ 投放分类</span><strong>' + (E.CAT_NAMES[c.cat] || '—') + '</strong></div>' +
        '</div><p class="tiny">' + (sim
          ? '以上是明确标注的演示数据，只用于展示「物体 → 条目 → 分类」的链路结构；真实识别时会自动换成模型的实际 Top-5 输出。注意其中标注「非 COCO 80 类」的物品，正是 COCO-SSD 无法识别的常见垃圾'
          : '模型只负责认出物体类别，垃圾分类由知识库规则完成 —— 这正是「物体检测 ≠ 垃圾分类」的分工' +
            (c.via === 'mobilenet' ? '；本次由 MobileNet 补充识别' : '')) + '。</p>';
    }
    el.evalChain.innerHTML = html;
  }

  function renderEvalMetrics(m) {
    const cells = [
      ['样本总数', m.n + ' 条'], ['接受', m.accepted + ' 条'], ['拒绝', m.rejected + ' 条'],
      ['接受率', pct(m.acceptRate)], ['纠错率', pct(m.fixRate)],
      ['接受样本平均置信度', pct(m.avgConf)]
    ];
    el.evalMetrics.innerHTML = cells.map(function (c) {
      return '<div class="eval-kpi"><span>' + c[0] + '</span><strong>' + c[1] + '</strong></div>';
    }).join('');
  }

  function renderEvalCurve(samples) {
    const curT = parseFloat(el.evalThreshold.value) || 0.60;
    const pts = E.thresholdSweep(samples);
    if (!E.realSamples(samples).length) {
      el.evalCurve.innerHTML = '<div class="eval-empty">真实推理样本为 0，曲线暂不可用。' +
        '可点上方「载入模拟样本预览方法」先看实验怎么跑，或启用实时识别后上传几张图片。</div>';
      renderEvalMetrics(E.atThreshold(samples, curT));
      return;
    }
    const W = 560, H = 170, padL = 34, padR = 12, padT = 12, padB = 26;
    const x = function (i) { return padL + i * (W - padL - padR) / (pts.length - 1); };
    const y = function (v) { return padT + (1 - v) * (H - padT - padB); };
    const line = function (key) {
      return pts.map(function (p, i) { return x(i).toFixed(1) + ',' + y(p[key]).toFixed(1); }).join(' ');
    };
    let grid = '';
    [0, 0.5, 1].forEach(function (v) {
      grid += '<line x1="' + padL + '" y1="' + y(v) + '" x2="' + (W - padR) + '" y2="' + y(v) +
        '" stroke="#e3eee3" stroke-width="1"/>' +
        '<text x="' + (padL - 7) + '" y="' + (y(v) + 4) +
        '" text-anchor="end" font-size="10" fill="#8aa394">' + Math.round(v * 100) + '%</text>';
    });
    let ticks = '';
    [0, 6, 12, 18].forEach(function (i) {
      ticks += '<text x="' + x(i) + '" y="' + (H - 6) +
        '" text-anchor="middle" font-size="10" fill="#8aa394">' + pts[i].t.toFixed(2) + '</text>';
    });
    const ci = Math.max(0, Math.min(pts.length - 1, Math.round((curT - 0.05) / 0.05)));
    el.evalCurve.innerHTML =
      '<svg class="eval-curve" viewBox="0 0 ' + W + ' ' + H +
      '" role="img" aria-label="置信度阈值与接受率、纠错率曲线">' + grid + ticks +
      '<polyline points="' + line('fixRate') + '" fill="none" stroke="#e0a23a" stroke-width="2" stroke-linejoin="round"/>' +
      '<polyline points="' + line('acceptRate') + '" fill="none" stroke="#2e9e63" stroke-width="2.5" stroke-linejoin="round"/>' +
      '<line x1="' + x(ci) + '" y1="' + padT + '" x2="' + x(ci) + '" y2="' + (H - padB) +
      '" stroke="#17643a" stroke-width="1" stroke-dasharray="4 3"/></svg>' +
      '<div class="curve-legend"><span><i class="lg-a"></i>接受率</span>' +
      '<span><i class="lg-b"></i>纠错率（被接受样本中被用户改判的比例）</span>' +
      '<span>虚线 = 当前实验阈值 ' + curT.toFixed(2) + '</span></div>';
    renderEvalMetrics(E.atThreshold(samples, curT));
  }

  function renderEvalCompare(samples) {
    const rows = E.modelCompare(samples);
    if (!rows.length) {
      el.evalCompare.innerHTML = '<div class="eval-empty">还没有真实模型推理记录。' +
        '勾选「同时用 MobileNet 做一次对比」后识别，即可累积两组数据。</div>';
      return;
    }
    el.evalCompare.innerHTML =
      '<table class="eval-table"><thead><tr><th>模型</th><th>样本</th><th>平均置信度</th>' +
      '<th>平均耗时</th><th>纠错率</th></tr></thead><tbody>' +
      rows.map(function (r) {
        return '<tr><td>' + esc(r.model) + '</td><td>' + r.n + '</td><td>' + pct(r.avgConf) +
          '</td><td>' + (r.avgMs ? r.avgMs + ' ms' : '—') + '</td><td>' + pct(r.fixRate) + '</td></tr>';
      }).join('') + '</tbody></table>' +
      '<p class="tiny">耗时为单次推理时长（含补充识别），不含首次模型加载。MobileNet 仅在勾选对比或 COCO-SSD 未命中时调用，两组样本量可能不同。</p>';
  }

  function renderEvalFlow(samples) {
    const f = E.correctionFlow(samples);
    if (!f.total) {
      el.evalFlow.innerHTML = '<div class="eval-empty">还没有用户纠错记录。' +
        '在结果页点「分类不对？我来纠正」并改判后，这里会统计模型把哪一类误判成了哪一类。</div>';
      return;
    }
    const head = '<tr><th>模型判断 ↓ / 用户改判 →</th>' + f.cats.map(function (c) {
      return '<th>' + f.names[c] + '</th>';
    }).join('') + '</tr>';
    const body = f.cats.map(function (a) {
      return '<tr><th>' + f.names[a] + '</th>' + f.cats.map(function (b) {
        const v = f.matrix[a][b];
        return '<td class="flow-cell' + (v ? ' hot' : '') + '">' + (v || '—') + '</td>';
      }).join('') + '</tr>';
    }).join('');
    el.evalFlow.innerHTML = '<table class="eval-table flow-table"><thead>' + head +
      '</thead><tbody>' + body + '</tbody></table>' +
      '<p class="tiny">共 ' + f.total +
      ' 次纠错。这是「用户反馈近似真值」，用于观察模型容易混淆的分类方向，不等同于标注测试集的混淆矩阵。</p>';
  }

  function renderEvalMachine() {
    if (!demoMachine) {
      demoMachine = M.create({ threshold: 0.6 });
      demoMachine.send('LOADED');
    }
    const state = demoMachine.state;
    const events = ['SUBMIT', 'DONE', 'TIMEOUT', 'CANCEL', 'CORRECT', 'SAVED', 'AGAIN', 'FAILED', 'LOADED'];
    let html = '<div class="machine-board"><div class="machine-states">';
    Object.keys(M.STATES).forEach(function (k) {
      html += '<span class="machine-state' + (k === state ? ' on' : '') + '">' +
        M.STATES[k].label + '<em>' + k + '</em></span>';
    });
    html += '</div><div class="machine-now">当前状态：<strong>' + M.STATES[state].label +
      '</strong>（' + state + '）</div><div class="machine-events">';
    events.forEach(function (ev) {
      const ok = demoMachine.can(ev);
      html += '<button class="machine-ev' + (ok ? '' : ' blocked') + '" data-ev="' + ev + '">' +
        ev + (ok ? '' : ' ×') + '</button>';
    });
    html += '</div><p class="tiny">浅色按钮表示当前状态下该事件非法。故意点它一下：状态机会拒绝并在下方日志记一条「已忽略」，这正是非法转移不会打乱界面的原因。</p>';
    const log = demoMachine.history.slice(0, 5).map(function (h) {
      return h.ok
        ? '<div class="ok">· ' + h.from + ' --' + h.ev + '--&gt; ' + h.to + '</div>'
        : '<div class="bad">× ' + h.from + ' + ' + h.ev + ' → 已忽略</div>';
    }).join('');
    html += '<div class="machine-log">' + (log ||
      '<div>点上方事件按钮试试；灰色删除线按钮表示当前状态下该事件非法，会被状态机拒绝。</div>') +
      '</div><button class="btn btn-small" id="machineResetBtn">重置演示状态机</button></div>';
    el.evalMachine.innerHTML = html;

    Array.prototype.forEach.call(el.evalMachine.querySelectorAll('.machine-ev'), function (b) {
      b.addEventListener('click', function () {
        demoMachine.send(b.dataset.ev);
        renderEvalMachine();
      });
    });
    $('machineResetBtn').addEventListener('click', function () {
      demoMachine = M.create({ threshold: 0.6 });
      demoMachine.send('LOADED');
      renderEvalMachine();
    });
  }

  /* ---------- 输入事件 ---------- */
  function switchTab(name) {
    Array.prototype.forEach.call(document.querySelectorAll('.tab'), function (b) {
      b.classList.toggle('active', b.dataset.tab === name);
    });
    ['image', 'manual', 'demo'].forEach(function (n) {
      $('panel-' + n).hidden = n !== name;
    });
  }

  function bindEvents() {
    Array.prototype.forEach.call(document.querySelectorAll('.tab'), function (b) {
      b.addEventListener('click', function () { switchTab(b.dataset.tab); });
    });

    el.fileInput.addEventListener('change', function (e) { loadFile(e.target.files[0]); });
    ['dragenter', 'dragover'].forEach(function (evt) {
      el.dropzone.addEventListener(evt, function (e) { e.preventDefault(); el.dropzone.classList.add('over'); });
    });
    ['dragleave', 'drop'].forEach(function (evt) {
      el.dropzone.addEventListener(evt, function (e) { e.preventDefault(); el.dropzone.classList.remove('over'); });
    });
    el.dropzone.addEventListener('drop', function (e) { loadFile(e.dataTransfer.files[0]); });
    document.addEventListener('paste', function (e) {
      const items = e.clipboardData && e.clipboardData.items;
      if (!items) return;
      for (let i = 0; i < items.length; i++) {
        if (items[i].type.startsWith('image/')) { loadFile(items[i].getAsFile()); break; }
      }
    });

    el.cameraBtn.addEventListener('click', async function () {
      /* 门槛 1：未启用实时识别时不静默失败，直接说明怎么解锁 */
      if (mode !== 'live') {
        showNotice('摄像头暂不可用：请先在「2 · 识别设置」点「启用实时识别」。另外摄像头要求 HTTPS 或 localhost —— 若是双击 file:// 打开的，请改用 python -m http.server 8000 并访问 http://localhost:8000，或部署到 GitHub Pages。当前可先用「手动查询」「演示样例」完整体验。');
        return;
      }
      /* 门槛 2：非安全上下文下 mediaDevices 不存在 */
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        showNotice('当前页面环境不允许调用摄像头：浏览器要求 HTTPS 或 localhost。请用 python -m http.server 8000 后访问 http://localhost:8000，或部署到 GitHub Pages（HTTPS）；也可改用「选择图片」上传照片。');
        return;
      }
      if (cameraStream) {
        cameraStream.getTracks().forEach(function (t) { t.stop(); });
        cameraStream = null; el.video.hidden = true;
        el.cameraBtn.textContent = '开启摄像头'; el.captureBtn.disabled = true;
        return;
      }
      try {
        cameraStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
        el.video.srcObject = cameraStream; el.video.hidden = false; el.stageEmpty.hidden = true;
        el.canvas.parentElement.classList.remove('captured');
        el.cameraBtn.textContent = '关闭摄像头'; el.captureBtn.disabled = false;
      } catch (e) {
        const why = e && e.name === 'NotAllowedError' ? '浏览器或系统拒绝了摄像头权限，请点地址栏的权限图标允许使用'
          : e && e.name === 'NotFoundError' ? '没有检测到摄像头设备'
          : e && e.name === 'NotReadableError' ? '摄像头被其它程序占用，关闭后重试'
          : (e && e.message) || '未知原因';
        showNotice('无法访问摄像头：' + why + '。可改用「选择图片」上传，或用「手动查询」「演示样例」完成体验。');
      }
    });
    el.captureBtn.addEventListener('click', captureFrame);

    el.manualBtn.addEventListener('click', function () {
      const v = el.manualInput.value.trim();
      if (!v) { showNotice('请先输入一个物品名称。'); return; }
      runDirect(v, 1.0, 'manual');
    });
    el.manualInput.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') el.manualBtn.click();
    });

    el.threshold.addEventListener('input', function () {
      const v = parseFloat(el.threshold.value);
      el.thresholdValue.textContent = v.toFixed(2);
      machine.setThreshold(v);
    });

    el.resetBtn.addEventListener('click', restartRecognition);
    el.enableModelBtn.addEventListener('click', enableModel);
    el.cancelLoadBtn.addEventListener('click', cancelLoad);
    el.fileLabel.addEventListener('click', function () {
      if (machine.state === 'BOOT' || machine.state === 'INFERRING') return;
      if (mode !== 'live') {
        showNotice('图片识别需要先点「启用实时识别」。当前可直接用「手动查询」或「演示样例」完整体验，页面不会卡住。');
        return;
      }
      /* 用按钮主动触发文件框，避免 label + hidden input 在部分浏览器中不响应 */
      el.fileInput.value = '';
      el.fileInput.click();
    });
    el.exportBtn.addEventListener('click', exportCSV);
    el.cancelCorrect.addEventListener('click', dismissCorrect);
    el.closeCorrect.addEventListener('click', dismissCorrect);
    el.saveCorrect.addEventListener('click', saveCorrect);
    el.correctModal.addEventListener('click', function (e) {
      if (e.target === el.correctModal) dismissCorrect();
    });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && !el.correctModal.hidden) dismissCorrect();
    });

    /* 评测面板：实验阈值只重算曲线，不改动「2 · 识别设置」的实际阈值 */
    el.evalThreshold.addEventListener('input', function () {
      const v = parseFloat(el.evalThreshold.value);
      el.evalThresholdValue.textContent = v.toFixed(2);
      renderEvalCurve(evalSamples());
    });
    el.evalDemoBtn.addEventListener('click', function () {
      evalUseDemo = true;
      el.evalDemoBtn.hidden = true;
      el.evalRealBtn.hidden = false;
      renderEval();
    });
    el.evalRealBtn.addEventListener('click', function () {
      evalUseDemo = false;
      el.evalRealBtn.hidden = true;
      el.evalDemoBtn.hidden = false;
      renderEval();
    });
    el.evalRefreshBtn.addEventListener('click', renderEval);
  }

  function renderQuickTags() {
    const picks = ['塑料瓶', '香蕉皮', '废电池', '用过的纸巾', '快递纸箱', '陶瓷碗', '过期药品', '旧衣物'];
    el.quickTags.innerHTML = picks.map(function (p) { return '<button data-name="' + p + '">' + p + '</button>'; }).join('');
    Array.prototype.forEach.call(el.quickTags.children, function (b) {
      b.addEventListener('click', function () {
        el.manualInput.value = b.dataset.name;
        el.manualBtn.click();
      });
    });
  }

  function renderDemoGrid() {
    /* 特意混入几个「不在 COCO 80 类里」的垃圾，用来在决策链路中说明
       为什么电池、纸巾、陶瓷等物品识别不出来。这些是明确标注的模拟输出。 */
    const DEMO_RAW = {
      '塑料饮料瓶': 'bottle', '香蕉皮': 'banana',
      '废电池': 'battery (非 COCO 80 类)', '用过的纸巾': 'tissue (非 COCO 80 类)',
      '快递纸箱': 'cardboard (非 COCO 80 类)', '陶瓷碎片': 'ceramic (非 COCO 80 类)',
      '剩饭剩菜': 'pizza', '废旧小家电': 'laptop'
    };
    const samples = [
      { name: '塑料饮料瓶', conf: 0.94 }, { name: '香蕉皮', conf: 0.91 },
      { name: '废电池', conf: 0.88 }, { name: '用过的纸巾', conf: 0.86 },
      { name: '快递纸箱', conf: 0.95 }, { name: '陶瓷碎片', conf: 0.83 },
      { name: '剩饭剩菜', conf: 0.90 }, { name: '废旧小家电', conf: 0.89 }
    ];
    el.demoGrid.innerHTML = samples.map(function (s) {
      const item = D.lookup(s.name);
      const cat = item ? D.CATEGORIES[item.cat] : D.CATEGORIES.other;
      return '<button class="demo-item" data-name="' + s.name + '" data-conf="' + s.conf + '">' +
        '<div class="swatch" style="background:' + cat.color + '"></div>' +
        '<strong>' + s.name + '</strong><span>' + cat.name + ' · 模拟置信度 ' + pct(s.conf) + '</span></button>';
    }).join('');
    Array.prototype.forEach.call(el.demoGrid.children, function (b) {
      b.addEventListener('click', function () {
        switchTab('image');
        const item = D.lookup(b.dataset.name);
        if (!item) return;
        const id = beginJob();
        if (id === null) return;
        /* 绘图失败（例如预览环境禁用 canvas）绝不能阻断状态机的完成转移，
           否则会永久停在「识别中」，看起来就是页面卡死 */
        safeDraw(function () { drawDemoPlaceholder(item); });
        setTimeout(function () {
          if (id !== machine.requestId) return;
          const conf = parseFloat(b.dataset.conf);
          const raw = DEMO_RAW[b.dataset.name] || 'demo-object';
          /* 明确标注的模拟输出：让「决策链路」在演示模式下也能展示结构，
             source=demo 不会被计入真实实验统计。 */
          const result = buildResult(item, conf, 'demo', {
            model: 'demo', ms: 0, simulated: true,
            tops: [
              { label: raw, score: conf, mapped: true },
              { label: 'other candidate', score: Math.max(0.02, conf - 0.42), mapped: false }
            ],
            chain: { raw: raw, item: item.name, cat: item.cat, via: 'demo' }
          });
          finishJob(id, result);
        }, 300);
      });
    });
  }

  /* 演示模式也给出可视化画面，便于报告截图 */
  function drawDemoPlaceholder(item) {
    const cat = D.CATEGORIES[item.cat];
    const w = 520, h = 300;
    el.canvas.hidden = false;
    el.canvas.parentElement.classList.add('captured');
    el.canvas.width = w; el.canvas.height = h;
    ctx.fillStyle = '#f3f8f4'; ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = '#d7e5db'; ctx.lineWidth = 1;
    for (let x = 0; x < w; x += 26) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, h); ctx.stroke(); }
    for (let y = 0; y < h; y += 26) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke(); }
    ctx.fillStyle = '#ffffff'; ctx.strokeStyle = cat.color; ctx.lineWidth = 3;
    ctx.fillRect(150, 70, 220, 160); ctx.strokeRect(150, 70, 220, 160);
    ctx.fillStyle = cat.color; ctx.fillRect(210, 100, 100, 100);
    ctx.fillStyle = '#17241f'; ctx.font = '600 20px sans-serif'; ctx.textAlign = 'center';
    ctx.fillText(item.name, 260, 62);
    ctx.fillStyle = '#64746e'; ctx.font = '13px sans-serif';
    ctx.fillText('演示数据 · 非真实识别结果', 260, 268);
    ctx.textAlign = 'left';
    el.stageEmpty.hidden = true; el.video.hidden = true;
    el.stageCaption.textContent = '演示模式示意图，用于展示完整流程与结果排版。';
    return 1;
  }

  /* ---------- 启动 ---------- */
  function init() {
    bindEvents();
    renderQuickTags();
    renderDemoGrid();
    renderStats();
    renderLog();
    renderEval();
    el.thresholdValue.textContent = parseFloat(el.threshold.value).toFixed(2);
    el.evalThresholdValue.textContent = parseFloat(el.evalThreshold.value).toFixed(2);
    showNotice('');
    /* 首屏直接进入演示模式：零网络请求，页面立刻可交互 */
    setReady('demo', '默认演示模式，不发网络请求；需要实时识别请点「启用实时识别」');
    /* 横幅消失 = 脚本确实跑完了；若一直显示，说明是预览环境没执行脚本 */
    if (el.bootBanner) el.bootBanner.hidden = true;
  }

  /* ---------- 容错：任何异常都不允许把界面锁死 ---------- */
  function safeDraw(fn) {
    try { return fn(); } catch (e) { return null; }
  }

  function safeRecover(msg) {
    try {
      if (el.bootBanner) {
        el.bootBanner.hidden = false;
        el.bootBanner.classList.add('error');
        el.bootBanner.textContent = '页面脚本出现异常，已自动复位：' + msg +
          '。若持续出现，请用系统浏览器双击打开 index.html。';
      }
      if (machine.state === 'INFERRING') machine.send('CANCEL');
      else if (machine.state === 'BOOT') machine.send('LOADED');
      el.resetBtn.disabled = false;
      el.manualBtn.disabled = false;
      el.fileInput.disabled = false;
    } catch (e) { /* 兜底本身不再抛错 */ }
  }

  window.addEventListener('error', function (e) {
    safeRecover((e && e.message) || '未知错误');
  });

  let booted = false;
  function boot() {
    if (booted) return;
    if (!document.getElementById('demoGrid')) return;   // DOM 尚未就绪
    booted = true;
    try { init(); } catch (e) { safeRecover(e.message || String(e)); }
  }

  /* 三重启动兜底：DOMContentLoaded 正常触发 / 事件已错过 / 预览环境不触发 */
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  setTimeout(boot, 0);
  setTimeout(boot, 300);
  setTimeout(boot, 1500);
})();
