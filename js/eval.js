/* AI 实验评测 —— 纯计算层，不依赖 DOM、网络与存储。
 * 原则：所有指标都由「本机真实识别记录」实时推导，模块内不预置任何准确率数字。
 * 词表口径（刻意避开没有真值时不能算的指标）：
 *   接受率 = 置信度 >= 阈值的样本占比（客观可算）
 *   纠错率 = 被接受样本中，用户后来手动改判分类的占比（以用户反馈近似真值）
 *   不提供「准确率 / 召回率 / 混淆矩阵」：浏览器端没有人工标注的测试集真值，
 *   把它们算出来就是编造数据。纠错流向只统计确实被用户改判过的样本。
 */
window.EcoEval = (function () {
  'use strict';

  const CATS = ['recyclable', 'hazardous', 'kitchen', 'other'];
  const CAT_NAMES = {
    recyclable: '可回收物', hazardous: '有害垃圾', kitchen: '厨余垃圾', other: '其他垃圾'
  };

  /* 只有 COCO-SSD / MobileNet 的真实推理计入实验样本 */
  function isReal(s) {
    if (!s) return false;
    const m = s.model || s.source;
    return m === 'coco-ssd' || m === 'mobilenet';
  }

  function realSamples(samples) {
    return (samples || []).filter(isReal);
  }

  function avg(list, key) {
    return list.length ? list.reduce(function (a, s) { return a + (s[key] || 0); }, 0) / list.length : 0;
  }

  function summary(samples) {
    const list = samples || [];
    const real = realSamples(list);
    const withMs = real.filter(function (s) { return typeof s.ms === 'number' && s.ms > 0; });
    return {
      total: list.length,
      real: real.length,
      demo: list.length - real.length,
      avgConf: avg(real, 'conf'),
      avgMs: withMs.length ? Math.round(avg(withMs, 'ms')) : 0,
      fixed: real.filter(function (s) { return s.fixed; }).length
    };
  }

  function measure(list, t) {
    const accepted = list.filter(function (s) { return (s.conf || 0) >= t; });
    const fixed = accepted.filter(function (s) { return s.fixed; }).length;
    return {
      t: t, n: list.length,
      accepted: accepted.length,
      rejected: list.length - accepted.length,
      acceptRate: list.length ? accepted.length / list.length : 0,
      fixRate: accepted.length ? fixed / accepted.length : 0,
      avgConf: avg(accepted, 'conf')
    };
  }

  /* 阈值扫描：0.05 ~ 0.95，每 0.05 一个点，共 19 个点 */
  function thresholdSweep(samples) {
    const list = realSamples(samples);
    const pts = [];
    for (let i = 0; i <= 18; i++) {
      pts.push(measure(list, Math.round((0.05 + i * 0.05) * 100) / 100));
    }
    return pts;
  }

  function atThreshold(samples, t) {
    return measure(realSamples(samples), t);
  }

  function modelCompare(samples) {
    const groups = {};
    realSamples(samples).forEach(function (s) {
      const key = s.model || s.source || 'unknown';
      if (!groups[key]) groups[key] = { model: key, n: 0, conf: 0, ms: 0, msN: 0, fixed: 0 };
      const g = groups[key];
      g.n += 1;
      g.conf += (s.conf || 0);
      if (typeof s.ms === 'number' && s.ms > 0) { g.ms += s.ms; g.msN += 1; }
      if (s.fixed) g.fixed += 1;
    });
    return Object.keys(groups).map(function (k) {
      const g = groups[k];
      return {
        model: g.model, n: g.n,
        avgConf: g.n ? g.conf / g.n : 0,
        avgMs: g.msN ? Math.round(g.ms / g.msN) : 0,
        fixRate: g.n ? g.fixed / g.n : 0
      };
    }).sort(function (a, b) { return b.n - a.n; });
  }

  /* 纠错流向：行 = 模型给出的分类，列 = 用户改判成的分类。仅统计被纠正过的样本。 */
  function correctionFlow(samples) {
    const matrix = {};
    CATS.forEach(function (a) {
      matrix[a] = {};
      CATS.forEach(function (b) { matrix[a][b] = 0; });
    });
    let total = 0;
    realSamples(samples).forEach(function (s) {
      if (!s.fixed || !s.truthCat) return;
      if (!matrix[s.cat] || matrix[s.cat][s.truthCat] === undefined) return;
      matrix[s.cat][s.truthCat] += 1;
      total += 1;
    });
    return { matrix: matrix, cats: CATS, names: CAT_NAMES, total: total };
  }

  /* 明确标注的模拟样本：仅用于在没有真实推理时演示「实验方法怎么跑」，
     由界面单独切换并加醒目提示，不写进 localStorage，也不混入真实统计口径。 */
  function demoSamples() {
    const raw = [
      ['塑料饮料瓶', 0.94, 'coco-ssd', 168, 'recyclable'],
      ['香蕉皮', 0.91, 'coco-ssd', 152, 'kitchen'],
      ['废电池', 0.88, 'mobilenet', 241, 'hazardous'],
      ['用过的纸巾', 0.86, 'mobilenet', 233, 'other'],
      ['快递纸箱', 0.95, 'coco-ssd', 149, 'recyclable'],
      ['陶瓷碎片', 0.83, 'mobilenet', 258, 'other'],
      ['剩饭剩菜', 0.90, 'coco-ssd', 161, 'kitchen'],
      ['废旧小家电', 0.89, 'coco-ssd', 173, 'recyclable']
    ];
    return raw.map(function (r, i) {
      return {
        ts: Date.now() - (raw.length - i) * 60000,
        item: r[0], conf: r[1], model: r[2], source: r[2], ms: r[3], cat: r[4],
        tops: [], chain: null, fixed: 0, truthCat: null, simulated: true
      };
    });
  }

  return {
    CATS: CATS, CAT_NAMES: CAT_NAMES,
    isReal: isReal, realSamples: realSamples,
    summary: summary, thresholdSweep: thresholdSweep, atThreshold: atThreshold,
    modelCompare: modelCompare, correctionFlow: correctionFlow, demoSamples: demoSamples
  };
})();
