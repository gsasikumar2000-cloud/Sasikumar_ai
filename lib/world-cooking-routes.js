import {
  getCookingAreas,
  searchMealDB,
  getMealDetails,
  searchSpoonacular,
  searchUSDA
} from './world-cooking.js';

const cache = new Map();
const rate = new Map();

function cached(key, fn) {
  const old = cache.get(key);
  if (old && Date.now() - old.time < 120000) {
    return Promise.resolve(old.value);
  }
  return fn().then(value => {
    cache.set(key, { time: Date.now(), value });
    if (cache.size > 200) {
      cache.delete(cache.keys().next().value);
    }
    return value;
  });
}

function allowed(req, res) {
  const ip = String(req.ip || 'unknown');
  const now = Date.now();
  let item = rate.get(ip);

  if (!item || now - item.start > 60000) {
    item = { start: now, count: 0 };
  }

  item.count++;
  rate.set(ip, item);

  if (item.count > 30) {
    res.set('Retry-After', '60');
    res.status(429).json({
      success: false,
      error: 'Too many requests. Please try again later.'
    });
    return false;
  }
  return true;
}

function fail(res, label, error) {
  console.error(`[World Cooking: ${label}]`, error.message);
  return res.status(502).json({
    success: false,
    error: 'Food service is temporarily unavailable.'
  });
}

export function registerWorldCookingRoutes(app) {
  if (!app) throw new Error('Express app is required');

  app.get('/api/world-cooking/areas', async (req, res) => {
    if (!allowed(req, res)) return;
    try {
      const areas = await cached('areas', getCookingAreas);
      res.set('Cache-Control', 'public, max-age=3600');
      return res.json({ success: true, areas });
    } catch (error) {
      return fail(res, 'Areas', error);
    }
  });

  app.get('/api/world-cooking/search', async (req, res) => {
    if (!allowed(req, res)) return;

    const query = String(req.query.q || '').trim().slice(0, 100);
    const area = String(req.query.area || '').trim().slice(0, 60);

    if (!query && !area) {
      return res.status(400).json({
        success: false,
        error: 'Enter a recipe name or select a cuisine.'
      });
    }

    try {
      const meals = await cached(
        `meal:${query}:${area}`,
        () => searchMealDB(query, area)
      );
      return res.json({
        success: true,
        source: 'TheMealDB',
        count: meals.length,
        meals
      });
    } catch (error) {
      return fail(res, 'Recipe Search', error);
    }
  });

  app.get('/api/world-cooking/meal/:id', async (req, res) => {
    if (!allowed(req, res)) return;
    try {
      const meal = await cached(
        `meal-id:${req.params.id}`,
        () => getMealDetails(req.params.id)
      );
      if (!meal) {
        return res.status(404).json({
          success: false,
          error: 'Recipe not found.'
        });
      }
      return res.json({ success: true, meal });
    } catch (error) {
      return fail(res, 'Recipe Details', error);
    }
  });

  app.get('/api/world-cooking/spoonacular', async (req, res) => {
    if (!allowed(req, res)) return;

    const query = String(req.query.q || '').trim().slice(0, 100);
    if (query.length < 2) {
      return res.status(400).json({
        success: false,
        error: 'Enter at least 2 characters.'
      });
    }

    try {
      const meals = await cached(
        `spoon:${query}`,
        () => searchSpoonacular(query, 5)
      );
      return res.json({
        success: true,
        source: 'Spoonacular',
        count: meals.length,
        meals
      });
    } catch (error) {
      return fail(res, 'Spoonacular', error);
    }
  });

  app.get('/api/world-cooking/usda', async (req, res) => {
    if (!allowed(req, res)) return;

    const query = String(req.query.q || '').trim().slice(0, 100);
    if (query.length < 2) {
      return res.status(400).json({
        success: false,
        error: 'Enter a food ingredient.'
      });
    }

    try {
      const foods = await cached(
        `usda:${query}`,
        () => searchUSDA(query, 5)
      );
      return res.json({
        success: true,
        source: 'USDA FoodData Central',
        note: 'Nutrition values are for individual food records, not the complete recipe.',
        foods
      });
    } catch (error) {
      return fail(res, 'USDA', error);
    }
  });

  console.log('[World Cooking] Recipe and nutrition routes registered');
}
