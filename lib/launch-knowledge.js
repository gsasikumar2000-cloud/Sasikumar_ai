import { saveSharedKnowledge } from './shared-knowledge.js';

const API_URL =
  'https://ll.thespacedevs.com/2.3.0/launches/upcoming/?limit=20&mode=list';

const TIMEOUT_MS = 20000;

function getName(value) {
  if (typeof value === 'string') return value;
  return value?.name || '';
}

function getMission(value) {
  if (Array.isArray(value)) {
    return value.map(item => getName(item)).filter(Boolean).join(', ');
  }
  return getName(value);
}

export async function syncLaunchLibraryKnowledge() {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), TIMEOUT_MS);

  let data;

  try {
    const response = await fetch(API_URL, {
      signal: controller.signal,
      headers: { Accept: 'application/json' }
    });

    if (!response.ok) {
      throw new Error(`Launch Library API HTTP ${response.status}`);
    }

    data = await response.json();
  } finally {
    clearTimeout(timeout);
  }

  const launches = Array.isArray(data?.results) ? data.results : [];

  if (!launches.length) {
    return {
      ok: true,
      provider: 'The Space Devs Launch Library 2',
      fetched: 0,
      saved: 0,
      message: 'No launch records returned.'
    };
  }

  const now = Date.now();
  let saved = 0;
  let skipped = 0;
  let failed = 0;

  for (const launch of launches) {
    const net = launch?.net ? new Date(launch.net) : null;
    const status = getName(launch?.status).toLowerCase();

    // Ignore past, invalid and already completed launch records.
    if (
      !net ||
      Number.isNaN(net.getTime()) ||
      net.getTime() <= now ||
      /deployed|successful|success|failure|failed|completed|in flight/.test(status)
    ) {
      skipped++;
      continue;
    }

    const id = String(launch?.id || '').trim();
    const name = String(launch?.name || '').trim();

    if (!id || !name) {
      skipped++;
      continue;
    }

    const provider = getName(launch?.launch_service_provider);
    const pad = getName(launch?.pad);
    const location = getName(launch?.pad?.location);
    const mission = getMission(launch?.mission);
    const retrievedAt = new Date().toISOString();

    const details = [
      `Launch: ${name}`,
      `Provider: ${provider || 'Not specified'}`,
      `Status: ${getName(launch?.status) || 'Not specified'}`,
      `NET (UTC): ${net.toISOString()}`,
      `Launch pad: ${pad || 'Not specified'}`,
      `Location: ${location || 'Not specified'}`,
      `Mission: ${mission || 'Not specified'}`,
      `Source record: ${launch?.url || 'Launch Library 2'}`,
      `Retrieved at (UTC): ${retrievedAt}`,
      'Data type: launch schedule and status; not live rocket telemetry.'
    ].join('\n');

    try {
      await saveSharedKnowledge({
        category: 'Science',
        title: `Rocket Launch: ${name} (${id})`,
        content: details,
        language: 'en',
        tags: ['space', 'rocket launch', 'Launch Library 2', 'schedule'],
        source: `LAUNCH_LIBRARY_2:${id}`,
        updateExisting: true
      });

      saved++;
    } catch (error) {
      failed++;
      console.error('[Launch Library 2 Save]', id, error.message);
    }
  }

  return {
    ok: failed === 0,
    provider: 'The Space Devs Launch Library 2',
    fetched: launches.length,
    saved,
    skipped,
    failed,
    message: 'Launch schedule records processed.'
  };
}
