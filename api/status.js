// Offentlig status: tager vi imod online-bestillinger lige nu? + aktuel ventetid
import { redis, URL_, TOKEN } from './_redis.js';

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (!URL_ || !TOKEN) return res.status(200).json({ open: true, wait: null });
  try {
    const [closed, wait] = await redis([['GET', 'settings:closed'], ['GET', 'settings:wait']]);
    return res.status(200).json({ open: !closed, wait: wait || null });
  } catch (e) {
    return res.status(200).json({ open: true, wait: null });
  }
}
