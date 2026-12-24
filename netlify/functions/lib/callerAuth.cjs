// Who may start the background jobs (backup, stock check): a signed-in, active
// app user, or one of our own scheduled functions.
const crypto = require('crypto');
const { verifyIdToken } = require('../auth-admin.cjs');

// Both functions run with the same server-only credentials, so a value derived
// from them proves the call came from our own scheduler. No extra setting needed.
function internalKey() {
  const secret = process.env.FIREBASE_PRIVATE_KEY || '';
  return secret ? crypto.createHmac('sha256', secret).update('mat-erp:internal-job').digest('hex') : '';
}

const same = (a, b) => {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};

async function isAllowedCaller(event, deps = {}) {
  const headers = event.headers || {};
  const key = internalKey();
  const sent = headers['x-internal-job'] || '';
  if (key && sent && same(sent, key)) return true;

  const auth = headers.authorization || headers.Authorization || '';
  if (!auth.startsWith('Bearer ')) return false;
  try {
    const claims = await (deps.verifyIdToken || verifyIdToken)(auth.slice(7), process.env.FIREBASE_PROJECT_ID);
    const db = deps.db || require('./dailyRequestUsage.cjs').getAdminDb();
    const snap = await db.collection('system_state').doc('authUsers').get();
    const users = snap.exists && Array.isArray(snap.data().data) ? snap.data().data : [];
    return users.some((u) => u.id === claims.sub && u.active);
  } catch (err) {
    console.warn('[callerAuth] refused:', err.message);
    return false;
  }
}

module.exports = { isAllowedCaller, internalKey };
