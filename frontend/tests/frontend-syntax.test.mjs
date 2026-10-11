/**
 * 前端脚本语法回归。
 *
 * 这个项目没有打包/编译步骤，语法错误只会在用户打开页面时才暴露。
 * 这里解析每个 `.js`（排除 node_modules 与第三方资源），把"页面白屏"提前变成一条
 * 测试失败。两种加载方式都要覆盖：
 *   - 普通脚本（`<script src=...>`）：用 `vm.Script` 解析；
 *   - ES 模块（`<script type="module" src=...>`，例如 physique-app.js）：
 *     `vm.Script` 会拒绝 `import/export`，改用 `node --check` 按模块解析。
 *
 * 运行：cd frontend && node --test "tests/*.test.mjs"
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { spawnSync } from 'node:child_process';

import { FRONTEND_DIR } from './helpers/dom-stub.mjs';

const SKIP_DIRS = new Set(['node_modules', 'assets']);

function collectScripts(dir) {
  const found = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name)) {
        found.push(...collectScripts(path.join(dir, entry.name)));
      }
      continue;
    }
    if (entry.name.endsWith('.js')) {
      found.push(path.join(dir, entry.name));
    }
  }
  return found;
}

const MODULE_ONLY_SYNTAX = /import statement outside a module|Unexpected token 'export'|Unexpected token 'import'/;

/** 用 `node --check` 按 ES 模块解析源码。 */
function checkAsModule(source, label) {
  const temp = path.join(os.tmpdir(), `sportif-esm-${process.pid}-${Date.now()}.mjs`);
  try {
    fs.writeFileSync(temp, source, 'utf8');
    const result = spawnSync(process.execPath, ['--check', temp], { encoding: 'utf8' });
    if (result.error) {
      return `无法调用 node --check（${result.error.message}）`;
    }
    if (result.status !== 0) {
      return (result.stderr || '').split('\n').slice(0, 3).join(' ').trim();
    }
    return null;
  } finally {
    fs.rmSync(temp, { force: true });
  }
}

test('frontend 下所有 .js 都能按其加载方式解析', () => {
  const scripts = collectScripts(FRONTEND_DIR);
  assert.ok(scripts.length > 10, `应找到多个脚本，实际 ${scripts.length}`);

  const failures = [];
  const modules = [];

  for (const file of scripts) {
    const relative = path.relative(FRONTEND_DIR, file).replace(/\\/g, '/');
    const source = fs.readFileSync(file, 'utf8');
    try {
      new vm.Script(source, { filename: relative });
    } catch (error) {
      if (!MODULE_ONLY_SYNTAX.test(error.message)) {
        failures.push(`${relative}: ${error.message}`);
        continue;
      }
      modules.push(relative);
      const moduleError = checkAsModule(source, relative);
      if (moduleError) {
        failures.push(`${relative} (ES module): ${moduleError}`);
      }
    }
  }

  assert.deepEqual(failures, [], `以下脚本存在语法错误:\n${failures.join('\n')}`);
  assert.ok(
    modules.includes('physique-app.js'),
    `预期 physique-app.js 以 ES 模块方式解析，实际识别到: ${modules.join(', ') || '无'}`,
  );
});

test('基因详情页引用了它依赖的数据层脚本', () => {
  const html = fs.readFileSync(path.join(FRONTEND_DIR, 'gene-detail.html'), 'utf8');

  assert.match(html, /data\/api-client\.js/, '需要 api-client.js（登录态判断）');
  assert.match(
    html,
    /data\/genetic-repository\.js/,
    '需要 genetic-repository.js（报告 API），否则详情页取不到数据',
  );
  assert.match(html, /gene-detail-app\.js/);
});
