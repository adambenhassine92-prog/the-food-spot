// Lykkehjul – server-side.
// Højst 10 gevinster pr. døgn (dansk tid) for ALLE besøgende tilsammen,
// og højst ét spin pr. enhed og pr. IP-adresse pr. døgn.
// Bruger Upstash Redis (Vercel → Storage → Upstash). Ingen npm-pakker nødvendige.

const MAX_PER_DAY = 10;
const PRIZES = [
  { t: '-5%', c: 'FOOD5', pct: 5 }, { t: 'Gratis cola', c: 'COLA', pct: 0 },
  { t: '-10%', c: 'FOOD10', pct: 10 }, { t: '-15%', c: 'FOOD15', pct: 15 },
  { t: '-5%', c: 'FOOD5', pct: 5 }, { t: 'Gratis cola', c: 'COLA', pct: 0 },
  { t: '-10%', c: 'FOOD10', pct: 10 }, { t: '-15%', c: 'FOOD15', pct: 15 }
];

const URL_ = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
const TOKEN = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;

async function redis(cmds) {
  const r = await fetch(URL_ + '/pipeline', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + TOKEN, 'Content-Type': 'application/json' },
    body: JSON.stringify(cmds)
  });
  if (!r.ok) throw new Error('redis ' + r.status);
  return (await r.json()).map(x => x.result);
}

function dkDay() {
  // YYYY-MM-DD i dansk tid
  return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Copenhagen' }).format(new Date());
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') return res.status(405).json({ error: 'method' });
  if (!URL_ || !TOKEN) return res.status(503).json({ error: 'not_configured' });

  let body = req.body;
  if (typeof body === 'string') { try { body = JSON.parse(body); } catch { body = {}; } }
  const device = String((body && body.device) || '').replace(/[^a-zA-Z0-9-]/g, '').slice(0, 64);
  if (device.length < 8) return res.status(400).json({ error: 'device' });

  const ip = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() || 'ukendt';
  const day = dkDay();
  const ttl = 60 * 60 * 36;

  try {
    // Har denne enhed eller IP allerede drejet i dag?
    const [devOk, ipOk] = await redis([
      ['SET', `hjul:${day}:dev:${device}`, '1', 'NX', 'EX', ttl],
      ['SET', `hjul:${day}:ip:${ip}`, '1', 'NX', 'EX', ttl]
    ]);
    if (devOk !== 'OK' || ipOk !== 'OK') {
      return res.status(200).json({ status: 'already' });
    }

    // Tæl dagens gevinster
    const [count] = await redis([['INCR', `hjul:${day}:wins`], ['EXPIRE', `hjul:${day}:wins`, ttl]]);
    if (count > MAX_PER_DAY) {
      return res.status(200).json({ status: 'soldout', left: 0 });
    }

    const i = Math.floor(Math.random() * PRIZES.length);
    const p = PRIZES[i];
    const code = `${p.c}-${day.slice(8, 10)}${day.slice(5, 7)}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
    await redis([['SET', `hjul:code:${code}`, JSON.stringify({ t: p.t, pct: p.pct, day }), 'EX', ttl]]);

    return res.status(200).json({ status: 'win', index: i, t: p.t, pct: p.pct, code, left: MAX_PER_DAY - count });
  } catch (e) {
    return res.status(500).json({ error: 'server' });
  }
}
