import { connect } from '@tursodatabase/serverless';

let sharedKnowledgeConnection = null;

function getSharedKnowledgeConnection() {
  const url = process.env.TURSO_DATABASE_URL;
  const authToken = process.env.TURSO_AUTH_TOKEN;

  if (!url || !authToken) {
    throw new Error('Turso shared knowledge credentials are not configured');
  }

  if (!sharedKnowledgeConnection) {
    sharedKnowledgeConnection = connect({ url, authToken });
  }

  return sharedKnowledgeConnection;
}

// SK_OFFICIAL_FOUNDER_PROFILE_LOOKUP_V1
export async function getOfficialFounderProfile() {
  const connection = getSharedKnowledgeConnection();
  const statement = await connection.prepare(`
    SELECT id, category, title, content, language, tags, source,
           department, section, subcategory, updated_at
    FROM sk_shared_knowledge
    WHERE is_active = 1
      AND source = ?
    ORDER BY updated_at DESC, id DESC
    LIMIT 1
  `);
  const rows = await statement.all([
    'SASIKUMAR AI Official Founder Profile'
  ]);
  return rows[0] || null;
}

export async function searchSharedKnowledge(question, limit = 5, filters = {}) {
  const query = String(question || '').trim().slice(0, 3000);
  if (!query) return [];

  const tokenize = value => String(value || '')
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(term => term.length >= 2);

  const terms = [...new Set(tokenize(query))].slice(0, 8);
  if (!terms.length) return [];

  const safeLimit = Math.max(1, Math.min(10, Number(limit) || 5));
  const safeDepartment = String(filters?.department || '').trim().slice(0, 100);
  const safeSection = String(filters?.section || '').trim().slice(0, 100);
  const safeSubcategory = String(filters?.subcategory || '').trim().slice(0, 100);
  const conditions = terms.map(() =>
    '(LOWER(title) LIKE ? OR LOWER(content) LIKE ? OR LOWER(category) LIKE ? OR LOWER(tags) LIKE ?)'
  );

  const params = [];
  for (const term of terms) {
    const pattern = `%${term}%`;
    params.push(pattern, pattern, pattern, pattern);
  }

  const sql = `
    SELECT id, category, title, content, language, tags, source, department, section, subcategory, updated_at
    FROM sk_shared_knowledge
    WHERE is_active = 1
      AND (${conditions.join(' OR ')})
      ${safeDepartment ? "AND LOWER(COALESCE(department, '')) = LOWER(?)" : ''}
      ${safeSection ? "AND LOWER(COALESCE(section, '')) = LOWER(?)" : ''}
      ${safeSubcategory ? "AND LOWER(COALESCE(subcategory, '')) = LOWER(?)" : ''}
    ORDER BY updated_at DESC, id DESC
  `;

  const connection = getSharedKnowledgeConnection();
  const statement = await connection.prepare(sql);
  if (safeDepartment) params.push(safeDepartment);
  if (safeSection) params.push(safeSection);
  if (safeSubcategory) params.push(safeSubcategory);

  const candidates = await statement.all(params);

  const queryPhrase = terms.join(' ');
  const ranked = [];

  for (const row of candidates) {
    const titleTokens = tokenize(row.title);
    const categoryTokens = tokenize(row.category);
    const contentTokens = new Set(tokenize(row.content));

    let tagValues = [];
    try {
      const parsed = JSON.parse(row.tags || '[]');
      tagValues = Array.isArray(parsed) ? parsed : [];
    } catch {
      tagValues = [row.tags || ''];
    }

    const tagTokens = new Set(tagValues.flatMap(tokenize));
    const titleSet = new Set(titleTokens);
    const strongMatches = new Set();
    let score = 0;

    for (const term of terms) {
      if (titleSet.has(term)) {
        score += 20;
        strongMatches.add(term);
      }
      if (tagTokens.has(term)) {
        score += 12;
        strongMatches.add(term);
      }
      if (categoryTokens.includes(term)) {
        score += 8;
        strongMatches.add(term);
      }
      if (contentTokens.has(term)) {
        score += 1;
      }
    }

    const normalizedTitle = titleTokens.join(' ');
    const exactTitle = normalizedTitle === queryPhrase;

    if (exactTitle) score += 100;

    const requiredMatches = Math.min(2, terms.length);

    if (!exactTitle && strongMatches.size < requiredMatches) {
      continue;
    }

    ranked.push({
      ...row,
      relevance_score: score,
      _normalizedTitle: normalizedTitle
    });
  }

  ranked.sort((a, b) =>
    b.relevance_score - a.relevance_score ||
    Number(!String(a.source || '').toLowerCase().includes('official')) -
      Number(!String(b.source || '').toLowerCase().includes('official')) ||
    String(b.updated_at || '').localeCompare(String(a.updated_at || '')) ||
    Number(b.id) - Number(a.id)
  );

  const unique = [];
  const seenTitles = new Set();

  for (const row of ranked) {
    const key = row._normalizedTitle || `id:${row.id}`;
    if (seenTitles.has(key)) continue;

    seenTitles.add(key);
    const { _normalizedTitle, ...result } = row;
    unique.push(result);

    if (unique.length >= safeLimit) break;
  }

  return unique;
}

export async function getSharedKnowledgeHealth() {
  const connection = getSharedKnowledgeConnection();
  const statement = await connection.prepare(
    'SELECT COUNT(*) AS total FROM sk_shared_knowledge WHERE is_active = 1'
  );
  const row = await statement.get();

  return {
    connected: true,
    activeEntries: Number(row?.total || 0)
  };
}

// SK_SHARED_KNOWLEDGE_WRITER_V2
export async function saveSharedKnowledge({
  category = 'Science',
  title,
  content,
  language = 'en',
  tags = [],
  source,
  updateExisting = false,
  department = 'General',
  section = '',
  subcategory = ''
}) {
  const safeTitle = String(title || '').trim().slice(0, 500);
  const safeContent = String(content || '').trim().slice(0, 50000);
  const safeSource = String(source || '').trim().slice(0, 300);

  if (!safeTitle || !safeContent || !safeSource) {
    throw new Error('title, content and source are required');
  }

  const safeTags = Array.isArray(tags)
    ? tags.slice(0, 20).map(tag => String(tag).slice(0, 80))
    : [];

  const safeCategory = String(category).slice(0, 100);
  const safeLanguage = String(language).slice(0, 10);
  const safeDepartment = String(department || 'General').trim().slice(0, 100);
  const safeSection = String(section || '').trim().slice(0, 100);
  const safeSubcategory = String(subcategory || '').trim().slice(0, 100);
  const serializedTags = JSON.stringify(safeTags);
  const connection = getSharedKnowledgeConnection();

  if (updateExisting) {
    const updateStatement = await connection.prepare(`
      UPDATE sk_shared_knowledge
      SET category = ?, content = ?, language = ?, tags = ?,
          department = ?, section = ?, subcategory = ?,
          is_active = 1, updated_at = CURRENT_TIMESTAMP
      WHERE source = ? AND title = ?
      RETURNING id
    `);

    const updatedRows = await updateStatement.all([
      safeCategory,
      safeContent,
      safeLanguage,
      serializedTags,
      safeDepartment,
      safeSection,
      safeSubcategory,
      safeSource,
      safeTitle
    ]);

    if (updatedRows.length > 0) {
      return {
        inserted: false,
        updated: true,
        id: updatedRows[0].id
      };
    }
  }

  const statement = await connection.prepare(`
    INSERT INTO sk_shared_knowledge
      (category, title, content, language, tags, source,
       department, section, subcategory,
       is_active, created_at, updated_at)
    SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
    WHERE NOT EXISTS (
      SELECT 1 FROM sk_shared_knowledge
      WHERE source = ? AND title = ?
    )
    RETURNING id
  `);

  const rows = await statement.all([
    safeCategory,
    safeTitle,
    safeContent,
    safeLanguage,
    serializedTags,
    safeSource,
    safeDepartment,
    safeSection,
    safeSubcategory,
    safeSource,
    safeTitle
  ]);

  return {
    inserted: rows.length > 0,
    updated: false,
    id: rows[0]?.id || null
  };
}
