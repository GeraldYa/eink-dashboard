/**
 * Background Image Refresh Script
 *
 * Replaces a random subset of existing backgrounds with freshly AI-generated ones.
 * Run daily via cron: 0 4 * * * cd /path/to/server && node refresh-backgrounds.js
 *
 * Each run replaces up to REFRESH_COUNT images (default 6: 1 per category).
 */

require('dotenv').config();
const fs = require('fs');
const path = require('path');
const sharp = require('sharp');

const dir = path.resolve(__dirname, 'backgrounds');
const API_URL = 'https://api.tokentrove.co/v1beta/models/gemini-3.1-flash-image-preview:generateContent';
const API_KEY = process.env.GEMINI_API_KEY;
const REFRESH_COUNT_PER_CATEGORY = 1;

const STYLE_BASE = `Technical requirements:
- Exact resolution: 480x266 pixels (widescreen landscape)
- Target display: RGB565 (16-bit, only 65K colors)
- AVOID smooth gradients - use flat cel-shaded coloring with solid blocks and bold outlines
- Keep palette limited: distinct separated color values, not subtle transitions

Art style:
- Japanese anime background art (Makoto Shinkai / Ghibli style)
- Calm, warm mood with beautiful composition
- Dark enough for white text overlay but still gorgeous
- Warm colors preferred (amber, orange, pink, navy)`;

// Scene prompt templates per category
const SCENE_TEMPLATES = {
  weather_clear: [
    'Vast open sky scene at golden hour, Japanese landscape, girl silhouette, warm amber and soft blue',
    'Clear sky with dramatic clouds at sunset, Japanese coastal/mountain/rural setting, girl figure, warm tones',
    'Beautiful clear day panorama, Japanese town/field/shore, anime girl, golden light, peaceful atmosphere',
  ],
  weather_cloud: [
    'Overcast sky with dramatic cloud layers, Japanese urban/rural setting, diffused light, girl figure, muted blue-gray tones',
    'Cloudy afternoon with moody atmosphere, Japanese landscape, girl, layered gray clouds, subtle warm accent light',
  ],
  weather_rain: [
    'Rainy scene in Japanese setting, reflections on wet surfaces, girl with umbrella, warm lights against cool rain, amber and blue',
    'Rain falling on Japanese street/garden/school, girl figure, puddles reflecting light, atmospheric and cozy',
  ],
  weather_snow: [
    'Snowy Japanese scene, warm lights against cold snow, girl in winter clothing, indigo sky, peaceful winter night/day',
    'Winter wonderland in Japanese town/temple/forest, snow-covered, girl figure, warm lantern light, navy and white',
  ],
  weather_storm: [
    'Dramatic storm sky over Japanese landscape, dark clouds with amber light breaks, wind and energy, girl figure, purple-amber palette',
  ],
  stocks: [
    'Japanese city scene at night/dusk, girl figure, warm lights, urban commercial atmosphere, amber and navy',
    'Japanese shopping/business/cafe scene, girl, warm interior lighting, cozy commerce atmosphere',
    'Night cityscape with girl, Japanese urban setting, neon and warm light mix, modern atmosphere',
  ],
  news: [
    'Girl reading/studying in Japanese setting, warm lamp light, books/papers, cozy knowledge atmosphere, amber tones',
    'Japanese scene with informational/observatory mood, girl figure, warm and contemplative, sunset or night setting',
    'Quiet Japanese location with girl, intellectual atmosphere, warm lighting, peaceful and thoughtful mood',
  ],
};

function getExistingFiles(prefix) {
  return fs.readdirSync(dir)
    .filter(f => f.startsWith(prefix + '_') && f.endsWith('.jpg'))
    .sort();
}

function getNextIndex(prefix) {
  const files = getExistingFiles(prefix);
  if (files.length === 0) return 1;
  const nums = files.map(f => parseInt(f.replace(prefix + '_', '').replace('.jpg', '')));
  return Math.max(...nums) + 1;
}

function pickRandomToReplace(prefix, count) {
  const files = getExistingFiles(prefix);
  if (files.length <= 3) return []; // Keep minimum pool size
  // Shuffle and pick
  const shuffled = files.sort(() => Math.random() - 0.5);
  return shuffled.slice(0, Math.min(count, files.length - 3));
}

async function generateImage(prompt) {
  const fullPrompt = `${STYLE_BASE}\n\nScene: ${prompt}`;
  const resp = await fetch(`${API_URL}?key=${API_KEY}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{ parts: [{ text: fullPrompt }] }],
      generationConfig: { responseModalities: ['image', 'text'] }
    })
  });

  if (!resp.ok) throw new Error(`API ${resp.status}`);
  const json = await resp.json();
  const parts = json.candidates?.[0]?.content?.parts || [];
  const imgPart = parts.find(p => p.inlineData);
  if (!imgPart) throw new Error('No image in response');
  return Buffer.from(imgPart.inlineData.data, 'base64');
}

async function refreshCategory(prefix) {
  const templates = SCENE_TEMPLATES[prefix];
  if (!templates) return;

  const toReplace = pickRandomToReplace(prefix, REFRESH_COUNT_PER_CATEGORY);
  if (toReplace.length === 0) {
    // Pool too small, add new images instead
    const nextIdx = getNextIndex(prefix);
    const prompt = templates[Math.floor(Math.random() * templates.length)];
    const filename = `${prefix}_${nextIdx}.jpg`;
    console.log(`[${prefix}] Adding new: ${filename}`);
    try {
      const buf = await generateImage(prompt);
      await sharp(buf).resize(480, 266, { fit: 'cover' }).jpeg({ quality: 75 })
        .toFile(path.join(dir, filename));
      console.log(`[${prefix}] Created ${filename}`);
    } catch (e) {
      console.error(`[${prefix}] Failed: ${e.message}`);
    }
    return;
  }

  for (const oldFile of toReplace) {
    const prompt = templates[Math.floor(Math.random() * templates.length)];
    console.log(`[${prefix}] Replacing: ${oldFile}`);
    try {
      const buf = await generateImage(prompt);
      await sharp(buf).resize(480, 266, { fit: 'cover' }).jpeg({ quality: 75 })
        .toFile(path.join(dir, oldFile));
      console.log(`[${prefix}] Replaced ${oldFile}`);
    } catch (e) {
      console.error(`[${prefix}] Failed to replace ${oldFile}: ${e.message}`);
    }
    await new Promise(r => setTimeout(r, 3000)); // Rate limit
  }
}

async function main() {
  console.log(`[Refresh] Starting background refresh at ${new Date().toISOString()}`);

  const categories = Object.keys(SCENE_TEMPLATES);
  for (const cat of categories) {
    const existing = getExistingFiles(cat);
    console.log(`[${cat}] ${existing.length} images in pool`);
    await refreshCategory(cat);
    await new Promise(r => setTimeout(r, 2000));
  }

  // Report totals
  const total = fs.readdirSync(dir).filter(f => f.endsWith('.jpg')).length;
  console.log(`[Refresh] Done. Total backgrounds: ${total}`);
}

main().catch(e => console.error('Fatal:', e));
