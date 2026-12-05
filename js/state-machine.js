/* 应用流程状态机
 * 只负责「当前处于哪一步 / 允许哪些事件 / 转移时通知界面」，
 * 识别逻辑、存储、渲染都在 app.js，彼此不耦合。
 */
window.EcoMachine = (function () {
  'use strict';

  const STATES = {
    BOOT:      { label: '加载模型', ui: '正在准备识别模型，输入区暂不可用' },
    IDLE:      { label: '待机 / 取景', ui: '可以拍照、上传图片或手动查询' },
    INFERRING: { label: '识别中', ui: '正在推理，输入已锁定，可取消' },
    RESULT:    { label: '结果展示', ui: '展示分类结果与投放指南' },
    LOW:       { label: '低置信度', ui: '模型没认准，建议手动查询或调整阈值' },
    CORRECT:   { label: '人工校正', ui: '由你指定正确类别，结果会写入本地知识库' },
    ERROR:     { label: '加载失败', ui: '模型不可用，已进入演示模式，功能仍可完整体验' }
  };

  const TRANSITIONS = {
    BOOT:      { LOADED: 'IDLE', FAILED: 'ERROR' },
    IDLE:      { SUBMIT: 'INFERRING' },
    INFERRING: { DONE: 'RESULT', TIMEOUT: 'IDLE', CANCEL: 'IDLE' },
    RESULT:    { CORRECT: 'CORRECT', AGAIN: 'IDLE' },
    LOW:       { CORRECT: 'CORRECT', AGAIN: 'IDLE' },
    CORRECT:   { SAVED: 'IDLE', AGAIN: 'IDLE' },
    ERROR:     { AGAIN: 'BOOT' }
  };

  function create(options) {
    const opts = options || {};
    let state = 'BOOT';
    let threshold = typeof opts.threshold === 'number' ? opts.threshold : 0.60;
    let requestId = 0;
    const history = [];
    const listeners = [];

    function emit(detail) {
      listeners.forEach(fn => {
        try { fn(detail); } catch (err) { console.error('[state-machine] listener error', err); }
      });
    }

    function pushLog(from, ev, to, ok) {
      history.unshift({
        from: from, ev: ev, to: to, ok: ok,
        time: new Date().toLocaleTimeString('zh-CN', { hour12: false })
      });
      if (history.length > 40) history.pop();
    }

    function can(ev) {
      return !!(TRANSITIONS[state] && TRANSITIONS[state][ev]);
    }

    function send(ev, payload) {
      const data = payload || {};
      let next = TRANSITIONS[state] && TRANSITIONS[state][ev];

      /* guard 条件：同一个 DONE 事件，置信度不足时改走 LOW */
      if (ev === 'DONE' && next === 'RESULT' && typeof data.conf === 'number' &&
          !isNaN(data.conf) && data.conf < threshold) {
        next = 'LOW';
      }

      if (!next) {
        pushLog(state, ev, null, false);
        emit({ ok: false, from: state, ev: ev, to: state, state: state, data: data });
        return false;
      }

      const from = state;
      /* 提交新请求时递增编号，用于丢弃迟到的旧推理结果 */
      if (ev === 'SUBMIT' || ev === 'TIMEOUT' || ev === 'CANCEL') requestId += 1;
      state = next;
      pushLog(from, ev, next, true);
      emit({ ok: true, from: from, ev: ev, to: next, state: next, data: data });
      return true;
    }

    return {
      STATES: STATES,
      TRANSITIONS: TRANSITIONS,
      get state() { return state; },
      get threshold() { return threshold; },
      get requestId() { return requestId; },
      get history() { return history.slice(); },
      setThreshold: function (v) { threshold = v; },
      subscribe: function (fn) { listeners.push(fn); return function () {
        const i = listeners.indexOf(fn);
        if (i >= 0) listeners.splice(i, 1);
      }; },
      can: can,
      send: send
    };
  }

  return { create: create, STATES: STATES, TRANSITIONS: TRANSITIONS };
})();
