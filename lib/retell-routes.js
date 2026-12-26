import { Retell } from 'retell-sdk';

export function registerRetellRoutes(app, auth) {
  function getClient(res) {
    const apiKey = process.env.RETELL_API_KEY || '';
    if (!apiKey) {
      res.status(503).json({ ok: false, error: 'Retell API is not configured.' });
      return null;
    }
    return new Retell({ apiKey });
  }

  app.post('/api/retell/web-call', auth.requireAuth, async (req, res) => {
    res.set('Cache-Control', 'no-store');

    const agentId = String(
      req.body?.agent_id || process.env.RETELL_AGENT_ID || ''
    ).trim();

    if (!agentId || agentId.length > 200) {
      return res.status(400).json({
        ok: false,
        error: 'A valid Retell agent_id is required.'
      });
    }

    try {
      const retell = getClient(res);
      if (!retell) return;

      const variables = req.body?.retell_llm_dynamic_variables;
      const dynamicVariables = {};

      if (variables && typeof variables === 'object' && !Array.isArray(variables)) {
        for (const [key, value] of Object.entries(variables).slice(0, 50)) {
          if (typeof value === 'string') {
            dynamicVariables[key.slice(0, 100)] = value.slice(0, 1000);
          }
        }
      }

      const result = await retell.call.createWebCall({
        agent_id: agentId,
        ...(Object.keys(dynamicVariables).length
          ? { retell_llm_dynamic_variables: dynamicVariables }
          : {})
      });

      return res.status(200).json({
        ok: true,
        call_id: result.call_id,
        access_token: result.access_token,
        sample_rate: result.sample_rate
      });
    } catch (error) {
      console.error('[Retell web-call] Failed:', error?.message || error);
      return res.status(502).json({
        ok: false,
        error: 'Unable to create Retell web call.'
      });
    }
  });

  app.get('/api/retell/call/:callId', auth.requireAuth, async (req, res) => {
    res.set('Cache-Control', 'no-store');

    const callId = String(req.params.callId || '').trim();
    if (!callId || callId.length > 200) {
      return res.status(400).json({ ok: false, error: 'Invalid call ID.' });
    }

    try {
      const retell = getClient(res);
      if (!retell) return;

      const call = await retell.call.retrieve(callId);

      return res.json({
        ok: true,
        call_id: call.call_id,
        agent_id: call.agent_id,
        call_status: call.call_status,
        call_type: call.call_type,
        start_timestamp: call.start_timestamp,
        end_timestamp: call.end_timestamp,
        duration_ms: call.duration_ms,
        call_summary: call.call_analysis?.call_summary || null
      });
    } catch (error) {
      console.error('[Retell call lookup] Failed:', error?.message || error);
      return res.status(502).json({
        ok: false,
        error: 'Unable to retrieve Retell call.'
      });
    }
  });
}
