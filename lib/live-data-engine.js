// SASIKUMAR AI - GLOBAL LIVE DATA ENGINE
// Live data is kept separate from shared reference knowledge.

const CACHE_MS = 60 * 1000;
const requestCache = new Map();
const requestCounts = new Map();

function cacheGet(key) {
  const item = requestCache.get(key);
  if (!item || Date.now() - item.time > CACHE_MS) return null;
  return item.value;
}

function cacheSet(key, value) {
  requestCache.set(key, { time: Date.now(), value });
  return value;
}

async function fetchJson(url, timeoutMs = 15000) {
  const response = await fetch(url, {
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(timeoutMs)
  });

  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(`Upstream HTTP ${response.status}`);
  }
  return data;
}

function unavailable(source, error) {
  return {
    ok: false,
    status: 'unavailable',
    source,
    error: String(error?.message || error || 'Source unavailable'),
    retrievedAt: new Date().toISOString()
  };
}

async function cached(key, callback) {
  const old = cacheGet(key);
  if (old) return { ...old, cached: true };

  const value = await callback();
  return cacheSet(key, value);
}


// Weather-only stale fallback; other services remain unchanged.
async function cachedWithStale(key, callback, staleMs = 6 * 60 * 60 * 1000) {
  const old = requestCache.get(key);

  if (old && Date.now() - old.time <= CACHE_MS) {
    return { ...old.value, cached: true };
  }

  try {
    const value = await callback();
    return cacheSet(key, value);
  } catch (error) {
    if (
      old &&
      old.value?.ok === true &&
      Date.now() - old.time <= staleMs
    ) {
      return {
        ...old.value,
        cached: true,
        stale: true,
        staleReason: 'Weather provider temporarily unavailable; showing previously verified weather data.'
      };
    }
    throw error;
  }
}

async function localEndpoint(path, query = {}) {
  const port = Number(process.env.PORT) || 10000;
  const url = new URL(`http://127.0.0.1:${port}${path}`);

  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && value !== null && value !== '') {
      url.searchParams.set(key, String(value));
    }
  }

  return fetchJson(url, 20000);
}

async function getGold(providers) {
  return cached('gold', async () => {
    const data = await providers.getGold();
    return {
      ok: true,
      status: 'live',
      source: data.source,
      sourceUpdatedAt: data.updatedAt || null,
      retrievedAt: new Date().toISOString(),
      data
    };
  });
}

async function getSilver(providers) {
  return cached('silver', async () => {
    const data = await providers.getSilver();
    return {
      ok: true,
      status: 'live',
      source: data.source,
      sourceUpdatedAt: data.updatedAt || null,
      retrievedAt: new Date().toISOString(),
      data
    };
  });
}

async function getWeather(query) {
  return cachedWithStale(
    `weather:${query.lat || 'default'}:${query.lon || 'default'}`,
    async () => {
      const data = await localEndpoint('/api/weather', {
        lat: query.lat,
        lon: query.lon
      });

      return {
        ok: true,
        status: 'live',
        source: data.source || 'Open-Meteo',
        retrievedAt: new Date().toISOString(),
        locationDefaulted: query.lat === undefined && query.lon === undefined,
        defaultLocationNote:
          query.lat === undefined && query.lon === undefined
            ? 'Existing weather endpoint default coordinates are used; this is not the user location.'
            : null,
        data
      };
    }
  );
}

async function getNews(query) {
  const category = String(query.category || 'world').slice(0, 30);
  const topic = String(query.topic || '').slice(0, 80);

  return cached(`news:${category}:${topic}`, async () => {
    const data = await localEndpoint('/api/breaking-news', {
      category,
      topic: category === 'topic' ? topic : undefined
    });

    if (!data.ok) {
      throw new Error(data.error || 'No fresh relevant news available');
    }

    return {
      ok: true,
      status: 'live',
      source: data.provider || 'Existing Breaking News API',
      sourceUpdatedAt: null,
      retrievedAt: new Date().toISOString(),
      newsWindow: data.window || 'Provider-defined',
      category: data.category,
      language: data.language,
      articles: data.articles || []
    };
  });
}

async function getNasa() {
  return cached('nasa', async () => {
    const key = process.env.NASA_API_KEY?.trim() || 'DEMO_KEY';
    const today = new Date().toISOString().slice(0, 10);
    const end = new Date(Date.now() + 2 * 86400000)
      .toISOString().slice(0, 10);

    const apodUrl = new URL('https://api.nasa.gov/planetary/apod');
    apodUrl.searchParams.set('api_key', key);

    const neoUrl = new URL('https://api.nasa.gov/neo/rest/v1/feed');
    neoUrl.searchParams.set('start_date', today);
    neoUrl.searchParams.set('end_date', end);
    neoUrl.searchParams.set('api_key', key);

    const [apodResult, neoResult] = await Promise.allSettled([
      fetchJson(apodUrl),
      fetchJson(neoUrl)
    ]);

    const apod = apodResult.status === 'fulfilled'
      ? apodResult.value
      : null;
    const neo = neoResult.status === 'fulfilled'
      ? neoResult.value
      : null;

    if (!apod && !neo) {
      throw new Error('NASA APOD and Near Earth Object services unavailable');
    }

    const asteroids = neo?.near_earth_objects
      ? Object.values(neo.near_earth_objects).flat().map(item => ({
          id: item.id,
          name: item.name,
          closeApproachData: item.close_approach_data,
          estimatedDiameter: item.estimated_diameter,
          potentiallyHazardous: item.is_potentially_hazardous_asteroid
        }))
      : [];

    return {
      ok: true,
      status: apod && neo ? 'live' : 'partial',
      source: 'NASA Open APIs',
      retrievedAt: new Date().toISOString(),
      data: {
        apod: apod ? {
          date: apod.date,
          title: apod.title,
          explanation: apod.explanation,
          url: apod.url,
          mediaType: apod.media_type
        } : null,
        asteroids,
        asteroidFeedDates: neo ? Object.keys(neo.near_earth_objects || {}) : []
      },
      sourceStatus: {
        apod: apod ? 'available' : 'unavailable',
        nearEarthObjects: neo ? 'available' : 'unavailable'
      }
    };
  });
}

async function getLaunches() {
  return cached('launches', async () => {
    const url = new URL(
      'https://ll.thespacedevs.com/2.3.0/launches/upcoming/'
    );
    url.searchParams.set('limit', '20');
    url.searchParams.set('mode', 'list');

    const data = await fetchJson(url, 20000);
    const launches = Array.isArray(data.results) ? data.results : [];

    return {
      ok: true,
      status: 'live',
      source: 'The Space Devs Launch Library 2',
      retrievedAt: new Date().toISOString(),
      dataType: 'Upcoming launch schedule; not live rocket telemetry.',
      launches: launches.map(item => ({
        id: item.id,
        name: item.name,
        net: item.net,
        status: item.status?.name || null,
        provider: item.launch_service_provider?.name || null,
        location: item.pad?.location?.name || null,
        pad: item.pad?.name || null,
        mission: Array.isArray(item.mission)
          ? item.mission.map(m => m.name).filter(Boolean)
          : item.mission?.name || null,
        url: item.url || null
      }))
    };
  });
}

async function getGovernment() {
  return cached('government', async () => {
    const response = await localEndpoint('/api/government', {
      category: 'all'
    });

    const results = Array.isArray(response.results)
      ? response.results
      : [];

    const liveResults = results.filter(item =>
      item.status === 'live' &&
      Array.isArray(item.items) &&
      item.items.length > 0
    );

    const allLive = results.length > 0 &&
      liveResults.length === results.length;

    return {
      ok: liveResults.length > 0,
      status: allLive
        ? 'live'
        : liveResults.length
          ? 'partial'
          : 'unavailable',
      source: 'Official Government portals',
      retrievedAt: new Date().toISOString(),
      verifiedCategories: liveResults.length,
      totalCategories: results.length,
      results
    };
  });
}

export function registerLiveDataRoutes(app, providers) {
  const handlers = {
    gold: () => getGold(providers),
    silver: () => getSilver(providers),
    weather: query => getWeather(query),
    news: query => getNews(query),
    nasa: () => getNasa(),
    launches: () => getLaunches(),
    government: () => getGovernment()
  };

  app.get('/api/live-data', async (req, res) => {
    res.set('Cache-Control', 'no-store');

    const ip = String(req.ip || req.socket?.remoteAddress || 'unknown');
    const minute = Math.floor(Date.now() / 60000);
    const rateKey = `${ip}:${minute}`;
    const count = requestCounts.get(rateKey) || 0;

    if (count >= 30) {
      return res.status(429).json({
        ok: false,
        error: 'Live data request limit reached. Try again next minute.'
      });
    }

    requestCounts.set(rateKey, count + 1);

    const category = String(req.query.category || 'all').toLowerCase();
    const allowed = [...Object.keys(handlers), 'all'];

    if (!allowed.includes(category)) {
      return res.status(400).json({
        ok: false,
        error: 'Unsupported live data category.',
        supportedCategories: allowed
      });
    }

    const query = {
      lat: req.query.lat === undefined ? undefined : Number(req.query.lat),
      lon: req.query.lon === undefined ? undefined : Number(req.query.lon),
      category: String(req.query.newsCategory || 'world'),
      topic: String(req.query.topic || '')
    };

    if (
      (query.lat !== undefined &&
        (!Number.isFinite(query.lat) || query.lat < -90 || query.lat > 90)) ||
      (query.lon !== undefined &&
        (!Number.isFinite(query.lon) || query.lon < -180 || query.lon > 180))
    ) {
      return res.status(400).json({
        ok: false,
        error: 'Invalid latitude or longitude.'
      });
    }

    if ((query.lat === undefined) !== (query.lon === undefined)) {
      return res.status(400).json({
        ok: false,
        error: 'Provide both lat and lon for weather.'
      });
    }

    const selected = category === 'all'
      ? Object.keys(handlers)
      : [category];

    const results = await Promise.all(
      selected.map(async name => {
        try {
          const data = await handlers[name](query);
          return [name, data];
        } catch (error) {
          console.error(`[Live Data: ${name}]`, error?.message || error);
          return [name, unavailable(name, error)];
        }
      })
    );

    const services = Object.fromEntries(results);
    const successful = Object.values(services)
      .filter(item => item?.ok).length;

    const allOk = successful === selected.length;

    return res.status(successful ? 200 : 207).json({
      ok: allOk,
      status: allOk
        ? 'available'
        : successful
          ? 'partial'
          : 'unavailable',
      retrievedAt: new Date().toISOString(),
      requestedCategory: category,
      availableServices: successful,
      totalServices: selected.length,
      services
    });
  });
}
