# 星之契约 | 账户与多端同步

本说明更新 PROJECT_INTRO.md 中的后端规划。运行时使用 SQLite，schema.sql 保留为早期 MySQL 设计参考。

## 运行

建议安装 [Node.js 24 LTS](https://nodejs.org/)，无需安装 MySQL。源码版需要安装后端依赖。务必先解压到可写目录。

- **单机**　Windows 双击 start.cmd，保持终端开启，用浏览器访问 http://localhost:8081 。在左侧导航底部点击「登录 / 注册」。可用普通窗口和隐私窗口模拟两台设备。
- **局域网**　停止单机服务后，双击 start-lan.cmd。电脑使用 http://localhost:8081 ，手机连接同一可信 Wi-Fi，输入终端列出的电脑局域网地址。若无法连接，检查是否使用同一网段、路由器是否隔离客户端、系统防火墙是否允许专用网络访问。此模式监听所有网卡，使用明文 HTTP，只用临时演示密码，禁止直接暴露到公网。
- **源码方式**　在含 src 和 backend 的目录运行以下命令。第一条会按锁文件安装运行和测试依赖。演示包只运行应用可跳过第一条。使用 Ctrl+C 停止服务。

```sh
npm ci --prefix backend
node backend/server.js
```

运行测试用 `npm test --prefix backend`。端口占用时，可在 PowerShell 运行 `$env:PORT=8090; node backend/server.js`，浏览器改用相应端口。Node.js 部分版本会提示 SQLite 实验性警告。

直接打开 src/index.html 保留游客模式。同步仅接入同源浏览器版。Electron 和 Capacitor 仍是原有壳工程。不同来源的游客缓存相互独立，原 file 或静态站点的游客数据需回原入口访问。新账户从零开始，不上传游客数据。

## 功能与实现位置



| 可验收改动 | 原版 | 此版本与定位 |
|---|---|---|
| 用户与会话 | 固定模拟角色 | backend/server.js 支持注册、登录、退出、鉴权与独立账户 |
| 数据持久化 | 浏览器缓存，后端返回样例 | backend/sqlite.sql 保存账户快照、会话和操作回执 |
| 业务与奖励 | 各客户端直接修改金币与经验 | src/rules.js 定义任务、习惯、补卡、成就、灵宠和升级规则，服务端独立重算 |
| 同步与冲突 | 点击后直接显示成功 | src/sync.js 按账户缓存未确认操作，支持重连重试和手动同步 |
| 界面和统计 | 演示日期、固定周报 | src/index.html 接入账户面板、改名、删除、真实日期、日历和本周统计 |
| 质量保障 | 无对应联调测试 | backend/api.test.js、ui.test.js 和 fixture.js 覆盖接口和页面流程 |

## 答辩演示与验收

1. A 窗口注册，B 隐私窗口登录同一账户。A 新建优先级 1 的任务。等同步版本更新后，B 打开「账户与同步」点「立即同步」。
2. B 完成该任务。A 刷新同步，首次奖励为 35 EXP 和 20 金币，解锁首个成就。领取后检查另一端不能再次领取。
3. A 创建周期习惯，打卡并切换灵宠。B 同步后查看今日状态、金币与灵宠。
4. 保持 A 页面打开，用 Ctrl+C 暂停服务器，在 A 新增一项任务，观察「待同步」。重新启动原服务，等待最多一个轮询周期或手动同步，在 B 验证任务存在。
5. B 退出并注册不同用户名，验证新账户不显示 A 的任务。退出后原浏览器游客数据仍在。

## 接口与存储设计

接口前缀为 /api/v1，使用 JSON。除 register 和 login 外均要求 Authorization 请求头，格式为 Bearer 后接空格和 JWT。

| 方法与路径 | 输入 | 结果 |
|---|---|---|
| POST /register、POST /login | name、password | token、account、name、revision、state |
| GET /state | 无 | 账户进度及版本号 |
| POST /sync | revision、ops 数组（至多 50 项） | revision、errors 和必要时的 state |
| POST /logout | 空对象 | 204，撤销当前会话 |

用户名 2–24 位，密码 8–128 位。密码使用随机盐和 scrypt 派生后保存。JWT 有效期七天。accounts 以 UUID 区分账户，snapshot 存储用户、待办、习惯和成就 JSON。sessions 和 receipts 通过 account 外键关联，每个账户可以有多个会话和回执，回执联合主键为账户与操作编号。SQLite 文件和签名密钥自动生成在 backend/data，停止服务后备份整个目录，勿提交或分享。

每条操作含 32 位十六进制 key、kind 和 YYYY-MM-DD 本地日期 date。创建记录使用独立的 32 位十六进制 id。创建、完成任务的请求示例：

```json
{
  "revision": 0,
  "ops": [
    {"key":"11111111111111111111111111111111","kind":"task","id":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","title":"准备演示","priority":1,"attrKey":"focus","category":"study","due":"2026-12-27","date":"2026-12-27"},
    {"key":"22222222222222222222222222222222","kind":"complete","id":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","date":"2026-12-27"}
  ]
}
```

示例日期运行时换成当天。habit 创建习惯，rename 携带 previous 和 title，remove 删除，check 当天打卡，retry 补前一日，claim 领取成就，pet 和 stage 通过 value 设置物种与预览阶段。服务器只接受当日及此前 30 天内的操作。无效业务操作在 errors 中逐条说明，有效操作照常提交。400 表示格式错误，401 需重新登录，409 表示重名，429 表示短时访问过多。

## 测试结果与边界

Node.js 24.24.0 环境下 11 项接口与规则测试及 1 项 jsdom 页面联调通过。覆盖注册校验、会话撤销、账户隔离、重复奖励、并发新增与改名冲突、补卡和升级、非法操作、数据库重开，以及多个模拟页面之间的离线重试、打卡和退出。图形库未在 jsdom 加载，真实手机、局域网、防火墙和 WebGL 外观仍需实机验收。

- 客户端按操作增量上传，约 15 秒查询一次版本，版本变化后下载完整快照。同名记录按 ID 区分，改名时旧标题不匹配则拒绝，删除后迟到的修改不会恢复记录，宠物偏好按服务端接收顺序覆盖。
- 离线指已打开页面可以持续编辑，未提供断网冷启动。登录令牌存于当前标签页，关闭后可能需要重登。缓存和未提交操作按账户保存在当前来源的 localStorage，退出不清除，勿在公用电脑处理敏感数据。清除浏览器数据会丢失尚未同步的操作。
- 使用一致的设备日期和时区。允许断网补交，不能证明真实完成时间。周报按仍保留的记录计算。账户快照和操作回执适合小组演示规模，大规模部署还要处理回执归档、HTTPS 和数据库备份。
