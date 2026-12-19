import { searchKnowledge } from './knowledge-base.js';
import { searchSharedKnowledge } from './shared-knowledge.js';

// SK_COMMON_SHARED_KNOWLEDGE_V1
// PostgreSQL and Turso are independent sources.
// Failure of one source must not stop the other.

export async function searchCommonKnowledge(pool, question, limit = 5, filters = {}) {
  const query = String(question || '').trim().slice(0, 3000);

  if (!query) {
    return {
      postgresql: [],
      turso: [],
      results: [],
      sources: {
        postgresql: false,
        turso: false
      },
      failed: false
    };
  }

  const safeLimit = Math.max(1, Math.min(Number(limit) || 5, 10));

  const [postgresResult, tursoResult] = await Promise.allSettled([
    Promise.resolve().then(() => {
      if (!pool) throw new Error('PostgreSQL pool unavailable');
      return searchKnowledge(pool, query, safeLimit, filters);
    }),
    Promise.resolve().then(() =>
      searchSharedKnowledge(query, safeLimit, filters)
    )
  ]);

  const postgresql = postgresResult.status === 'fulfilled'
    ? postgreResultValue(postgresResult.value)
    : [];

  const turso = tursoResult.status === 'fulfilled'
    ? tursoResult.value
    : [];

  const postgresTagged = postgresql.map(item => ({
    ...item,
    source_store: 'postgresql'
  }));

  const tursoTagged = turso.map(item => ({
    ...item,
    source_store: 'turso'
  }));

  return {
    postgresql: postgresTagged,
    turso: tursoTagged,
    results: [...postgresTagged, ...tursoTagged],
    sources: {
      postgresql: postgresResult.status === 'fulfilled',
      turso: tursoResult.status === 'fulfilled'
    },
    failed:
      postgresResult.status === 'rejected' &&
      tursoResult.status === 'rejected',
    errors: {
      postgresql: postgresResult.status === 'rejected'
        ? postgresResult.reason?.message || 'Search failed'
        : null,
      turso: tursoResult.status === 'rejected'
        ? tursoResult.reason?.message || 'Search failed'
        : null
    }
  };
}

function postgreResultValue(value) {
  return Array.isArray(value) ? value : [];
}
// END SK_COMMON_SHARED_KNOWLEDGE_V1
