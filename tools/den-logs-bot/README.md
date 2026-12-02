# DEN Logs (Discord bot)

Reads the DEN log files (`eden_log.txt`) and the D2N log files (`nxnative_log_….txt`) posted on the
DEN Discord and replies with a short summary and the known problems it finds.

- DEN: version, device, firmware, games; Nextendo account not linked, expired session, network
  errors, GPU driver crash, low memory, fatal errors, missing keys or firmware, online error codes.
- D2N: version, device, GPU and driver, RAM, game version; the session (length, online or not, how
  it ended: closed by the player, crash, closed by Android for memory, or a sudden stop), the frame
  rate in races (average, median, share of time at 29-30 / 25-29 / 20-25 / under 20 fps, GPU time per
  frame), graphics memory and refused memory requests, GPU clock and overclock, heat. Problems: an
  older D2N than the latest release (read from GitHub once an hour), GPU driver too old (black
  screen), not enough memory, Adreno 6xx without Turnip, no 1.8.0 update in the game files, online
  play off, not signed in or expired Nextendo session, GPU driver crash, game crash, test builds,
  online error codes.

- `bot.mjs`: the bot. No dependencies, Node 22 or newer. Token in the `DISCORD_TOKEN` variable.
- `install.sh`: installs or updates it on the server as the `denlogs` systemd service, and asks
  for the token the first time (`--token` replaces it). Run as root.

The bot needs the **Message Content Intent** turned on (Discord Developer Portal > Bot).

Useful commands on the server: `systemctl status denlogs`, `journalctl -u denlogs -f`.
