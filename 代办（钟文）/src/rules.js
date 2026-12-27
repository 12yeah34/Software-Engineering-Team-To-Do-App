// Browser and server run the same rules. Only the server commits account rewards.
const focusEngine = typeof module !== 'undefined' ? require('./focus-core') : FocusCore;
const StarRules = (() => {
  const day = (offset = 0, base = new Date()) => {
    const d = typeof base === 'string' ? new Date(base + 'T12:00:00') : new Date(base);
    d.setDate(d.getDate() + offset);
    return [
      d.getFullYear(),
      String(d.getMonth() + 1).padStart(2, '0'),
      String(d.getDate()).padStart(2, '0'),
    ].join('-');
  };
  const validDate = (d) => typeof d === 'string' && /^\d{4}-\d\d-\d\d$/.test(d) && day(0, d) === d;
  const attrs = ['focus', 'execution', 'discipline', 'stamina'];
  const species = ['cat', 'dog', 'tiger', 'bunny'];
  const achievements = [
    {
      id: 'ach-1',
      title: '探险启程',
      desc: '完成首个冒险待办任务',
      icon: '🌟',
      unlocked: true,
      claimed: true,
      expReward: 50,
      goldReward: 20,
    },
    {
      id: 'ach-2',
      title: '持之以恒 · 锋芒初露',
      desc: '任意习惯连续打卡达到5天',
      icon: '🔥',
      unlocked: true,
      claimed: false,
      expReward: 100,
      goldReward: 50,
    },
    {
      id: 'ach-3',
      title: '高效执行官',
      desc: '单日完成 5 个待办事项',
      icon: '⚡',
      unlocked: false,
      claimed: false,
      expReward: 120,
      goldReward: 60,
    },
    {
      id: 'ach-4',
      title: '自律大师',
      desc: '四维属性中的【自律】达到25点',
      icon: '🛡️',
      unlocked: false,
      claimed: false,
      expReward: 150,
      goldReward: 80,
    },
    {
      id: 'ach-5',
      title: '神兽降临',
      desc: '角色等级达到 Lv.5 解锁三阶星辉幻翼',
      icon: '🦅',
      unlocked: false,
      claimed: false,
      expReward: 300,
      goldReward: 150,
    },
    {
      id: 'ach-6',
      title: '财富初成',
      desc: '角色金币累计突破 200 枚',
      icon: '💰',
      unlocked: false,
      claimed: false,
      expReward: 80,
      goldReward: 50,
    },
  ];

  function initial(name) {
    return {
      user: {
        name,
        level: 1,
        exp: 0,
        gold: 0,
        maxExp: 100,
        retryTickets: 2,
        petSpecies: 'cat',
        previewStage: 0,
        attributes: Object.fromEntries(attrs.map((k) => [k, 0])),
      },
      tasks: [],
      habits: [],
      achievements: achievements.map((a) => ({ ...a, unlocked: false, claimed: false })),
    };
  }

  function refresh(s, today = day()) {
    focusEngine.prepare(s);
    for (const h of s.habits) {
      const dates = new Set(h.history);
      h.todayChecked = dates.has(today);
      let cursor = h.todayChecked ? today : day(-1, today);
      h.streakDays = 0;
      while (dates.has(cursor)) {
        h.streakDays++;
        cursor = day(-1, cursor);
      }
      h.maxStreak = Math.max(h.maxStreak, h.streakDays);
    }
  }

  function credit(s, reward, date) {
    const u = s.user;
    u.exp += reward.expReward;
    u.gold += reward.goldReward;
    for (const [key, value] of Object.entries(reward.attrBoost || {})) u.attributes[key] += value;
    while (u.exp >= u.maxExp) {
      u.exp -= u.maxExp;
      u.maxExp = Math.round(u.maxExp * 1.25);
      u.level++;
      u.gold += 50;
      u.retryTickets++;
      for (const key of attrs) u.attributes[key] += 2;
    }
    const goals = [
      s.tasks.some((t) => t.completed),
      s.habits.some((h) => h.maxStreak >= 5),
      s.tasks.filter((t) => t.completeTime === date).length >= 5,
      u.attributes.discipline >= 25,
      u.level >= 5,
      u.gold >= 200,
    ];
    for (const a of s.achievements) a.unlocked ||= !!goals[Number(a.id.slice(4)) - 1];
  }

  // Returns a reason for a rejected command. No client-provided balances are accepted.
  function apply(s, op, today = day()) {
    const { id, kind, date } = op;
    if (!validDate(date) || date > today || date < day(-30, today))
      return '日期超出可同步的 30 天范围';
    const tasks = s.tasks;
    const habits = s.habits;
    const task = tasks.find((t) => t.id === id);
    const habit = habits.find((h) => h.id === id);
    const title = typeof op.title === 'string' ? op.title.trim() : '';
    let reward;
    switch (kind) {
      case 'task':
      case 'habit': {
        if (typeof id !== 'string' || !/^[a-f0-9]{32}$/.test(id) || habit || task)
          return '记录编号冲突';
        if (
          !title ||
          title.length > 100 ||
          !attrs.includes(op.attrKey) ||
          !['study', 'health', 'work', 'default'].includes(op.category)
        )
          return '请填写有效标题和分类';
        const entry = {
          id,
          title,
          category: op.category,
          createTime: date,
          attrBoost: { [op.attrKey]: 2 },
        };
        if (kind === 'habit') {
          habits.push({
            ...entry,
            history: [],
            maxStreak: 0,
            streakDays: 0,
            todayChecked: false,
            expReward: 25,
            goldReward: 12,
          });
        } else {
          const p = op.priority;
          if (![1, 2, 3, 4].includes(p) || !validDate(op.due)) return '优先级或日期无效';
          tasks.unshift({
            ...entry,
            type: 1,
            priority: p,
            dueDate: op.due,
            completed: false,
            expReward: [0, 35, 30, 20, 20][p],
            goldReward: p === 1 ? 20 : 12,
          });
        }
        break;
      }
      case 'rename': {
        const row = task || habit;
        if (!row || row.title !== op.previous) return '其他设备已修改或删除此项，已保留服务器版本';
        if (!title || title.length > 100) return '标题需为 1 至 100 个字符';
        row.title = title;
        break;
      }
      case 'remove':
        if (!task && !habit) return '记录已删除';
        s.tasks = tasks.filter((t) => t.id !== id);
        s.habits = habits.filter((h) => h.id !== id);
        break;
      case 'complete':
        if (!task || task.completed) return '任务已完成或已删除';
        task.completed = true;
        task.completeTime = date;
        reward = task;
        break;
      case 'check':
      case 'retry': {
        const stamp = kind === 'retry' ? day(-1, date) : date;
        if (!habit || habit.history.includes(stamp)) return '习惯已删除或该日已打卡';
        if (stamp < habit.createTime) return '不能补签习惯创建前的日期';
        if (kind === 'retry' && !s.user.retryTickets) return '补卡券不足';
        habit.history.push(stamp);
        refresh(s, date);
        if (kind === 'retry') {
          s.user.retryTickets--;
          (habit.retries ||= []).push(stamp);
          reward = { expReward: 15, goldReward: 8 };
        } else {
          const multiplier = habit.streakDays >= 30 ? 1.5 : habit.streakDays >= 7 ? 1.2 : 1;
          reward = {
            ...habit,
            expReward: Math.floor(habit.expReward * multiplier),
            goldReward: Math.floor(habit.goldReward * multiplier),
          };
        }
        refresh(s, today);
        break;
      }
      case 'claim':
        reward = s.achievements.find((a) => a.id === id);
        if (!reward?.unlocked || reward.claimed) return '成就未解锁或已领取';
        reward.claimed = true;
        break;
      case 'pet':
        if (!species.includes(op.value)) return '未知灵宠';
        s.user.petSpecies = op.value;
        break;
      case 'stage':
        if (![0, 1, 2, 3, 4].includes(op.value)) return '未知阶段';
        s.user.previewStage = op.value;
        break;
      default:
        return '未知操作';
    }
    if (reward) credit(s, reward, date);
    return null;
  }
  return { day, apply, initial, refresh, credit };
})();
if (typeof module !== 'undefined') module.exports = StarRules;
