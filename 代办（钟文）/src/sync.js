// Each browser profile keeps a durable outbox, partitioned by server account UUID.
function connectStar({ readGuest, saveGuest, render, notify }) {
  const $ = (id) => document.getElementById(id);
  const panel = $('account-panel');
  const form = $('account-form');
  const key = 'star.session.v1';
  const cacheKey = (id) => 'star.account.' + id;
  const uid = () =>
    Array.from(crypto.getRandomValues(new Uint8Array(16)), (n) =>
      n.toString(16).padStart(2, '0'),
    ).join('');
  let session = JSON.parse(sessionStorage.getItem(key) || 'null');
  let busy = false,
    expired = false,
    retry,
    message = '',
    lastDay = StarRules.day();
  const read = () => JSON.parse(localStorage.getItem(cacheKey(session.account)) || 'null');
  let cache = session && read();
  if (!cache) session = null;
  let current = cache?.state || readGuest();
  StarRules.refresh(current);

  function status(text) {
    if (text !== undefined) message = text;
    const disconnected = message.startsWith('连接或写入失败');
    const label = session
      ? session.name +
        ' · ' +
        (expired
          ? '请重新登录'
          : cache.ops.length
            ? cache.ops.length + ' 条待同步'
            : disconnected
              ? '离线'
              : '版本 ' + cache.revision)
      : '游客 · 仅本机';
    $('sync-label').textContent = label;
    $('account-name').textContent = label;
    $('sync-note').textContent = message;
    $('sync-now').hidden = !session || expired;
    $('sign-out').hidden = !session;
    form.hidden = !!session && !expired;
    $('btn-sync-data').textContent = session ? '账户与同步' : '登录 / 注册';
    $('btn-quick-evolve').style.display = session ? 'none' : '';
  }

  function use(next, redraw = true) {
    localStorage.setItem(cacheKey(session.account), JSON.stringify(next));
    cache = next;
    current = next.state;
    if (redraw) render(current);
    status();
  }

  let offset = 0;
  let focusBusy = false;
  async function focus(command) {
    if (focusBusy) return false;
    focusBusy = true;
    const active = session;
    try {
      if (!active) {
        const next = structuredClone(current);
        const reason = FocusCore.transition(next, command, Date.now(), uid(), StarRules);
        if (reason) throw Error(reason);
        saveGuest(next);
        current = next;
        render(current);
      } else {
        if (busy) return false;
        if (read().ops.length) await sync(false);
        if (session !== active) return false;
        if (expired) throw Error('请重新登录以继续专注');
        if (busy || read().ops.length) throw Error('请先连接服务器并同步待办');
        busy = true;
        try {
          const data = await request('focus', command, active.token);
          if (active !== session) return false;
          const latest = read();
          if (data.revision >= latest.revision)
            use({
              revision: data.revision,
              ops: latest.ops,
              state: replay(data.state, latest.ops),
            });
          if (data.error) throw Error(data.error);
        } finally {
          busy = false;
        }
      }
      return true;
    } catch (e) {
      if (e.status === 401) {
        expired = true;
        status('请重新登录');
      }
      if (command.action !== 'finish')
        notify(
          e instanceof TypeError || e.name === 'TimeoutError'
            ? '账户计时需要连接服务器'
            : e.message,
          'warning',
        );
      return false;
    } finally {
      focusBusy = false;
    }
  }

  async function request(endpoint, body, token) {
    const res = await fetch('/api/v1/' + endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: 'Bearer ' + token } : {}),
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(9000),
    });
    if (res.status === 204) return;
    if (!res.headers.get('content-type')?.includes('application/json'))
      throw Error('请通过后端服务打开页面');
    const data = await res.json();
    if (Number.isFinite(data.serverTime)) offset = data.serverTime - Date.now();
    if (endpoint === 'focus' && res.status === 409) return data;
    if (!res.ok) throw Object.assign(Error(data.error), { status: res.status });
    return data;
  }

  function schedule() {
    clearTimeout(retry);
    retry = setTimeout(() => sync(false), 450);
  }

  function dispatch(cmd) {
    const op = { ...cmd, key: uid(), date: StarRules.day() };
    if (['task', 'habit'].includes(cmd.kind)) op.id = uid();
    const base = session ? read() : null;
    const state = structuredClone(base?.state || current);
    StarRules.refresh(state);
    const reason = StarRules.apply(state, op);
    if (reason) {
      notify(reason, 'warning');
      return false;
    }
    try {
      if (session) {
        use({ ...base, state, ops: [...base.ops, op] }, false);
        schedule();
      } else {
        saveGuest(state);
        current = state;
      }
    } catch {
      notify('无法写入本地缓存，请先导出数据并检查空间', 'warning');
      return false;
    }
    return current;
  }

  function replay(state, ops) {
    for (const op of ops) StarRules.apply(state, op);
    StarRules.refresh(state);
    return state;
  }

  async function sync(manual) {
    if (busy || !session || expired) return;
    busy = true;
    const active = session;
    try {
      if (manual) status('同步中…');
      const before = read();
      const batch = before.ops.slice(0, 50);
      const data = await request('sync', { revision: before.revision, ops: batch }, active.token);
      if (active !== session) return;
      const latest = read();
      if (data.state && data.revision >= latest.revision) {
        // Retain edits made while the request was in flight.
        const sent = new Set(batch.map((o) => o.key));
        const ops = latest.ops.filter((o) => !sent.has(o.key));
        use({ revision: data.revision, state: replay(data.state, ops), ops });
      }
      if (cache.ops.length) schedule();
      if (data.errors.length) {
        const reason = data.errors.map((e) => e.reason).join('、');
        status('未应用：' + reason);
        notify(reason, 'warning');
      } else if (manual || batch.length || !message.startsWith('未应用')) {
        status('上次连接 ' + new Date().toLocaleTimeString());
        if (manual) notify(cache.ops.length ? '正在继续同步' : '已与服务器同步', 'success');
      }
    } catch (e) {
      if (active !== session) return;
      expired = e.status === 401;
      status(expired ? '请重新登录，待提交操作仍保存在此设备' : '连接或写入失败，稍后自动重试');
      if (manual) notify(message, 'warning');
    } finally {
      busy = false;
    }
  }

  function mount() {
    status();
    $('btn-sync-data').onclick = () => {
      if (location.protocol === 'file:')
        return notify('请启动后端并访问 http://localhost:8081', 'warning');
      panel.showModal();
    };
    $('close-account').onclick = () => panel.close();
    $('sync-now').onclick = () => sync(true);
    $('sign-out').onclick = async () => {
      if (busy) return notify('请等待同步结束');
      if (read().ops.length && !confirm('仍有未同步操作，将留在本机直到此账户再次登录。继续退出？'))
        return;
      busy = true;
      const old = session;
      try {
        await request('logout', {}, old.token);
      } catch {
        notify('仅在本机退出，远端会话可能仍有效', 'warning');
      }
      sessionStorage.removeItem(key);
      session = cache = null;
      expired = busy = false;
      current = readGuest();
      StarRules.refresh(current);
      render(current);
      status('');
      panel.close();
    };
    form.onsubmit = async (event) => {
      event.preventDefault();
      if (busy) return;
      busy = true;
      status('正在验证…');
      try {
        const data = await request(event.submitter.value, {
          name: $('login-name').value.trim(),
          password: $('login-password').value,
        });
        const next = { account: data.account, token: data.token, name: data.name };
        const saved = JSON.parse(localStorage.getItem(cacheKey(next.account)) || 'null');
        const ops = saved?.ops || [];
        const updated = { revision: data.revision, state: replay(data.state, ops), ops };
        localStorage.setItem(cacheKey(next.account), JSON.stringify(updated));
        sessionStorage.setItem(key, JSON.stringify(next));
        session = next;
        expired = false;
        use(updated);
        form.reset();
        panel.close();
        notify('欢迎，' + session.name, 'success');
        status('已连接');
        schedule();
      } catch (e) {
        status(e.status ? e.message : '登录失败，请检查服务连接和浏览器存储权限');
      } finally {
        busy = false;
      }
    };
    window.addEventListener('online', schedule);
    window.addEventListener('storage', (event) => {
      if (session && event.key === cacheKey(session.account) && event.newValue) {
        cache = read();
        current = cache.state;
        render(current);
        status();
      }
    });
    setInterval(() => {
      if (lastDay !== StarRules.day()) {
        lastDay = StarRules.day();
        StarRules.refresh(current);
        render(current);
      }
      sync(false);
    }, 15000);
    schedule();
  }
  return {
    mount,
    dispatch,
    focus,
    now: () => Date.now() + (session ? offset : 0),
    current: () => current,
    guest: () => !session,
  };
}
