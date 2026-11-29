# DEN Logs (Discord bot)

Reads the DEN log files (`eden_log.txt`) posted on the DEN Discord and replies with a short
summary (DEN version, device, firmware, games) and the known problems it finds: Nextendo account
not linked, expired session, network errors, GPU driver crash, low memory, fatal errors, missing
keys or firmware, and online error codes.

- `bot.mjs`: the bot. No dependencies, Node 22 or newer. Token in the `DISCORD_TOKEN` variable.
- `install.sh`: installs or updates it on the server as the `denlogs` systemd service, and asks
  for the token the first time (`--token` replaces it). Run as root.

The bot needs the **Message Content Intent** turned on (Discord Developer Portal > Bot).

Useful commands on the server: `systemctl status denlogs`, `journalctl -u denlogs -f`.
