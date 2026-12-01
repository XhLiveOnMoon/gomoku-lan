#!/usr/bin/env bash
set -Eeuo pipefail

ROOT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

for command in docker curl; do
  if ! command -v "$command" >/dev/null 2>&1; then
    echo "缺少命令：$command" >&2
    exit 1
  fi
done
if ! docker compose version >/dev/null 2>&1; then
  echo "需要安装 Docker Compose 插件（docker compose）。" >&2
  exit 1
fi

LAN_IP=""
if command -v ip >/dev/null 2>&1; then
  LAN_IP="$(ip -4 route get 1.1.1.1 2>/dev/null | awk '{for(i=1;i<=NF;i++) if($i=="src"){print $(i+1); exit}}' || true)"
fi
if [[ -z "$LAN_IP" ]]; then
  LAN_IP="$(hostname -I 2>/dev/null | tr ' ' '\n' | awk '$0 !~ /^127\./ && $0 !~ /^169\.254\./ && $0 !~ /^172\.(1[7-9]|2[0-9]|3[01])\./ {print; exit}' || true)"
fi
if [[ ! "$LAN_IP" =~ ^([0-9]{1,3}\.){3}[0-9]{1,3}$ ]]; then
  echo "无法自动识别局域网 IPv4 地址。请检查 LXC 网络，或设置 LAN_IP 后再运行。" >&2
  exit 1
fi

mkdir -p certs
touch .env
if grep -q '^LAN_IP=' .env; then
  sed -i "s/^LAN_IP=.*/LAN_IP=$LAN_IP/" .env
else
  printf '\nLAN_IP=%s\n' "$LAN_IP" >> .env
fi

echo "检测到局域网地址：$LAN_IP"
echo "正在构建并启动五子棋与 HTTPS 网关……"
docker compose up -d --build

HTTPS_URL="https://$LAN_IP:38474/health"
ready=0
for attempt in $(seq 1 60); do
  if curl -kfsS --connect-timeout 2 --max-time 4 "$HTTPS_URL" >/dev/null 2>&1; then
    ready=1
    break
  fi
  sleep 2
done
if [[ "$ready" != "1" ]]; then
  echo "HTTPS 网关未能在等待时间内就绪，最近日志如下：" >&2
  docker compose logs --tail=80 gomoku caddy >&2 || true
  exit 1
fi

CADDY_ID="$(docker compose ps -q caddy)"
if [[ -z "$CADDY_ID" ]]; then
  echo "找不到 Caddy 容器。" >&2
  exit 1
fi
ROOT_CERT="$ROOT_DIR/certs/gomoku-lan-root-ca.crt"
docker cp "$CADDY_ID:/data/caddy/pki/authorities/local/root.crt" "$ROOT_CERT"
chmod 644 "$ROOT_CERT"

echo
echo "部署完成。"
echo "大厅 HTTP：  http://$LAN_IP:38473"
echo "安全 HTTPS： https://$LAN_IP:38474"
echo "iPhone 根证书：http://$LAN_IP:38473/lan-root-ca.crt"
echo
echo "iPhone 首次使用 HTTPS 前，必须在 Safari 下载根证书，安装描述文件，"
echo "再到 设置 → 通用 → 关于本机 → 证书信任设置，启用该根证书的完全信任。"
echo "信任完成后，用 HTTPS 地址打开网页并允许麦克风权限。"
echo
echo "后续更新：git pull && docker compose up -d --build"
echo "如果 LXC 的局域网 IP 变化，请重新运行本脚本。"
