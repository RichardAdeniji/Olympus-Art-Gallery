// Likes and comments, stored in Upstash Redis (added through the Vercel Marketplace).
const URL_ = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
const TOKEN = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;

async function redis(commands) {
  const r = await fetch(URL_ + '/pipeline', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + TOKEN },
    body: JSON.stringify(commands)
  });
  const out = await r.json();
  if (!r.ok || out.some(x => x.error)) throw new Error('database error');
  return out.map(x => x.result);
}

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (!URL_ || !TOKEN) return res.status(503).json({ error: 'Likes and comments are not set up yet.' });
  try {
    const q = req.method === 'POST' ? req.body || {} : req.query;
    const id = String(q.id || ''), v = String(q.v || '');
    if (!/^(north|south|east)_\w{1,4}$/.test(id) || !/^\w{6,40}$/.test(v))
      return res.status(400).json({ error: 'Bad request.' });
    const likes = 'likes:' + id, comments = 'comments:' + id;

    if (req.method === 'POST' && q.action === 'like') {
      await redis([[q.liked ? 'SADD' : 'SREM', likes, v]]);
    } else if (req.method === 'POST' && q.action === 'comment') {
      const n = String(q.name || '').trim().slice(0, 30) || 'Guest';
      const t = String(q.text || '').trim().slice(0, 300);
      if (!t) return res.status(400).json({ error: 'Write a comment first.' });
      const ip = String(req.headers['x-forwarded-for'] || '').split(',')[0];
      // at most 5 comments a minute from one network (venue Wi-Fi is shared)
      const [count] = await redis([['INCR', 'rate:' + ip], ['EXPIRE', 'rate:' + ip, 60, 'NX']]);
      if (count > 5) return res.status(429).json({ error: 'Too many comments. Try again in a minute.' });
      await redis([['LPUSH', comments, JSON.stringify({ n, t })], ['LTRIM', comments, 0, 199]]);
    }

    const [total, liked, list] = await redis([
      ['SCARD', likes], ['SISMEMBER', likes, v], ['LRANGE', comments, 0, 49]
    ]);
    res.status(200).json({ likes: total, liked: !!liked, comments: list.map(c => JSON.parse(c)) });
  } catch (e) {
    res.status(500).json({ error: 'Could not reach the server. Try again.' });
  }
};
