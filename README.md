# 局域网五子棋（gomoku-lan）

一个面向家庭/办公室局域网的多人在线五子棋项目。支持创建房间、双人对弈、观战、实时文字与语音消息；服务端权威判定棋局，聊天内容仅内存转发，不保存聊天历史或语音文件。

> 当前状态：第一阶段开发中（MVP）。请以本仓库实际实现和测试结果为准；未实现的功能会在下方明确标记，不应视为已交付。

## 功能规划

- [x] Docker Compose 一键启动基础服务
- [x] 15×15 棋盘、轮流落子、胜负判定（服务端）、最后一步高亮及每步 60 秒倒计时（超时判负）
- [x] 房间创建/加入/主动离开、房间成员和观战位；离开时自动转移房主，进行中离开判负；30 分钟无活动自动关闭
- [x] Socket.IO 实时同步
- [x] 实时文字消息（仅在线转发，不写数据库）
- [x] 按住录音、松开试听、确认发送/取消；语音最长 60 秒、最大 2 MB，服务端仅内存转发
- [x] 悔棋、和棋、再来一局协商及认输
- [x] 60 秒内断线重连恢复玩家座位与棋局状态；重连凭证成功使用后轮换，断线期间聊天/操作不排队补发，聊天记录不恢复
- [x] SQLite 保存完赛棋局与棋谱，提供最近对局、胜负统计和逐手棋盘回放（支持上/下一手与自动播放）
- [ ] 管理后台、可配置权限管理和更完整的限流/安全策略
- [ ] 内置 HTTPS 证书方案及 iOS Safari 实机兼容性验证（麦克风需 HTTPS 安全上下文）

## 快速启动

需要 Docker Engine 和 Docker Compose：

```bash
git clone https://github.com/XhLiveOnMoon/gomoku-lan.git
cd gomoku-lan
docker compose up -d --build
```

默认服务端口：**38473/TCP**（可在 Compose 配置中调整，但宿主机端口与容器端口需保持一致）。

浏览器访问：

```
http://<局域网主机IP>:38473
```

查看日志：`docker compose logs -f`；查看健康状态：`docker compose ps`；停止：`docker compose down`。Compose 已配置 HTTP 健康检查，并以只读根文件系统、非 root 用户和移除 Linux capabilities 的方式运行；SQLite 仅写入专用数据卷。

如启用了主机防火墙，请允许局域网访问 TCP 38473。不要把该端口直接映射到公网。

## 本地开发与测试

需要 Node.js 22.5 或更高版本（使用内置 SQLite）：

```bash
npm install
npm test
npm run dev
```

后端默认监听 `0.0.0.0:38473`。每步时限默认 60 秒，可通过 `TURN_DURATION_MS`（毫秒）调整；房间默认 30 分钟无活动自动关闭，可通过 `ROOM_IDLE_TIMEOUT_MS`（毫秒）调整。`.env.example` 和 Compose 配置均提供默认值。本地开发可直接运行 `npm start`（默认端口 38473）；如需自定义环境变量，可复制 `.env.example` 为 `.env`，再通过 `set -a; . ./.env; set +a` 导入后运行 `npm start`。Docker Compose 使用 `compose.yaml` 中的端口设置。SQLite 数据保存在 `data/gomoku.sqlite`（Docker 使用命名卷 `gomoku-data`）；只保存完赛棋局、棋谱和胜负统计，不保存聊天消息或语音。`/api/history` 与 `/api/stats` 提供只读数据接口。

## 自动化测试覆盖\n\n测试使用独立临时 SQLite 数据库和系统动态分配的测试端口，避免污染开发数据或占用默认端口。集成测试覆盖房间创建/加入、聊天实时转发且重连不回放、非法落子拒绝、断线重连与凭证轮换、回合超时判负及棋局记录持久化、主动离开和房主移交、房间空闲自动清理。请在目标部署环境执行 `npm test`；GitHub Actions 的工作流配置不等于已获得通过结果。\n\n## 隐私与数据处理约束

- 文字、Emoji 和语音只在同一房间在线成员之间实时转发。
- 不把聊天消息写入 SQLite、文件、LocalStorage 或 IndexedDB。
- 语音数据只在服务端内存中短暂存在，用于转发；转发结束或超时后释放，不创建语音文件。
- 断线期间不缓存聊天；重连后不补发历史聊天。
- 棋局状态与聊天状态分离：棋局恢复机制不会恢复聊天历史。
- 请勿在反向代理、容器日志或调试日志中记录 Socket.IO 消息载荷。

## 项目结构

```
server/       Node.js + Socket.IO 服务端
public/       浏览器端静态页面
tests/        自动化测试
Dockerfile    容器构建
compose.yaml  Compose 部署
```

## 安全提示

默认只建议在可信局域网使用。不要直接将服务端端口暴露到公网。正式部署前应配置 HTTPS、访问控制、强随机房间邀请码、连接/消息频率限制和备份策略。

## 许可证

MIT
