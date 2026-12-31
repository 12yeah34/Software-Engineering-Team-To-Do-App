# Software-Engineering-Team-To-Do-App
A To-do app developed by a team from SCUT.

## 运行星之契约

进入应用目录，使用 Node.js 24 安装后端依赖并启动同源 Web 服务。无需另外安装数据库。

```sh
cd "代办（钟文）"
npm ci --prefix backend
npm test --prefix backend
node backend/server.js
```

打开 http://localhost:8081/ ，或从 http://localhost:8081/#focus 进入番茄钟。默认仅允许本机访问。Windows 也可运行应用目录中的 start.cmd。

- [账户、离线待办和同步接口](代办（钟文）/docs/SYNC.md)
- [番茄钟、统计、设计图和测试](代办（钟文）/docs/FOCUS.md)
- [桌面及移动端原有打包说明](代办（钟文）/README.md)

账户服务仅接入同源浏览器版。请勿共享 backend/data 中的账户数据库和签名密钥。仓库中的旧版压缩包不参与构建。

### 项目优化说明
- 补充代码注释，提升代码可读性
- 规范变量命名，统一整体代码风格
- 完善使用文档，补充功能说明
