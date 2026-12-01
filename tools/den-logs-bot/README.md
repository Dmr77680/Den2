# DEN Logs (Discord bot)

Reads the DEN log files (`eden_log.txt`) and the D2N log files (`nxnative_log_….txt`) posted on the
DEN Discord and replies with a short summary and the known problems it finds.

- DEN: version, device, firmware, games; Nextendo account not linked, expired session, network
  errors, GPU driver crash, low memory, fatal errors, missing keys or firmware, online error codes.
- D2N: version, device, GPU and driver, RAM, game version, average fps in races; GPU driver too old
  (black screen), not enough memory, Adreno 6xx without Turnip, online play off, not signed in or
  expired Nextendo session, GPU driver crash, game crash, test builds, online error codes.

- `bot.mjs`: the bot. No dependencies, Node 22 or newer. Token in the `DISCORD_TOKEN` variable.
- `install.sh`: installs or updates it on the server as the `denlogs` systemd service, and asks
  for the token the first time (`--token` replaces it). Run as root.

The bot needs the **Message Content Intent** turned on (Discord Developer Portal > Bot).

Useful commands on the server: `systemctl status denlogs`, `journalctl -u denlogs -f`.
