// SMS-kode til at bekræfte kundens telefonnummer (kun aktiv når GATEWAYAPI_TOKEN er sat i Vercel)
import { redis, URL_, TOKEN, readBody, clip, dkTel, SMS_ON, sendSms } from './_redis.js';

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') return res.status(405).end();
  if (!URL_ || !TOKEN) return res.status(503).json({ error: 'db' });
  const b = readBody(req);
  const tel = dkTel(b.tel);
  if (!tel) return res.status(400).json({ error: 'tel' });
  if (!SMS_ON) return res.status(200).json({ verified: true, needed: false });
  try {
    const [ok, blocked] = await redis([['GET', `verified:${tel}`], ['SISMEMBER', 'blocked', tel]]);
    if (blocked) return res.status(403).json({ error: 'blocked' });
    if (ok) return res.status(200).json({ verified: true });

    const code = clip(b.code, 6).replace(/\D/g, '');
    if (code) {
      const [want, tries] = await redis([['GET', `verify:${tel}`], ['INCR', `verify:${tel}:tries`]]);
      await redis([['EXPIRE', `verify:${tel}:tries`, '600']]);
      if (tries > 5) return res.status(429).json({ error: 'tries' });
      if (!want || want !== code) return res.status(401).json({ error: 'code' });
      await redis([['SET', `verified:${tel}`, '1', 'EX', String(60 * 60 * 24 * 180)], ['DEL', `verify:${tel}`], ['DEL', `verify:${tel}:tries`]]);
      return res.status(200).json({ verified: true });
    }

    const ip = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() || 'x';
    // Grænse: 5 SMS pr. nummer og 15 pr. IP i timen – kun SMS'er der faktisk er sendt tæller
    const [nt, ni] = await redis([['GET', `vrl:t:${tel}`], ['GET', `vrl:ip:${ip}`]]);
    if (Number(nt) >= 5 || Number(ni) >= 15) return res.status(429).json({ error: 'rate' });
    const c = String(Math.floor(1000 + Math.random() * 9000));
    await redis([['SET', `verify:${tel}`, c, 'EX', '600'], ['DEL', `verify:${tel}:tries`]]);
    const sent = await sendSms(tel, `Din kode til THE FOOD SPOT: ${c}`);
    if (!sent.ok) return res.status(502).json({ error: 'sms', status: sent.status, detail: sent.detail });
    await redis([['INCR', `vrl:t:${tel}`], ['EXPIRE', `vrl:t:${tel}`, '3600'], ['INCR', `vrl:ip:${ip}`], ['EXPIRE', `vrl:ip:${ip}`, '3600']]);
    return res.status(200).json({ sent: true });
  } catch (e) {
    return res.status(500).json({ error: 'server' });
  }
}
