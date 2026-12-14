const { isIP } = require('node:net');
const windowMs = 900000;

function address(ip) {
  if (isIP(ip) === 4) return ip;
  if (isIP(ip) !== 6) return 'unknown';
  // URL canonicalizes embedded IPv4 and zero compression before grouping by /64.
  const canonical = new URL('http://[' + ip + ']').hostname.slice(1, -1);
  const [left, right] = canonical.split('::');
  const start = left ? left.split(':') : [];
  const end = right ? right.split(':') : [];
  const words = [...start, ...Array(8 - start.length - end.length).fill('0'), ...end];
  if (words.slice(0, 6).join(':') === '0:0:0:0:0:ffff') {
    return words.slice(6).flatMap(word => {
      const n = parseInt(word, 16);
      return [n >> 8, n & 255];
    }).join('.');
  }
  return words.slice(0, 4).join(':');
}

function bucket(limit, capacity = 10000) {
  const entries = new Map();
  const remaining = (entry, now) => Math.ceil((entry.expires - now) / 1000);
  return (key, now) => {
    // All windows have equal duration, so insertion order is expiry order.
    for (const [id, entry] of entries) {
      if (entry.expires > now) break;
      entries.delete(id);
    }
    const current = entries.get(key);
    if (current) {
      if (current.count >= limit) return remaining(current, now);
      current.count++;
    } else {
      if (entries.size >= capacity) return remaining(entries.values().next().value, now);
      entries.set(key, { count: 1, expires: now + windowMs });
    }
    return 0;
  };
}

module.exports = { address, bucket, windowMs };
