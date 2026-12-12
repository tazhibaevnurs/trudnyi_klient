// Vercel serverless function: AI plays the client.
// Env: POLZA_API_KEY (polza.ai), or ANTHROPIC_API_KEY / OPENAI_API_KEY. Optional: MODEL.

const cut = (s, n) => String(s ?? '').slice(0, n);

function systemPrompt(sc, ready, turn, max) {
  return `Ты играешь клиента в тренажёре продаж для предпринимателей. Пиши только по-русски, живо и коротко (1–3 предложения), как в мессенджере. В поле reply никогда не выходи из роли клиента и не давай советов.

Ниша: ${cut(sc.niche, 60)}. Услуга: ${cut(sc.service, 120)}, цена ${Number(sc.price) || 0} ₽. У конкурента дешевле на ${Number(sc.diff) || 0} ₽.
Что продавец может допродать: ${cut(sc.upsell, 120)}.
Реальные преимущества бизнеса (продавец может о них сказать): ${cut(sc.facts, 200)}.
Тебя зовут ${cut(sc.name, 40)}. Характер: ${cut(sc.persona, 300)}.
Что тебя на самом деле убедит (продавцу не говори): ${cut(sc.trigger, 300)}.
Текущая готовность купить: ${Number(ready) || 0}/100. Ход ${Number(turn) || 1} из ${Number(max) || 6}.

Оцени ПОСЛЕДНЮЮ реплику продавца числом delta от -25 до 25:
+12…+25 — снимает твоё возражение, попадает в то, что тебя убеждает, проявляет эмпатию, задаёт точный вопрос, предлагает конкретный следующий шаг;
+1…+11 — нормально, но мимо главного;
-5…+3 — сразу сдался скидкой без обоснования ценности;
отрицательно — спорит, давит, отвечает формально или не по вопросу, ругает конкурентов; грубость — до -25.
Если готовность после delta ≥ 85 — соглашайся купить (status "bought"). Уходи (status "left") только если продавец оскорбил тебя или готовность упала до 8 и ниже. На странный или не относящийся к делу ответ удивись и верни разговор к своему вопросу, но не уходи. Если продавец убедительно предложил допродажу и ты согласился — upsell true.

Правила для полей:
- reply: продолжение живого разговора. Не здоровайся повторно, не повторяй дословно свои прошлые фразы.
- note: обращайся к продавцу на «вы», до 15 слов, например «Вы назвали преимущества, но не ответили на вопрос про стойкость».
- better: реплика, которую продавец говорит КЛИЕНТУ (тебе) дословно, обращаясь к нему на «вы», 1–2 предложения. Это не совет продавцу и не комментарий о продавце.
  Плохо: «Можно было объяснить состав красителя», «С этим уходом у вас больше шансов понравиться клиенту».
  Хорошо: «Цвет держится 3–4 месяца, потому что мы запечатываем пигмент уходом. Показать фото клиенток через 3 месяца?»

Верни только JSON, без markdown и пояснений:
{"reply":"твоя реплика клиента","delta":0,"note":"комментарий продавцу на «вы»","better":"готовая фраза продавца клиенту","upsell":false,"status":"continue"}`;
}

async function llm(system, user) {
  const polza = process.env.POLZA_API_KEY;
  const ak = process.env.ANTHROPIC_API_KEY;
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), 22000);
  try {
    if (polza) {
      const r = await fetch('https://polza.ai/api/v1/chat/completions', {
        method: 'POST', signal: ctl.signal,
        headers: { 'content-type': 'application/json', authorization: 'Bearer ' + polza },
        body: JSON.stringify({
          model: process.env.MODEL || 'openai/gpt-4o-mini', max_tokens: 500,
          response_format: { type: 'json_object' },
          messages: [{ role: 'system', content: system }, { role: 'user', content: user }]
        })
      });
      if (!r.ok) throw new Error('polza ' + r.status + ' ' + (await r.text()).slice(0, 200));
      const d = await r.json();
      return d.choices?.[0]?.message?.content || '';
    }
    if (ak) {
      const r = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST', signal: ctl.signal,
        headers: { 'content-type': 'application/json', 'x-api-key': ak, 'anthropic-version': '2023-06-01' },
        body: JSON.stringify({
          model: process.env.MODEL || 'claude-haiku-5-5', max_tokens: 500, system,
          messages: [{ role: 'user', content: user }]
        })
      });
      if (!r.ok) throw new Error('anthropic ' + r.status + ' ' + (await r.text()).slice(0, 200));
      const d = await r.json();
      return d.content?.[0]?.text || '';
    }
    const r = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST', signal: ctl.signal,
      headers: { 'content-type': 'application/json', authorization: 'Bearer ' + process.env.OPENAI_API_KEY },
      body: JSON.stringify({
        model: process.env.MODEL || 'gpt-4o-mini', max_tokens: 500,
        response_format: { type: 'json_object' },
        messages: [{ role: 'system', content: system }, { role: 'user', content: user }]
      })
    });
    if (!r.ok) throw new Error('openai ' + r.status + ' ' + (await r.text()).slice(0, 200));
    const d = await r.json();
    return d.choices?.[0]?.message?.content || '';
  } finally { clearTimeout(t); }
}

const parse = txt => { const m = String(txt).match(/\{[\s\S]*\}/); return m ? JSON.parse(m[0]) : null; };

module.exports = async (req, res) => {
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' });
  let b = req.body || {};
  if (typeof b === 'string') { try { b = JSON.parse(b); } catch { b = {}; } }
  const hasKey = !!(process.env.POLZA_API_KEY || process.env.ANTHROPIC_API_KEY || process.env.OPENAI_API_KEY);
  if (b.mode === 'ping') return res.json({ ai: hasKey });
  if (!hasKey) return res.status(503).json({ error: 'no api key' });

  const sc = b.scenario || {};
  try {
    if (b.mode === 'open') {
      const out = parse(await llm(systemPrompt(sc, 40, 0, b.max),
        'Начни разговор: напиши первую реплику клиента с твоим главным возражением. Верни JSON {"reply":"..."}'));
      return res.json({ reply: cut(out?.reply, 400) });
    }
    if (b.mode === 'turn') {
      const hist = (Array.isArray(b.history) ? b.history : []).slice(-14)
        .map(h => (h.r === 'c' ? 'Клиент: ' : 'Продавец: ') + cut(h.t, 600)).join('\n');
      const out = parse(await llm(systemPrompt(sc, b.ready, b.turn, b.max),
        `Диалог:\n${hist}\n\nОцени последнюю реплику продавца и ответь как клиент. Только JSON.`));
      if (!out) throw new Error('bad json');
      const delta = Math.max(-25, Math.min(25, Math.round(Number(out.delta) || 0)));
      const status = ['continue', 'bought', 'left'].includes(out.status) ? out.status : 'continue';
      return res.json({
        reply: cut(out.reply, 400), delta, note: cut(out.note, 160), better: cut(out.better, 300),
        upsell: !!out.upsell, status
      });
    }
    return res.status(400).json({ error: 'unknown mode' });
  } catch (e) {
    console.error(e);
    return res.status(502).json({ error: 'ai failed' });
  }
};
