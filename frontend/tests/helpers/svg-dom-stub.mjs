/**
 * 极简 SVG DOM 桩：在 Node 里跑真实的身体地图渲染代码，无需浏览器。
 *
 * 只实现渲染器与 physique 页面真正用到的接口：元素树、属性、classList、事件、
 * `createElementNS`（SVG）与 `innerHTML = ''` 清空。
 */

/** 创建一个元素节点。 */
export function createNode(tag) {
  const listeners = {};
  const node = {
    tagName: String(tag).toUpperCase(),
    id: '',
    attrs: {},
    style: {},
    dataset: {},
    children: [],
    parent: null,
    hidden: false,
    textContent: '',
    value: '',
    disabled: false,
    classList: {
      add(name) {
        const set = new Set(String(node.attrs.class || '').split(/\s+/).filter(Boolean));
        set.add(name);
        node.attrs.class = Array.from(set).join(' ');
      },
      remove(name) {
        const set = new Set(String(node.attrs.class || '').split(/\s+/).filter(Boolean));
        set.delete(name);
        node.attrs.class = Array.from(set).join(' ');
      },
      toggle(name, force) {
        const has = String(node.attrs.class || '').split(/\s+/).includes(name);
        const next = force === undefined ? !has : Boolean(force);
        if (next) node.classList.add(name);
        else node.classList.remove(name);
        return next;
      },
      contains(name) {
        return String(node.attrs.class || '').split(/\s+/).includes(name);
      },
    },
    setAttribute(name, value) {
      node.attrs[name] = String(value);
    },
    getAttribute(name) {
      return name in node.attrs ? node.attrs[name] : null;
    },
    appendChild(child) {
      child.parent = node;
      node.children.push(child);
      return child;
    },
    removeChild(child) {
      const index = node.children.indexOf(child);
      if (index >= 0) node.children.splice(index, 1);
      return child;
    },
    closest() {
      return null;
    },
    getContext: () => ({}) ,
    addEventListener(type, handler) {
      (listeners[type] = listeners[type] || []).push(handler);
    },
    removeEventListener() {},
    dispatch(type, payload = {}) {
      const event = { preventDefault() {}, target: node, currentTarget: node, ...payload };
      (listeners[type] || []).forEach((handler) => handler(event));
      return (listeners[type] || []).length;
    },
    hasListener(type) {
      return Boolean(listeners[type] && listeners[type].length);
    },
    get firstChild() {
      return node.children[0] || null;
    },
    set innerHTML(value) {
      if (value === '') node.children = [];
      node._html = String(value);
      node.innerHTMLWrites = (node.innerHTMLWrites || 0) + 1;
    },
    get innerHTML() {
      return node._html || '';
    },
    querySelector: () => null,
    querySelectorAll: () => [],
  };
  return node;
}

/**
 * 建立沙箱式 DOM 环境。
 *
 * @param {object} [options]
 * @param {string} [options.readyState]  document.readyState
 * @param {object} [options.queryAll]    selector -> 节点数组（例如 '[data-view]'）
 */
export function createDomEnvironment({ readyState = 'complete', queryAll = {}, store = null } = {}) {
  const registry = new Map();
  const documentListeners = {};

  function getNode(id) {
    if (!registry.has(id)) {
      const node = createNode('div');
      node.id = id;
      registry.set(id, node);
    }
    return registry.get(id);
  }

  const document = {
    readyState,
    documentElement: createNode('html'),
    getElementById: getNode,
    querySelector(selector) {
      if (typeof selector === 'string' && selector.startsWith('#')) return getNode(selector.slice(1));
      return (queryAll[selector] || [])[0] || null;
    },
    querySelectorAll(selector) {
      return queryAll[selector] || [];
    },
    createElement: (tag) => createNode(tag),
    createElementNS: (ns, tag) => createNode(tag),
    addEventListener(type, handler) {
      (documentListeners[type] = documentListeners[type] || []).push(handler);
    },
    dispatch(type, detail) {
      (documentListeners[type] || []).forEach((handler) => handler({ detail }));
    },
  };

  const localStorage = {
    getItem: (key) => (store && store.has(key) ? store.get(key) : null),
    setItem: (key, value) => store && store.set(key, String(value)),
    removeItem: (key) => store && store.delete(key),
    key: (index) => (store ? Array.from(store.keys())[index] : null),
    get length() {
      return store ? store.size : 0;
    },
  };

  return { document, localStorage, registry, getNode, node: createNode };
}

/** 深度遍历元素树。 */
export function walk(node, visit) {
  visit(node);
  node.children.forEach((child) => walk(child, visit));
}

/** 找出所有满足条件的节点。 */
export function findAll(root, predicate) {
  const found = [];
  walk(root, (node) => {
    if (predicate(node)) found.push(node);
  });
  return found;
}

/** 所有肌肉表面 path。 */
export function musclePaths(root) {
  return findAll(root, (node) => String(node.attrs.class || '').includes('muscle-path'));
}

/** 按肌群取表面。 */
export function pathsForGroup(root, group) {
  return musclePaths(root).filter((path) => path.attrs['data-group'] === group);
}

/** 等待异步渲染（动态 import + promise 链）跑完。 */
export function settle(ms = 400) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
