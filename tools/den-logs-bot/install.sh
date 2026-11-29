#!/usr/bin/env bash
# SPDX-FileCopyrightText: 2026 DEN
# SPDX-License-Identifier: GPL-3.0-or-later
#
# Installe ou met a jour le bot Discord "DEN Logs" sur le serveur (a lancer en root).
#   bash install.sh           -> installe / met a jour (demande le token la premiere fois)
#   bash install.sh --token   -> remplace le token
set -euo pipefail

RAW="https://raw.githubusercontent.com/Dmr77680/Den2/main/tools/den-logs-bot"
ENV_FILE=/etc/denlogs.env

if [ "$(id -u)" -ne 0 ]; then
    echo "A lancer en root."
    exit 1
fi
NODE_BIN=$(command -v node || true)
if [ -z "$NODE_BIN" ]; then
    echo "Node.js est introuvable sur ce serveur."
    exit 1
fi
NODE_FLAGS=""
if ! "$NODE_BIN" -e 'process.exit(typeof WebSocket === "undefined" ? 1 : 0)' 2>/dev/null; then
    if "$NODE_BIN" --experimental-websocket -e 'process.exit(typeof WebSocket === "undefined" ? 1 : 0)' 2>/dev/null; then
        NODE_FLAGS="--experimental-websocket"
    else
        echo "Node.js est trop ancien ($("$NODE_BIN" --version)) : il faut Node 22 ou plus."
        exit 1
    fi
fi

id denlogs >/dev/null 2>&1 || useradd --system --no-create-home --shell /usr/sbin/nologin denlogs
mkdir -p /opt/denlogs
curl -fsSL "$RAW/bot.mjs" -o /opt/denlogs/bot.mjs.new
mv /opt/denlogs/bot.mjs.new /opt/denlogs/bot.mjs
chown -R denlogs:denlogs /opt/denlogs

if [ ! -s "$ENV_FILE" ] || [ "${1:-}" = "--token" ]; then
    echo
    read -rsp "Colle le token du bot DEN Logs (clic droit), puis appuie sur Entree : " TOKEN </dev/tty
    echo
    TOKEN=$(printf '%s' "$TOKEN" | tr -d '[:space:]')
    if [ -z "$TOKEN" ]; then
        echo "Aucun token colle, rien n'a ete change."
        exit 1
    fi
    umask 077
    printf 'DISCORD_TOKEN=%s\n' "$TOKEN" >"$ENV_FILE"
    chmod 600 "$ENV_FILE"
    unset TOKEN
fi

cat >/etc/systemd/system/denlogs.service <<EOF
[Unit]
Description=DEN Logs (bot Discord qui analyse les logs DEN)
After=network-online.target
Wants=network-online.target

[Service]
User=denlogs
EnvironmentFile=$ENV_FILE
ExecStart=$NODE_BIN --disable-warning=ExperimentalWarning $NODE_FLAGS /opt/denlogs/bot.mjs
Restart=always
RestartSec=15
# 2 = token refuse, 3 = Message Content Intent desactive : inutile de relancer en boucle
RestartPreventExitStatus=2 3
MemoryMax=200M
NoNewPrivileges=true

[Install]
WantedBy=multi-user.target
EOF

systemctl daemon-reload
systemctl enable denlogs >/dev/null 2>&1
systemctl restart denlogs
sleep 8
echo
echo "=== Etat du bot DEN Logs : $(systemctl is-active denlogs || true) ==="
journalctl -u denlogs -n 10 --no-pager -o cat
