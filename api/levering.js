// Offentlig: leveringspris for en adresse (efter afstand)
import { leveringFor, LEV_ZONER, LEV_MIN } from './_redis.js';
export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  const r = await leveringFor(req.query && req.query.adr);
  return res.status(200).json({ ...r, zoner: LEV_ZONER, min: LEV_MIN });
}
