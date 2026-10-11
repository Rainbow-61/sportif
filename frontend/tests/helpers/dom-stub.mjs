/**
 * 极简 DOM/网络桩：在 Node 里加载**真实**前端脚本，验证渲染与交互逻辑。
 *
 * 项目是没有打包工具的多页原生 JS 应用，也没有浏览器测试基建，所以这里只实现
 * 页面确实用到的 API（getElementById / querySelector(All) / localStorage / fetch /
 * alert / confirm / location），够用来断言"页面是否真的按后端数据渲染、是否真的调了接口"。
 *
 * 2026-10-10 增强：
 *   - `innerHTML` 写入时会解析其中的 `<button data-value="…">`（0-10 量表就是这样生成的），
 *     于是量表的点击可以真正被驱动；
 *   - `classList` 有真实语义（`active` 切换可断言）；
 *   - 记录 `alert` / `confirm`，便于断言"失败必须提示用户、跳过必须确认"。
 */

import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

/** `frontend/` 绝对路径（本文件位于 frontend/tests/helpers/）。 */
export const FRONTEND_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
  '..',
);

/** 构造一个 { ok, status, json() } 形状的假响应。 */
export function jsonResponse(body, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  };
}

/** 从一段 HTML 里抽出 <button> 节点（支持 data-value / class / style）。 */
function parseButtons(html) {
  const buttons = [];
  const pattern = /<button\b([^>]*)>([\s\S]*?)<\/button>/g;
  let match;
  while ((match = pattern.exec(html)) !== null) {
    const attributes = match[1] || '';
    const inner = (match[2] || '').replace(/<[^>]*>/g, '').trim();
    const valueMatch = attributes.match(/data-value="([^"]*)"/);
    const classMatch = attributes.match(/class="([^"]*)"/);
    const button = createNode(`<button:${valueMatch ? valueMatch[1] : inner}>`);
    button.dataset.value = valueMatch ? valueMatch[1] : inner;
    button.textContent = inner;
    (classMatch ? classMatch[1].split(/\s+/) : ['rating-btn']).filter(Boolean)
      .forEach((name) => button.classList.add(name));
    buttons.push(button);
  }
  return buttons;
}

function createNode(id) {
  const listeners = {};
  const classes = new Set();
  let innerHTML = '';

  const node = {
    id,
    textContent: '',
    value: '',
    disabled: false,
    style: {},
    dataset: {},
    __listeners: listeners,
    __children: [],

    classList: {
      add: (...names) => names.forEach((name) => classes.add(name)),
      remove: (...names) => names.forEach((name) => classes.delete(name)),
      toggle: (name, force) => {
        const shouldAdd = force === undefined ? !classes.has(name) : force;
        if (shouldAdd) classes.add(name); else classes.delete(name);
        return shouldAdd;
      },
      contains: (name) => classes.has(name),
      get length() { return classes.size; },
    },

    addEventListener(type, handler) {
      (listeners[type] = listeners[type] || []).push(handler);
    },
    removeEventListener() {},
    remove() {},
    appendChild(child) {
      node.__children.push(child);
      return child;
    },
    setAttribute(name, value) { node[name] = value; },
    getAttribute(name) { return name in node ? node[name] : null; },
    removeAttribute() {},
    focus() {},
    click() {
      fire(node, 'click');
    },
    querySelector(selector) {
      return node.querySelectorAll(selector)[0] || null;
    },
    querySelectorAll(selector) {
      if (selector && selector.startsWith('.')) {
        const name = selector.slice(1);
        return node.__children.filter((child) => child.classList.contains(name));
      }
      return [];
    },
  };

  Object.defineProperty(node, 'innerHTML', {
    get: () => innerHTML,
    set: (html) => {
      innerHTML = String(html == null ? '' : html);
      // 每次重写都重建子节点（与原生的"重新渲染量表"语义一致）
      node.__children = /<button\b/.test(innerHTML) ? parseButtons(innerHTML) : [];
    },
  });

  return node;
}

/** 触发某个节点上的事件（若已注册处理器）。 */
export function fire(node, type, event = {}) {
  const handlers = (node && node.__listeners && node.__listeners[type]) || [];
  handlers.forEach((handler) => handler({ preventDefault() {}, target: node, ...event }));
  return handlers.length;
}

/**
 * 建立沙箱环境。
 *
 * @param {object} options
 * @param {string} [options.search]  页面的 location.search（如 `?rsid=rs1815739`）
 * @param {string} [options.token]   localStorage 里的 sportif-token（传空串表示未登录）
 * @param {object} [options.storage] 预置的 localStorage 键值
 * @param {Function} [options.fetchImpl] 自定义 fetch：`(url, options, calls) => response`
 * @param {boolean} [options.confirmAnswer] confirm() 的返回值（默认 true）
 * @returns {{sandbox: object, nodes: Map, calls: Array, alerts: string[], confirms: string[], store: Map}}
 */
export function createEnvironment({
  search = '',
  token = 'test-token',
  storage = {},
  fetchImpl,
  confirmAnswer = true,
} = {}) {
  const nodes = new Map();
  const store = new Map();
  const calls = [];
  const alerts = [];
  const confirms = [];

  if (token) {
    store.set('sportif-token', token);
  }
  Object.entries(storage).forEach(([key, value]) => {
    store.set(key, typeof value === 'string' ? value : JSON.stringify(value));
  });

  function getNode(id) {
    if (!nodes.has(id)) {
      nodes.set(id, createNode(id));
    }
    return nodes.get(id);
  }

  // document 级事件（DOMContentLoaded 等）会被记录，测试可用 fireDocumentEvent 触发。
  // 这很重要：script.js 的 i18n 初始化全在 DOMContentLoaded 里，静默不触发就测不出
  // "处理函数中途抛错导致后面全不执行" 这类回归。
  const documentListeners = {};
  const documentStub = {
    readyState: 'complete',
    getElementById: getNode,
    // 页面里存在 document.querySelector('#someId') / ('.someClass') 的用法
    querySelector(selector) {
      if (typeof selector === 'string' && selector.startsWith('#')) {
        return getNode(selector.slice(1));
      }
      if (typeof selector === 'string' && selector.startsWith('.')) {
        const name = selector.slice(1);
        for (const node of nodes.values()) {
          if (node.classList.contains(name)) return node;
        }
      }
      return null;
    },
    querySelectorAll(selector) {
      if (typeof selector === 'string' && selector.startsWith('.')) {
        const name = selector.slice(1);
        const matched = [];
        for (const node of nodes.values()) {
          if (node.classList.contains(name)) matched.push(node);
          matched.push(...node.querySelectorAll(selector));
        }
        return matched;
      }
      return [];
    },
    addEventListener(type, handler) {
      (documentListeners[type] = documentListeners[type] || []).push(handler);
    },
    removeEventListener() {},
    dispatchEvent(event) {
      const handlers = documentListeners[event && event.type] || [];
      for (const handler of handlers) handler(event);
      return true;
    },
    documentElement: { lang: 'zh-CN' },
    body: createNode('body'),
    createElement: (tag) => createNode(`<${tag}>`),
  };

  const localStorageStub = {
    getItem: (key) => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => store.set(key, String(value)),
    removeItem: (key) => store.delete(key),
    key: (index) => Array.from(store.keys())[index],
    get length() {
      return store.size;
    },
  };

  const sandbox = {
    document: documentStub,
    localStorage: localStorageStub,
    location: { search, pathname: '/page.html', href: '' },
    URLSearchParams,
    CustomEvent: class CustomEvent {
      constructor(type, init = {}) {
        this.type = type;
        this.detail = init.detail;
      }
    },
    console,
    // 启动动画在测试里直接走"用户偏好减少动画"分支，避免留下 3 秒的定时器
    matchMedia: () => ({ matches: true, addEventListener() {}, removeEventListener() {} }),
    requestAnimationFrame: (callback) => setTimeout(callback, 0),
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    alert: (message) => alerts.push(String(message)),
    confirm: (message) => {
      confirms.push(String(message));
      return confirmAnswer;
    },
    prompt: () => null,
    // window 级监听（页面会注册 beforeunload 等）
    addEventListener() {},
    removeEventListener() {},
    fetch: async (url, options = {}) => {
      calls.push({
        url: String(url),
        method: (options.method || 'GET').toUpperCase(),
        body: options.body ? JSON.parse(options.body) : null,
      });
      if (!fetchImpl) {
        throw new Error(`测试未提供 fetch 桩，却请求了 ${url}`);
      }
      return fetchImpl(String(url), options, calls);
    },
  };

  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;

  return { sandbox, nodes, calls, store, alerts, confirms, documentListeners };
}

/** 触发 document 上注册过的监听器（如 DOMContentLoaded）。
 *  监听器里抛出的异常会原样冒出，因此可以用来断言"初始化不会中途炸掉"。 */
export function fireDocumentEvent(env, type, detail) {
  const handlers = env.documentListeners[type] || [];
  for (const handler of handlers) {
    handler({ type, detail });
  }
  return handlers.length;
}

/** 在沙箱里按顺序执行前端脚本（路径相对 `frontend/`）。 */
export function loadScripts(sandbox, relativePaths) {
  vm.createContext(sandbox);
  for (const relativePath of relativePaths) {
    const file = path.join(FRONTEND_DIR, relativePath);
    const source = fs.readFileSync(file, 'utf8');
    new vm.Script(source, { filename: relativePath }).runInContext(sandbox);
  }
}

/** 读取某个元素当前渲染出的 HTML。 */
export function htmlOf(nodes, id = 'gene-detail-main') {
  const node = nodes.get(id);
  return node ? node.innerHTML : '';
}

/** 读取节点文本（innerHTML 优先，其次 textContent）。 */
export function textOf(nodes, id) {
  const node = nodes.get(id);
  if (!node) return '';
  return `${node.innerHTML || ''}${node.textContent || ''}`;
}

/** 触发某个节点上已注册的 click 处理器。 */
export function click(nodes, id) {
  const node = nodes.get(id);
  if (!node) return 0;
  return fire(node, 'click');
}

/** 触发任意事件类型（如 input / change）。 */
export function trigger(nodes, id, type) {
  const node = nodes.get(id);
  if (!node) return 0;
  return fire(node, type);
}

/** 点击某个容器里 data-value=value 的按钮（量表交互）。 */
export function clickOption(nodes, containerId, value) {
  const container = nodes.get(containerId);
  if (!container) return 0;
  const button = container.querySelectorAll('.rating-btn')
    .find((child) => String(child.dataset.value) === String(value));
  if (!button) return 0;
  return fire(button, 'click');
}

/** 等待页面里的 promise 链跑完（渲染是异步的）。 */
export function settle(ms = 80) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
