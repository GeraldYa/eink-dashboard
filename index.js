require('dotenv').config();
const express = require('express');
const RSSParser = require('rss-parser');
const path = require('path');
const fs = require('fs');
const app = express();
const PORT = 3100;
const rss = new RSSParser();
app.use(express.json());

// ============ Cache ============
let cache = {
  weather: null,
  stocks: null,
  news: null,
  weatherTime: 0,
  stocksTime: 0,
  newsTime: 0,
};

const WEATHER_TTL = 10 * 60 * 1000;  // 10 min
const STOCKS_TTL  = 60 * 1000;       // 1 min
const NEWS_TTL    = 30 * 60 * 1000;  // 30 min

// ============ Weather (Open-Meteo, no API key) ============
// Niagara Falls, ON: lat 43.09, lon -79.08
async function fetchWeather() {
  if (cache.weather && Date.now() - cache.weatherTime < WEATHER_TTL) {
    return cache.weather;
  }

  try {
    const url = 'https://api.open-meteo.com/v1/forecast?latitude=43.09&longitude=-79.08' +
      '&current=temperature_2m,relative_humidity_2m,apparent_temperature,weather_code,wind_speed_10m' +
      '&daily=temperature_2m_max,temperature_2m_min&timezone=America/Toronto&forecast_days=1';

    const res = await fetch(url);
    const data = await res.json();
    const cur = data.current;

    // Map WMO weather codes to simple icon names
    const code = cur.weather_code;
    let icon = 'cloud', description = 'Cloudy', description_zh = '\u591a\u4e91';
    if (code === 0) { icon = 'sun'; description = 'Clear Sky'; description_zh = '\u6674'; }
    else if (code <= 3) {
      icon = 'cloud';
      description = ['Mainly Clear', 'Partly Cloudy', 'Overcast'][code - 1];
      description_zh = ['\u6674\u95f4\u591a\u4e91', '\u591a\u4e91', '\u9634\u5929'][code - 1];
    }
    else if (code <= 48) { icon = 'fog'; description = 'Foggy'; description_zh = '\u96fe'; }
    else if (code <= 57) { icon = 'rain'; description = 'Drizzle'; description_zh = '\u6bdb\u6bdb\u96e8'; }
    else if (code <= 65) { icon = 'rain'; description = 'Rain'; description_zh = '\u96e8'; }
    else if (code <= 67) { icon = 'rain'; description = 'Freezing Rain'; description_zh = '\u51bb\u96e8'; }
    else if (code <= 75) { icon = 'snow'; description = 'Snow'; description_zh = '\u96ea'; }
    else if (code === 77) { icon = 'snow'; description = 'Snow Grains'; description_zh = '\u96ea\u7c92'; }
    else if (code <= 82) { icon = 'rain'; description = 'Rain Showers'; description_zh = '\u9635\u96e8'; }
    else if (code <= 86) { icon = 'snow'; description = 'Snow Showers'; description_zh = '\u9635\u96ea'; }
    else if (code <= 99) { icon = 'storm'; description = 'Thunderstorm'; description_zh = '\u96f7\u66b4'; }

    cache.weather = {
      city: "Niagara Falls",
      temp: Math.round(cur.temperature_2m),
      feels_like: Math.round(cur.apparent_temperature),
      humidity: Math.round(cur.relative_humidity_2m),
      description,
      description_zh,
      icon,
      wind: Math.round(cur.wind_speed_10m),
      high: Math.round(data.daily.temperature_2m_max[0]),
      low: Math.round(data.daily.temperature_2m_min[0]),
    };
    cache.weatherTime = Date.now();
    console.log('[Weather] Updated:', cache.weather.temp + '°C', cache.weather.description);
  } catch (e) {
    console.error('[Weather] Error:', e.message);
    if (!cache.weather) {
      cache.weather = { city: "Toronto", temp: 0, feels_like: 0, humidity: 0, description: "N/A", icon: "cloud", wind: 0, high: 0, low: 0 };
    }
  }
  return cache.weather;
}

// ============ Stocks (Yahoo Finance, no API key) ============
const STOCK_SYMBOLS = ['AAPL', 'NVDA', 'AMD', '^IXIC', '^GSPC', 'TSLA'];
// Display names for index symbols
const DISPLAY_NAMES = { '^IXIC': 'NASDAQ', '^GSPC': 'S&P500' };

async function fetchStocks() {
  if (cache.stocks && Date.now() - cache.stocksTime < STOCKS_TTL) {
    return cache.stocks;
  }

  try {
    const results = await Promise.all(STOCK_SYMBOLS.map(async (symbol) => {
      const url = `https://query1.finance.yahoo.com/v8/finance/chart/${symbol}?interval=1d&range=1d`;
      const res = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0' } });
      const data = await res.json();
      const meta = data.chart.result[0].meta;
      const price = meta.regularMarketPrice;
      const prevClose = meta.chartPreviousClose;
      const change = price - prevClose;
      const pct = (change / prevClose) * 100;
      return {
        symbol: DISPLAY_NAMES[symbol] || symbol,
        price: parseFloat(price.toFixed(2)),
        change: parseFloat(change.toFixed(2)),
        pct: parseFloat(pct.toFixed(2)),
      };
    }));

    cache.stocks = results;
    cache.stocksTime = Date.now();
    console.log('[Stocks] Updated:', cache.stocks.length, 'symbols');
  } catch (e) {
    console.error('[Stocks] Error:', e.message);
    if (!cache.stocks) {
      cache.stocks = STOCK_SYMBOLS.map(s => ({ symbol: s, price: 0, change: 0, pct: 0 }));
    }
  }
  return cache.stocks;
}

// ============ News (Google News RSS + AI summary) ============
const GEMINI_URL = 'https://api.tokentrove.co/v1beta/models/gemini-3.1-flash-lite-preview:generateContent';
const GEMINI_KEY = process.env.GEMINI_API_KEY;

async function callGemini(prompt) {
  try {
    const resp = await fetch(`${GEMINI_URL}?key=${GEMINI_KEY}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: { maxOutputTokens: 1000, thinkingConfig: { thinkingBudget: 0 } }
      })
    });
    const json = await resp.json();
    return json.candidates?.[0]?.content?.parts?.[0]?.text?.trim() || '';
  } catch (e) {
    console.error('[Gemini] Error:', e.message);
    return '';
  }
}

async function generateSummary(title) {
  return callGemini(`Based on this news headline, write a summary of exactly 350-400 English characters (about 4-5 sentences). Explain what the story is about, why it matters, and key details. Be factual and informative. Respond with ONLY the summary, no prefix.\n\nHeadline: ${title}`);
}

async function translateToZh(title, summary) {
  const result = await callGemini(`Translate the following news title and summary to Simplified Chinese. Use only common simplified Chinese characters (GB2312 standard). Avoid rare or traditional characters. The Chinese summary MUST be 150-200 Chinese characters (not longer, the display is small). Respond in JSON format: {"title":"...","summary":"..."}\n\nTitle: ${title}\nSummary: ${summary}`);
  try {
    const clean = result.replace(/```json\n?|\n?```/g, '').trim();
    return JSON.parse(clean);
  } catch {
    return { title: title, summary: summary };
  }
}

async function fetchNews() {
  if (cache.news && Date.now() - cache.newsTime < NEWS_TTL) {
    return cache.news;
  }

  try {
    const feed = await rss.parseURL('https://news.google.com/rss/topics/CAAqJggKIiBDQkFTRWdvSUwyMHZNRGRqTVhZU0FtVnVHZ0pWVXlnQVAB?hl=en-US&gl=US&ceid=US:en');
    const sanitize = (s) => s
      .replace(/\u2018|\u2019/g, "'")   // smart single quotes
      .replace(/\u201C|\u201D/g, '"')   // smart double quotes
      .replace(/\u2014/g, '--')         // em-dash
      .replace(/\u2013/g, '-')          // en-dash
      .replace(/\u2026/g, '...')        // ellipsis
      .replace(/\u00A0/g, ' ');         // non-breaking space

    const items = feed.items.slice(0, 5).map(item => ({
      title: sanitize(item.title.replace(/ - .*$/, '')),
      source: item.title.match(/ - ([^-]+)$/)?.[1]?.trim() || 'News',
      summary: '',
      title_zh: '',
      summary_zh: '',
    }));

    // Generate summaries, then translate — all in parallel
    await Promise.all(items.map(async (item) => {
      item.summary = await generateSummary(item.title);
      const zh = await translateToZh(item.title, item.summary);
      item.title_zh = zh.title;
      item.summary_zh = zh.summary;
    }));

    cache.news = items;
    cache.newsTime = Date.now();
    console.log('[News] Updated:', cache.news.length, 'articles with summaries');
  } catch (e) {
    console.error('[News] Error:', e.message);
    if (!cache.news) {
      cache.news = [{ title: "Unable to load news", source: "Error", summary: "" }];
    }
  }
  return cache.news;
}

// ============ API Endpoints ============

app.get('/api/dashboard', async (req, res) => {
  const [weather, stocks, news] = await Promise.all([
    fetchWeather(), fetchStocks(), fetchNews()
  ]);
  res.json({ weather, stocks, news, timestamp: Date.now() });
});

app.get('/api/news/:id', async (req, res) => {
  const news = await fetchNews();
  const idx = parseInt(req.params.id);
  if (idx >= 0 && idx < news.length) {
    res.json(news[idx]);
  } else {
    res.status(404).json({ error: 'Not found' });
  }
});
app.get('/api/weather', async (req, res) => res.json(await fetchWeather()));
app.get('/api/stocks', async (req, res) => res.json(await fetchStocks()));
app.get('/api/news', async (req, res) => res.json(await fetchNews()));
app.get('/api/ping', (req, res) => res.json({ status: "ok" }));

// Claude Code OAuth
const claude = require('./claude-usage');

app.get('/claude/auth', (req, res) => {
  const url = claude.getAuthUrl();
  res.send(`<html><body style="font-family:sans-serif;max-width:600px;margin:40px auto">
    <h2>Claude Code Authorization</h2>
    <p>1. Click the link below to authorize:</p>
    <p><a href="${url}" target="_blank" style="word-break:break-all">${url}</a></p>
    <p>2. After login, you'll be redirected to a page that won't load (localhost:18924). That's OK.</p>
    <p>3. Copy the <b>full URL</b> from the browser address bar and paste it below:</p>
    <form action="/claude/callback" method="GET">
      <input name="url" type="text" placeholder="Paste the full callback URL here..." style="width:100%;padding:8px;font-size:16px">
      <button type="submit" style="margin-top:8px;padding:8px 24px;font-size:16px">Submit</button>
    </form>
  </body></html>`);
});

app.get('/claude/callback', async (req, res) => {
  try {
    let code = req.query.code;
    // If user pasted full URL, extract code from it
    if (!code && req.query.url) {
      const u = new URL(req.query.url);
      code = u.searchParams.get('code');
    }
    if (!code) return res.status(400).send('No authorization code found');
    await claude.exchangeCode(code);
    res.send('<h1>Claude Authorization Successful!</h1><p>You can close this tab.</p>');
  } catch (e) {
    res.status(500).send(`Auth failed: ${e.message}`);
  }
});

app.get('/claude/status', async (req, res) => {
  if (!claude.isAuthed()) return res.json({ authed: false });
  const usage = await claude.fetchUsage();
  res.json({ authed: true, usage });
});

// E-ink config API
const CONFIG_FILE = path.resolve(__dirname, 'eink-config.json');

function loadEinkConfig() {
  try { return JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf-8')); }
  catch { return { wishlist: [], stocks: STOCK_SYMBOLS, refresh_minutes: 5 }; }
}

app.get('/api/eink-config', (req, res) => res.json(loadEinkConfig()));

app.post('/api/eink-config', (req, res) => {
  const cfg = req.body;
  fs.writeFileSync(CONFIG_FILE, JSON.stringify(cfg, null, 2));
  // Clear caches so next render uses new config
  einkCache = null; einkCacheTime = 0;
  console.log('[E-ink] Config updated:', JSON.stringify(cfg).slice(0, 200));
  res.json({ ok: true });
});

app.post('/api/eink-force-refresh', (req, res) => {
  einkCache = null; einkCacheTime = 0;
  console.log('[E-ink] Force refresh triggered');
  res.json({ ok: true });
});

// E-ink admin page
app.get('/eink', (req, res) => res.sendFile(path.resolve(__dirname, 'eink-admin.html'), { dotfiles: 'allow' }));

// Preview UI
app.get('/preview', (req, res) => res.sendFile(path.resolve(__dirname, 'preview.html'), { dotfiles: 'allow' }));

// Background images - rotate hourly from multiple variants
const BG_DIR = path.resolve(__dirname, 'backgrounds');
const WEATHER_ICON_MAP = {
  sun: 'weather_clear', cloud: 'weather_cloud', fog: 'weather_cloud',
  rain: 'weather_rain', snow: 'weather_snow', storm: 'weather_storm',
};

// Find all variants for a given prefix (e.g. "stocks" -> ["stocks_1.jpg", "stocks_2.jpg", ...])
const bgCache = {};
function getBgVariants(prefix) {
  if (bgCache[prefix]) return bgCache[prefix];
  try {
    const variants = fs.readdirSync(BG_DIR)
      .filter(f => f.startsWith(prefix + '_') && f.endsWith('.jpg'))
      .sort();
    bgCache[prefix] = variants;
    return variants;
  } catch { return []; }
}

// Pick variant based on current minute (rotates every minute)
function pickBgByMinute(prefix) {
  let variants = getBgVariants(prefix);
  if (variants.length === 0) {
    const single = prefix + '.jpg';
    if (fs.existsSync(path.join(BG_DIR, single))) return single;
    return null;
  }
  const now = new Date();
  const minuteOfDay = now.getHours() * 60 + now.getMinutes();
  return variants[minuteOfDay % variants.length];
}

app.get('/api/bg/weather', async (req, res) => {
  const w = cache.weather || await fetchWeather();
  const prefix = WEATHER_ICON_MAP[w.icon] || 'weather_cloud';
  const file = pickBgByMinute(prefix);
  if (file) res.sendFile(path.join(BG_DIR, file), { dotfiles: 'allow' });
  else res.status(404).send('No background');
});
app.get('/api/bg/stocks', (req, res) => {
  const file = pickBgByMinute('stocks');
  if (file) res.sendFile(path.join(BG_DIR, file), { dotfiles: 'allow' });
  else res.status(404).send('No background');
});
app.get('/api/bg/news', (req, res) => {
  const file = pickBgByMinute('news');
  if (file) res.sendFile(path.join(BG_DIR, file), { dotfiles: 'allow' });
  else res.status(404).send('No background');
});

// RGB565 background for ESP32 LVGL (480x266, byte-swapped for LV_COLOR_16_SWAP)
const sharp = require('sharp');
const rgb565Cache = {};

app.get('/api/bg-rgb565/:tab', async (req, res) => {
  try {
    const tab = req.params.tab;
    let prefix;
    if (tab === 'weather') {
      const w = cache.weather || await fetchWeather();
      prefix = WEATHER_ICON_MAP[w.icon] || 'weather_cloud';
    } else if (tab === 'stocks') {
      prefix = 'stocks';
    } else if (tab === 'news') {
      prefix = 'news';
    } else {
      return res.status(400).send('Invalid tab');
    }

    const file = pickBgByMinute(prefix);
    if (!file) return res.status(404).send('No background');

    // Only cache current file; clear stale entries
    const cacheKey = tab + ':' + file;
    if (rgb565Cache[cacheKey]) {
      res.set('Content-Type', 'application/octet-stream');
      return res.send(rgb565Cache[cacheKey]);
    }
    // Evict old cache for this tab
    for (const k of Object.keys(rgb565Cache)) {
      if (k.startsWith(tab + ':')) delete rgb565Cache[k];
    }

    const filePath = path.join(BG_DIR, file);
    const { data, info } = await sharp(filePath)
      .resize(480, 266, { fit: 'cover' })
      .removeAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });

    // Convert RGB888 to RGB565 with byte swap (for LV_COLOR_16_SWAP)
    const pixelCount = 480 * 266;
    const rgb565 = Buffer.alloc(pixelCount * 2);
    for (let i = 0; i < pixelCount; i++) {
      const r = data[i * 3];
      const g = data[i * 3 + 1];
      const b = data[i * 3 + 2];
      const rgb = ((r >> 3) << 11) | ((g >> 2) << 5) | (b >> 3);
      // Big-endian for LV_COLOR_16_SWAP=y
      rgb565[i * 2] = (rgb >> 8) & 0xFF;
      rgb565[i * 2 + 1] = rgb & 0xFF;
    }

    rgb565Cache[cacheKey] = rgb565;
    res.set('Content-Type', 'application/octet-stream');
    res.send(rgb565);
  } catch (e) {
    console.error('[BG-RGB565] Error:', e.message);
    res.status(500).send('Conversion error');
  }
});

// E-ink 10.85" B&W dashboard bitmap
const { renderDashboard, canvasTo1bpp } = require('./eink-render');
let einkCache = null;
let einkCacheTime = 0;

app.get('/api/eink-dashboard', async (req, res) => {
  try {
    const [weather, stocks, news] = await Promise.all([
      fetchWeather(), fetchStocks(), fetchNews()
    ]);
    // Cache for 60s
    if (!einkCache || Date.now() - einkCacheTime > 60000) {
      const claudeUsage = claude.isAuthed() ? await claude.fetchUsage() : null;
      const canvas = renderDashboard({ weather, stocks, news }, claudeUsage);
      einkCache = canvasTo1bpp(canvas);
      einkCacheTime = Date.now();
      console.log('[E-ink] Rendered dashboard: %d bytes', einkCache.length);
    }
    res.set('Content-Type', 'application/octet-stream');
    res.send(einkCache);
  } catch (e) {
    console.error('[E-ink] Error:', e.message);
    res.status(500).send('Render error');
  }
});

// E-ink dashboard preview (PNG for browser)
app.get('/api/eink-preview', async (req, res) => {
  try {
    const [weather, stocks, news] = await Promise.all([
      fetchWeather(), fetchStocks(), fetchNews()
    ]);
    const claudeUsage = claude.isAuthed() ? await claude.fetchUsage() : null;
    const canvas = renderDashboard({ weather, stocks, news }, claudeUsage);
    const buf = canvas.toBuffer('image/png');
    res.set('Content-Type', 'image/png');
    res.send(buf);
  } catch (e) {
    res.status(500).send('Render error');
  }
});

// Audio files
const AUDIO_DIR = path.resolve(__dirname, 'audio');
app.get('/api/audio/:name', (req, res) => {
  const name = path.basename(req.params.name);
  const filePath = path.join(AUDIO_DIR, name);
  if (!filePath.startsWith(AUDIO_DIR)) return res.status(400).send('Invalid path');
  res.sendFile(filePath, { dotfiles: 'allow' });
});

// ============ Terminus Proxy (PNG -> raw 1bpp for 10.85" e-ink) ============
const TERMINUS_URL = 'http://192.168.2.91:2300';

app.get('/api/terminus-display', async (req, res) => {
  try {
    // Forward to Terminus /api/display with all headers
    const headers = {};
    for (const h of ['id','access_token','fw_version','model','width','height','battery_voltage','rssi','refresh_rate']) {
      if (req.headers[h]) headers[h] = req.headers[h];
    }
    const resp = await fetch(`${TERMINUS_URL}/api/display`, { headers });
    const data = await resp.json();
    console.log('[Terminus] Display response:', JSON.stringify(data).slice(0, 300));

    if (!data.image_url) {
      return res.json(data);
    }

    // Download PNG from Terminus
    const imgResp = await fetch(data.image_url);
    if (!imgResp.ok) {
      return res.json({ ...data, proxy_error: 'image download failed' });
    }
    const imgBuf = Buffer.from(await imgResp.arrayBuffer());

    // Convert: resize to 1360x480, grayscale
    const sharp = require('sharp');
    const { data: rawPixels } = await sharp(imgBuf)
      .resize(1360, 480, { fit: 'contain', background: '#FFFFFF' })
      .grayscale()
      .raw()
      .toBuffer({ resolveWithObject: true });

    // Simple threshold to 1bpp
    const W = 1360, H = 480;
    const bytesPerRow = W / 8;
    const buf = Buffer.alloc(bytesPerRow * H);
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        if (rawPixels[y * W + x] > 128) {
          buf[y * bytesPerRow + Math.floor(x / 8)] |= (1 << (7 - (x % 8)));
        }
      }
    }

    const fname = `terminus_${Date.now()}.bin`;
    const fpath = path.join('/tmp', fname);
    fs.writeFileSync(fpath, buf);

    // Return modified response pointing to our converted image
    res.json({
      ...data,
      image_url: `http://192.168.2.106:${PORT}/api/terminus-image/${fname}`,
      update_firmware: false,
    });
  } catch (e) {
    console.error('[Terminus] Proxy error:', e.message);
    res.status(500).json({ error: e.message });
  }
});

// Gray test pattern: 4 horizontal bands (black, dark gray, light gray, white)
app.get('/api/eink-gray-test', (req, res) => {
  const W = 1360, H = 480;
  const bytesPerRow = W / 8;
  const planeSize = bytesPerRow * H;
  const buf = Buffer.alloc(planeSize * 2);
  const oldPlane = buf;
  const newPlane = buf.subarray(planeSize);

  for (let y = 0; y < H; y++) {
    let level;
    if (y < 120) level = 0;       // black  (00)
    else if (y < 240) level = 1;   // dark gray (01)
    else if (y < 360) level = 2;   // light gray (10)
    else level = 3;                 // white (11)

    for (let x = 0; x < W; x++) {
      const byteIdx = y * bytesPerRow + Math.floor(x / 8);
      const bitIdx = 7 - (x % 8);
      if (level & 0x02) oldPlane[byteIdx] |= (1 << bitIdx);
      if (level & 0x01) newPlane[byteIdx] |= (1 << bitIdx);
    }
  }

  res.set('Content-Type', 'application/octet-stream');
  res.send(buf);
  console.log('[E-ink] Gray test: %d bytes', buf.length);
});

app.get('/api/terminus-image/:name', (req, res) => {
  const fpath = path.join('/tmp', path.basename(req.params.name));
  if (fs.existsSync(fpath)) {
    res.set('Content-Type', 'application/octet-stream');
    res.sendFile(fpath);
    // Clean up after serving
    setTimeout(() => fs.unlinkSync(fpath), 60000);
  } else {
    res.status(404).send('Not found');
  }
});

// ============ TRMNL BYOS Protocol ============
const devices = {};  // MAC -> { api_key, friendly_id, registered }

app.get('/api/setup', async (req, res) => {
  const mac = req.headers['id'] || 'unknown';
  const api_key = require('crypto').randomBytes(16).toString('base64url');
  const friendly_id = mac.replace(/:/g, '').slice(-6).toUpperCase();

  devices[mac] = { api_key, friendly_id, registered: true };
  console.log('[BYOS] Device setup: %s -> %s', mac, friendly_id);

  // Render welcome image
  const { renderDashboard, canvasTo1bpp } = require('./eink-render');
  const [weather, stocks, news] = await Promise.all([fetchWeather(), fetchStocks(), fetchNews()]);
  const canvas = renderDashboard({ weather, stocks, news });
  const bmp = canvasTo1bpp(canvas);
  const imgPath = `/tmp/trmnl_setup_${friendly_id}.bin`;
  require('fs').writeFileSync(imgPath, bmp);

  res.json({
    status: 0,
    api_key,
    friendly_id,
    image_url: `http://192.168.2.106:${PORT}/api/eink-dashboard`,
    filename: 'setup-welcome',
    message: `Welcome ${friendly_id}`
  });
});

app.get('/api/display', async (req, res) => {
  const mac = req.headers['id'] || 'unknown';
  const token = req.headers['access_token'] || '';
  const width = req.headers['width'] || '1360';
  const height = req.headers['height'] || '480';
  const battery = req.headers['battery_voltage'] || '0';
  const rssi = req.headers['rssi'] || '0';

  console.log('[BYOS] Display request: MAC=%s W=%s H=%s Batt=%s RSSI=%s', mac, width, height, battery, rssi);

  // Force re-render
  einkCache = null;
  einkCacheTime = 0;

  res.json({
    status: 0,
    image_url: `http://192.168.2.106:${PORT}/api/eink-dashboard`,
    filename: new Date().toISOString(),
    refresh_rate: '300',
    update_firmware: false,
    firmware_url: null,
    reset_firmware: false
  });
});

app.post('/api/log', (req, res) => {
  console.log('[BYOS] Log:', JSON.stringify(req.body).slice(0, 200));
  res.sendStatus(204);
});

app.listen(PORT, '0.0.0.0', () => {
  console.log(`[ESP32 API] Running on http://0.0.0.0:${PORT}`);
  // Pre-fetch all data on startup
  Promise.all([fetchWeather(), fetchStocks(), fetchNews()])
    .then(() => console.log('[ESP32 API] All data pre-fetched'))
    .catch(e => console.error('[ESP32 API] Pre-fetch error:', e.message));
});
