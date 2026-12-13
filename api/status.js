// Offentlig status: tager vi imod online-bestillinger lige nu? + aktuel ventetid
import { redis, URL_, TOKEN, dkDay, hoursState } from './_redis.js';

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (!URL_ || !TOKEN) return res.status(200).json({ open: true, wait: null, soldout: [] });
  try {
    const [closed, wait, sold] = await redis([['GET', 'settings:closed'], ['GET', 'settings:wait'], ['SMEMBERS', `soldout:${dkDay()}`]]);
    const hs = hoursState();
    return res.status(200).json({ open: !closed && hs.open, reason: closed ? 'manual' : (hs.open ? '' : 'hours'), next: hs.next || '', preorder: !closed && !!hs.preorder, until: hs.until || '', wait: wait || null, soldout: sold || [] });
  } catch (e) {
    return res.status(200).json({ open: true, wait: null, soldout: [] });
  }
}
