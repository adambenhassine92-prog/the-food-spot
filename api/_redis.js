// Fælles hjælper til Upstash Redis (REST). Filer med _ foran bliver ikke til et endpoint på Vercel.
export const URL_ = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
export const TOKEN = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;

export async function redis(cmds) {
  const r = await fetch(URL_ + '/pipeline', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + TOKEN, 'Content-Type': 'application/json' },
    body: JSON.stringify(cmds)
  });
  if (!r.ok) throw new Error('redis ' + r.status);
  return (await r.json()).map(x => x.result);
}

export function dkDay(d = new Date()) {
  return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Copenhagen' }).format(d);
}

export function readBody(req) {
  let b = req.body;
  if (typeof b === 'string') { try { b = JSON.parse(b); } catch { b = {}; } }
  return b || {};
}

export function clip(s, n) {
  return String(s == null ? '' : s).replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, n);
}

// Åbningstider (Europe/Copenhagen). Sidste online-bestilling 15 min før lukketid.
// dag: 0=søn … 6=lør. [åbner, lukker] i minutter efter midnat. null = lukket.
export const HOURS = { 0: [900, 1380], 1: null, 2: [900, 1380], 3: [900, 1380], 4: [900, 1380], 5: [900, 1440], 6: [900, 1440] };
export const LAST_ORDER_MIN = 15;
const DAGE = ['søndag', 'mandag', 'tirsdag', 'onsdag', 'torsdag', 'fredag', 'lørdag'];
export function hoursState(d = new Date()) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Copenhagen', weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    .formatToParts(d).map(x => [x.type, x.value]));
  const wd = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(p.weekday);
  const min = Number(p.hour) * 60 + Number(p.minute);
  const h = HOURS[wd];
  const fmt0 = m => `${String(Math.floor(m / 60) % 24).padStart(2, '0')}.${String(m % 60).padStart(2, '0')}`;
  if (h && min >= h[0] && min < h[1] - LAST_ORDER_MIN) return { open: true, until: fmt0(h[1]) };
  const fmt = m => `${String(Math.floor(m / 60)).padStart(2, '0')}.${String(m % 60).padStart(2, '0')}`;
  if (h && min < h[0]) return { open: false, next: `i dag kl. ${fmt(h[0])}`, preorder: true, opensAt: d.getTime() - (d.getTime() % 60000) + (h[0] - min) * 60000 };
  for (let k = 1; k <= 7; k++) {
    const dd = (wd + k) % 7, hh = HOURS[dd];
    if (hh) return { open: false, next: `${k === 1 ? 'i morgen' : DAGE[dd]} kl. ${fmt(hh[0])}` };
  }
  return { open: false, next: '' };
}

// Stempelkort: 10 stempler = 50 kr rabat. Gemmes på telefonnummer (sidste 8 cifre).
export const STAMPS_NEEDED = 10, STAMP_REWARD = 50;
export function telKey(t) { const d = String(t || '').replace(/\D/g, ''); return d.length >= 8 ? d.slice(-8) : ''; }
export function firstName(n) { return String(n || '').trim().split(/\s+/)[0].toLowerCase(); }

// Dansk mobilnummer: 8 cifre (evt. +45/0045 foran), starter med 2-9, ikke 11111111/12345678 o.l.
export function dkTel(t) {
  let d = String(t || '').replace(/\D/g, '');
  if (d.length === 12 && d.startsWith('0045')) d = d.slice(4);
  if (d.length === 10 && d.startsWith('45')) d = d.slice(2);
  if (!/^[2-9]\d{7}$/.test(d)) return '';
  if (/^(\d)\1{7}$/.test(d)) return '';
  if ('0123456789012345'.includes(d) || '9876543210987654'.includes(d)) return '';
  if (/^(\d\d)\1{3}$/.test(d)) return '';
  return d;
}
export const SMS_ON = !!process.env.GATEWAYAPI_TOKEN;
export async function sendSms(tel, text) {
  const r = await fetch('https://messaging.gatewayapi.com/mobile/single', {
    method: 'POST',
    headers: { Authorization: 'Token ' + String(process.env.GATEWAYAPI_TOKEN).trim().replace(/^Token\s+/i, '').replace(/^["']|["']$/g, ''), 'Content-Type': 'application/json' },
    body: JSON.stringify({ sender: 'FoodSpot', message: text, recipient: Number('45' + tel) })
  });
  if (!r.ok) {
    const t = await r.text().catch(() => '');
    console.error('GatewayAPI fejl', r.status, t.slice(0, 300));
    return { ok: false, status: r.status, detail: t.slice(0, 200) };
  }
  return { ok: true };
}
