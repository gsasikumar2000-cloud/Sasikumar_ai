const MEAL_BASE = 'https://www.themealdb.com/api/json/v1/1';

async function getJson(url, timeout = 12000) {
  const response = await fetch(url, {
    signal: AbortSignal.timeout(timeout),
    headers: { Accept: 'application/json' }
  });

  if (!response.ok) {
    throw new Error(`Provider HTTP ${response.status}`);
  }

  return response.json();
}

export async function getCookingAreas() {
  const data = await getJson(`${MEAL_BASE}/list.php?a=list`);
  return (data.meals || [])
    .map(item => item.strArea)
    .filter(Boolean)
    .sort();
}

export async function searchMealDB(query = '', area = '') {
  let url;

  if (query) {
    url = `${MEAL_BASE}/search.php?s=${encodeURIComponent(query)}`;
  } else if (area) {
    url = `${MEAL_BASE}/filter.php?a=${encodeURIComponent(area)}`;
  } else {
    url = `${MEAL_BASE}/search.php?s=`;
  }

  const data = await getJson(url);
  return data.meals || [];
}

export async function getMealDetails(id) {
  if (!/^\d{1,12}$/.test(String(id))) {
    throw new Error('Invalid recipe ID');
  }

  const data = await getJson(
    `${MEAL_BASE}/lookup.php?i=${encodeURIComponent(id)}`
  );

  return data.meals?.[0] || null;
}

export async function searchSpoonacular(query, number = 5) {
  const key = String(process.env.SPOON_KEY || '').trim();

  if (!key) {
    throw new Error('Spoonacular is not configured');
  }

  const url = new URL(
    'https://api.spoonacular.com/recipes/complexSearch'
  );

  url.searchParams.set('apiKey', key);
  url.searchParams.set('query', query);
  url.searchParams.set('number', String(number));
  url.searchParams.set('addRecipeInformation', 'true');

  const data = await getJson(url.toString());

  return (data.results || []).map(item => ({
    id: item.id,
    title: item.title,
    image: item.image || '',
    source: 'Spoonacular',
    summary: item.summary || '',
    readyInMinutes: item.readyInMinutes || null,
    servings: item.servings || null,
    vegetarian: item.vegetarian === true,
    vegan: item.vegan === true,
    sourceUrl: item.sourceUrl || ''
  }));
}

export async function searchUSDA(query, pageSize = 5) {
  const key = String(process.env.USDA_API_KEY || '').trim();

  if (!key) {
    throw new Error('USDA is not configured');
  }

  const url = new URL(
    'https://api.nal.usda.gov/fdc/v1/foods/search'
  );

  url.searchParams.set('api_key', key);
  url.searchParams.set('query', query);
  url.searchParams.set('pageSize', String(pageSize));

  const data = await getJson(url.toString());

  return (data.foods || []).map(food => ({
    fdcId: food.fdcId,
    description: food.description,
    dataType: food.dataType,
    nutrients: (food.foodNutrients || []).map(n => ({
      name: n.nutrientName,
      amount: n.value,
      unit: n.unitName
    }))
  }));
}
