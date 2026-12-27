// Køkken-dashboard. Kræver header "x-pin" = miljøvariablen DASHBOARD_PIN (sættes i Vercel).
// GET  /api/admin                      -> dagens og gårsdagens ordrer + ventetid
// POST /api/admin {n, status}           -> skift status på en ordre
// POST /api/admin {wait}                -> sæt ventetid i minutter (vises for kunderne)
import { redis, URL_, TOKEN, readBody, dkDay, clip, hoursState, telKey, firstName, STAMPS_NEEDED, dkTel, SMS_ON, sendSms } from './_redis.js';

const STATUSES = ['ny', 'tilberedning', 'klar', 'afsluttet', 'annulleret'];

function pinOk(req) {
  const pin = String(process.env.DASHBOARD_PIN || '').trim();
  if (!pin) return false;
  const got = String(req.headers['x-pin'] || '').trim();
  if (got.length !== pin.length) return false;
  let d = 0;
  for (let i = 0; i < pin.length; i++) d |= pin.charCodeAt(i) ^ got.charCodeAt(i);
  return d === 0;
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (!URL_ || !TOKEN) return res.status(503).json({ error: 'not_configured' });
  if (!String(process.env.DASHBOARD_PIN || '').trim()) return res.status(503).json({ error: 'no_pin' });

  const ip = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() || 'ukendt';
  if (!pinOk(req)) {
    // Bremser gæt på PIN: max 10 forkerte forsøg pr. IP pr. 15 min
    const [bad] = await redis([['INCR', `rl:pin:${ip}`], ['EXPIRE', `rl:pin:${ip}`, 900]]);
    return res.status(bad > 10 ? 429 : 401).json({ error: 'pin' });
  }

  try {
    if (req.method === 'GET' && req.query && req.query.from) {
      // Rapport: ordrer i et tidsrum (max 15 dage), uden kundeoplysninger
      const to = Math.min(Number(req.query.to) || Date.now(), Date.now());
      const from = Math.max(Number(req.query.from) || 0, to - 1000 * 60 * 60 * 24 * 15);
      const [ids] = await redis([['ZRANGEBYSCORE', 'orders:index', String(from), String(to)]]);
      let rows = [];
      if (ids && ids.length) {
        const raws = await redis(ids.map(id => ['GET', `order:${id}`]));
        rows = raws.filter(Boolean).map(r => { const o = JSON.parse(r);
          return { n: o.n, t: o.t, status: o.status, mode: o.mode, items: o.items, subtotal: o.subtotal, rabat: o.rabat || 0, total: o.total }; });
      }
      return res.status(200).json({ report: rows });
    }
    if (req.method === 'GET') {
      const since = Date.now() - 1000 * 60 * 60 * 36;
      const [ids, wait, closed, sold, blockedList] = await redis([
        ['ZRANGEBYSCORE', 'orders:index', String(since), '+inf'],
        ['GET', 'settings:wait'],
        ['GET', 'settings:closed'],
        ['SMEMBERS', `soldout:${dkDay()}`],
        ['SMEMBERS', 'blocked']
      ]);
      let orders = [];
      if (ids && ids.length) {
        const raws = await redis(ids.map(id => ['GET', `order:${id}`]));
        orders = raws.filter(Boolean).map(r => { const o = JSON.parse(r); delete o.token; return o; });
      }
      const now = Date.now();
      const preCount = orders.filter(o => o.t > now && o.status !== 'annulleret').length;
      orders.sort((a, b) => b.t - a.t);
      return res.status(200).json({ orders, preCount, wait: wait || '', open: !closed, hours: hoursState(), soldout: sold || [], blocked: blockedList || [], sms: !!process.env.GATEWAYAPI_TOKEN });
    }

    if (req.method === 'POST') {
      const b = readBody(req);
      if (b.create) {
        // Telefonordre oprettet af personalet
        const c = b.create;
        const items = Array.isArray(c.items) ? c.items.slice(0, 60).map(i => ({
          qty: Math.max(1, Math.min(50, parseInt(i.qty, 10) || 1)),
          n: clip(i.n, 120), m: clip(i.m || '', 300),
          pr: Math.max(0, Math.min(5000, Number(i.pr) || 0))
        })).filter(i => i.n) : [];
        if (!items.length) return res.status(400).json({ error: 'empty' });
        const mode = c.mode === 'Levering' ? 'Levering' : 'Afhentning';
        const subtotal = items.reduce((s, i) => s + i.qty * i.pr, 0);
        const [sq] = await redis([['INCR', 'order:seq']]);
        const num = 100 + sq;
        const order = {
          n: num, token: Math.random().toString(36).slice(2, 14), t: Date.now(), status: 'tilberedning', src: 'telefon',
          items, subtotal, rabat: 0, total: subtotal, gevinst: '', mode,
          when: clip(c.when, 60) || 'Hurtigst muligt', kommentar: clip(c.kommentar, 400),
          kunde: { navn: clip(c.navn, 80) || 'Telefonkunde', tlf: clip(c.tlf, 30), adresse: mode === 'Levering' ? clip(c.adresse, 160) : '' }
        };
        await redis([
          ['SET', `order:${num}`, JSON.stringify(order), 'EX', 60 * 60 * 24 * 14],
          ['ZADD', 'orders:index', order.t, String(num)]
        ]);
        const { token, ...pub } = order;
        return res.status(200).json({ ok: true, order: pub });
      }
      if (b.soldout) {
        const name = clip(b.soldout.name, 120), key = `soldout:${dkDay()}`;
        if (!name) return res.status(400).json({ error: 'params' });
        await redis([b.soldout.on ? ['SADD', key, name] : ['SREM', key, name], ['EXPIRE', key, 60 * 60 * 36]]);
        return res.status(200).json({ ok: true });
      }
      if (b.open !== undefined) {
        await redis([b.open ? ['DEL', 'settings:closed'] : ['SET', 'settings:closed', '1']]);
        return res.status(200).json({ ok: true, open: !!b.open });
      }
      if (b.wait !== undefined) {
        const w = String(b.wait).replace(/[^0-9]/g, '').slice(0, 3);
        await redis([w ? ['SET', 'settings:wait', w] : ['DEL', 'settings:wait']]);
        return res.status(200).json({ ok: true, wait: w });
      }
      if (b.block) {
        const t = dkTel(b.block.tel);
        if (!t) return res.status(400).json({ error: 'tel' });
        await redis([[b.block.on ? 'SADD' : 'SREM', 'blocked', t]]);
        const [list] = await redis([['SMEMBERS', 'blocked']]);
        return res.status(200).json({ ok: true, blocked: list || [] });
      }
      if (b.loyal) {
        const tk = telKey(b.loyal.tel);
        if (!tk) return res.status(400).json({ error: 'tel' });
        let msg = '';
        const add = Math.max(-1, Math.min(1, parseInt(b.loyal.add, 10) || 0));
        if (add === 1) {
          const [first] = await redis([['SET', `loyal:${tk}:day:${dkDay()}`, '1', 'NX', 'EX', 60 * 60 * 30]]);
          if (first === 'OK') await redis([['HINCRBY', `loyal:${tk}`, 'stamps', '1'], ['HINCRBY', `loyal:${tk}`, 'total', '1']]);
          else msg = 'Har allerede fået et stempel i dag.';
        } else if (add === -1) {
          await redis([['HINCRBY', `loyal:${tk}`, 'stamps', '-1']]);
          await redis([['DEL', `loyal:${tk}:day:${dkDay()}`]]);
        }
        if (b.loyal.use) {
          const [left] = await redis([['HINCRBY', `loyal:${tk}`, 'stamps', String(-STAMPS_NEEDED)]]);
          if (left < 0) { await redis([['HINCRBY', `loyal:${tk}`, 'stamps', String(STAMPS_NEEDED)]]); msg = 'Ikke nok stempler.'; }
          else msg = 'Gratis ret brugt ✓ – kortet starter forfra.';
        }
        const [lo] = await redis([['HGETALL', `loyal:${tk}`]]);
        const L = {}; if (Array.isArray(lo)) for (let k = 0; k < lo.length; k += 2) L[lo[k]] = lo[k + 1];
        return res.status(200).json({ ok: true, msg, tel: tk, stamps: Math.max(0, Number(L.stamps) || 0), navn: L.navn || '', total: Number(L.total) || 0, need: STAMPS_NEEDED });
      }
      const n = parseInt(b.n, 10);
      if (!n || !STATUSES.includes(b.status)) return res.status(400).json({ error: 'params' });
      const [raw] = await redis([['GET', `order:${n}`]]);
      if (!raw) return res.status(404).json({ error: 'not_found' });
      const o = JSON.parse(raw);
      const prev = o.status;
      o.status = b.status;
      o.updated = Date.now();
      const tk = telKey(o.kunde && o.kunde.tlf);
      if (tk && b.status === 'afsluttet' && !o.stamped) {
        // 1 stempel pr. dag pr. nummer
        const [first] = await redis([['SET', `loyal:${tk}:day:${dkDay()}`, '1', 'NX', 'EX', 60 * 60 * 30]]);
        if (first === 'OK') {
          const cmds = [['HINCRBY', `loyal:${tk}`, 'stamps', '1'], ['HINCRBY', `loyal:${tk}`, 'total', '1']];
          const fn = firstName(o.kunde.navn); if (fn && fn !== 'telefonkunde') cmds.push(['HSETNX', `loyal:${tk}`, 'navn', fn]);
          await redis(cmds); o.stamped = true;
        }
      }
      // SMS til kunden når en online-ordre afvises/annulleres
      if (b.status === 'annulleret' && prev !== 'annulleret' && SMS_ON && o.src !== 'telefon' && !o.smsCancel) {
        const t = dkTel(o.kunde && o.kunde.tlf);
        if (t) {
          try {
            const r = await sendSms(t, `THE FOOD SPOT: Din bestilling #${o.n} er desværre annulleret. Ring til os på 61 10 20 66, hvis du har spørgsmål.`);
            if (r.ok) o.smsCancel = true;
          } catch (e) {}
        }
      }
      if (tk && b.status === 'annulleret' && prev !== 'annulleret' && o.stempel) {
        await redis([['HINCRBY', `loyal:${tk}`, 'stamps', String(STAMPS_NEEDED)]]); // giv rabatten tilbage
      }
      await redis([['SET', `order:${n}`, JSON.stringify(o), 'KEEPTTL']]);
      return res.status(200).json({ ok: true });
    }

    return res.status(405).json({ error: 'method' });
  } catch (e) {
    return res.status(500).json({ error: 'server' });
  }
}
