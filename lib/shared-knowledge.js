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

export async function searchSharedKnowledge(question, limit = 5) {
  const query = String(question || '').trim().slice(0, 3000);
  if (!query) return [];

  const terms = [...new Set(
    query.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(term => term.length >= 2)
  )].slice(0, 8);

  if (!terms.length) return [];

  const conditions = terms.map(() =>
    '(LOWER(title) LIKE ? OR LOWER(content) LIKE ? OR LOWER(category) LIKE ? OR LOWER(tags) LIKE ?)'
  );

  const params = [];
  for (const term of terms) {
    const pattern = `%${term}%`;
    params.push(pattern, pattern, pattern, pattern);
  }

  const safeLimit = Math.max(1, Math.min(10, Number(limit) || 5));

  const sql = `
    SELECT id, category, title, content, language, tags, source, updated_at
    FROM sk_shared_knowledge
    WHERE is_active = 1
      AND (${conditions.join(' OR ')})
    ORDER BY updated_at DESC, id DESC
    LIMIT ?
  `;

  params.push(safeLimit);

  const connection = getSharedKnowledgeConnection();
  const statement = await connection.prepare(sql);
  return await statement.all(params);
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

// SK_SHARED_KNOWLEDGE_WRITER_V1
export async function saveSharedKnowledge({
  category = 'Science',
  title,
  content,
  language = 'en',
  tags = [],
  source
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

  const connection = getSharedKnowledgeConnection();

  const statement = await connection.prepare(`
    INSERT INTO sk_shared_knowledge
      (category, title, content, language, tags, source,
       is_active, created_at, updated_at)
    SELECT ?, ?, ?, ?, ?, ?, 1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
    WHERE NOT EXISTS (
      SELECT 1 FROM sk_shared_knowledge
      WHERE source = ? AND title = ?
    )
    RETURNING id
  `);

  const rows = await statement.all([
    String(category).slice(0, 100),
    safeTitle,
    safeContent,
    String(language).slice(0, 10),
    JSON.stringify(safeTags),
    safeSource,
    safeSource,
    safeTitle
  ]);

  return {
    inserted: rows.length > 0,
    id: rows[0]?.id || null
  };
}
