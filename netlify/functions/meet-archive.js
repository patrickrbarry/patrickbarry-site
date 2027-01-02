// Runs once a day (see netlify.toml). Closes "Find a time" events whose last
// date is in the past, then sends Patrick a summary email through the
// site's "meet-closed" Netlify form.

const SUPABASE_URL = 'https://ouiczkqxcbqriiefixsh.supabase.co';
// Public anon key, the same one the /meet page and Bookish use.
const SUPABASE_KEY = process.env.MEET_SUPABASE_KEY || 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Im91aWN6a3F4Y2JxcmlpZWZpeHNoIiwicm9sZSI6ImFub24iLCJpYXQiOjE3Njg0MzY1OTgsImV4cCI6MjA4NDAxMjU5OH0.2YvZmVt1HPwtWc6z-oTeXn8pNb-PP5J6Des1yPl5vGE';
const SITE = 'https://patrickrbarry.com';

const headers = {
  apikey: SUPABASE_KEY,
  Authorization: `Bearer ${SUPABASE_KEY}`,
  'Content-Type': 'application/json',
};

const pad = n => String(n).padStart(2, '0');
const fmtDay = s => {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });
};
const fmtTime = m => {
  if (m >= 1440) return 'Midnight';
  let h = Math.floor(m / 60); const mm = m % 60; const ap = h >= 12 ? 'PM' : 'AM';
  h = h % 12 || 12;
  return h + (mm ? ':' + pad(mm) : '') + ' ' + ap;
};
const todayIn = tz => {
  try { return new Intl.DateTimeFormat('en-CA', { timeZone: tz || 'America/Los_Angeles' }).format(new Date()); }
  catch { return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles' }).format(new Date()); }
};

function summarize(e, rows) {
  const names = rows.map(r => r.name).sort((a, b) => a.localeCompare(b));
  const sets = rows.map(r => ({ name: r.name, s: new Set(r.slots || []) }));
  const runs = [];
  for (const d of e.dates) {
    let cur = null;
    for (let m = e.start_min; m + e.step <= e.end_min; m += e.step) {
      const k = d + 'T' + m;
      const who = sets.filter(p => p.s.has(k)).map(p => p.name).sort();
      const sig = who.join('|');
      if (who.length && cur && cur.sig === sig) cur.end = m + e.step;
      else { if (cur) runs.push(cur); cur = who.length ? { d, start: m, end: m + e.step, who, sig } : null; }
    }
    if (cur) runs.push(cur);
  }
  runs.sort((a, b) => b.who.length - a.who.length || (b.end - b.start) - (a.end - a.start) || (a.d < b.d ? -1 : a.d > b.d ? 1 : a.start - b.start));
  const r = runs[0];
  return {
    responses: names.length ? names.length + ' responded: ' + names.join(', ') : 'Nobody responded',
    best: r ? `${fmtDay(r.d)}, ${fmtTime(r.start)} to ${fmtTime(r.end)} (${r.who.length === names.length ? 'everyone' : r.who.length + ' of ' + names.length} free: ${r.who.join(', ')})` : 'No overlapping times',
  };
}

async function sb(path, opts = {}) {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, { ...opts, headers: { ...headers, ...(opts.headers || {}) } });
  if (!res.ok) throw new Error(`${res.status} ${await res.text()}`);
  return res.status === 204 ? null : res.json();
}

exports.handler = async () => {
  const events = await sb('meet_events?archived_at=is.null&select=*');
  const closed = [];
  for (const e of events) {
    const last = [...(e.dates || [])].sort().pop();
    if (!last || last >= todayIn(e.tz)) continue;
    const rows = await sb(`meet_responses?event_id=eq.${encodeURIComponent(e.id)}&select=name,slots`);
    await sb(`meet_events?id=eq.${encodeURIComponent(e.id)}`, {
      method: 'PATCH',
      headers: { Prefer: 'return=minimal' },
      body: JSON.stringify({ archived_at: new Date().toISOString(), archived_reason: 'Closed automatically: its dates have passed' }),
    });
    const sum = summarize(e, rows);
    const body = new URLSearchParams({
      'form-name': 'meet-closed',
      subject: `Find a time: "${e.name || 'Event'}" is closed`,
      event: e.name || '',
      how: 'Closed automatically: its dates have passed',
      responses: sum.responses,
      best: sum.best,
      link: `${SITE}/meet/?e=${e.id}`,
    });
    await fetch(`${SITE}/meet/`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: body.toString() });
    closed.push(e.name);
  }
  console.log(`meet-archive: closed ${closed.length}`, closed);
  return { statusCode: 200, body: JSON.stringify({ closed }) };
};
