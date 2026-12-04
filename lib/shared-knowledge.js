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
