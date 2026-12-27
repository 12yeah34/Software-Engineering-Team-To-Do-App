function mountFocus(client, notify) {
  const $ = (id) => document.getElementById('fc-' + id);
  const title = document.title;
  const day = StarRules.day;
  const modes = { study: '专注', short: '短休息', long: '长休息', demo: '演示' };
  const categories = {
    work: '工作开发',
    health: '运动健康',
    study: '学习研究',
    default: '默认清单',
    free: '自由专注',
  };
  const colors = ['#5eead4', '#a5b4fc', '#fbbf24', '#fb7185', '#60a5fa'];
  const mins = (n) =>
    n < 60 ? n + ' 分钟' : Math.floor(n / 60) + ' 时' + (n % 60 ? ' ' + (n % 60) + ' 分' : '');
  const clock = (t) =>
    new Date(t).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false });
  const time = (ms) => {
    const secs = Math.ceil(ms / 1000);
    return [Math.floor(secs / 60), secs % 60].map((n) => String(n).padStart(2, '0')).join(':');
  };
  function add(parent, tag, text = '', cls = '') {
    const node = document.createElement(tag);
    node.textContent = text;
    node.className = cls;
    parent.appendChild(node);
    return node;
  }
  function kpis(id, values) {
    const root = $(id);
    root.replaceChildren();
    for (const [name, value] of values) {
      const block = add(root, 'div');
      add(block, 'small', name);
      add(block, 'b', String(value));
    }
  }
  function trend() {
    const values = Array.from({ length: 14 }, (_, i) => day(i - 13)).map(
      (date) => client.current().tasks.filter((t) => t.completed && t.completeTime === date).length,
    );
    const max = Math.max(1, ...values);
    const points = values.map((v, i) => [17 + i * 42, 98 - (70 * v) / max]);
    $('trend-start').textContent = day(-13);
    $('total').textContent = '共 ' + values.reduce((a, b) => a + b, 0) + ' 项';
    // Coordinates and labels below are computed exclusively from counts.
    $('trend').innerHTML =
      '<path d="M17 28H563 M17 63H563 M17 98H563" stroke="#334059" stroke-dasharray="4 4"/>' +
      '<polyline fill="none" stroke="#a5b4fc" stroke-width="2.5" points="' +
      points.map((p) => p.join(',')).join(' ') +
      '"/>' +
      points
        .map(
          ([x, y], i) =>
            '<circle cx="' +
            x +
            '" cy="' +
            y +
            '" r="4" fill="#a5b4fc"/><text x="' +
            x +
            '" y="' +
            (y - 10) +
            '" font-size="13" text-anchor="middle" fill="#ced7ef">' +
            values[i] +
            '</text>',
        )
        .join('');
  }
  function charts(history) {
    trend();
    const stats = FocusCore.summary(history, day);
    const { today, week, weekly, start, past, month, streak, totals, categories: groups } = stats;
    const count = history.filter((r) => r.date === day()).length;
    kpis('today', [
      ['今日分钟', today],
      ['今日轮次', count],
      ['连续天数', streak],
      ['累计分钟', stats.minutes],
    ]);
    kpis('kpis', [
      ['今日分钟', today],
      ['本周分钟', weekly],
      ['本月分钟', month],
      ['最长连续天数', stats.longest],
    ]);
    $('period').textContent = start + ' 至 ' + day(6, start);
    $('history').replaceChildren();
    if (!history.length) add($('history'), 'p', '完成一轮后，这里会显示任务、时间和时长。');
    for (const row of history.slice(-6).reverse()) {
      const line = add($('history'), 'div', '', 'entry');
      add(line, 'span', row.title).title = row.title;
      add(line, 'span', row.date.slice(5) + ' ' + clock(row.ended) + ' · ' + mins(row.minutes));
    }
    $('bars').replaceChildren();
    const max = Math.max(1, ...week);
    week.forEach((v, i) => {
      const col = add($('bars'), 'div');
      add(col, 'span', v || '–');
      const bar = add(col, 'i');
      bar.style.height = (95 * v) / max + 'px';
      if (!v) bar.style.background = '#34415a';
      add(col, 'span', '一二三四五六日'[i]);
    });
    let cursor = 0;
    const segments = [];
    $('legend').replaceChildren();
    Array.from(groups.entries())
      .sort((a, b) => b[1] - a[1])
      .forEach(([key, value], i) => {
        const next = cursor + (value / stats.minutes) * 100;
        segments.push(colors[i] + ' ' + cursor + '% ' + next + '%');
        cursor = next;
        const line = add($('legend'), 'p');
        add(line, 'i').style.background = colors[i];
        add(line, 'span', categories[key]);
        add(line, 'strong', mins(value));
      });
    if (!segments.length) add($('legend'), 'p', '等待首轮专注');
    $('wheel').style.background = segments.length
      ? 'conic-gradient(' + segments.join(',') + ')'
      : '#2d3b53';
    $('wheel').firstElementChild.textContent = history.length + ' 轮';
    $('range').textContent = day(-27) + ' 至 ' + day();
    $('heat').replaceChildren();
    for (let i = -27; i <= 0; i++) {
      const d = day(i),
        n = totals.get(d) || 0;
      const cell = add($('heat'), 'i');
      cell.style.background = n >= 60 ? '#5eead4' : n >= 25 ? '#229b95' : n ? '#24646a' : '#2a384e';
      cell.title = d + ' · ' + mins(n);
      cell.onclick = cell.onmouseenter = () => {
        $('detail').textContent = cell.title;
      };
      if (i === 0) cell.onclick();
    }
    const best = week.indexOf(max);
    $('insight').textContent = weekly
      ? '本周已有 ' +
        week.filter(Boolean).length +
        ' 天专注，周' +
        '一二三四五六日'[best] +
        ' 最长（' +
        mins(max) +
        '）。上周共 ' +
        mins(past) +
        '，本周已完成 ' +
        mins(weekly) +
        '。'
      : '本周还没有完成的专注记录。可以先选一条待办，从 25 分钟开始。';
  }

  let mode = 'study',
    working = false,
    retryAt = 0,
    owner = null;
  const minutes = () => Number($('min').value);
  const duration = () =>
    mode === 'study' ? minutes() * 60000 : { short: 300000, long: 900000, demo: 10000 }[mode];
  const current = () => client.current().focus || FocusCore.prepare(client.current());
  function draw() {
    const state = client.current();
    if (owner !== state.user.name + '|' + client.guest()) {
      owner = state.user.name + '|' + client.guest();
      $('feedback').textContent = '';
      mode = 'study';
      retryAt = 0;
    }
    const { timer, history } = current();
    if (timer) mode = timer.mode;
    const selected = $('task').value;
    $('task').replaceChildren(new Option('自由专注', ''));
    for (const t of state.tasks.filter((t) => !t.completed))
      $('task').add(new Option(t.title, t.id));
    if (state.tasks.some((t) => !t.completed && t.id === selected)) $('task').value = selected;
    charts(history);
    controls();
    tick();
  }
  function controls() {
    const t = current().timer;
    $('options').hidden = !!t || mode !== 'study';
    $('modes').hidden = !!t;
    $('cancel').hidden = !t;
    $('main').textContent = !t ? '开始' + modes[mode] : t.since === null ? '继续' : '暂停';
    $('name').textContent = mode === 'study' ? t?.title || '' : modes[mode];
    const n = t ? t.duration / 60000 : minutes();
    $('tip').textContent =
      mode === 'demo'
        ? '10 秒体验倒计时。演示不计入统计，也不发放奖励。'
        : mode !== 'study'
          ? '放松眼睛，起身活动一下。休息结束后可开始下一轮。'
          : !Number.isInteger(n) || n < 1 || n > 120
            ? '请输入 1–120 的整数分钟。'
            : '完成奖励：' +
              n +
              ' EXP · ' +
              Math.floor(n / 2) +
              ' 金币 · 专注属性 +' +
              Math.floor(n / 10) +
              (client.guest() ? '。仅保存到本机。' : '。由服务器计时结算。');
    for (const btn of document.querySelectorAll('[data-mode]'))
      btn.setAttribute('aria-pressed', String(btn.dataset.mode === mode));
    for (const btn of document.querySelectorAll('[data-min]'))
      btn.setAttribute('aria-pressed', String(+btn.dataset.min === minutes()));
  }
  function tick() {
    const t = current().timer;
    const ms = t ? FocusCore.left(t, client.now()) : duration();
    const label = Number.isFinite(ms) && ms > 0 && ms <= 7200000 ? time(ms) : '00:00';
    $('time').textContent = label;
    $('badge').textContent = t ? label : '';
    document.title = t ? label + ' · ' + modes[t.mode] : title;
    $('ring').style.strokeDashoffset = t ? 100 * (1 - ms / t.duration) : 0;
    $('phase').textContent = !t
      ? '准备开始'
      : !ms
        ? '正在结算'
        : t.since === null
          ? '已暂停'
          : modes[t.mode] + '中';
    $('end').textContent =
      t?.since != null
        ? '预计 ' + clock(Date.now() + ms) + ' 结束'
        : !t
          ? '选择时长后开始'
          : '可随时继续';
    if (t && ms === 0 && !working && Date.now() >= retryAt) action('finish');
  }
  async function action(kind) {
    if (working) return;
    const { timer, version } = current();
    working = true;
    $('main').disabled = $('cancel').disabled = true;
    try {
      const ok = await client.focus({
        action: kind,
        id: timer?.id,
        version,
        mode,
        minutes: minutes(),
        taskId: $('task').value,
      });
      if (!ok) {
        if (kind === 'finish' && current().timer?.id === timer?.id) {
          retryAt = Date.now() + 5000;
          $('feedback').textContent = '等待服务器确认，5 秒后重试。请检查账户登录状态。';
        } else if (kind !== 'finish')
          $('feedback').textContent = '操作未生效，请确认同步状态后重试。';
        return;
      }
      $('feedback').textContent = '';
      retryAt = 0;
      if (kind === 'finish') {
        const formal = timer.mode === 'study';
        const text = formal ? '本轮专注已完成，奖励已到账。' : modes[timer.mode] + '结束。';
        $('feedback').textContent = text;
        notify(text, 'success');
        if (formal && typeof confetti === 'function') confetti({ particleCount: 55, spread: 65 });
        mode = formal
          ? current().history.filter((r) => r.date === day()).length % 4
            ? 'short'
            : 'long'
          : 'study';
      }
    } finally {
      working = false;
      $('main').disabled = $('cancel').disabled = false;
      controls();
    }
  }
  $('main').onclick = () =>
    action(!current().timer ? 'start' : current().timer.since === null ? 'resume' : 'pause');
  $('cancel').onclick = () => {
    if (confirm('放弃本轮？本轮不会计入统计或发放奖励。')) action('cancel');
  };
  $('report').onclick = () => document.querySelector('[data-tab="tab-stats"]').click();
  for (const btn of document.querySelectorAll('[data-mode]'))
    btn.onclick = () => {
      if (working || current().timer) return;
      mode = btn.dataset.mode;
      $('feedback').textContent = '';
      controls();
      tick();
    };
  for (const btn of document.querySelectorAll('[data-min]'))
    btn.onclick = () => {
      $('min').value = btn.dataset.min;
      controls();
      tick();
    };
  $('min').oninput = () => {
    controls();
    tick();
  };
  document.getElementById('task-list-container').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-focus-task]');
    if (!btn) return;
    if (!current().timer) {
      mode = 'study';
      $('task').value = btn.dataset.focusTask;
      controls();
      tick();
    }
    document.querySelector('[data-tab="tab-focus"]').click();
    document.getElementById('tab-focus').scrollIntoView?.({ block: 'nearest' });
  });
  setInterval(tick, 500);
  draw();
  return draw;
}
