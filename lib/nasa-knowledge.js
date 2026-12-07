import { saveSharedKnowledge } from './shared-knowledge.js';

const NASA_TIMEOUT = 15000;

function cleanText(value) {
  return String(value || '')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/\s+/g, ' ')
    .trim();
}

async function nasaFetch(url) {
  const response = await fetch(url, {
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(NASA_TIMEOUT)
  });

  if (!response.ok) {
    throw new Error(`NASA API HTTP ${response.status}`);
  }

  return response.json();
}

function utcDate(offset = 0) {
  const date = new Date();
  date.setUTCDate(date.getUTCDate() + offset);
  return date.toISOString().slice(0, 10);
}

async function syncApod() {
  const url =
    'https://science.nasa.gov/wp-json/wp/v2/apod-basic?per_page=1&_embed=1';

  const data = await nasaFetch(url);
  const item = Array.isArray(data) ? data[0] : data;

  if (!item) throw new Error('NASA APOD returned no item');

  const title = cleanText(item.title?.rendered || item.title);
  const date = String(item.date || '').slice(0, 10);
  const explanation = cleanText(
    item.explanation || item.content?.rendered || item.excerpt?.rendered || ''
  );

  if (!title || !date || !explanation) {
    throw new Error('NASA APOD data incomplete');
  }

  const media =
    item.hdurl || item._embedded?.['wp:featuredmedia']?.[0]?.source_url || '';

  const content = [
    `Date: ${date}`,
    `Title: ${title}`,
    `Explanation: ${explanation}`,
    media ? `Image: ${media}` : '',
    `Official NASA source: ${item.permalink || item.link || url}`,
    `Retrieved: ${new Date().toISOString()}`
  ].filter(Boolean).join('\n\n');

  return saveSharedKnowledge({
    category: 'Science / Astronomy',
    title: `NASA APOD ${date}: ${title}`,
    content,
    language: 'en',
    tags: ['NASA', 'APOD', 'Astronomy', 'Space', date],
    source: `NASA_APOD:${date}`
  });
}

async function syncNeoWs() {
  const startDate = utcDate(0);
  const endDate = utcDate(2);
  const apiKey = String(process.env.NASA_API_KEY || 'DEMO_KEY').trim();

  const url = new URL(
    'https://api.nasa.gov/neo/rest/v1/feed'
  );
  url.searchParams.set('start_date', startDate);
  url.searchParams.set('end_date', endDate);
  url.searchParams.set('api_key', apiKey);

  const data = await nasaFetch(url.toString());
  const objects = Object.values(data.near_earth_objects || {}).flat();

  const lines = [
    `NASA Near-Earth Objects`,
    `Observation window: ${startDate} to ${endDate}`,
    `Total objects: ${objects.length}`,
    `Source: https://cneos.jpl.nasa.gov/`,
    ''
  ];

  for (const neo of objects.slice(0, 60)) {
    const approach = neo.close_approach_data?.[0] || {};
    const diameter = neo.estimated_diameter?.meters || {};

    lines.push(
      `Asteroid: ${cleanText(neo.name)}`,
      `Potentially hazardous: ${neo.is_potentially_hazardous_asteroid ? 'Yes' : 'No'}`,
      `Close approach: ${approach.close_approach_date_full || approach.close_approach_date || 'Not available'}`,
      `Miss distance: ${approach.miss_distance?.kilometers || 'Unknown'} km`,
      `Relative velocity: ${approach.relative_velocity?.kilometers_per_hour || 'Unknown'} km/h`,
      `Estimated diameter: ${diameter.estimated_diameter_min || '?'} - ${diameter.estimated_diameter_max || '?'} meters`,
      `NASA JPL details: ${neo.nasa_jpl_url || 'Not available'}`,
      ''
    );
  }

  return saveSharedKnowledge({
    category: 'Science / Astronomy',
    title: `NASA Near-Earth Objects ${startDate} to ${endDate}`,
    content: lines.join('\n').slice(0, 49000),
    language: 'en',
    tags: ['NASA', 'NeoWs', 'Asteroids', 'Near Earth Objects', startDate],
    source: `NASA_NEOWS:${startDate}:${endDate}`
  });
}

export async function syncNasaKnowledge() {
  const results = await Promise.allSettled([
    syncApod(),
    syncNeoWs()
  ]);

  const report = {
    apod: results[0].status === 'fulfilled'
      ? results[0].value
      : { error: results[0].reason?.message || 'APOD failed' },
    neows: results[1].status === 'fulfilled'
      ? results[1].value
      : { error: results[1].reason?.message || 'NeoWs failed' }
  };

  if (results.every(result => result.status === 'rejected')) {
    throw new Error('NASA APOD and NeoWs both failed');
  }

  return {
    ok: true,
    report,
    completedAt: new Date().toISOString()
  };
}
