import {createHmac, timingSafeEqual} from 'node:crypto';

const cookieName = 'resultflow_lms';
const lifetime = 180 * 24 * 60 * 60;
function equal(a, b) {
  const left = Buffer.from(a), right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}
function signature(value) {
  const secret = process.env.RESULTFLOW_OUTLET_KEY;
  const password = process.env.RESULTFLOW_OUTLET_PASSWORD;
  if (!secret || !password) return '';
  return createHmac('sha256', secret).update(`${password}:${value}`).digest('hex');
}
export function hasOutletSession(req) {
  const token = String(req.headers?.cookie || '').split(';').map(part => part.trim()).find(part => part.startsWith(`${cookieName}=`))?.slice(cookieName.length + 1) || '';
  const [expiry, mac, extra] = token.split('.');
  const expected = signature(expiry);
  return !extra && /^\d+$/.test(expiry || '') && Number(expiry) > Date.now() && Number(expiry) <= Date.now() + lifetime * 1000 && !!expected && equal(mac || '', expected);
}
function sessionCookie(value, age) {
  return `${cookieName}=${value}; Path=/api; HttpOnly; Secure; SameSite=Strict; Max-Age=${age}`;
}
export default function outletAuth(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method === 'GET') return res.status(200).json({authenticated: hasOutletSession(req)});
  if (req.method === 'DELETE') {
    res.setHeader('Set-Cookie', sessionCookie('', 0));
    return res.status(200).json({authenticated: false});
  }
  if (req.method !== 'POST') { res.setHeader('Allow', 'GET, POST, DELETE'); return res.status(405).json({error: 'Method not allowed'}); }
  // Reject browser requests originating from another site.
  const origin = req.headers?.origin;
  if (origin) {
    try { if (new URL(origin).host !== req.headers?.host) return res.status(403).json({error: 'Invalid login origin.'}); }
    catch { return res.status(403).json({error: 'Invalid login origin.'}); }
  }
  if (!process.env.RESULTFLOW_OUTLET_PASSWORD || !process.env.RESULTFLOW_OUTLET_KEY) return res.status(503).json({error: 'LMS login is not configured yet.'});
  let body;
  try { body = typeof req.body === 'string' ? JSON.parse(req.body) : req.body; }
  catch { return res.status(400).json({error: 'Invalid login request.'}); }
  const password = typeof body?.password === 'string' ? body.password : '';
  if (!equal(password, process.env.RESULTFLOW_OUTLET_PASSWORD)) return res.status(401).json({error: 'Password মিলেনি। আবার চেষ্টা করুন।'});
  const expiry = String(Date.now() + lifetime * 1000);
  res.setHeader('Set-Cookie', sessionCookie(`${expiry}.${signature(expiry)}`, lifetime));
  return res.status(200).json({authenticated: true});
}
