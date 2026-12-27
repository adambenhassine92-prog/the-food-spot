// Ordrer fra kunder.
// POST /api/orders           -> opret ordre (offentlig)   svar: { n, t }
// GET  /api/orders?n=..&t=.. -> status på egen ordre (offentlig, kræver ordrens token)
import { redis, URL_, TOKEN, readBody, clip, dkDay, hoursState, telKey, firstName, STAMPS_NEEDED, STAMP_REWARD as _SR, dkTel, SMS_ON, leveringFor, LEV_MIN } from './_redis.js';

const TTL = 60 * 60 * 24 * 14; // ordrer gemmes i 14 dage
const STATUSES = ['ny', 'tilberedning', 'klar', 'afsluttet', 'annulleret'];

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (!URL_ || !TOKEN) return res.status(503).json({ error: 'not_configured' });

  try {
    if (req.method === 'GET') {
      const n = parseInt(req.query.n, 10);
      const t = clip(req.query.t, 40);
      if (!n || !t) return res.status(400).json({ error: 'params' });
      const [raw, wait] = await redis([['GET', `order:${n}`], ['GET', 'settings:wait']]);
      if (!raw) return res.status(404).json({ error: 'not_found' });
      const o = JSON.parse(raw);
      if (o.token !== t) return res.status(404).json({ error: 'not_found' });
      return res.status(200).json({ n: o.n, status: o.status, mode: o.mode, when: o.when, pre: !!o.pre && o.t > Date.now(), wait: wait || null });
    }

    if (req.method !== 'POST') return res.status(405).json({ error: 'method' });

    const [closed] = await redis([['GET', 'settings:closed']]);
    if (closed) return res.status(423).json({ error: 'closed' });
    const hs = hoursState();
    const wantWhen = clip(readBody(req).when, 60);
    const isPre = !hs.open && hs.preorder && wantWhen && wantWhen !== 'Hurtigst muligt';
    if (!hs.open && !isPre) return res.status(423).json({ error: 'hours', next: hs.next, preorder: !!hs.preorder });

    const b = readBody(req);
    const ip = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() || 'ukendt';

    // Simpel spam-beskyttelse: max 8 gennemførte ordrer pr. IP pr. time
    // (forsøg der afvises – fx manglende SMS-kode – tæller ikke med)
    const [cnt] = await redis([['GET', `rl:ord2:${ip}`]]);
    if (Number(cnt) >= 8) return res.status(429).json({ error: 'too_many' });

    const items = Array.isArray(b.items) ? b.items.slice(0, 60).map(i => ({
      qty: Math.max(1, Math.min(50, parseInt(i.qty, 10) || 1)),
      n: clip(i.n, 120),
      m: clip(i.m || '', 300),
      pr: Math.max(0, Math.min(5000, Number(i.pr) || 0))
    })).filter(i => i.n) : [];
    if (!items.length) return res.status(400).json({ error: 'empty' });
    const [sold] = await redis([['SMEMBERS', `soldout:${dkDay()}`]]);
    const hit = items.filter(i => (sold || []).includes(i.n)).map(i => i.n);
    if (hit.length) return res.status(409).json({ error: 'soldout', items: hit });

    const navn = clip(b.navn, 80), tlf = clip(b.tlf, 30);
    const mode = b.mode === 'Levering' ? 'Levering' : 'Afhentning';
    let adresse = mode === 'Levering' ? clip(b.adresse, 160) : '';
    if (!navn || !tlf) return res.status(400).json({ error: 'kunde' });
    if (mode === 'Levering' && !adresse) return res.status(400).json({ error: 'adresse' });
    // Levering: pris efter afstand (0-3 km 40, 3-6 km 60, 6-9 km 80, over 9 km ingen levering)
    let lev = null;
    if (mode === 'Levering') {
      lev = await leveringFor(adresse);
      if (!lev.ok) return res.status(400).json({ error: lev.error === 'langt' ? 'omraade' : 'adresse_ukendt', km: lev.km });
    }
    const telN = dkTel(tlf);
    if (!telN) return res.status(400).json({ error: 'tel' });
    {
      const [blocked, verified, lo] = await redis([['SISMEMBER', 'blocked', telN], ['GET', `verified:${telN}`], ['HGET', `loyal:${telN}`, 'total']]);
      if (blocked) return res.status(403).json({ error: 'blocked' });
      if (SMS_ON && !verified) return res.status(401).json({ error: 'verify' });
      b.__prev = Number(lo) || 0;
    }

    const subtotal = items.reduce((s, i) => s + i.qty * i.pr, 0);
    // Levering: minimum 75 kr i mad + 40 kr i leveringsgebyr
    if (mode === 'Levering' && subtotal < LEV_MIN) return res.status(400).json({ error: 'min', min: LEV_MIN });
    const levering = mode === 'Levering' ? lev.pris : 0;

    // Lykkehjul: koden tjekkes på serveren og kan kun bruges én gang
    let gevinst = '', rabat = 0;
    const code = clip(b.kode, 40).toUpperCase();
    if (code) {
      const [g, used] = await redis([['GET', `hjul:code:${code}`], ['SET', `hjul:used:${code}`, '1', 'NX', 'EX', TTL]]);
      if (g && used === 'OK') {
        const p = JSON.parse(g);
        rabat = p.pct ? Math.round(subtotal * p.pct / 100) : 0;
        gevinst = `${p.t} (kode ${code})`;
      }
    }

    // Stempelkort: 10 stempler = rabat (navnet skal passe med tidligere ordrer)
    let stempel = false;
    const tk = telKey(tlf);
    if (tk) {
      const [lo] = await redis([['HGETALL', `loyal:${tk}`]]);
      const L = {}; if (Array.isArray(lo)) for (let k = 0; k < lo.length; k += 2) L[lo[k]] = lo[k + 1];
      const free = items.find(i => i.n === clip(b.gratis, 120));
      if (free && Number(L.stamps) >= STAMPS_NEEDED && (!L.navn || L.navn === firstName(navn))) {
        const [left] = await redis([['HINCRBY', `loyal:${tk}`, 'stamps', String(-STAMPS_NEEDED)]]);
        if (left >= 0) { stempel = free.n; rabat += Math.min(free.pr, Math.max(0, subtotal - rabat)); }
        else await redis([['HINCRBY', `loyal:${tk}`, 'stamps', String(STAMPS_NEEDED)]]);
      }
    }

    const [n] = await redis([['INCR', 'order:seq']]);
    const num = 100 + n;
    const token = Math.random().toString(36).slice(2, 12) + Math.random().toString(36).slice(2, 8);
    const order = {
      n: num, token, t: isPre ? hs.opensAt : Date.now(), bestilt: Date.now(), pre: isPre || undefined, status: 'ny', items, subtotal, rabat, levering, km: lev ? lev.km : undefined, total: subtotal - rabat + levering,
      gevinst, stempel: stempel || undefined, prev: b.__prev || 0, mode, when: clip(b.when, 60) || 'Hurtigst muligt', kommentar: clip(b.kommentar, 400),
      kunde: { navn, tlf, adresse }
    };
    await redis([
      ['SET', `order:${num}`, JSON.stringify(order), 'EX', TTL],
      ['ZADD', 'orders:index', order.t, String(num)],
      ['INCR', `rl:ord2:${ip}`],
      ['EXPIRE', `rl:ord2:${ip}`, 3600]
    ]);
    return res.status(200).json({ n: num, t: token, total: order.total, rabat, stempel });
  } catch (e) {
    return res.status(500).json({ error: 'server' });
  }
}

