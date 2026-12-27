# 星之契约番茄钟与统计模块

**本次开发范围**　从一项待办进入专注计时，在多台设备间接续同一轮计时，完成后结算成长奖励，并用真实记录展示学习投入。重点验证两个问题：如何排除暂停时间，以及如何处理两台设备同时领奖。

## 1　答辩演示

需要 Node.js 24。解压演示包，双击 start.cmd，打开 http://localhost:8081 。手机演示请先停止单机版，双击 start-lan.cmd，按终端中显示的局域网地址访问。仅限可信网络，HTTP 明文传输，请使用演示密码。源码版在应用目录运行 `npm ci --prefix backend` 后执行 `node backend/server.js`。

| 时间 | 操作 | 可以观察到的结果 |
|---|---|---|
| 0–15 秒 | 在「番茄钟」选择「演示 10 秒」并开始 | 圆环与页面标题同步倒计时，结束后不改变统计和奖励 |
| 15–30 秒 | 新建「小组答辩准备」，点击该待办旁的「专注」，在数字框填 1 | 自动关联该待办，预览 1 EXP 奖励 |
| 30–55 秒 | 启动，暂停并刷新。用第二个窗口登录同一账户，进入专注页继续 | 暂停期间剩余时间不减少。另一端可以接续，原窗口可点「立即同步」 |
| 55–110 秒 | 计时期间切到其他页面，回到「番茄钟」等待结束 | 新增 1 分钟、1 轮和 1 EXP。首次正式专注解锁「初入心流」；任务仍由用户确认完成 |
| 110–130 秒 | 点击「查看周报」，展示两端进度，再去成就墙领取奖励 | 今日、本周、本月分钟数增加，热力图和分类分布更新。另一端不能重复领取 |

**1 分钟只增加 1 EXP**。金币每满 2 分钟加 1，专注属性每满 10 分钟加 1，均在单轮内向下取整。正式专注可选 1–120 整数分钟。25 分钟可获得 25 EXP、12 金币和 2 点专注属性。每天每完成 4 轮推荐长休息 15 分钟，其余轮次推荐短休息 5 分钟，休息需手动开始。

## 2　模块与验证方法

| 模块 | 实现位置 | 验收依据 |
|---|---|---|
| 账户、同步、持久化 | backend/server.js、backend/sqlite.sql、src/sync.js | 账户隔离、离线任务队列、重试去重，详见 SYNC.md |
| 番茄钟与跨端控制 | src/focus-core.js、src/sync.js、backend/server.js | 服务端时钟、轮次 ID、版本检查、暂停恢复、事务结算 |
| 任务与角色成长 | src/index.html、src/rules.js、src/focus-core.js | 关联任务、专注经验、5 项新成就、一次性领奖 |
| 分析与展示 | src/focus.js、src/focus.css | 周度柱图、分类环图、28 天热力图、14 天待办趋势、近期记录 |
| 自动化验证 | backend/api.test.js、backend/fixture.js、backend/ui.test.js | 可控测试时钟与独立临时库、多会话页面联调 |

## 3　UML 状态图

以下图可在支持 Mermaid 的 Markdown 查看器或 GitHub 中渲染。

```mermaid
stateDiagram-v2
    [*] --> Idle
    state "空闲" as Idle
    state "运行" as Running
    state "暂停" as Paused
    state "到时待确认" as Pending
    state "结算" as Settle
    Idle --> Running: start
    Running --> Paused: pause 保存剩余时长
    Paused --> Running: resume 重设起点
    Running --> Idle: cancel
    Paused --> Idle: cancel
    Running --> Pending: 剩余为零
    Pending --> Pending: 断网后重试
    Pending --> Settle: finish 校验时间与版本
    Settle --> Idle: 事务提交
```

## 4　双端结算时序图

```mermaid
sequenceDiagram
    participant A as 电脑
    participant S as Express
    participant D as SQLite
    participant B as 手机
    A->>S: start / version 0
    S->>D: 存储计时器及服务端时间
    S-->>A: timer.id / version 1
    B->>S: sync
    S-->>B: 同一计时器 / version 1
    A->>S: finish / version 1
    S->>D: BEGIN IMMEDIATE
    S->>S: 校验版本、轮次和剩余时间
    S->>D: 历史、奖励、清空计时器、版本递增并提交
    S-->>A: 200 / version 2
    B->>S: finish / version 1
    S-->>B: 409 / 最新快照，客户端恢复一致
```

## 5　数据库与接口

```mermaid
erDiagram
    ACCOUNTS ||--o{ SESSIONS : owns
    ACCOUNTS ||--o{ RECEIPTS : deduplicates
    ACCOUNTS {
      TEXT id PK
      TEXT name UK
      TEXT salt
      TEXT digest
      TEXT snapshot
      INTEGER revision
    }
    SESSIONS {
      TEXT id PK
      TEXT account FK
      INTEGER expires
    }
    RECEIPTS {
      TEXT account PK,FK
      TEXT operation PK
      TEXT reason
    }
```

账户快照新增 focus 对象。旧快照读取时自动补齐缺失字段，不覆盖已有任务和等级。timer 为空或单个对象，保存轮次编号、模式、任务快照、总时长、剩余毫秒和本段起点。history 保存正式专注的结束日期、分钟、任务编号、当时标题和分类。任务改名或删除不会改变已有专注历史。version 为计时版本，独立于全局 revision，普通待办修改不会使计时控制失效。

**POST /api/v1/focus** 使用 Bearer JWT。启动请求包含 action=start、version、mode、minutes 和可选 taskId。mode 支持 study、short、long、demo；后续 pause、resume、cancel、finish 均带当前 id 和 version。成功返回 200、serverTime、revision 和 state；401 需要登录；409 携带原因及当前快照。通用 sync 接口不能发放专注奖励。

统计口径为结束日期所属自然日、周一开始的自然周和自然月。分类环图展示所有已完成专注的累计分钟，待办折线图只统计仍然保留的完成记录。5 个新成就对应首次完成、单轮至少 45 分钟、累计 10 小时、累计 100 小时、连续 7 天。

## 6　测试记录与限制

在 Node.js 24.24.0 下执行 `npm ci --prefix backend`、`npm test --prefix backend`。测试使用临时 SQLite 数据库，计时用例通过测试时钟推进，不修改系统时间。

| 测试组 | 用例数 | 结果 |
|---|---:|---|
| 账户、重复操作、并发修改、补签、鉴权、持久化等回归 | 7 | 通过 |
| 计时校验、暂停恢复、设备重复结算与成就防重 | 1 | 通过 |
| 无效时长、任务、旧版本、取消与非法发奖 | 1 | 通过 |
| 休息和演示零奖励 | 1 | 通过 |
| 跨周与累计、连续天数、分类汇总 | 1 | 通过 |
| jsdom 多会话任务、重连、打卡、专注接续与统计 | 1 | 通过 |

账户计时的启动、暂停、继续、放弃和结算需要连接服务。断网期间已开始的计时继续走，到时恢复连接后由打开的页面请求结算。关闭所有页面后需重新打开并登录才能结算。服务端可以核验经过时长，不能判断用户是否真正学习。游客使用本机时间，数据不会自动转入账户。新版本的真实手机布局、局域网和 3D 外观仍需实机验证。
