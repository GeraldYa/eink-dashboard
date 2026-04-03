/**
 * E-ink 10.85" B&W dashboard renderer
 * 1360x480, 4-column compact layout
 */

const { createCanvas, GlobalFonts } = require('@napi-rs/canvas');
const os = require('os');
const { execSync } = require('child_process');
const fs = require('fs');
const path = require('path');

try { GlobalFonts.registerFromPath('/usr/share/fonts/truetype/dseg7.ttf', 'DSEG7'); } catch(e){}
try { GlobalFonts.registerFromPath('/usr/share/fonts/opentype/noto/NotoSansCJK-Bold.ttc', 'NotoB'); } catch(e){}
try { GlobalFonts.registerFromPath('/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc', 'Noto'); } catch(e){}
try { GlobalFonts.registerFromPath('/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf', 'DJB'); } catch(e){}
try { GlobalFonts.registerFromPath('/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf', 'DJ'); } catch(e){}

const W = 1360, H = 480;
const B = 'DJB, NotoB, sans-serif';
const R = 'DJ, Noto, sans-serif';

function getClaudeStats() {
  try {
    const claudeDir = path.join(os.homedir(), '.claude');
    const projectDirs = fs.readdirSync(path.join(claudeDir, 'projects'), { withFileTypes: true })
      .filter(d => d.isDirectory()).map(d => d.name);
    let totalConvos = 0, todayConvos = 0;
    const today = new Date().toISOString().slice(0, 10);
    for (const proj of projectDirs) {
      try {
        const files = fs.readdirSync(path.join(claudeDir, 'projects', proj)).filter(f => f.endsWith('.jsonl'));
        totalConvos += files.length;
        for (const f of files) {
          const stat = fs.statSync(path.join(claudeDir, 'projects', proj, f));
          if (stat.mtime.toISOString().slice(0, 10) === today) todayConvos++;
        }
      } catch(e) {}
    }
    let activeSessions = 0;
    try { activeSessions = parseInt(execSync('tmux list-sessions 2>/dev/null | wc -l').toString().trim()); } catch(e) {}
    return { totalConvos, todayConvos, activeSessions };
  } catch(e) {
    return { totalConvos: 0, todayConvos: 0, activeSessions: 0 };
  }
}

function renderDashboard(data, claudeUsage) {
  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#FFF';
  ctx.fillRect(0, 0, W, H);
  ctx.textBaseline = 'top';

  const now = new Date();
  const timeStr = now.toLocaleTimeString('en-US', { hour:'2-digit', minute:'2-digit', hour12:false, timeZone:'America/Toronto' });
  const dateStr = now.toLocaleDateString('en-US', { year:'numeric', month:'short', day:'numeric', weekday:'short', timeZone:'America/Toronto' });

  const weather = data.weather || {};
  const stocks = data.stocks || [];
  const news = data.news || [];

  // ============ COL 1: Clock + Weather (0-340) ============
  const C1W = 340;
  ctx.fillStyle = '#000';

  // Clock - DSEG7 digital display font
  ctx.font = `80px DSEG7, ${B}`;
  ctx.fillText(timeStr, 16, 28);

  // Date (bigger)
  ctx.font = `bold 28px ${B}`;
  ctx.fillText(dateStr, 18, 114);

  // Divider
  ctx.fillRect(18, 154, C1W - 36, 3);

  // Temperature + description
  ctx.font = `bold 80px ${B}`;
  ctx.fillText(`${weather.temp ?? '--'}°`, 18, 164);
  ctx.font = `bold 24px ${B}`;
  const desc = weather.description || weather.description_zh || '--';
  const descX = 210;
  const descMaxW = C1W - descX - 10;
  if (ctx.measureText(desc).width > descMaxW) {
    ctx.font = `bold 20px ${B}`;
  }
  ctx.fillText(desc, descX, 192);

  // Weather details
  ctx.fillRect(18, 268, C1W - 36, 2);
  ctx.font = `bold 22px ${B}`;
  ctx.fillText(`Feels ${weather.feels_like ?? '--'}°`, 18, 284);
  ctx.fillText(`Wind ${weather.wind ?? '--'}km/h`, 180, 284);
  ctx.fillText(`Hum ${weather.humidity ?? '--'}%`, 18, 318);
  ctx.fillText(`H ${weather.high ?? '--'}° L ${weather.low ?? '--'}°`, 180, 318);

  // System
  ctx.fillRect(18, 360, C1W - 36, 2);
  const upH = Math.floor(os.uptime() / 3600);
  const cpuLoad = os.loadavg()[0].toFixed(1);
  const memPct = Math.round((1 - os.freemem() / os.totalmem()) * 100);
  ctx.font = `bold 18px ${B}`;
  ctx.fillText(`CPU ${cpuLoad}  |  RAM ${memPct}%  |  Up ${upH}h`, 18, 378);
  // RAM bar full width
  ctx.fillRect(18, 404, C1W - 36, 12);
  ctx.fillStyle = '#FFF'; ctx.fillRect(20, 406, C1W - 40, 8);
  ctx.fillStyle = '#000'; ctx.fillRect(20, 406, (C1W - 40) * memPct / 100, 8);

  // Refresh interval
  let cfgRefresh = 5;
  try { cfgRefresh = JSON.parse(fs.readFileSync(path.join(__dirname, 'eink-config.json'), 'utf-8')).refresh_minutes || 5; } catch(e) {}
  ctx.font = `bold 18px ${B}`;
  ctx.fillText(`Refresh: ${cfgRefresh} min`, 18, 424);

  // ============ COL 2: Claude Code + Wishlist (340-680) ============
  const C2X = 350, C2W = 330;
  ctx.fillStyle = '#000';
  ctx.fillRect(C2X - 5, 0, 3, H);

  // Header
  ctx.fillRect(C2X, 0, C2W, 40);
  ctx.fillStyle = '#FFF';
  ctx.font = `bold 22px ${B}`;
  ctx.fillText('Claude Code', C2X + 12, 8);
  ctx.fillStyle = '#000';

  let cy = 52;
  const cu = claudeUsage || {};
  const fiveH = cu.five_hour || {};
  const sevenD = cu.seven_day || {};
  const fivePct = Math.round(fiveH.utilization || 0);
  const sevenPct = Math.round(sevenD.utilization || 0);
  const barW = C2W - 28, barH = 20;

  // 5-hour usage
  ctx.font = `bold 22px ${B}`;
  ctx.fillText(`5-Hour  ${fivePct}%`, C2X + 14, cy);
  if (fiveH.resets_at) {
    const reset = new Date(fiveH.resets_at);
    const resetStr = reset.toLocaleTimeString('en-US', { hour:'2-digit', minute:'2-digit', hour12:false, timeZone:'America/Toronto' });
    ctx.textAlign = 'right';
    ctx.fillText(`Reset ${resetStr}`, C2X + C2W - 14, cy);
    ctx.textAlign = 'left';
  }
  cy += 30;
  ctx.fillRect(C2X + 14, cy, barW, barH);
  ctx.fillStyle = '#FFF'; ctx.fillRect(C2X + 16, cy + 2, barW - 4, barH - 4);
  ctx.fillStyle = '#000'; ctx.fillRect(C2X + 16, cy + 2, Math.max(0, (barW - 4) * fivePct / 100), barH - 4);
  cy += 36;

  // 7-day usage
  ctx.font = `bold 22px ${B}`;
  ctx.fillText(`7-Day  ${sevenPct}%`, C2X + 14, cy);
  if (sevenD.resets_at) {
    const reset = new Date(sevenD.resets_at);
    const resetStr = reset.toLocaleDateString('en-US', { month:'short', day:'numeric', timeZone:'America/Toronto' });
    ctx.textAlign = 'right';
    ctx.fillText(`Reset ${resetStr}`, C2X + C2W - 14, cy);
    ctx.textAlign = 'left';
  }
  cy += 30;
  ctx.fillRect(C2X + 14, cy, barW, barH);
  ctx.fillStyle = '#FFF'; ctx.fillRect(C2X + 16, cy + 2, barW - 4, barH - 4);
  ctx.fillStyle = '#000'; ctx.fillRect(C2X + 16, cy + 2, Math.max(0, (barW - 4) * sevenPct / 100), barH - 4);
  cy += 34;

  // Session stats (same section as Claude Code)
  const localClaude = getClaudeStats();
  ctx.font = `bold 20px ${B}`;
  ctx.fillText(`${localClaude.activeSessions} Sessions  |  ${localClaude.totalConvos} Convos`, C2X + 14, cy);

  // Divider before wishlist
  cy += 38;
  ctx.fillRect(C2X, cy, C2W, 40);
  ctx.fillStyle = '#FFF';
  ctx.font = `bold 22px ${B}`;
  ctx.fillText('Wishlist', C2X + 12, cy + 8);
  ctx.fillStyle = '#000';
  cy += 50;

  // Wishlist items
  // Load wishlist from config
  let wishlist = ['Ergo Chair', 'Mac Studio', 'iPhone Fold', 'Driveway'];
  try {
    const cfg = JSON.parse(fs.readFileSync(path.join(__dirname, 'eink-config.json'), 'utf-8'));
    if (cfg.wishlist && cfg.wishlist.length) wishlist = cfg.wishlist;
  } catch(e) {}
  ctx.font = `bold 22px ${B}`;
  for (let i = 0; i < wishlist.length; i++) {
    // Checkbox
    ctx.fillRect(C2X + 14, cy + 2, 20, 20);
    ctx.fillStyle = '#FFF';
    ctx.fillRect(C2X + 16, cy + 4, 16, 16);
    ctx.fillStyle = '#000';
    // Text
    ctx.fillText(wishlist[i], C2X + 42, cy);
    cy += 34;
  }

  // ============ COL 3: Stocks (680-1000) ============
  const C3X = 690, C3W = 310;
  ctx.fillStyle = '#000';
  ctx.fillRect(C3X - 5, 0, 3, H);

  let sy = 10;
  for (let i = 0; i < Math.min(stocks.length, 6); i++) {
    const s = stocks[i];
    if (i % 2 === 0) {
      ctx.fillStyle = '#EDEDED';
      ctx.fillRect(C3X + 4, sy, C3W - 8, 70);
    }
    ctx.fillStyle = '#000';
    ctx.font = `bold 22px ${B}`;
    ctx.fillText(s.symbol, C3X + 12, sy + 6);
    ctx.font = `bold 28px ${B}`;
    ctx.fillText(s.price.toFixed(2), C3X + 12, sy + 34);
    const pct = s.pct;
    const changeStr = `${pct >= 0 ? '+' : ''}${pct.toFixed(2)}%`;
    ctx.font = `bold 22px ${B}`;
    ctx.textAlign = 'right';
    if (pct < 0) {
      const tw = ctx.measureText(changeStr).width;
      ctx.fillStyle = '#000';
      ctx.fillRect(C3X + C3W - 14 - tw - 10, sy + 22, tw + 20, 32);
      ctx.fillStyle = '#FFF';
      ctx.fillText(changeStr, C3X + C3W - 10, sy + 26);
    } else {
      ctx.fillText(changeStr, C3X + C3W - 10, sy + 26);
    }
    ctx.textAlign = 'left';
    ctx.fillStyle = '#000';
    sy += 74;
  }

  // ============ COL 4: News in Chinese (1000-1360) ============
  const C4X = 1010, C4W = 350;
  ctx.fillStyle = '#000';
  ctx.fillRect(C4X - 5, 0, 3, H);

  let ny = 10;
  const newsCount = Math.min(news.length, 5);
  // Calculate available height per item (leave bottom margin)
  const availH = H - 30;
  const itemH = Math.floor(availH / newsCount);

  for (let i = 0; i < newsCount; i++) {
    const n = news[i];

    // Number badge
    ctx.fillStyle = '#000';
    ctx.fillRect(C4X, ny, 28, 28);
    ctx.fillStyle = '#FFF';
    ctx.font = `bold 16px ${B}`;
    ctx.fillText(`${i+1}`, C4X + 8, ny + 5);

    // Title (smart wrap: CJK by char, English by word)
    ctx.fillStyle = '#000';
    ctx.font = `bold 22px ${B}`;
    const title = n.title || n.title_zh || '';
    const maxTW = C4W - 46;
    const maxLines = itemH > 80 ? 3 : 2;
    // Split into tokens: CJK chars individually, English by word (split on space)
    const tokens = [];
    let word = '';
    for (const ch of title) {
      if (ch.charCodeAt(0) > 0x2E7F) { // CJK range
        if (word) { tokens.push(word); word = ''; }
        tokens.push(ch);
      } else if (ch === ' ') {
        if (word) { tokens.push(word); word = ''; }
        tokens.push(' ');
      } else {
        word += ch;
      }
    }
    if (word) tokens.push(word);

    let line = '', lineY = ny, lineCount = 0;
    for (const tok of tokens) {
      const test = line + tok;
      if (ctx.measureText(test).width > maxTW && line) {
        lineCount++;
        if (lineCount >= maxLines) {
          // Last allowed line — truncate here with full content
          line += '…';
          break;
        }
        ctx.fillText(line, C4X + 36, lineY);
        line = tok; lineY += 28;
      } else { line = test; }
    }
    if (line) ctx.fillText(line, C4X + 36, lineY);

    ny += itemH;
    if (i < newsCount - 1) {
      ctx.fillStyle = '#CCC';
      ctx.fillRect(C4X, ny - 6, C4W - 12, 1);
    }
  }

  // ============ Frame ============
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, W, 3);
  ctx.fillRect(0, H-3, W, 3);
  ctx.fillRect(0, 0, 3, H);
  ctx.fillRect(W-3, 0, 3, H);

  return canvas;
}

function canvasTo1bpp(canvas) {
  const ctx = canvas.getContext('2d');
  const imageData = ctx.getImageData(0, 0, W, H);
  const pixels = imageData.data;
  const bytesPerRow = W / 8;
  const buf = Buffer.alloc(bytesPerRow * H);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const idx = (y * W + x) * 4;
      const gray = pixels[idx] * 0.299 + pixels[idx+1] * 0.587 + pixels[idx+2] * 0.114;
      if (gray > 150) {
        buf[y * bytesPerRow + Math.floor(x/8)] |= (1 << (7 - (x%8)));
      }
    }
  }
  return buf;
}

module.exports = { renderDashboard, canvasTo1bpp, W, H };
