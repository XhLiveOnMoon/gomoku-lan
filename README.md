# 局域网五子棋（gomoku-lan）

一个面向家庭/办公室局域网的多人在线五子棋项目。支持创建房间、双人对弈、观战、实时文字与语音消息；服务端权威判定棋局，聊天内容仅内存转发，不保存聊天历史或语音文件。

## 功能

- [x] Docker Compose 部署，HTTP 与 HTTPS 双入口
- [x] 15×15 棋盘、自由规则（不启用禁手，连成五子或以上判胜）、轮流落子、最后一步高亮及每步 60 秒倒计时
- [x] 房间创建/加入/离开、观战位、房主移交、进行中离开判负、30 分钟无活动自动关闭
- [x] Socket.IO 实时同步、断线重连恢复座位与棋局
- [x] 实时文字消息与按住录音（最长 60 秒、最大 2 MB），仅在线转发，不保存聊天历史或语音文件
- [x] 悔棋、和棋、再来一局协商及认输
- [x] SQLite 保存完赛棋局、棋谱和胜负统计，支持棋谱回放
- [x] 大厅仅显示加入/创建房间和最近对局；进入房间后才显示棋盘、聊天和对局控制
- [ ] 管理后台、玩家头像/资料、音效
- [ ] 浏览器自动化测试及真实手机/电脑双设备联机验收

## 一键部署（推荐）

需要 Linux、Docker Engine、Docker Compose 插件和 OpenSSL。将仓库克隆到 LXC/Docker 主机：

```bash
git clone https://github.com/XhLiveOnMoon/gomoku-lan.git
cd gomoku-lan
bash scripts/setup-lan-https.sh
```

脚本会自动检测当前主机的局域网 IPv4 地址、写入本地 `.env`、构建并启动容器、生成局域网 HTTPS 证书，并导出 iPhone 需要安装的 CA 根证书。默认端口：

| 协议 | 端口 | 用途 |
|---|---:|---|
| HTTP | 38473/TCP | 普通访问、下载根证书 |
| HTTPS | 38474/TCP | 安全访问及浏览器麦克风 |

脚本完成后，使用输出的地址访问：

- HTTP：`http://<局域网IP>:38473`
- HTTPS：`https://<局域网IP>:38474`
- 根证书下载：`http://<局域网IP>:38473/lan-root-ca.crt`

### iPhone 首次信任证书（必须做一次）

局域网 CA 是自建 CA，不会自动被 iOS 信任。请在 iPhone Safari 打开根证书下载地址，安装描述文件；然后进入 **设置 → 通用 → 关于本机 → 证书信任设置**，对「gomoku-lan LAN Root CA」启用完全信任。之后再用 HTTPS 地址打开网页并允许麦克风权限。

如果 iPhone 不信任根证书，Safari 会显示证书不受信任，麦克风也无法正常使用。不要把根证书私钥分享给其他设备；项目只导出公开根证书，CA 私钥保存在 Caddy 专用 Docker 数据卷中。

### 地址变化或重新生成

如果 LXC 的局域网 IP 变化，重新运行：

```bash
bash scripts/setup-lan-https.sh
```

脚本会更新 HTTPS 站点使用的 IP 并重新签发/加载对应证书。若更换了 Caddy 数据卷或重置 CA，需要在 iPhone 删除旧根证书信任并重新安装新根证书。

## 日常维护

```bash
docker compose ps
docker compose logs -f
docker compose pull
docker compose up -d --build
docker compose down
```

正常更新代码后，在项目目录执行 `git pull && docker compose up -d --build`。如果 IP 变化，先运行 HTTPS 部署脚本重新配置。不要将服务端端口直接暴露到公网；请只允许可信局域网访问 TCP 38473 和 38474。

## 本地开发与测试

需要 Node.js 22.5 或更高版本（使用内置 SQLite）：

```bash
npm install
npm test
npm run dev
```

后端默认监听 `0.0.0.0:38473`。每步时限默认 60 秒，可通过 `TURN_DURATION_MS`（毫秒）调整；房间默认 30 分钟无活动自动关闭，可通过 `ROOM_IDLE_TIMEOUT_MS`（毫秒）调整。SQLite 保存完赛棋局、棋谱和胜负统计，不保存聊天消息或语音。Docker 数据保存在命名卷 `gomoku-data`；Caddy CA 数据保存在独立命名卷 `caddy-data`。

## 自动化测试

`npm test` 使用独立临时 SQLite 数据库和动态测试端口，覆盖房间创建/加入、聊天实时转发且重连不回放、非法落子、断线重连、超时判负、棋局记录、观战权限、离开与房主移交、房间清理和跨域连接拒绝。GitHub Actions 会在 push/PR 时运行测试。CI 通过不等于 iPhone 实机证书和麦克风验收通过。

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
scripts/      部署辅助脚本
Caddyfile     HTTP/HTTPS 反向代理配置
Dockerfile    容器构建
compose.yaml  Compose 部署
```

## 许可证

MIT
