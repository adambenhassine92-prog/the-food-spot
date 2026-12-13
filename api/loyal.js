// Offentlig: hvor mange stempler har dette telefonnummer?
import { redis, URL_, TOKEN, telKey, STAMPS_NEEDED, STAMP_REWARD } from './_redis.js';

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  const tel = telKey(req.query && req.query.tel);
  if (!tel || !URL_ || !TOKEN) return res.status(200).json({ stamps: 0, need: STAMPS_NEEDED, reward: STAMP_REWARD });
  try {
    const [st] = await redis([['HGET', `loyal:${tel}`, 'stamps']]);
    return res.status(200).json({ stamps: Number(st) || 0, need: STAMPS_NEEDED, reward: STAMP_REWARD });
  } catch (e) {
    return res.status(200).json({ stamps: 0, need: STAMPS_NEEDED, reward: STAMP_REWARD });
  }
}
