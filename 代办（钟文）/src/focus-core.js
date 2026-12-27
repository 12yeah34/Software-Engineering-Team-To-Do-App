// The server supplies now and a new opaque timer ID. Guest mode uses local time.
const FocusCore = (() => {
  const badges = [
    ['初入心流', '完成第一轮正式专注', '🌱', 15, 8],
    ['心无旁骛', '单轮专注至少 45 分钟', '🎧', 45, 20],
    ['自律先锋', '累计专注 10 小时', '🌠', 100, 50],
    ['时间管理大师', '累计专注 100 小时', '🏆', 300, 150],
    ['坚持不懈', '连续 7 天完成专注', '🔥', 120, 60],
  ];
  function prepare(s) {
    s.focus ||= { timer: null, history: [], version: 0 };
    badges.forEach(([title, desc, icon, expReward, goldReward], i) => {
      const id = 'focus-' + i;
      if (!s.achievements.some((a) => a.id === id))
        s.achievements.push({
          id,
          title,
          desc,
          icon,
          expReward,
          goldReward,
          unlocked: false,
          claimed: false,
        });
    });
    return s.focus;
  }
  function left(timer, now) {
    return Math.max(
      0,
      timer.remaining - (timer.since === null ? 0 : Math.max(0, now - timer.since)),
    );
  }
  function summary(history, day, today = day()) {
    const totals = new Map(),
      categories = new Map();
    let longest = 0,
      minutes = 0;
    for (const row of history) {
      minutes += row.minutes;
      totals.set(row.date, (totals.get(row.date) || 0) + row.minutes);
      categories.set(row.category, (categories.get(row.category) || 0) + row.minutes);
    }
    const dates = [...totals.keys()].sort();
    let run = 0,
      previous;
    for (const date of dates) {
      run = previous === day(-1, date) ? run + 1 : 1;
      longest = Math.max(longest, run);
      previous = date;
    }
    const streak = previous === today || previous === day(-1, today) ? run : 0;
    const start = day(-((new Date(today + 'T12:00:00').getDay() + 6) % 7), today);
    const week = Array.from({ length: 7 }, (_, i) => totals.get(day(i, start)) || 0);
    const sum = (values) => values.reduce((a, b) => a + b, 0);
    const past = sum(week.map((_, i) => totals.get(day(i - 7, start)) || 0));
    const month = sum(
      dates.filter((d) => d.slice(0, 7) === today.slice(0, 7)).map((d) => totals.get(d)),
    );
    return {
      minutes,
      totals,
      categories,
      longest,
      streak,
      week,
      start,
      past,
      month,
      weekly: sum(week),
      today: totals.get(today) || 0,
    };
  }

  function transition(s, cmd, now, id, rules) {
    const focus = prepare(s),
      timer = focus.timer;
    if (cmd.version !== focus.version) return '计时状态已更新，请检查后再操作';
    if (cmd.action === 'start') {
      if (timer) return '已有计时进行中';
      const { mode, minutes, taskId } = cmd;
      if (!['study', 'short', 'long', 'demo'].includes(mode)) return '计时模式无效';
      const task =
        mode === 'study' && taskId ? s.tasks.find((t) => t.id === taskId && !t.completed) : null;
      if (mode === 'study' && taskId && !task) return '关联任务已完成、删除或尚未同步';
      if (mode === 'study' && (!Number.isInteger(minutes) || minutes < 1 || minutes > 120))
        return '专注时长须为 1–120 整数分钟';
      const duration =
        mode === 'study' ? minutes * 60000 : { short: 300000, long: 900000, demo: 10000 }[mode];
      focus.timer = {
        id,
        mode,
        duration,
        remaining: duration,
        since: now,
        taskId: task?.id || null,
        title: task?.title || '自由专注',
        category: task?.category || 'free',
      };
    } else {
      if (!timer || cmd.id !== timer.id) return '本轮已结束或已切换';
      const remaining = left(timer, now);
      switch (cmd.action) {
        case 'pause':
          if (!remaining || timer.since === null) return '当前不能暂停';
          timer.remaining = remaining;
          timer.since = null;
          break;
        case 'resume':
          if (timer.since !== null) return '当前未暂停';
          timer.since = now;
          break;
        case 'cancel':
          focus.timer = null;
          break;
        case 'finish': {
          if (remaining || timer.since === null) return '计时尚未结束';
          if (timer.mode === 'study') {
            const minutes = timer.duration / 60000;
            const ended = timer.since + timer.remaining;
            const date = rules.day(0, new Date(ended));
            const reward = {
              expReward: minutes,
              goldReward: Math.floor(minutes / 2),
              attrBoost: { focus: Math.floor(minutes / 10) },
            };
            focus.history.push({
              id: timer.id,
              date,
              ended,
              minutes,
              taskId: timer.taskId,
              title: timer.title,
              category: timer.category,
            });
            rules.credit(s, reward, date);
            const stats = summary(focus.history, rules.day, date);
            const achieved = [
              true,
              minutes >= 45,
              stats.minutes >= 600,
              stats.minutes >= 6000,
              stats.longest >= 7,
            ];
            achieved.forEach((value, i) => {
              if (value) s.achievements.find((a) => a.id === 'focus-' + i).unlocked = true;
            });
          }
          focus.timer = null;
          break;
        }
        default:
          return '未知计时操作';
      }
    }
    focus.version++;
    return null;
  }
  return { prepare, transition, summary, left };
})();
if (typeof module !== 'undefined') module.exports = FocusCore;
