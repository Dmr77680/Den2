// SPDX-FileCopyrightText: 2026 DEN
// SPDX-License-Identifier: GPL-3.0-or-later
//
// DEN Logs: a small Discord bot that reads DEN and D2N log files posted on the DEN Discord and
// replies with a short summary (version, device, games) and the known problems it finds.
// No dependencies: Node 22+ (global WebSocket and fetch). The token comes from DISCORD_TOKEN.

const API = "https://discord.com/api/v10";
const GATEWAY = "wss://gateway.discord.gg/?v=10&encoding=json";
// GUILDS | GUILD_MESSAGES | MESSAGE_CONTENT (needed to see attachments)
const INTENTS = (1 << 0) | (1 << 9) | (1 << 15);
const MAX_LOG_BYTES = 10 * 1024 * 1024;
const USER_AGENT = "DiscordBot (https://github.com/Dmr77680/Den2, 1.0)";

const GAMES = {
    "0100152000022000": "Mario Kart 8 Deluxe",
    "01006A800016E000": "Super Smash Bros. Ultimate",
    "0100F8F0000A2000": "Splatoon 2",
    "01003BC0000A0000": "Splatoon 2",
    "01003C700009C800": "Splatoon 2",
    "0100C2500FC20000": "Splatoon 3",
    "01006F8002326000": "Animal Crossing: New Horizons",
    "01009B90006DC000": "Super Mario Maker 2",
    "01006FE013472000": "Mario Party Superstars",
    "0100A3D008C5C000": "Pokemon Scarlet",
    "01008F6008C5E000": "Pokemon Violet",
    "0100F43008C44000": "Pokemon Legends: Z-A",
    "0100DCA0064A6000": "Luigi's Mansion 3",
    "01009B500007C000": "ARMS",
    "0100BDE00862A000": "Mario Tennis Aces",
    "010015100B514000": "Super Mario Bros. Wonder",
    "0100277011F1A000": "Super Mario Bros. 35",
    "0100770008DD8000": "Monster Hunter Generations Ultimate",
    "010047700D540000": "Clubhouse Games: 51 Worldwide Classics",
    "0100C6F01C4F8000": "METAL GEAR SOLID: Peace Walker",
    "0100A250097F0000": "DRAGON BALL FighterZ",
    "0100000000010000": "Super Mario Odyssey",
    "010019401051C000": "Mario Strikers: Battle League",
    "0100C9C00E25C000": "Mario Golf: Super Rush",
    "0100F9F00C696000": "Crash Team Racing Nitro-Fueled",
};

const KNOWN_ERROR_CODES = {
    "2010-0212":
        "your Nextendo account is not linked in DEN. Open the Nextendo menu in DEN, sign in, then restart the game.",
    "2306-0802":
        "DEN could not reach the online server. Follow the 6 checks for error 2306-0802 in the DEN README.",
};

// D2N (Mario Kart World on Android): the game's update numbers as the log writes them
const D2N_GAME_VERSIONS = { "917504": "1.8.0" };
const D2N_TURNIP = "Turnip v27.0.0-R3 (https://github.com/StevenMXZ/Adreno-Tools-Drivers/releases/tag/v40)";

// ---------------------------------------------------------------------------------------------
// Log analysis (pure functions, also used by the tests)
// ---------------------------------------------------------------------------------------------

export function isD2nLog(text) {
    return /^\[nxlaunch\] (build|nxnative|env) /m.test(text.slice(0, 20000));
}

// "1.0.15" < "1.0.16"; non-numeric parts count as 0
export function versionLess(a, b) {
    const pa = String(a).split(".").map((x) => parseInt(x, 10) || 0);
    const pb = String(b).split(".").map((x) => parseInt(x, 10) || 0);
    for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
        if ((pa[i] || 0) !== (pb[i] || 0)) {
            return (pa[i] || 0) < (pb[i] || 0);
        }
    }
    return false;
}

const minutes = (s) => (s >= 90 ? `${Math.round(s / 60)} min` : `${Math.round(s)} s`);

// opts.latest: the newest D2N release ("1.0.16"), when the bot could read it from GitHub
export function analyzeD2n(text, opts = {}) {
    const first = (re) => {
        const m = text.match(re);
        return m ? m : null;
    };
    const all = text.replace(/\s+$/, "").split(/\r?\n/);
    const lines = all.length;
    const ver = first(/\[nxlaunch\] nxnative (\S+) \(([0-9a-f]+)\)/);
    const tag = first(/\[nxlaunch\] build D2N (\S+)/);
    const dev = first(/\[nxlaunch\] device (.+?), Android (\d+)/);
    const ready = first(/\[readiness\] [0-9A-Fa-f]+: (\w+); (.+?), Vulkan ([\d.]+);([^\r\n]*)/);
    const game = first(/\[nxlaunch\] nxnative [^;\r\n]*; (.+?) ([0-9A-Fa-f]{16}) version (\d+)/);
    const info = {
        version: tag ? tag[1] : ver ? (ver[1] === "0.1-bringup" ? `test build ${ver[2].slice(0, 7)}` : ver[1]) : null,
        device: dev ? dev[1].trim() : null,
        android: dev ? dev[2] : null,
        gpu: ready ? ready[2].replace(/^Turnip /, "").trim() : null,
        driver: null,
        ram: null,
        game: null,
        fps: null,
        lines,
    };
    if (ready) {
        const rest = ready[4];
        const drv = rest.match(/custom driver ([^;]+)/);
        info.driver = drv ? drv[1].trim().replace(/_/g, " ") : "system driver";
        const ram = rest.match(/RAM ([\d.]+) GiB/);
        info.ram = ram ? ram[1] : null;
    }
    if (game) {
        const v = D2N_GAME_VERSIONS[game[3]];
        info.game = `${game[1].trim()} ${v || `(update ${game[3]})`}`;
    }

    // ---- frame rate in races: the pace windows (5 s each) with a full scene
    const races = [];
    let gpuMhzMax = 0;
    let thermalMax = 0;
    for (const m of text.matchAll(/pace up to frame \d+[^\r\n]*/g)) {
        const l = m[0];
        const f = l.match(/; ([\d.]+) fps;/);
        const d = l.match(/, (\d+) draws/);
        const g = l.match(/GPU busy p50\/p90 ([\d.]+)\//);
        const mhz = l.match(/GPU MHz (\d+)\/(\d+)/);
        const th = l.match(/thermal (\d+),/);
        if (mhz) gpuMhzMax = Math.max(gpuMhzMax, Number(mhz[1]));
        if (th) thermalMax = Math.max(thermalMax, Number(th[1]));
        if (f && d && Number(d[1]) > 1000 && Number(f[1]) > 0) {
            races.push({ fps: Number(f[1]), gpu: g ? Number(g[1]) : null });
        }
    }
    let racing = null;
    if (races.length >= 3) {
        const fps = races.map((r) => r.fps).sort((a, b) => a - b);
        const gpus = races.map((r) => r.gpu).filter((x) => x !== null).sort((a, b) => a - b);
        const pct = (lo, hi) => Math.round((100 * fps.filter((x) => x >= lo && x < hi).length) / fps.length);
        racing = {
            minutes: (races.length * 5) / 60,
            avg: fps.reduce((a, b) => a + b, 0) / fps.length,
            median: fps[Math.floor(fps.length / 2)],
            p30: pct(29, 1e9),
            p25: pct(25, 29),
            p20: pct(20, 25),
            plow: pct(0, 20),
            gpu: gpus.length ? gpus[Math.floor(gpus.length / 2)] : null,
        };
        info.fps = Math.round(racing.avg);
    }

    // ---- the session: its length, online or not, how it ended
    let seconds = 0;
    for (const m of text.matchAll(/\[longframe\] frame \d+ \(([\d.]+) s\)/g)) {
        seconds = Math.max(seconds, Number(m[1]));
    }
    const online = /nextendo: connect TCP/.test(text);
    const stopped = /\[nxlaunch\] stopped by the user/.test(text);
    const crash = text.match(/\[dm\] CRASH sig=(\d+)/);
    // out of memory: allocations the driver refused, and where the last one was
    let oomCount = 0;
    let oomLast = -1;
    all.forEach((l, i) => {
        if (/not allocated \(-2|vkAllocateMemory -2|scratch block of \d+ bytes not allocated/.test(l)) {
            oomCount++;
            oomLast = i;
        }
    });
    const oomAtEnd = oomLast >= 0 && lines - oomLast <= Math.max(400, lines * 0.05);
    let vkPeak = 0;
    let vkLast = 0;
    for (const m of text.matchAll(/\[vk\] memory: placed pools \d+ MiB, images \d+ MiB[^\r\n]*?: (\d+) MiB/g)) {
        vkLast = Number(m[1]);
        vkPeak = Math.max(vkPeak, vkLast);
    }
    let memAvailMin = null;
    for (const m of text.matchAll(/MemAvailable (\d+) MiB/g)) {
        memAvailMin = memAvailMin === null ? Number(m[1]) : Math.min(memAvailMin, Number(m[1]));
    }
    const oc = first(/overclocked GPU: (.+?) at (\d+) MHz, rated up to (\d+) MHz/);

    let ending;
    if (stopped) ending = "closed by the player";
    else if (crash) ending = "the game crashed";
    else if (oomAtEnd) ending = "closed by Android (out of memory)";
    else if (seconds > 0) ending = "the log stops suddenly (no error)";
    else ending = "the game did not reach a race";
    info.session = { seconds, online, ending, racing, vkPeak, vkLast, oomCount, memAvailMin, gpuMhzMax, thermalMax, oc: oc ? { gpu: oc[1], mhz: oc[2], rated: oc[3] } : null };

    const problems = [];
    const notes = [];
    if (opts.latest && info.version && /^\d/.test(info.version) && versionLess(info.version, opts.latest)) {
        problems.push(
            `**Old version**: this log is from D2N ${info.version}, the latest is **${opts.latest}**. ` +
                "Update first (D2N offers it when you open it, or the Releases page): many problems are already fixed."
        );
    }
    if (ready && ready[1] === "FAIL") {
        const req = (ready[4].match(/missing \(required\): ([^;]+)/) || [])[1] || "";
        if (/Vulkan 1\.3|Timeline|Dynamic rendering/i.test(req)) {
            problems.push(
                `**GPU driver too old** (Vulkan ${ready[3]}): the game needs Vulkan 1.3, so the screen stays black. ` +
                    `Install ${D2N_TURNIP} and pick it for the game in D2N.`
            );
        }
        // (older builds asked for 12 GB: only a device under 8 GB is really short)
        if (/\bMemory\b/.test(req) && info.ram && Number(info.ram) < 7) {
            problems.push(
                `**Not enough memory**${info.ram ? ` (${info.ram} GiB)` : ""}: Mario Kart World needs a device with at least 8 GB of RAM.`
            );
        }
    }
    if (info.driver === "system driver" && /Adreno \(TM\) 6\d\d/.test(info.gpu || "")) {
        problems.push(`**Adreno 6xx without Turnip**: install ${D2N_TURNIP} and pick it for the game in D2N.`);
    }
    if (/env DM_NEXTENDO=0\b/.test(text)) {
        problems.push(
            '**Online play is off**: in D2N, Settings, Nextendo section, sign in, then turn on "Play online on Nextendo".'
        );
    } else if (/nextendo: no session file/.test(text)) {
        problems.push(
            "**Not signed in to Nextendo**: in D2N, Settings, Nextendo section, sign in, then start the game again."
        );
    } else if (/nextendo: the session's token has expired/.test(text)) {
        problems.push(
            "**Nextendo session expired**: close the game, open D2N again (it refreshes the session), then start the game. " +
                "If it keeps happening, sign in again in Settings, Nextendo section."
        );
    } else if (/nextendo: the session file is incomplete/.test(text)) {
        problems.push("**Nextendo session incomplete**: sign in again in D2N, Settings, Nextendo section.");
    }
    if (/nextendo: no usable CA file/.test(text)) {
        problems.push("**Online security file missing**: reinstall the latest D2N from the Releases page.");
    }
    if (/VK_ERROR_DEVICE_LOST/.test(text)) {
        problems.push(`**GPU driver crash** (device lost): use ${D2N_TURNIP}.`);
    }
    if (crash) {
        const fatal = (text.match(/\[dm\] FATAL ([^\r\n]{0,120})/) || [])[1];
        problems.push(
            `**The game crashed** (signal ${crash[1]})${fatal ? `: ${fatal.trim()}` : ""}. ` +
                "Make sure you use the latest D2N, and send this log to the admin if it happens again."
        );
    }
    if (oomAtEnd && !crash) {
        problems.push(
            `**Android closed the game: the device ran out of memory** after ${minutes(seconds)}` +
                `${online ? " (online)" : ""}. Just before, ${oomCount} graphics memory request${oomCount > 1 ? "s were" : " was"} refused` +
                `${vkPeak ? ` with ${(vkPeak / 1024).toFixed(1)} GB of graphics memory in use` : ""}. ` +
                "This is not a crash of D2N: close every other app before playing, and restart the device now and then."
        );
    } else if (!stopped && !crash && seconds > 0) {
        problems.push(
            `**The log stops suddenly after ${minutes(seconds)}, without any error.** Either Android closed the game ` +
                "(you were sent back to the D2N menu) or the whole device restarted (then the last seconds of the log can be lost). Please say which one happened." +
                (oomCount ? ` ${oomCount} graphics memory request${oomCount > 1 ? "s were" : " was"} refused earlier in the session: memory was short.` : "")
        );
    }
    // the black box (D2N 1.0.21+): the device's last reading before the end, and the session's peaks
    const boxes = [...text.matchAll(/\[box\] (\d+) s \(kernel time [\d.]+\): ([^\r\n]+)/g)];
    if (boxes.length && !stopped) {
        const last = boxes[boxes.length - 1];
        let hot = 0, hotName = "", freeMin = null, reserve = null;
        for (const b of boxes) {
            const h = b[2].match(/hottest (\S+) ([\d.]+) °C/);
            if (h && Number(h[2]) > hot) { hot = Number(h[2]); hotName = h[1]; }
            const f = b[2].match(/memory free (\d+) MiB \(kernel reserve (-?\d+) MiB\)/);
            if (f) { freeMin = freeMin === null ? Number(f[1]) : Math.min(freeMin, Number(f[1])); reserve = Number(f[2]); }
        }
        const crit = (text.match(/critical trips \(°C\): ([^\r\n]+)/) || [])[1];
        notes.push(
            `Last device reading ${minutes(Math.max(0, seconds - Number(last[1])))} before the end of the log: ${last[2].replace(/;\s*$/, "")}. ` +
                `Session peaks: hottest sensor ${hot ? `${hot.toFixed(1)} °C (${hotName})` : "not readable"}` +
                (freeMin !== null ? `, lowest free memory ${freeMin} MiB (kernel reserve ${reserve} MiB)` : "") +
                (crit ? `. Critical temperatures: ${crit.slice(0, 160)}` : "") + "."
        );
    }
    if (game && game[3] === "0") {
        problems.push(
            "**No 1.8.0 update in the game files**: the game runs as the base version (update 0). D2N is made and tested for " +
                "Mario Kart World **1.8.0**: make your .nup from your console's dump with the 1.8.0 update included, then Prepare the game again."
        );
    }
    if (info.session.oc) {
        const o = info.session.oc;
        notes.push(
            `**GPU overclocked** (${o.mhz} MHz, made for ${o.rated}): more fps, but an overclock can make the device restart at random. ` +
                "If your device restarts, try the stock GPU clock."
        );
    }
    if (thermalMax >= 3) {
        notes.push(`**The device got hot** (thermal level ${thermalMax}): it slows the GPU down. Play in a cooler place or lower the brightness.`);
    }
    if (racing && racing.median < 28) {
        notes.push(
            `**Below 30 fps on busy tracks**: the GPU needs about ${racing.gpu ? Math.round(racing.gpu) : "?"} ms per frame, and 30 fps needs at most 33. ` +
                "This is the device's limit (see the README's performance disclaimer)" +
                (online ? ", and online play can lag or disconnect when the game stays under 30 fps." : ".")
        );
    }
    if (info.version && info.version.startsWith("test build")) {
        problems.push("**Test build**: this log comes from a test version. Please use the latest release from the D2N Releases page.");
    }
    const codes = new Set();
    for (const m of text.matchAll(/\b(2\d{3}-\d{4})\b/g)) {
        codes.add(m[1]);
    }
    for (const code of codes) {
        problems.push(`**Error code ${code}** appears in the log.`);
    }
    return { info, problems, notes };
}

export function formatD2nReply(fileName, result) {
    const { info, problems } = result;
    const notes = result.notes || [];
    const s = info.session;
    const device = [info.device, info.android ? `(Android ${info.android})` : null].filter(Boolean).join(" ");
    const gpu = [info.gpu, info.driver].filter(Boolean).join(", ");
    const head = [info.version ? `D2N ${info.version}` : "D2N", device || null, gpu || null, info.ram ? `RAM ${info.ram} GiB` : null]
        .filter(Boolean)
        .join(" · ");
    let out = `**D2N log** — ${head}\n`;
    out += `🎮 ${info.game ? info.game : "Game not started"} · ${info.lines} lines\n`;
    if (s && s.seconds > 0) {
        out += `⏱️ Session: ${minutes(s.seconds)}, ${s.online ? "online" : "offline"} · ended: **${s.ending}**\n`;
    }
    if (s && s.racing) {
        const r = s.racing;
        out +=
            `📊 Races (${minutes(r.minutes * 60)}): **${r.avg.toFixed(1)} fps** on average, ${r.median.toFixed(0)} median · ` +
            `29-30 fps ${r.p30} % · 25-29 ${r.p25} % · 20-25 ${r.p20} % · under 20 ${r.plow} %` +
            (r.gpu ? ` · GPU ${Math.round(r.gpu)} ms per frame (30 fps needs ≤ 33)` : "") +
            "\n";
    }
    if (s && (s.vkPeak || s.gpuMhzMax)) {
        const parts = [];
        if (s.vkPeak) parts.push(`graphics memory up to ${(s.vkPeak / 1024).toFixed(1)} GB`);
        if (s.oomCount) parts.push(`${s.oomCount} memory request${s.oomCount > 1 ? "s" : ""} refused`);
        if (s.gpuMhzMax) parts.push(`GPU clock up to ${s.gpuMhzMax} MHz${s.oc ? " (overclocked)" : ""}`);
        out += `🧠 ${parts.join(" · ")}\n`;
    }
    if (problems.length === 0 && notes.length === 0) {
        out += "✅ Nothing abnormal found in this log. Describe the issue (what happens, when, online or offline).";
    } else {
        out += problems.map((p) => `⚠️ ${p}`).concat(notes.map((n) => `ℹ️ ${n}`)).join("\n");
    }
    return out;
}

export function analyze(text) {
    const lines = text.replace(/\s+$/, "").split(/\r?\n/);
    const first = (re) => {
        const m = text.match(re);
        return m ? m[1].trim() : null;
    };
    const count = (re) => (text.match(re) || []).length;

    const info = {
        version: first(/eden Version: (\S+)/),
        api: first(/Android API level (\d+)/),
        model: first(/Device Model - ([^\r\n]+)/),
        firmware: first(/Installed firmware: ([^\r\n]+)/),
        lines: lines.length,
        games: [],
    };
    const seen = new Set();
    for (const m of text.matchAll(/Loading (.*?) \((0100[0-9A-Fa-f]{12})\)/g)) {
        const tid = m[2].toUpperCase();
        if (!seen.has(tid)) {
            seen.add(tid);
            info.games.push({ tid, name: GAMES[tid] || m[1].trim() || null });
        }
    }

    const problems = [];
    if (/\[Nextendo\] GetAccountId called \(linked=false\)/.test(text)) {
        problems.push(
            "**Nextendo account not linked**: the game asked for your online account but DEN has none. " +
                "Open the Nextendo menu in DEN, sign in, then restart the game (this is error 2010-0212)."
        );
    }
    if (/Nextendo rejected the stored account token/.test(text)) {
        problems.push(
            "**Nextendo session expired**: DEN was signed out. Sign in again from the Nextendo menu."
        );
    }
    const net = count(/httplib error=/g);
    if (net >= 3) {
        problems.push(
            `**Network**: DEN could not reach the Nextendo servers (${net} failed requests). ` +
                "Check your internet connection, and turn off any VPN, private DNS or ad blocker."
        );
    }
    if (/Device loss occurred/.test(text)) {
        problems.push(
            "**GPU driver crash** (device lost). Try another GPU driver version (Turnip) or a lower resolution."
        );
    }
    if (/Stopping shader preload|VK_ERROR_OUT_OF_DEVICE_MEMORY|VK_ERROR_OUT_OF_HOST_MEMORY|std::bad_alloc|Out of memory/i.test(text)) {
        problems.push(
            "**Low memory**: the device ran out of RAM. Close other apps, restart the device, then try again."
        );
    }
    const fatal = first(/Threw fatal error type \S+ with error code (0x[0-9a-fA-F]+)/);
    if (fatal) {
        problems.push(`**The game crashed with a fatal error** (code ${fatal}).`);
    }
    if (/Could not load NCA/.test(text)) {
        problems.push(
            "**Game files could not be read**: check your keys (prod.keys), your firmware and your game dump."
        );
    }
    if (/Unable to read firmware/.test(text)) {
        problems.push("**No firmware found**: install the firmware in DEN.");
    }
    const codes = new Set();
    for (const m of text.matchAll(/\b(2\d{3}-\d{4})\b/g)) {
        codes.add(m[1]);
    }
    for (const code of codes) {
        if (code === "2010-0212" && problems.some((p) => p.includes("2010-0212"))) {
            continue;
        }
        const hint = KNOWN_ERROR_CODES[code];
        problems.push(hint ? `**Error ${code}**: ${hint}` : `**Error code ${code}** appears in the log.`);
    }

    return { info, problems, looksLikeDenLog: info.version !== null };
}

export function formatReply(fileName, result) {
    const { info, problems, looksLikeDenLog } = result;
    if (!looksLikeDenLog) {
        return (
            `**${fileName}** doesn't look like a DEN or D2N log. ` +
            "Please send the eden_log.txt file from DEN, or for D2N the log from Settings > The newest log > Share log " +
            "(right after the problem happens)."
        );
    }
    const device = [info.model, info.api ? `(Android ${info.api})` : null].filter(Boolean).join(" ");
    const head = [info.version, device || null, info.firmware ? `firmware ${info.firmware}` : null]
        .filter(Boolean)
        .join(" · ");
    const games = info.games.length
        ? info.games.map((g) => (g.name ? `${g.name} (${g.tid})` : g.tid)).join(", ")
        : "none launched";
    let out = `**DEN log** — ${head}\nGame(s): ${games} · ${info.lines} lines\n`;
    if (problems.length === 0) {
        out += "✅ Nothing abnormal found in this log. Describe the issue (game, what happens, when).";
    } else {
        out += problems.map((p) => `⚠️ ${p}`).join("\n");
    }
    return out;
}

// ---------------------------------------------------------------------------------------------
// Discord
// ---------------------------------------------------------------------------------------------

const TOKEN = (process.env.DISCORD_TOKEN || "").trim();

async function rest(method, path, body) {
    for (let attempt = 0; attempt < 3; attempt++) {
        const res = await fetch(API + path, {
            method,
            headers: {
                Authorization: `Bot ${TOKEN}`,
                "Content-Type": "application/json",
                "User-Agent": USER_AGENT,
            },
            body: body ? JSON.stringify(body) : undefined,
        });
        if (res.status === 429) {
            const data = await res.json().catch(() => ({}));
            await new Promise((r) => setTimeout(r, Math.ceil((data.retry_after || 1) * 1000)));
            continue;
        }
        if (!res.ok) {
            console.error(`[den-logs] ${method} ${path} -> HTTP ${res.status}: ${await res.text()}`);
        }
        return res;
    }
    return null;
}

// The newest D2N release, read from GitHub at most once an hour (null when unknown)
let latestD2n = { tag: null, at: 0 };
async function latestD2nVersion() {
    if (Date.now() - latestD2n.at < 3600 * 1000) {
        return latestD2n.tag;
    }
    latestD2n.at = Date.now();
    try {
        const res = await fetch("https://api.github.com/repos/Dmr77680/D2N/releases/latest", {
            headers: { "User-Agent": USER_AGENT, Accept: "application/vnd.github+json" },
        });
        if (res.ok) {
            const tag = String((await res.json()).tag_name || "").replace(/^v/, "");
            latestD2n.tag = /^\d+(\.\d+)*$/.test(tag) ? tag : latestD2n.tag;
        }
    } catch (e) {
        console.error(`[den-logs] could not read the latest D2N release: ${e.message}`);
    }
    return latestD2n.tag;
}

function isLogAttachment(a) {
    const name = (a.filename || "").toLowerCase();
    return name.includes("log") && /\.(txt|log)$/.test(name) && (a.size || 0) <= MAX_LOG_BYTES;
}

async function handleMessage(msg) {
    if (!msg || msg.author?.bot || !Array.isArray(msg.attachments)) {
        return;
    }
    const logs = msg.attachments.filter(isLogAttachment);
    if (logs.length === 0) {
        return;
    }
    const replies = [];
    for (const a of logs.slice(0, 3)) {
        try {
            const res = await fetch(a.url, { headers: { "User-Agent": USER_AGENT } });
            if (!res.ok) {
                console.error(`[den-logs] download ${a.filename} -> HTTP ${res.status}`);
                continue;
            }
            const text = await res.text();
            replies.push(isD2nLog(text) ? formatD2nReply(a.filename, analyzeD2n(text, { latest: await latestD2nVersion() })) : formatReply(a.filename, analyze(text)));
        } catch (e) {
            console.error(`[den-logs] could not read ${a.filename}: ${e.message}`);
        }
    }
    if (replies.length === 0) {
        return;
    }
    let content = replies.join("\n\n");
    if (content.length > 1990) {
        content = content.slice(0, 1987) + "...";
    }
    await rest("POST", `/channels/${msg.channel_id}/messages`, {
        content,
        message_reference: {
            message_id: msg.id,
            channel_id: msg.channel_id,
            guild_id: msg.guild_id,
            fail_if_not_exists: false,
        },
        allowed_mentions: { parse: [], replied_user: false },
    });
    console.log(`[den-logs] replied to ${msg.author?.username} (${logs.length} log(s))`);
}

function connect() {
    let seq = null;
    let heartbeat = null;
    let acked = true;
    const ws = new WebSocket(GATEWAY);
    const send = (op, d) => ws.readyState === WebSocket.OPEN && ws.send(JSON.stringify({ op, d }));

    ws.addEventListener("message", (event) => {
        let payload;
        try {
            payload = JSON.parse(event.data);
        } catch {
            return;
        }
        const { op, d, s, t } = payload;
        if (s !== null && s !== undefined) {
            seq = s;
        }
        switch (op) {
            case 10: {
                const interval = d.heartbeat_interval;
                const beat = () => {
                    if (!acked) {
                        console.warn("[den-logs] no heartbeat ack, reconnecting");
                        ws.close(4000);
                        return;
                    }
                    acked = false;
                    send(1, seq);
                };
                setTimeout(beat, Math.floor(interval * Math.random()));
                heartbeat = setInterval(beat, interval);
                send(2, {
                    token: TOKEN,
                    intents: INTENTS,
                    properties: { os: "linux", browser: "den-logs", device: "den-logs" },
                });
                break;
            }
            case 11:
                acked = true;
                break;
            case 1:
                send(1, seq);
                break;
            case 7:
                ws.close(4000);
                break;
            case 9:
                setTimeout(() => ws.close(4000), 2000 + Math.random() * 3000);
                break;
            case 0:
                if (t === "READY") {
                    console.log(`[den-logs] connected as ${d.user?.username}`);
                } else if (t === "MESSAGE_CREATE") {
                    handleMessage(d).catch((e) => console.error(`[den-logs] ${e.stack || e}`));
                }
                break;
        }
    });

    ws.addEventListener("close", (event) => {
        clearInterval(heartbeat);
        if (event.code === 4004) {
            console.error("[den-logs] Discord refused the token (4004). Put a new token in /etc/denlogs.env.");
            process.exit(2);
        }
        if (event.code === 4014) {
            console.error(
                "[den-logs] Message Content Intent is off (4014). Turn it on: Discord Developer Portal > Bot."
            );
            process.exit(3);
        }
        console.warn(`[den-logs] disconnected (${event.code}), reconnecting in 5 s`);
        setTimeout(connect, 5000);
    });
    ws.addEventListener("error", () => {});
}

if (process.env.DENLOGS_NO_CONNECT !== "1") {
    if (!TOKEN) {
        console.error("[den-logs] DISCORD_TOKEN is missing (/etc/denlogs.env).");
        process.exit(1);
    }
    if (typeof WebSocket === "undefined") {
        console.error("[den-logs] This Node version has no WebSocket: Node 22 or newer is needed.");
        process.exit(1);
    }
    connect();
}
