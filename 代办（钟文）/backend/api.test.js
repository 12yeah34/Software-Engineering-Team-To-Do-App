const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const { fixture } = require('./fixture');
const { createApp } = require('./server');
const { day } = require('../src/rules');
const random = () => randomBytes(16).toString('hex');
const cmd = (kind, id = random(), fields = {}) => ({
  kind,
  id,
  key: random(),
  date: day(),
  ...fields,
});
const entry = (kind = 'task') =>
  cmd(kind, random(), {
    title: '联调',
    category: 'work',
    attrKey: 'focus',
    due: day(),
    priority: 1,
  });
async function setup(t, clock) {
  const { url, dir, close } = await fixture(t, clock);
  const credentials = { name: '队员A', password: 'only-for-demo' };
  async function send(endpoint, body, token, status = 200, base = url) {
    const res = await fetch(base + '/api/v1/' + endpoint, {
      method: body ? 'POST' : 'GET',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
      body: body && JSON.stringify(body),
    });
    assert.equal(res.status, status, endpoint);
    return status === 204 ? null : res.json();
  }
  const { token } = await send('register', credentials);
  const sync = (...ops) => send('sync', { ops }, token);
  return { dir, close, send, credentials, token, sync };
}

test('invalid input, duplicate registration, invalid credentials and logout', async (t) => {
  const { send, credentials, token } = await setup(t);
  await send('register', credentials, null, 409);
  await send('register', { ...credentials, password: '123' }, null, 400);
  await send('login', { ...credentials, password: 'incorrect' }, null, 401);
  await send('state', null, token + 'bad', 401);
  await send('logout', {}, token, 204);
  await send('state', null, token, 401);
});

test('each token can only access its own data', async (t) => {
  const { send, credentials, sync } = await setup(t);
  const a = entry();
  await sync(a);
  const b = await send('register', { ...credentials, name: '队员B' });
  const data = await send('sync', { ops: [cmd('complete', a.id)] }, b.token);
  assert.equal(data.errors.length, 1);
  assert.equal(data.state.user.gold, 0);
  assert.equal(data.state.tasks.length, 0);
});

test('duplicate submissions, forged rewards and achievement double claim', async (t) => {
  const { sync } = await setup(t);
  const a = entry();
  a.goldReward = 9000;
  const finish = cmd('complete', a.id);
  const claim = cmd('claim', 'ach-1');
  const data = await sync(a, finish, finish, cmd('complete', a.id), claim, cmd('claim', 'ach-1'));
  assert.equal(data.errors.length, 2);
  assert.equal(data.revision, 3);
  assert.equal(data.state.user.gold, 40);
  assert.equal(data.state.user.exp, 85);
  assert.equal((await sync(a, finish, claim)).revision, 3);
});

test('two clients merge independent tasks and reject stale edits after delete', async (t) => {
  const { send, credentials, sync } = await setup(t);
  const b = await send('login', credentials);
  const first = entry(),
    second = entry();
  await Promise.all([sync(first), send('sync', { ops: [second] }, b.token)]);
  const rename = cmd('rename', first.id, { previous: first.title, title: '新标题' });
  const data = await sync(
    rename,
    cmd('rename', first.id, { previous: first.title, title: '旧版本' }),
  );
  assert.equal(data.errors.length, 1);
  assert.equal(data.state.tasks.length, 2);
  assert.equal(data.state.tasks.find((r) => r.id === first.id).title, '新标题');
  const after = await sync(cmd('remove', first.id), cmd('complete', first.id));
  assert.equal(after.errors.length, 1);
  assert.equal(after.state.tasks.length, 1);
});

test('consecutive days, retry ticket, duplicate check-in, streak and evolution', async (t) => {
  const { sync } = await setup(t);
  const h = entry('habit');
  h.date = day(-6);
  const checks = Array.from({ length: 5 }, (_, i) => cmd('check', h.id, { date: day(i - 6) }));
  const result = await sync(
    h,
    ...checks,
    cmd('retry', h.id),
    cmd('retry', h.id),
    cmd('check', h.id),
    cmd('check', h.id),
    cmd('pet', null, { value: 'bunny' }),
    cmd('stage', null, { value: 3 }),
  );
  const { user, habits, achievements } = result.state;
  assert.equal(result.errors.length, 2);
  assert.equal(habits[0].streakDays, 7);
  assert.equal(user.retryTickets, 2);
  assert.equal(user.level, 2);
  assert.equal(user.exp, 70);
  assert.equal(user.petSpecies, 'bunny');
  assert.equal(user.previewStage, 3);
  assert.equal(achievements[1].unlocked, true);
});

test('invalid commands, future days and unchanged polling', async (t) => {
  const { sync, send, token } = await setup(t);
  const future = entry();
  future.date = day(1);
  const result = await sync(
    future,
    cmd('claim', 'ach-1'),
    cmd('grant'),
    cmd('stage', null, { value: -1 }),
  );
  assert.equal(result.errors.length, 4);
  assert.equal(result.revision, 0);
  await send('sync', { ops: [{}] }, token, 400);
  await send('sync', { ops: Array(51).fill(future) }, token, 400);
  assert.equal((await send('sync', { revision: 0, ops: [] }, token)).state, undefined);
});

test('reopen database and verify token and persisted state', async (t) => {
  const { dir, close, sync, send, token } = await setup(t);
  const a = entry();
  await sync(a);
  close();
  const app = createApp(dir);
  const server = app.listen(0, '127.0.0.1');
  await require('node:events').once(server, 'listening');
  try {
    const data = await send('state', null, token, 200, 'http://127.0.0.1:' + server.address().port);
    assert.equal(data.state.tasks[0].id, a.id);
  } finally {
    server.close();
    app.locals.close();
  }
});
test('server timing, pause and recovery, conflicting devices and one settlement', async (t) => {
  let now = Date.now();
  const { send, token, credentials, sync } = await setup(t, () => now);
  const a = entry();
  await sync(a);
  const login = await send('login', credentials);
  const focus = (cmd, status = 200, who = token) => send('focus', cmd, who, status);
  const start = { action: 'start', version: 0, mode: 'study', minutes: 45, taskId: a.id };
  const started = await focus(start);
  const id = started.state.focus.timer.id;
  await focus(start, 409);
  await focus({ action: 'finish', id, version: 1, elapsed: 9000000 }, 409);
  now += 60000;
  const paused = await focus({ action: 'pause', id, version: 1 }, 200, login.token);
  assert.equal(paused.state.focus.timer.remaining, 44 * 60000);
  now += 90 * 60000;
  await focus({ action: 'finish', id, version: 2 }, 409);
  await focus({ action: 'resume', id, version: 2 });
  now += 44 * 60000;
  const finish = { action: 'finish', id, version: 3 };
  const done = await focus(finish);
  const repeated = await focus(finish, 409, login.token);
  assert.deepEqual(done.state, repeated.state);
  assert.equal(done.state.user.exp, 45);
  assert.equal(done.state.user.gold, 22);
  assert.equal(done.state.user.attributes.focus, 4);
  assert.equal(done.state.focus.history.length, 1);
  assert.equal(done.state.focus.history[0].title, a.title);
  assert.equal(done.state.tasks[0].completed, false);
  assert.ok(done.state.achievements.find((a) => a.id === 'focus-1').unlocked);
  const claimed = await sync(cmd('claim', 'focus-0'), cmd('claim', 'focus-0'));
  assert.equal(claimed.errors.length, 1);
  assert.equal(claimed.state.user.exp, 60);
});

test('reject invalid minutes, stale operation, unknown task and forged sync reward', async (t) => {
  const { send, token, sync } = await setup(t);
  const start = { action: 'start', version: 0, mode: 'study', minutes: 25 };
  await send('focus', start, null, 401);
  for (const minutes of [0, -5, 121, 1.5, '25', null])
    await send('focus', { ...start, minutes }, token, 409);
  await send('focus', { ...start, taskId: 'other' }, token, 409);
  const state = await send('focus', start, token);
  await send('focus', { action: 'cancel', id: 'other', version: 1 }, token, 409);
  const ended = await send(
    'focus',
    { action: 'cancel', id: state.state.focus.timer.id, version: 1 },
    token,
  );
  assert.equal(ended.state.focus.timer, null);
  assert.equal(ended.state.focus.history.length, 0);
  const fraud = await sync(cmd('finish'), cmd('claim', 'focus-0'));
  assert.equal(fraud.errors.length, 2);
  assert.equal(fraud.state.user.gold, 0);
});

test('breaks and ten-second preview never change totals', async (t) => {
  let now = Date.now();
  const { send, token } = await setup(t, () => now);
  let version = 0;
  for (const [mode, ms] of [
    ['short', 300000],
    ['long', 900000],
    ['demo', 10000],
  ]) {
    const data = await send('focus', { action: 'start', version: version++, mode }, token);
    assert.equal(data.state.focus.timer.duration, ms);
    now += ms;
    const finished = await send(
      'focus',
      { action: 'finish', id: data.state.focus.timer.id, version: version++ },
      token,
    );
    assert.equal(finished.state.focus.history.length, 0);
    assert.equal(finished.state.user.exp, 0);
  }
});

test('date boundaries, daily streaks, category and weekly totals', () => {
  const core = require('../src/focus-core');
  const rules = require('../src/rules');
  const s = rules.initial('模拟');
  const now = new Date('2026-01-05T12:00:00').getTime();
  for (let i = 0; i < 7; i++) {
    const start = now + i * 86400000;
    assert.equal(
      core.transition(
        s,
        { action: 'start', mode: 'study', minutes: 100, version: i * 2 },
        start,
        'r' + i,
        rules,
      ),
      null,
    );
    assert.equal(
      core.transition(
        s,
        { action: 'finish', id: 'r' + i, version: i * 2 + 1 },
        start + 6000000,
        'unused',
        rules,
      ),
      null,
    );
  }
  assert.ok(s.achievements.find((a) => a.id === 'focus-4').unlocked);
  assert.ok(s.achievements.find((a) => a.id === 'focus-2').unlocked);
  const stats = core.summary(s.focus.history, day, '2026-01-12');
  assert.equal(stats.weekly, 0);
  assert.equal(stats.month, 700);
  assert.equal(stats.categories.get('free'), 700);
  assert.equal(stats.past, 700);
  assert.equal(stats.streak, 7);
  assert.equal(core.summary(s.focus.history, day, '2026-01-13').streak, 0);
});
