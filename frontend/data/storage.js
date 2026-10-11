(function () {
  const KEY = 'sportif.app.data';
  const VERSION = 1;
  const empty = () => ({ version: VERSION, profiles: [], plans: [], workouts: [], feedback: [], readiness: null });
  function read() {
    try {
      const value = JSON.parse(localStorage.getItem(KEY));
      if (!value || typeof value !== 'object') return empty();
      if (value.version !== VERSION) return migrate(value);
      return { ...empty(), ...value };
    } catch (_) { return empty(); }
  }
  function migrate(value) {
    const next = empty();
    ['profiles', 'plans', 'workouts', 'feedback'].forEach((key) => {
      if (Array.isArray(value?.[key])) next[key] = value[key];
    });
    write(next);
    return next;
  }
  function write(value) { localStorage.setItem(KEY, JSON.stringify({ ...value, version: VERSION })); }
  function transact(fn) { const data = read(); const result = fn(data); write(data); return result; }
  window.SportifStorage = { KEY, VERSION, read, write, transact, clear: () => localStorage.removeItem(KEY) };
}());
