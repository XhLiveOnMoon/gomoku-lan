# 局域网五子棋（gomoku-lan）

一个面向家庭/办公室局域网的多人在线五子棋项目。支持创建房间、双人对弈、观战、实时文字与语音消息；服务端权威判定棋局，聊天内容仅内存转发，不保存聊天历史或语音文件。

## 功能

- [x] Docker Compose 部署，HTTP 仅提供根证书下载，游戏仅走 HTTPS
- [x] 15×15 棋盘、自由规则（不启用禁手，连成五子或以上判胜）、轮流落子、最后一步高亮及每步 60 秒倒计时；认输后对手即时看到本局结果提示
- [x] 房间创建/加入/离开、房主二维码扫码加入（系统相机直接打开房间）、观战位、房主移交、进行中离开判负、30 分钟无活动自动关闭
- [x] Socket.IO 实时同步、断线重连恢复座位与棋局
- [x] 实时文字消息与按住录音（最长 60 秒、最大 2 MB），仅在线转发，不保存聊天历史或语音文件
- [x] 悔棋、和棋、再来一局协商及认输；对手收到协商时以醒目的弹窗提示并可同意/拒绝，协商待处理期间暂停落子，悔棋仅撤销最近一手
- [x] 玩家对战与人机对战入口；人机可选择执黑或执白、四档 AI 难度，房间内显示难度，提供平滑后的玩家胜率折线图（人机棋谱不保存）
- [x] SQLite 仅保存玩家对战完赛棋局、棋谱和胜负统计，支持棋谱回放
- [x] 大厅仅显示加入/创建房间和最近对局；进入房间后才显示棋盘、聊天和对局控制
- [ ] 管理后台、玩家头像/资料、音效
- [ ] 浏览器自动化测试及真实手机/电脑双设备联机验收

## 部署

需要 Linux、Docker Engine 和 Docker Compose 插件。

### 首次部署（只需配置一次）

```bash
git clone https://github.com/XhLiveOnMoon/gomoku-lan.git
cd gomoku-lan
cp .env.example .env
```

编辑 .env，将 LAN_IP 设置为运行 Docker Compose 的主机在局域网中的固定 IPv4 地址，例如：

```dotenv
LAN_IP=192.168.1.100
```

然后启动服务：

```bash
docker compose up -d --build
```

Caddy 会在后台运行 HTTPS 网关，并自动创建局域网 CA。CA 根证书和私钥保存在 Docker 命名卷 caddy-data 中；不需要运行部署脚本，也不需要把证书导出到宿主机。容器重建或主机重启后，只要保留该命名卷，CA 身份和签发能力就会保留。

默认端口：

| 协议 | 端口 | 用途 |
|---|---:|---|
| HTTP | 38473/TCP | 仅下载 Caddy 根证书，不提供游戏服务 |
| HTTPS | 38474/TCP | 游戏访问及浏览器麦克风 |

访问地址：

- 根证书下载：http://<局域网IP>:38473/lan-root-ca.crt
- 游戏访问：https://<局域网IP>:38474
- HTTP 端口只响应根证书下载请求，访问首页、游戏页面或 Socket.IO 均返回 404。

### iPhone 首次信任证书（每台设备只需做一次）

在 iPhone Safari 打开根证书下载地址，安装描述文件；然后进入 **设置 → 通用 → 关于本机 → 证书信任设置**，对 Caddy 根证书启用完全信任。之后使用 HTTPS 游戏地址打开网页并允许麦克风权限。

根证书是公开证书，可以下载；CA 私钥不会对外提供，只保存在 Caddy 的 Docker 命名卷中。

### 日常更新与重启

以后每次更新只需要：

```bash
git pull
docker compose up -d --build
```

不需要重新运行初始化脚本，不需要重新导出或安装证书。Caddy 会随 Compose 自动启动并在后台管理 HTTPS。

如果局域网 IP 变化，只需修改 .env 中的 LAN_IP，再执行 docker compose up -d。Caddy 会为新 IP 提供证书；CA 根证书不变，已信任该 CA 的设备通常不需要重新安装。

**不要执行 docker compose down -v**，否则会删除包括 Caddy CA 私钥在内的命名卷；如果 CA 卷被删除或重置，设备需要重新安装并信任新的根证书。

## 日常维护

```bash
docker compose ps
docker compose logs -f
docker compose pull
docker compose up -d --build
docker compose down
```

## 本地开发与测试

需要 Node.js 22.5 或更高版本（使用内置 SQLite）：

```bash
npm install
npm test
npm run dev
```

后端仅在 Docker 内部网络监听 `0.0.0.0:38473`；宿主机的 `38473` 由 Caddy 独占，仅提供根证书下载，游戏页面与 Socket.IO 只通过 HTTPS `38474` 访问。每步时限默认 60 秒，可通过 `TURN_DURATION_MS`（毫秒）调整；房间默认 30 分钟无活动自动关闭，可通过 `ROOM_IDLE_TIMEOUT_MS`（毫秒）调整。SQLite 保存完赛棋局、棋谱和胜负统计，不保存聊天消息或语音。Docker 数据保存在命名卷 `gomoku-data`；Caddy CA 数据保存在独立命名卷 `caddy-data`。

## 自动化测试

`npm test` 使用独立临时 SQLite 数据库和动态测试端口，覆盖房间创建/加入、聊天实时转发且重连不回放、非法落子、断线重连、超时判负、棋局记录、观战权限、离开与房主移交、悔棋仅撤销最近一手、协商待处理期间禁止落子、房间清理和跨域连接拒绝。GitHub Actions 会在 push/PR 时运行测试。CI 通过不等于 iPhone 实机证书和麦克风验收通过。

## 隐私与数据处理

- 文字、Emoji 和语音只在同一房间在线成员之间实时转发。
- 不把聊天消息写入 SQLite、文件、LocalStorage 或 IndexedDB。
- 语音数据只在服务端内存中短暂存在，用于转发；不创建语音文件。
- 断线期间不缓存聊天；重连后不补发历史聊天。
- 棋局状态与聊天状态分离：棋局恢复不会恢复聊天历史。
- 请勿在反向代理、容器日志或调试日志中记录 Socket.IO 消息载荷。

## 项目结构

```
server/       Node.js + Socket.IO 服务端
public/       浏览器端静态页面
tests/        自动化测试
Caddyfile     HTTP/HTTPS 反向代理配置
Dockerfile    容器构建
compose.yaml  Compose 部署
```

## 许可证

MIT
