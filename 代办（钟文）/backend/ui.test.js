const { test } = require('node:test');
const assert = require('node:assert/strict');
const { JSDOM, VirtualConsole } = require('jsdom');
const { setTimeout: wait } = require('node:timers/promises');
const { fixture } = require('./fixture');

async function until(condition) {
  for (let i = 0; i < 80; i++) {
    if (condition()) return;
    await wait(50);
  }
  assert.fail('timeout: ' + condition);
}

test('two DOM sessions: authentication, task completion, offline replay, check-in and guest recovery', async (t) => {
  let offset = 0;
  const { url } = await fixture(t, () => Date.now() + offset);
  const errors = [];
  async function open(mode) {
    // Load real page and application scripts, omit graphics libraries in the DOM simulator.
    const html = (await (await fetch(url)).text()).replace(
      /<script src="vendor[^>]+><\/script>/g,
      '',
    );
    const vc = new VirtualConsole();
    vc.on('jsdomError', (e) => {
      console.error(e.detail || e.message);
      errors.push(e.message);
    });
    const { window: w } = new JSDOM(html, {
      url,
      pretendToBeVisual: true,
      resources: 'usable',
      runScripts: 'dangerously',
      virtualConsole: vc,
      beforeParse(w) {
        w.tailwind = {};
        w.structuredClone = structuredClone;
        w.fetch = (path, options) =>
          w.offline
            ? Promise.reject(Error('offline'))
            : fetch(url + path, { ...options, signal: undefined });
        w.HTMLDialogElement.prototype.showModal = function () {
          this.open = true;
        };
        w.HTMLDialogElement.prototype.close = function () {
          this.open = false;
        };
      },
    });
    t.after(() => w.close());
    const $ = (selector) => w.document.querySelector(selector);
    await until(() => $('#sync-label')?.textContent.includes('游客'));
    $('#btn-sync-data').click();
    $('#login-name').value = '演示账户';
    $('#login-password').value = 'test12345';
    $('#account-form [value=' + mode + ']').click();
    await until(() => $('#user-name').textContent === '演示账户');
    function create(title, type = '1') {
      $('#btn-open-create-task').click();
      $('#task-input-title').value = title;
      $('#task-input-type').value = type;
      $('#form-create-task button[type=submit]').click();
    }
    return { w, $, create };
  }
  const a = await open('register');
  a.$('.open-pomodoro').click();
  assert.ok(!a.$('#tab-focus').classList.contains('hidden'));
  assert.match(a.$('#tab-focus h2').textContent,/番茄钟/);
  a.$('[data-tab="tab-todos"]').click();
  a.w.location.hash='focus';
  await until(()=>!a.$('#tab-focus').classList.contains('hidden'));
  a.$('[data-tab="tab-todos"]').click();
  a.create('首次同步');
  await until(() => a.$('#sync-label').textContent.includes('版本 1'));
  const b = await open('login');
  b.$('.btn-check-task').click();
  await until(() => b.$('#sync-label').textContent.includes('版本 2'));
  a.$('#sync-now').click();
  await until(() => Number(a.$('#user-gold').textContent) > 0);
  assert.equal(a.$('#user-gold').textContent, b.$('#user-gold').textContent);
  a.w.offline = true;
  a.create('<i>离线任务</i>');
  await wait(650);
  assert.match(a.$('#sync-label').textContent, /待同步/);
  a.w.offline = false;
  a.w.dispatchEvent(new a.w.Event('online'));
  await until(() => a.$('#sync-label').textContent.includes('版本 3'));
  a.create('阅读', '2');
  a.$('.btn-checkin-habit').click();
  await until(() => a.$('#sync-label').textContent.includes('版本 5'));
  b.$('#sync-now').click();
  await until(() => b.$('.btn-checkin-habit')?.disabled);
  assert.match(b.$('#task-list-container').textContent, /<i>离线任务/);
  b.$('.btn-claim-ach').click();
  await until(() => b.$('#sync-label').textContent.includes('版本 6'));
  b.$('[data-focus-task]').click();
  assert.ok(b.$('#fc-task').value);
  b.$('[data-min="45"]').click();
  b.$('#fc-main').click();
  await until(() => b.$('#fc-main').textContent === '暂停' && !b.$('#fc-main').disabled);
  assert.match(b.$('#fc-name').textContent, /离线任务/);
  b.$('#fc-main').click();
  await until(() => b.$('#fc-main').textContent === '继续');
  const c = await open('login');
  assert.equal(c.$('#fc-main').textContent, '继续');
  c.$('#fc-main').click();
  await until(() => c.$('#fc-main').textContent === '暂停' && !c.$('#fc-main').disabled);
  offset = 46 * 60000;
  c.$('#sync-now').click();
  await until(() => c.$('#fc-history').textContent.includes('45 分钟'));
  assert.equal(c.$('#fc-heat').children.length, 28);
  assert.match(c.$('#fc-insight').textContent, /45 分钟/);
  b.$('#sync-now').click();
  await until(() => b.$('#fc-history').textContent.includes('45 分钟'));
  b.$('#sign-out').click();
  await until(() => b.$('#sync-label').textContent.includes('游客'));
  assert.equal(b.$('#user-name').textContent, '自律见习冒险者');
  assert.ok(!b.$('#fc-history').textContent.includes('离线任务'));
  b.$('[data-mode="demo"]').click();
  b.$('#fc-main').click();
  await until(() => b.$('#fc-main').textContent === '暂停' && !b.$('#fc-main').disabled);
  assert.ok(b.$('#fc-time').textContent.startsWith('00:'));
  assert.deepEqual(errors, []);
});
