#!/usr/bin/env bash
# Cài đặt Luyện Hồn Tông Bot trên VPS Ubuntu/Debian + Cloudflare Quick Tunnel
# Dùng: sudo bash setup-vps.sh   (chạy trong thư mục đã upload code, vd /opt/luyenhontong)
set -euo pipefail

APP_DIR="${APP_DIR:-/opt/luyenhontong}"
APP_USER="${APP_USER:-lht}"

echo "==> Cài Node.js 24 (cần node:sqlite)"
if ! command -v node >/dev/null || [ "$(node -v | sed 's/v\([0-9]*\).*/\1/')" -lt 22 ]; then
  curl -fsSL https://deb.nodesource.com/setup_24.x | bash -
  apt-get install -y nodejs
fi
node -v

echo "==> Tạo user chạy dịch vụ"
id "$APP_USER" >/dev/null 2>&1 || useradd --system --create-home --shell /usr/sbin/nologin "$APP_USER"

echo "==> Cài thư viện"
cd "$APP_DIR"
npm install --omit=dev
mkdir -p data public/images
chown -R "$APP_USER":"$APP_USER" "$APP_DIR"
chmod 600 .env || true

echo "==> Cài cloudflared"
if ! command -v cloudflared >/dev/null; then
  ARCH=$(dpkg --print-architecture)
  curl -fsSL -o /tmp/cloudflared.deb "https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-${ARCH}.deb"
  dpkg -i /tmp/cloudflared.deb
fi

echo "==> Dịch vụ web + bot"
cat >/etc/systemd/system/luyenhontong.service <<EOF
[Unit]
Description=Luyen Hon Tong - Web & Discord Bot
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=$APP_USER
WorkingDirectory=$APP_DIR
ExecStart=/usr/bin/node server.js
Restart=always
RestartSec=5
Environment=NODE_ENV=production
Environment=TZ=Asia/Ho_Chi_Minh

[Install]
WantedBy=multi-user.target
EOF

echo "==> Dịch vụ Cloudflare Tunnel (URL tạm miễn phí)"
cat >/etc/systemd/system/lht-tunnel.service <<EOF
[Unit]
Description=Cloudflare Quick Tunnel for Luyen Hon Tong
After=luyenhontong.service network-online.target
Wants=network-online.target

[Service]
Type=simple
ExecStart=/usr/bin/cloudflared tunnel --no-autoupdate --url http://localhost:3000
Restart=always
RestartSec=5

[Install]
WantedBy=multi-user.target
EOF

systemctl daemon-reload
systemctl enable --now luyenhontong.service lht-tunnel.service
sleep 8
echo "==> Trạng thái"
systemctl --no-pager status luyenhontong.service | head -5
echo "==> URL công khai:"
journalctl -u lht-tunnel.service --no-pager | grep -o 'https://[a-z0-9-]*\.trycloudflare\.com' | tail -1
