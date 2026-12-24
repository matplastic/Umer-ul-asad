// Saves a manager's e-mail decision onto the newest copy of a purchase request
// list. Runs in a transaction and only touches the decided requests, so entries
// added while the decision page was open are kept.
const DECISION_FIELDS = ['status', 'qtyApproved', 'decidedByName', 'decisionNotes', 'decidedAt'];

/** Returns the ids that were really decided now (a request decided elsewhere meanwhile is left alone). */
async function saveDecisions(db, ref, decided) {
  const byId = new Map(decided.map((d) => [d.id, d]));
  return db.runTransaction(async (tx) => {
    const applied = new Set();
    const snap = await tx.get(ref);
    const current = snap.exists && Array.isArray(snap.data().data) ? snap.data().data : [];
    const data = current.map((r) => {
      const d = byId.get(r.id);
      if (!d || r.status !== 'Pending') return r;
      applied.add(r.id);
      const out = { ...r };
      for (const f of DECISION_FIELDS) if (d[f] !== undefined) out[f] = d[f];
      return out;
    });
    if (applied.size > 0) tx.set(ref, { data });
    return applied;
  });
}

module.exports = { saveDecisions };
