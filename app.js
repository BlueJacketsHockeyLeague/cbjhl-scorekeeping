'use strict';
(() => {
/* ---------- helpers ---------- */
const C = window.APP_CONFIG || {};
const $ = s => document.querySelector(s), $$ = s => [...document.querySelectorAll(s)];
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pad2 = n => String(n).padStart(2, '0');
const today = () => { const d = new Date(); return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()); };
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const slug = s => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 80) || 'x';
const fmtDate = d => { if (!d) return ''; const [y, m, dd] = d.split('-').map(Number); return new Date(y, m - 1, dd).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' }); };
const fmtTime = t => { if (!t) return ''; const [h, m] = t.split(':').map(Number); return new Date(2000, 0, 1, h, m).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }); };
const opt = (v, l, sel) => `<option value="${esc(v)}"${sel ? ' selected' : ''}>${esc(l)}</option>`;
const errText = e => e?.message || e?.error_description || String(e || 'error');
const chk = r => { if (r.error) throw r.error; return r.data; };

const PERIODS = ['1', '2', '3'];
const PLBL = { '1': '1st', '2': '2nd', '3': '3rd', 'OT': 'OT' };
const INFR = ['Abuse of officials', 'Boarding', 'Body checking (illegal)', 'Butt-ending', 'Charging', 'Checking from behind', 'Cross-checking', 'Delay of game', 'Elbowing', 'Fighting', 'Head contact', 'High-sticking', 'Holding', 'Holding the stick', 'Hooking', 'Interference', 'Kneeing', 'Roughing', 'Slashing', 'Spearing', 'Too many players', 'Tripping', 'Unsportsmanlike conduct', 'Other'];
const PTYPES = [['Minor', 2], ['Double minor', 4], ['Major', 5], ['Misconduct', 10], ['Game misconduct', 10], ['Match', 10]];
// League rules (2026-27 Rules Summary): penalty and period lengths by age group.
const AGE_RULES = { '10': { minor: 1, major: 3, period: 10 }, '12': { minor: 1.5, major: 4, period: 12 }, '14': { minor: 1.5, major: 5, period: 14 } };
const ageOf = div => (String(div || '').match(/^(\d+)U/i) || [])[1] || '';
const rulesFor = div => AGE_RULES[ageOf(div)] || null;
const penMinutes = (div, type) => { const r = rulesFor(div); const base = PTYPES.find(z => z[0] === type)?.[1] ?? 2; if (!r) return base; return type === 'Minor' ? r.minor : type === 'Double minor' ? r.minor * 2 : type === 'Major' ? r.major : base; };
const fmtMin = m => String(Math.round(m * 10) / 10);
const SERIOUS = new Set(['Major', 'Misconduct', 'Game misconduct', 'Match']);
const ROLES = [['away', 'Visiting coach'], ['home', 'Home coach'], ['ref', 'Referee']];
const CODE_ABC = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const normCode = c => String(c || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const fmtCode = c => !c ? '' : c.length === 8 ? c.slice(0, 4) + '-' + c.slice(4) : c.length > 8 ? c.slice(0, 4) + '-' + c.slice(4, 8) + '-' + c.slice(8) : c;
const genCode = () => { const a = new Uint32Array(8); crypto.getRandomValues(a); return [...a].map(x => CODE_ABC[x % CODE_ABC.length]).join(''); };
// Game codes are random because a code opens both rosters; it must not be guessable from the public schedule.
const freshCode = taken => { let c; do c = genCode(); while (taken(c)); return c; };
const gameLink = code => location.origin + location.pathname + '#code-' + code;

/* ---------- state ---------- */
const sb = (C.supabaseUrl && C.supabaseAnonKey && window.supabase) ? window.supabase.createClient(C.supabaseUrl, C.supabaseAnonKey) : null;
let isAdmin = false, adminUid = '', adminErr = '';
let board = { config: {}, teams: [], games: [] };
let cfg = { season: '', divisions: [], rinks: [] }, teams = {}, games = {}, gpGk = [];
let sk = null; // { code, id, game, homeTeam, awayTeam, sigs }
let upAll = false; // Scores page: show every upcoming game for the chosen division or team
let skHolder = false; // this device is the active scorer for sk's game
const devId = (() => { try { let d = localStorage.getItem('dev-id'); if (!d) { d = 'd' + uid() + uid(); localStorage.setItem('dev-id', d); } return d; } catch { return 'd' + uid() + uid(); } })();
const otherDevice = e => /another device/i.test(errText(e));
let sigs = {};
let view = '', arg = '', lastKey = '';
const loaded = { board: false, admin: false };

/* ---------- UI helpers ---------- */
const conn = $('#conn');
function setConn(m) { if (m) { conn.textContent = m; conn.classList.remove('hide'); } else conn.classList.add('hide'); }
let toastT;
function toast(m) { const t = $('#toast'); t.textContent = m; t.classList.remove('hide'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.add('hide'), 3800); }
let mOk = null, mCancel = null;
function modal(title, body, ok, okLabel = 'Save', onCancel = null) {
  $('#mT').textContent = title; $('#mB').innerHTML = body; $('#mOk').textContent = okLabel; mOk = ok; mCancel = onCancel;
  $('#ovl').classList.remove('hide'); setTimeout(() => { const f = $('#mB').querySelector('input,select'); f && f.focus(); }, 30);
}
function closeModal(cancelled) { $('#ovl').classList.add('hide'); $('#mX').textContent = 'Cancel'; const c = mCancel; mOk = null; mCancel = null; if (cancelled && c) c(); }
$('#mX').onclick = () => closeModal(true);
$('#ovl').addEventListener('click', e => { if (e.target.id === 'ovl') closeModal(true); });
document.addEventListener('keydown', e => { if (e.key === 'Escape' && !$('#ovl').classList.contains('hide')) closeModal(true); });
$('#mOk').onclick = async () => { if (!mOk) return; const b = $('#mOk'); b.disabled = true; try { const r = await mOk(); if (r !== false) closeModal(false); } catch (e) { toast(errText(e)); } finally { b.disabled = false; } };
function confirmBox(msg, label) { return new Promise(res => modal('Please confirm', `<p style="margin:0">${esc(msg)}</p>`, () => { res(true); }, label, () => res(false))); }

const qs = {};
function enqueue(key, fn) {
  const p = (qs[key] || Promise.resolve()).then(fn); qs[key] = p.catch(() => {});
  return p.then(() => true, e => { toast('Could not save: ' + errText(e)); return false; });
}
function download(name, text) {
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }));
  a.download = name; document.body.append(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
}
async function copy(text, label) { try { await navigator.clipboard.writeText(text); toast(label + ' copied.'); } catch { toast(text); } }
const csvCell = v => { v = String(v ?? ''); return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
const toCsv = rows => rows.map(r => r.map(csvCell).join(',')).join('\r\n') + '\r\n';
function parseCsv(text) { const rows = []; let r = [], c = '', q = false; for (let i = 0; i < text.length; i++) { const ch = text[i]; if (q) { if (ch === '"') { if (text[i + 1] === '"') { c += '"'; i++; } else q = false; } else c += ch; } else if (ch === '"') q = true; else if (ch === ',') { r.push(c); c = ''; } else if (ch === '\n' || ch === '\r') { if (ch === '\r' && text[i + 1] === '\n') i++; r.push(c); rows.push(r); r = []; c = ''; } else c += ch; } if (c !== '' || r.length) { r.push(c); rows.push(r); } return rows.map(x => x.map(s => s.trim())).filter(x => x.some(Boolean)); }

/* ---------- data helpers ---------- */
const lastN = n => String(n || '').trim().split(/\s+/).filter(w => !/^(jr\.?|sr\.?|ii|iii|iv)$/i.test(w)).pop() || '';
const byNum = (a, b) => (parseInt(a.num) || 999) - (parseInt(b.num) || 999) || lastN(a.name).localeCompare(lastN(b.name), undefined, { sensitivity: 'base' }) || String(a.name).localeCompare(String(b.name));
const normTeam = (id, x) => { const n = x?.nums || {}; return { ...x, id, roster: (x?.roster || []).map(p => ({ ...p, num: String(p.num || n[p.id] || '') })) }; };
const rowGame = r => ({ ...r.data, id: r.id, code: r.code, status: r.status });
const teamList = () => isAdmin ? Object.values(teams) : (board.teams || []);
const gameList = () => isAdmin ? Object.values(games) : (board.games || []);
const allDivs = () => { const s = [...((isAdmin ? cfg.divisions : board.config?.divisions) || [])]; teamList().forEach(t => { if (t.division && !s.includes(t.division)) s.push(t.division); }); return s; };
const teamsIn = d => teamList().filter(t => !d || t.division === d).sort((a, b) => String(a.name).localeCompare(String(b.name), undefined, { numeric: true }));
const score = g => { const s = { home: 0, away: 0 }; (g.goals || []).forEach(x => { if (s[x.team] !== undefined) s[x.team]++; }); return s; };
const MAX_DIFF = 6;
const capScore = s => { const d = s.home - s.away; return Math.abs(d) <= MAX_DIFF ? { ...s, capped: false } : d > 0 ? { home: s.away + MAX_DIFF, away: s.away, capped: true } : { home: s.home, away: s.home + MAX_DIFF, capped: true }; };
const newPer = (x, i, list) => i && x.period !== list[i - 1].period ? ' pbrk' : ''; // first event of a new period: red divider above it
const pubScore = g => capScore(score(g));
const pIdx = p => { const i = PERIODS.indexOf(p); return i < 0 ? 9 : i; };
const evSort = (a, b) => pIdx(a.period) - pIdx(b.period) || (b.secs ?? 0) - (a.secs ?? 0);
const side = (g, s) => s === 'home' ? (g.homeName || 'Home') : (g.awayName || 'Visitor');
const pim = p => Number(p.min) || 0;
const sumMin = n => Math.round(n * 10) / 10;
const pimOf = (g, t) => g.pim ? (g.pim[t] || 0) : (g.penalties || []).filter(p => p.team === t).reduce((a, p) => a + pim(p), 0);
function parseClock(s) { s = String(s || '').trim(); let m, sec; if (s.includes(':')) { [m, sec] = s.split(':').map(x => parseInt(x, 10)); } else { const d = s.replace(/\D/g, ''); if (!d) return null; if (d.length <= 2) { m = 0; sec = +d; } else { m = +d.slice(0, -2); sec = +d.slice(-2); } } if (isNaN(m) || isNaN(sec) || sec > 59 || m > 60 || m < 0) return null; return { clock: m + ':' + pad2(sec), secs: m * 60 + sec }; }
const plabel = p => p ? (p.num ? '#' + p.num + ' ' : '') + p.name : '';
const gameDate = g => (g.date || '') + ' ' + (g.time || '');
const openTeam = t => !!t && (String(t.name).toUpperCase() === 'CIHC' || !(t.roster || []).length);
const isForfeit = g => !!g.forfeit || (g.goals || []).some(x => x.period === 'F');
// Which side forfeited and which won, from the forfeit object (admin/scorer) or the synthetic 'F' goal (public).
const forfeitSides = g => { if (g.forfeit) { const lose = g.forfeit.team; return { lose, win: lose === 'home' ? 'away' : 'home' }; } const f = (g.goals || []).find(x => x.period === 'F'); if (!f) return null; return { win: f.team, lose: f.team === 'home' ? 'away' : 'home' }; };
const forfeitBanner = g => { const f = forfeitSides(g); return f ? `${side(g, f.lose)} forfeited for using subs that were not approved. The game is recorded as a 1\u20130 win for ${side(g, f.win)}.` : 'Forfeit: recorded as a 1\u20130 result.'; };
const playedGoals = g => g.forfeit?.played || (g.goals || []).filter(x => x.period !== 'F');
const isImported = g => !isForfeit(g) && (g.imported || (g.status === 'final' && (g.goals || []).some(x => !PERIODS.includes(x.period))));
const forfeitTxt = g => { if (!g.forfeit) return 'Forfeit: recorded as a 1–0 win.'; const lose = g.forfeit.team, win = lose === 'home' ? 'away' : 'home'; return `Forfeit: ${side(g, lose)} used subs that were not approved, so the game is recorded as a 1–0 win for ${side(g, win)}.`; };
const subList = (g, t) => (g.lineups?.[t] || []).filter(p => p.sub);
const subLabel = p => plabel(p) + (p.from ? ' (' + p.from + ')' : '');
const subCount = g => subList(g, 'home').length + subList(g, 'away').length;

/* ---------- private Game Day codes (admins only) ---------- */
let gcRows = [];
async function loadCodes() {
  if (!isAdmin) return;
  try {
    const [ts, cs] = await Promise.all([fetchAll('teams', 'id,data'), fetchAll('team_codes', 'team_id,code')]);
    const by = Object.fromEntries(cs.map(c => [c.team_id, c.code]));
    gcRows = ts.map(t => ({ id: t.id, name: t.data?.name || '', division: t.data?.division || '', code: by[t.id] || '' }))
      .sort((x, y) => (+ageOf(x.division) - +ageOf(y.division)) || x.name.localeCompare(y.name));
    renderCodes();
  } catch (e) { gcRows = []; $('#gcOut').innerHTML = `<div class="empty">Could not load the codes. ${esc(errText(e))}</div>`; }
}
function renderCodes() {
  const f = $('#gcFind').value.trim().toLowerCase(), list = gcRows.filter(r => !f || r.name.toLowerCase().includes(f));
  $('#gcOut').innerHTML = !list.length ? '<div class="empty">No teams match.</div>' : `<div class="card scroll" style="max-height:480px;overflow:auto"><table><thead><tr><th>Team</th><th>Division</th><th>Code</th><th></th></tr></thead><tbody>${list.map(r => `<tr><td><b>${esc(r.name)}</b></td><td>${esc(r.division)}</td><td><code>${esc(r.code || '–')}</code></td><td style="text-align:right"><button class="btn sm" type="button" data-newcode="${esc(r.id)}">New code</button></td></tr>`).join('')}</tbody></table></div>`;
}
$('#gcFind').addEventListener('input', renderCodes);
$('#gcOut').addEventListener('click', async e => {
  const b = e.target.closest('[data-newcode]'); if (!b) return; const r = gcRows.find(x => x.id === b.dataset.newcode); if (!r) return;
  if (!await confirmBox(`Make a new code for ${r.name}? The old code stops working right away, so you'll need to send the new one to the team's staff.`, 'Make new code')) return;
  try { r.code = chk(await sb.rpc('admin_new_team_code', { p_team: r.id })); renderCodes(); toast(`New code for ${r.name}: ${r.code}`); } catch (err) { toast('Could not make a new code. ' + errText(err)); }
});
$('#gcCsv').onclick = () => { if (!gcRows.length) { toast('No codes to download yet.'); return; } download('Game Day codes - PRIVATE.csv', toCsv([['Team', 'Division', 'Code'], ...gcRows.map(r => [r.name, r.division, r.code])])); };

/* ---------- loading ---------- */
async function loadBoard() {
  if (!sb) return;
  try { const b = chk(await sb.rpc('public_board')) || {}; board = { config: b.config || {}, teams: b.teams || [], games: b.games || [] }; loaded.board = true; setConn(''); }
  catch (e) { setConn('Could not load scores right now. ' + errText(e)); }
}
async function fetchAll(table, cols) {
  let out = [], from = 0;
  for (;;) { const rows = chk(await sb.from(table).select(cols).range(from, from + 999)); out = out.concat(rows); if (rows.length < 1000) return out; from += 1000; }
}
async function loadAdmin() {
  const [c, t, g] = await Promise.all([sb.from('config').select('data').eq('id', 1).maybeSingle(), fetchAll('teams', 'id,data'), fetchAll('games', 'id,code,status,data')]);
  cfg = { season: '', divisions: [], rinks: [], ...(chk(c)?.data || {}) };
  // gp_only teams (6U/8U) are game-plan only, hidden from scorekeeping — but their
  // goalie-reps log feeds the 6U/8U goalie report, so keep those aside.
  teams = {}; gpGk = [];
  t.forEach(r => {
    if (r.data && r.data.gp_only) { if (['6', '8'].includes(ageOf(r.data.division || ''))) gpGk.push(normTeam(r.id, r.data)); return; }
    teams[r.id] = normTeam(r.id, r.data);
  });
  games = {}; g.forEach(r => { games[r.id] = rowGame(r); });
  loaded.admin = true;
}
async function checkAdmin(session) {
  isAdmin = false; adminUid = session?.user?.id || '';
  if (!adminUid) return;
  adminErr = '';
  try { isAdmin = !!chk(await sb.from('admins').select('user_id').eq('user_id', adminUid).maybeSingle()); if (!isAdmin) adminErr = 'This account is signed in but is not listed in the admins table.'; }
  catch (e) { isAdmin = false; adminErr = 'Could not check admin access: ' + errText(e); }
  if (isAdmin) { try { await loadAdmin(); } catch (e) { toast('Could not load league data: ' + errText(e)); } }
}

/* ---------- scorekeeper code ---------- */
async function openCode(code, quiet) {
  const r = chk(await sb.rpc('sk_open', { p_code: normCode(code) }));
  skHolder = false;
  sk = { code: r.code, id: r.id, game: { ...r.game, id: r.id, code: r.code, status: r.status },
    homeTeam: r.homeTeam ? normTeam(r.game.homeId, r.homeTeam) : null, awayTeam: r.awayTeam ? normTeam(r.game.awayId, r.awayTeam) : null, sigs: r.signatures || {} };
  try { localStorage.setItem('sk-code', r.code); } catch {}
  if (!quiet) { location.hash = 'game-' + r.id; if (!isAdmin) offerHelp(); }
}
function offerHelp() {
  let skip = false; try { skip = localStorage.getItem('help-skip') === '1'; } catch {}
  if (skip) return;
  modal('Scoring this game?', `<p style="margin:0">Would you like to review the step-by-step instructions first? It takes about two minutes, and you can come back to your game at any time.</p><label class="row" style="font-weight:500"><input type="checkbox" class="chk" id="helpSkip"> Don't ask me again on this device</label>`,
    () => { saveSkip(); location.hash = 'help'; }, 'View instructions', saveSkip);
  $('#mX').textContent = 'Not now';
  function saveSkip() { try { if ($('#helpSkip')?.checked) localStorage.setItem('help-skip', '1'); } catch {} }
}
function forgetCode() { sk = null; try { localStorage.removeItem('sk-code'); } catch {} render(); }
$('#codeForm').addEventListener('submit', async e => {
  e.preventDefault(); const c = normCode($('#codeIn').value); const m = $('#codeMsg');
  if (c.length < 6) { m.textContent = 'Enter the game code from your calendar event.'; return; }
  if (!sb) { m.textContent = 'The app is not connected to its database yet.'; return; }
  m.textContent = 'Opening…';
  try { await openCode(c); m.textContent = ''; $('#codeIn').value = ''; } catch (err) { m.textContent = errText(err); }
});

/* ---------- routing ---------- */
const ADMIN_VIEWS = ['schedule', 'penalties', 'reports', 'setup'];
function route() {
  const h = decodeURIComponent(location.hash.slice(1)) || 'scores';
  if (h.startsWith('code-')) { const c = h.slice(5); history.replaceState(null, '', '#scorekeeper'); view = 'scorekeeper'; render(); if (sb) openCode(c).catch(e => { $('#codeMsg').textContent = errText(e); }); return; }
  let v = h, a = '';
  if (h.startsWith('game-')) { v = 'game'; a = h.slice(5); }
  if (!['scores', 'standings', 'scorekeeper', 'signin', 'game', 'help', ...ADMIN_VIEWS].includes(v)) v = 'scores';
  view = v; arg = a; render();
}
const G = () => (isAdmin && games[arg]) ? games[arg] : (sk && sk.id === arg) ? sk.game : null;
function render() {
  $('#seasonLbl').textContent = (isAdmin ? cfg.season : board.config?.season) ? `${isAdmin ? cfg.season : board.config.season} season · scores, standings and game sheets` : 'Scores, standings and game sheets';
  $$('#nav .adm').forEach(a => a.classList.toggle('hide', !isAdmin));
  if (isAdmin && loaded.admin) renderSubReview();
  const r = $('#role'); r.classList.toggle('hide', !isAdmin && !sk); r.textContent = isAdmin ? 'Admin' : 'Scorekeeper';
  $('#btnSignin').classList.toggle('hide', isAdmin); $('#btnOut').classList.toggle('hide', !isAdmin);
  let sec = view;
  if (ADMIN_VIEWS.includes(view) && !isAdmin) sec = 'locked';
  if (view === 'signin' && isAdmin) { location.replace('#schedule'); return; }
  if (view === 'game') { const g = G(); sec = g ? (g.status === 'scheduled' ? 'lineup' : 'game') : 'public'; }
  $$('main>section').forEach(s => s.classList.toggle('hide', s.id !== 'v-' + sec));
  const cur = view === 'game' ? (isAdmin ? 'schedule' : sk && sk.id === arg ? 'scorekeeper' : 'scores') : view;
  $$('#nav a').forEach(x => x.toggleAttribute('aria-current', x.getAttribute('href') === '#' + cur));
  const key = sec + '|' + arg, enter = key !== lastKey; lastKey = key;
  if (sec === 'scores') renderScores();
  if (sec === 'standings') renderStandings();
  if (sec === 'scorekeeper') renderKeep();
  if (sec === 'help') { const hb = $('#helpBack'); hb.classList.toggle('hide', !sk); if (sk) { hb.setAttribute('href', '#game-' + sk.id); hb.textContent = 'Back to my game'; } }
  if (sec === 'public') renderPublic();
  if (sec === 'lineup') { if (enter) buildLineup(); renderNewRosters(); }
  if (sec === 'game') { if (enter) enterGame(); refreshGame(); }
  if (sec === 'schedule') renderSchedule();
  if (sec === 'penalties') renderPen();
  if (sec === 'reports') renderReports();
  if (sec === 'setup') { if (enter) { fillCfgForm(true); loadCodes(); } renderTeams(); }
  if (enter) window.scrollTo(0, 0);
}
function fillDivSelect(sel, allLabel) { const v = sel.value; sel.innerHTML = (allLabel ? opt('', allLabel) : '') + allDivs().map(d => opt(d, d)).join(''); if ([...sel.options].some(o => o.value === v)) sel.value = v; }

/* ---------- scores (public) ---------- */
function gcard(g) {
  const s = pubScore(g), sched = g.status === 'scheduled';
  const pill = g.status === 'final' ? '<span class="pill final">Final</span>' : sched ? '' : '<span class="pill live">Live · ' + esc(PLBL[g.period] || g.period || '1st') + '</span>';
  return `<a class="gcard" href="#game-${esc(g.id)}"><div class="row small muted" style="justify-content:space-between;margin-bottom:6px"><span>${esc(g.division)} · ${esc(fmtDate(g.date))}${g.time ? ' · ' + esc(fmtTime(g.time)) : ''}</span>${pill}</div><div class="gline"><span>${esc(g.awayName)}</span><b>${sched ? '' : s.away}</b></div><div class="gline"><span>${esc(g.homeName)}</span><b>${sched ? '' : s.home}</b></div><div class="small muted" style="margin-top:4px">${esc(g.rink || '')}${g.gameNo ? ' · Game ' + esc(g.gameNo) : ''} ${!sched && subCount(g) ? '<span class="pill sub">Subs used</span>' : ''}${isForfeit(g) ? ' <span class="pill sub">Forfeit</span>' : ''}</div></a>`;
}
function renderScores() {
  const all = gameList(), ld = isAdmin ? loaded.admin : loaded.board;
  const live = all.filter(g => g.status === 'live').sort((a, b) => gameDate(b).localeCompare(gameDate(a)));
  $('#liveList').innerHTML = !ld ? '<div class="empty">Loading games…</div>' : live.length ? `<div class="gcards">${live.map(gcard).join('')}</div>` : '<div class="empty">No games in progress.</div>';
  const t = today();
  const dsel = $('#gDivF'), tsel = $('#gTeamF');
  if (!dsel.options.length) { try { const f = JSON.parse(localStorage.getItem('score-filter') || '{}'); dsel.dataset.want = f.d || ''; tsel.dataset.want = f.t || ''; } catch {} }
  fillDivSelect(dsel, 'All divisions'); if (dsel.dataset.want && [...dsel.options].some(o => o.value === dsel.dataset.want)) { dsel.value = dsel.dataset.want; dsel.dataset.want = ''; }
  const d = dsel.value, tv = tsel.value || tsel.dataset.want || '';
  tsel.innerHTML = opt('', 'All teams') + teamsIn(d).map(x => opt(x.id, d ? x.name : x.name + ' (' + x.division + ')')).join('');
  if ([...tsel.options].some(o => o.value === tv)) { tsel.value = tv; if (tsel.dataset.want && tv === tsel.dataset.want) tsel.dataset.want = ''; }
  const tm = tsel.value, tname = tm ? (teamList().find(x => x.id === tm) || {}).name : '';
  const match = g => (!d || g.division === d || g.homeDiv === d || g.awayDiv === d) && (!tm || g.homeId === tm || g.awayId === tm);
  const filt = !!(d || tm), label = tname || d;
  $('#gClrF').classList.toggle('hide', !filt);
  $('#upH').textContent = filt ? `${upAll ? 'All upcoming games' : 'Upcoming this Week'}: ${label}` : 'Upcoming this Week'; $('#finH').textContent = filt ? `Completed games: ${label}` : 'Completed games';
  const wk = (() => { const d = new Date(); d.setDate(d.getDate() + 7); return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()); })();
  if (!filt) upAll = false; const showAll = filt && upAll;
  const up = all.filter(g => g.status === 'scheduled' && (g.date || '') >= t && (showAll || (g.date || '') <= wk) && match(g)).sort((a, b) => gameDate(a).localeCompare(gameDate(b)));
  const later = all.filter(g => g.status === 'scheduled' && (g.date || '') > wk && match(g)).sort((a, b) => gameDate(a).localeCompare(gameDate(b)))[0];
  const who = tm ? 'team' : 'division';
  const btn = !ld ? '' : showAll ? `<button class="btn sm" type="button" id="upToggle">Show this week only</button>`
    : filt ? (later ? `<button class="btn sm" type="button" id="upToggle">See all upcoming games for this ${who}</button>` : '')
    : (later ? '<span class="small muted">Choose a division or team above to see all of its upcoming games.</span>' : '');
  $('#upList').innerHTML = (up.length ? `<div class="gcards">${up.map(gcard).join('')}</div>` : `<div class="empty">${ld ? (showAll ? `No upcoming games for this ${who}.` : `No games ${filt ? `for this ${who} ` : ''}this week.${later ? ` Next game: ${esc(fmtDate(later.date))}.` : ''}`) : 'Loading…'}</div>`)
    + (btn ? `<div style="margin-top:12px">${btn}</div>` : '');
  const ub = $('#upToggle'); if (ub) ub.onclick = () => { upAll = !upAll; renderScores(); };
  const fin = all.filter(g => g.status === 'final' && match(g)).sort((a, b) => gameDate(b).localeCompare(gameDate(a)));
  $('#finList').innerHTML = fin.length ? `<div class="gcards">${fin.map(gcard).join('')}</div>` : `<div class="empty">${ld ? (filt ? (tm ? 'No completed games for this team.' : 'No completed games for this division.') : 'No completed games yet.') : 'Loading…'}</div>`;
}
function renderKeep() {
  const mg = $('#myGame');
  if (sk && !isAdmin) { const g = sk.game; mg.classList.remove('hide'); mg.innerHTML = `<div class="card row" style="justify-content:space-between"><div><b>Your game:</b> ${esc(g.awayName)} at ${esc(g.homeName)} · ${esc(fmtDate(g.date))} · ${esc(g.status === 'final' ? 'Final' : g.status === 'live' ? 'In progress' : 'Not started')}</div><div class="row"><a class="btn red" href="#game-${esc(g.id)}">${g.status === 'final' ? 'View sheet' : 'Continue'}</a><button class="btn" id="skForget" type="button">Close this game</button></div></div>`; $('#skForget').onclick = forgetCode; }
  else mg.classList.add('hide');
}
const saveScoreFilter = () => { try { localStorage.setItem('score-filter', JSON.stringify({ d: $('#gDivF').value, t: $('#gTeamF').value })); } catch {} };
$('#gDivF').onchange = () => { upAll = false; $('#gTeamF').value = ''; $('#gTeamF').dataset.want = ''; renderScores(); saveScoreFilter(); };
$('#gTeamF').onchange = () => { upAll = false; renderScores(); saveScoreFilter(); };
$('#gClrF').onclick = () => { $('#gDivF').value = ''; $('#gTeamF').value = ''; $('#gTeamF').dataset.want = ''; renderScores(); saveScoreFilter(); };

function renderPublic() {
  const g = (board.games || []).find(x => x.id === arg) || (isAdmin ? games[arg] : null);
  if (!g) { $('#pubOut').innerHTML = `<div class="empty">${loaded.board ? 'This game was not found.' : 'Loading…'}</div>`; return; }
  const s = pubScore(g), sched = g.status === 'scheduled';
  const imp = isImported(g) || s.capped || isForfeit(g), row = t => `<tr><td>${esc(side(g, t))}</td>${PERIODS.map(p => `<td class="n">${imp ? '–' : (g.goals || []).filter(x => x.team === t && x.period === p).length}</td>`).join('')}<td class="n"><b>${s[t]}</b></td><td class="n">${pimOf(g, t)}</td></tr>`;
  const goals = [...(g.goals || [])].sort(evSort);
  const ffBan = isForfeit(g) ? `<div class="done sec" style="background:var(--red)">${esc(forfeitBanner(g))}</div>` : '';
  $('#pubOut').innerHTML = `<div class="sb"><div class="sbteams"><div class="sbteam"><div class="sd">Visitor (white)</div><div class="nm">${esc(g.awayName)}</div><div class="sbscore">${sched ? '–' : s.away}</div></div><div class="sbmid">${g.status === 'final' ? 'Final' : sched ? 'Scheduled' : esc(PLBL[g.period] || g.period)}</div><div class="sbteam"><div class="sd">Home (blue)</div><div class="nm">${esc(g.homeName)}</div><div class="sbscore">${sched ? '–' : s.home}</div></div></div><div class="sbinfo">${esc(g.division)} · ${esc(fmtDate(g.date))}${g.time ? ' · ' + esc(fmtTime(g.time)) : ''} · ${esc(g.rink)}${g.gameNo ? ' · Game ' + esc(g.gameNo) : ''}</div></div>
  ${ffBan}
  ${sched ? '<p class="muted sec">This game has not started yet. Scorekeepers: enter your game code on the <a href="#scorekeeper">Score a game</a> tab.</p>' : `<div class="two sec"><div class="card"><h3>Box score</h3><div class="scroll"><table><thead><tr><th>Team</th>${PERIODS.map(p => `<th class="n">${PLBL[p]}</th>`).join('')}<th class="n">Total</th><th class="n">PIM</th></tr></thead><tbody>${row('away')}${row('home')}</tbody></table></div></div>
  <div class="card"><h3>Goals</h3>${isForfeit(g) ? '<p class="muted">Recorded as a 1–0 forfeit result.</p>' : s.capped ? `<p class="muted">League rule: scores are shown with a goal difference of no more than ${MAX_DIFF}.</p>` : isImported(g) ? '<p class="muted">Final score imported from the paper scoresheet.</p>' : goals.length ? goals.map((x, i, l) => `<div class="ev${newPer(x, i, l)}" style="grid-template-columns:64px minmax(0,1fr)"><div class="t">${esc(PLBL[x.period] || x.period)}<br><span class="muted" style="font-size:16px">${esc(x.clock)}</span></div><div><span class="k g">Goal</span> · <b>${esc(side(g, x.team))}</b></div></div>`).join('') : '<p class="muted">No goals yet.</p>'}</div></div>`}`;
}

/* ---------- standings ---------- */
// counts: true/undefined = both teams, false = neither (exhibition), or { home, away } for one team only.
const countsFor = (g, s) => { const c = g.counts; return c === false ? false : (c && typeof c === 'object') ? c[s] !== false : true; };
const isExhib = g => !countsFor(g, 'home') && !countsFor(g, 'away');
const countsNote = g => isExhib(g) ? ' · Exhibition' : (!countsFor(g, 'home') || !countsFor(g, 'away')) ? ` · Standings: ${['away', 'home'].filter(s => countsFor(g, s)).map(s => g[s + 'Name']).join(', ')} only` : '';
const countsVal = (h, a) => h && a ? true : !h && !a ? false : { home: h, away: a };
function standings(div) {
  const rows = {}; teamsIn(div).forEach(t => { rows[t.id] = { id: t.id, name: t.name, gp: 0, w: 0, l: 0, t: 0, pts: 0, gf: 0, ga: 0, pim: 0 }; });
  const played = [];
  gameList().forEach(g => {
    if (g.status !== 'final' || isExhib(g)) return; const s = pubScore(g); if (countsFor(g, 'home') && countsFor(g, 'away')) played.push({ h: g.homeId, a: g.awayId, s });
    [['home', 'away'], ['away', 'home']].forEach(([me, op]) => { const r = rows[g[me + 'Id']]; if (!r || !countsFor(g, me)) return; r.gp++; r.gf += s[me]; r.ga += s[op]; if (s[me] > s[op]) { r.w++; r.pts += 2; } else if (s[me] < s[op]) r.l++; else { r.t++; r.pts++; } r.pim += pimOf(g, me); });
  });
  const list = Object.values(rows);
  list.forEach(r => { r.pct = r.gp ? r.pts / (2 * r.gp) : 0; });
  // Head to head: points earned only in games among the teams tied on points.
  const h2h = {};
  const groups = {}; list.forEach(r => { (groups[r.pts] = groups[r.pts] || []).push(r.id); });
  Object.values(groups).forEach(ids => {
    if (ids.length < 2) return; const set = new Set(ids);
    ids.forEach(id => { h2h[id] = 0; });
    played.forEach(({ h, a, s }) => { if (!set.has(h) || !set.has(a)) return; if (s.home > s.away) h2h[h] += 2; else if (s.home < s.away) h2h[a] += 2; else { h2h[h]++; h2h[a]++; } });
  });
  return list.sort((a, b) => b.pts - a.pts || (h2h[b.id] || 0) - (h2h[a.id] || 0) || b.pct - a.pct || a.ga - b.ga || b.w - a.w || (b.gf - b.ga) - (a.gf - a.ga) || String(a.name).slice(-1).localeCompare(String(b.name).slice(-1)) || a.name.localeCompare(b.name));
}
const pctTxt = r => r.gp ? r.pct.toFixed(3).replace(/^0/, '') : '–';
function renderStandings() {
  $('#sCsv').classList.toggle('hide', !isAdmin);
  const sel = $('#sDiv'); fillDivSelect(sel); if (!sel.value && sel.options.length) sel.value = sel.options[0].value;
  if (!sel.value) { $('#sOut').innerHTML = `<div class="empty">${loaded.board || loaded.admin ? 'No divisions yet.' : 'Loading…'}</div>`; return; }
  const rows = standings(sel.value);
  $('#sOut').innerHTML = rows.length ? `<div class="card scroll"><table><thead><tr><th>#</th><th>Team</th><th class="n">GP</th><th class="n">W</th><th class="n">L</th><th class="n">T</th><th class="n">PTS</th><th class="n">PCT</th><th class="n">GF</th><th class="n">GA</th><th class="n">DIFF</th>${isAdmin ? '<th class="n">PIM</th>' : ''}</tr></thead><tbody>${rows.map((r, i) => `<tr><td>${i + 1}</td><td><b>${esc(r.name)}</b></td><td class="n">${r.gp}</td><td class="n">${r.w}</td><td class="n">${r.l}</td><td class="n">${r.t}</td><td class="n"><b>${r.pts}</b></td><td class="n">${pctTxt(r)}</td><td class="n">${r.gf}</td><td class="n">${r.ga}</td><td class="n">${r.gf - r.ga > 0 ? '+' : ''}${r.gf - r.ga}</td>${isAdmin ? `<td class="n">${r.pim}</td>` : ''}</tr>`).join('')}</tbody></table></div>` : '<div class="empty">No teams in this division yet.</div>';
}
$('#sDiv').onchange = renderStandings;
$('#sCsv').onclick = () => { if (!isAdmin) return; const d = $('#sDiv').value; if (!d) return; download(`Standings ${d}.csv`, toCsv([['Rank', 'Team', 'GP', 'W', 'L', 'T', 'PTS', 'PCT', 'GF', 'GA', 'DIFF', 'PIM'], ...standings(d).map((r, i) => [i + 1, r.name, r.gp, r.w, r.l, r.t, r.pts, pctTxt(r), r.gf, r.ga, r.gf - r.ga, r.pim])])); };

/* ---------- sign in ---------- */
$('#signForm').addEventListener('submit', async e => {
  e.preventDefault(); const m = $('#siMsg'); if (!sb) { m.textContent = 'The app is not connected to its database yet.'; return; }
  $('#siGo').disabled = true; m.textContent = '';
  try {
    const d = chk(await sb.auth.signInWithPassword({ email: $('#siEmail').value.trim(), password: $('#siPass').value }));
    await checkAdmin(d.session);
    if (!isAdmin) { await sb.auth.signOut(); m.textContent = adminErr || 'This account is not a league admin.'; return; }
    $('#siPass').value = ''; location.hash = 'schedule'; render();
  } catch (err) { m.textContent = errText(err); } finally { $('#siGo').disabled = false; }
});
$('#btnOut').onclick = async () => { try { await sb.auth.signOut(); } catch {} isAdmin = false; teams = {}; games = {}; loaded.admin = false; location.hash = 'scores'; render(); };

/* ---------- lineup (start a scheduled game) ---------- */
let nScr, nSubs, nNum, nSubOn, nG, nSubFrom, nCoOff, nCoAdd; const subRost = {};
const teamOf = (g, s) => isAdmin ? teams[g[s + 'Id']] : sk?.[s + 'Team'];
function buildLineup() {
  const g = G(); if (!g) return;
  nScr = { home: new Set(), away: new Set() }; nSubs = { home: [], away: [] }; nNum = { home: {}, away: {} }; nSubOn = { home: false, away: false }; nSubFrom = { home: '', away: '' }; nCoOff = { home: new Set(), away: new Set() }; nCoAdd = { home: [], away: [] };
  nG = { home: new Set(), away: new Set() }; ['home', 'away'].forEach(s => ((teamOf(g, s) || {}).roster || []).forEach(p => { if (/^g$/i.test(p.pos || '')) nG[s].add(p.id); }));
  $('#nRef1').value = (g.refs || [])[0] || ''; $('#nRef2').value = (g.refs || [])[1] || ''; $('#nMsg').textContent = '';
  try { $('#nSk').value = g.scorekeeper || localStorage.getItem('sk-name') || ''; } catch { $('#nSk').value = g.scorekeeper || ''; }
  $('#luBack').setAttribute('href', isAdmin ? '#schedule' : '#scorekeeper');
  $('#luHead').innerHTML = `<div class="sb" style="padding:14px"><div class="sbteams"><div class="sbteam"><div class="sd">Visitor (white)</div><div class="nm">${esc(g.awayName)}</div></div><div class="sbmid">at</div><div class="sbteam"><div class="sd">Home (blue)</div><div class="nm">${esc(g.homeName)}</div></div></div><div class="sbinfo">${esc(g.division)} · ${esc(fmtDate(g.date))}${g.time ? ' · ' + esc(fmtTime(g.time)) : ''} · ${esc(g.rink)}${g.gameNo ? ' · Game ' + esc(g.gameNo) : ''}${esc(countsNote(g))}</div></div>`;
}
// Subs come from another team's roster: choose the team, then tick the players.
function subTeams(g) {
  const all = (isAdmin ? Object.values(teams) : (board.teams || [])).filter(t => t.id !== g.homeId && t.id !== g.awayId && String(t.name).toUpperCase() !== 'CIHC');
  const age = ageOf(g.division), same = all.filter(t => ageOf(t.division) === age);
  return same.sort((a, b) => a.name.localeCompare(b.name)).map(t => opt(t.id, t.name + ' (' + t.division + ')')).join('');
}
function subPicker(g, s) {
  const tid = nSubFrom[s], r = tid ? subRost[tid] : null;
  const picked = new Set(nSubs[s].filter(p => p.sub && p.fromId === tid).map(p => p.rosterId));
  let list = '';
  if (tid && !r) list = '<p class="small muted" style="margin:6px 0 0">Loading roster…</p>';
  else if (r && r.error) list = `<p class="small" style="color:var(--redink);margin:6px 0 0">${esc(r.error)}</p>`;
  else if (r) list = r.roster.length ? `<p class="small muted" style="margin:8px 0 4px">Tick each player subbing in for ${esc(side(g, s))}:</p><ul class="plist">${[...r.roster].sort(byNum).map(p => `<li><input type="checkbox" class="chk" data-pick="${s}" data-pid="${esc(p.id)}" ${picked.has(p.id) ? 'checked' : ''} aria-label="Sub: ${esc(p.name)}"><span class="num">${esc(p.num)}</span><span>${esc(p.name)}${p.pos ? ' <span class="muted small">' + esc(p.pos) + '</span>' : ''}</span></li>`).join('')}</ul>` : '<p class="small muted" style="margin:6px 0 0">No players on this team’s roster.</p>';
  return `<div style="margin-top:10px"><label for="subT-${s}">Team the subs are from <span class="muted small">(${esc(ageOf(g.division))}U teams)</span></label><select id="subT-${s}" data-subteam="${s}">${opt('', 'Choose a team')}${subTeams(g)}</select>${list}
    <p class="small muted" style="margin:6px 0 0">Subs from more than one team? Choose the next team and tick those players too.</p></div>`;
}
async function loadSubRoster(tid) {
  if (!tid || subRost[tid]) return;
  if (isAdmin && teams[tid]) { const t = teams[tid]; subRost[tid] = { name: t.name, division: t.division, roster: (t.roster || []).map(p => ({ id: p.id, num: p.num || '', name: p.name, pos: p.pos || '' })) }; return; }
  try { const r = chk(await sb.rpc('sk_roster', { p_code: sk.code, p_team: tid })); subRost[tid] = { name: r.name, division: r.division, roster: r.roster || [] }; }
  catch (e) { subRost[tid] = { error: 'Could not load that roster: ' + errText(e), roster: [] }; setTimeout(() => { delete subRost[tid]; }, 100); }
}
function renderNewRosters() {
  const g = G(); if (!g || !nScr) return;
  $('#nRost').innerHTML = ['away', 'home'].map(s => {
    const t = teamOf(g, s);
    const head = `<h3>${s === 'home' ? 'Home (blue)' : 'Visitor (white)'}: ${esc(side(g, s))}</h3>`;
    const tt = t || { name: side(g, s), roster: [] };
    const open = openTeam(tt), ros = [...(tt.roster || [])].sort(byNum);
    const dressed = ros.filter(p => !nScr[s].has(p.id)).length + nSubs[s].length;
    const subN = nSubs[s].filter(p => p.sub).length;
    const addRow = `<div class="row" style="margin-top:10px"><input placeholder="#" data-subn="${s}" style="width:70px" inputmode="numeric"><input placeholder="Player name" data-subm="${s}" style="flex:1 1 140px"><button type="button" class="btn sm" data-addsub="${s}">${open ? 'Add player' : 'Add sub'}</button></div>`;
    const cos = splitCoaches(tt.coach);
    const coBox = `<div class="subbox" style="margin:0 0 10px"><div style="font-weight:600;margin-bottom:4px">Coaches at this game</div><div class="row" style="gap:6px 18px">${cos.map(c => `<label class="row" style="font-weight:500"><input type="checkbox" class="chk" data-co="${s}" data-cn="${esc(c)}" ${nCoOff[s].has(c) ? '' : 'checked'}> ${esc(c)}</label>`).join('')}${nCoAdd[s].map((c, i) => `<label class="row" style="font-weight:500"><input type="checkbox" class="chk" checked disabled> ${esc(c)} <button type="button" class="btn sm" data-cormv="${s}" data-i="${i}" aria-label="Remove ${esc(c)}">✕</button></label>`).join('')}</div><button type="button" class="btn sm" data-coadd="${s}" style="margin-top:8px">+ Add another coach</button></div>`;
    return `<div class="card">${head}${coBox}<p class="small muted" style="margin:0 0 6px">${dressed} dressed · ${[...nG[s]].filter(id => !nScr[s].has(id)).length} goalie${[...nG[s]].filter(id => !nScr[s].has(id)).length === 1 ? '' : 's'}${nScr[s].size ? ' · ' + nScr[s].size + ' scratched' : ''}${subN ? ' · <b style="color:var(--redink)">' + subN + ' sub' + (subN > 1 ? 's' : '') + '</b>' : ''}</p><ul class="plist">${ros.map(p => { const ov = nNum[s][p.id], loan = ov !== undefined; return `<li><input type="checkbox" class="chk" data-s="${s}" data-p="${esc(p.id)}" ${nScr[s].has(p.id) ? '' : 'checked'} aria-label="Dressed: ${esc(p.name)}"><input class="pnum" data-ns="${s}" data-np="${esc(p.id)}" value="${esc(loan ? ov : p.num)}" inputmode="numeric" maxlength="3" aria-label="Number for this game: ${esc(p.name)}"${nScr[s].has(p.id) ? ' disabled' : ''}><span>${esc(p.name)}${p.pos ? ' <span class="muted small">' + esc(p.pos) + '</span>' : ''} <span class="pill loan${loan ? '' : ' hide'}">Loaner #</span></span>${nScr[s].has(p.id) ? '<span class="scr">Scratched</span>' : `<label class="gk"><input type="checkbox" class="chk" data-gs="${s}" data-gp="${esc(p.id)}" ${nG[s].has(p.id) ? 'checked' : ''}> Goalie</label>`}</li>`; }).join('')}${nSubs[s].map((p, i) => `<li><span style="width:22px"></span><input class="pnum" data-subs="${s}" data-subi="${i}" value="${esc(p.num)}" inputmode="numeric" maxlength="3" aria-label="Number for this game: ${esc(p.name)}"><span>${esc(p.name)} ${p.sub ? `<span class="pill sub">League-approved sub${p.from ? ' · ' + esc(p.from) : ''}</span>` : '<span class="pill">Added for this game</span>'} <span class="pill loan${('rosterNum' in p) && String(p.num || '') !== String(p.rosterNum || '') ? '' : ' hide'}">Loaner #</span></span><label class="gk"><input type="checkbox" class="chk" data-gs="${s}" data-gp="${esc(p.id)}" ${nG[s].has(p.id) ? 'checked' : ''}> Goalie</label><button type="button" class="btn sm" data-rmsub="${s}" data-i="${i}">Remove</button></li>`).join('')}</ul>
    ${open ? addRow : `<div class="subbox"><label class="row" style="font-weight:500"><input type="checkbox" class="chk" data-subon="${s}" ${nSubOn[s] ? 'checked' : ''}> This team is using league-approved subs</label>${nSubOn[s] ? subPicker(g, s) : ''}</div>`}</div>`;
  }).join('');
  ['home', 'away'].forEach(s => { const sel = $(`#subT-${s}`); if (sel) sel.value = nSubFrom[s]; });
}
$('#nRost').addEventListener('change', e => {
  const co = e.target.closest('[data-co]'); if (co) { const s = co.dataset.co; co.checked ? nCoOff[s].delete(co.dataset.cn) : nCoOff[s].add(co.dataset.cn); return; }
  const st = e.target.closest('[data-subteam]'); if (st) { const s = st.dataset.subteam; nSubFrom[s] = st.value; renderNewRosters(); loadSubRoster(st.value).then(renderNewRosters); return; }
  const pk = e.target.closest('[data-pick]'); if (pk) { const s = pk.dataset.pick, tid = nSubFrom[s], r = subRost[tid], p = r && r.roster.find(x => x.id === pk.dataset.pid); if (!p) return;
    if (pk.checked) { if (!nSubs[s].some(x => x.fromId === tid && x.rosterId === p.id)) nSubs[s].push({ id: 's' + uid(), num: p.num, rosterNum: p.num, name: p.name, pos: p.pos, sub: true, from: r.name, fromId: tid, rosterId: p.id }); }
    else { const rm = nSubs[s].filter(x => x.fromId === tid && x.rosterId === p.id); nSubs[s] = nSubs[s].filter(x => !rm.includes(x)); rm.forEach(x => nG[s].delete(x.id)); }
    renderNewRosters(); return; }
  const so = e.target.closest('[data-subon]'); if (so) { const s = so.dataset.subon; nSubOn[s] = so.checked; if (!so.checked) nSubs[s] = nSubs[s].filter(p => !p.sub); renderNewRosters(); return; }
  const gk = e.target.closest('[data-gs]'); if (gk) { const s = gk.dataset.gs; gk.checked ? nG[s].add(gk.dataset.gp) : nG[s].delete(gk.dataset.gp); renderNewRosters(); return; }
  const c = e.target.closest('input[data-p]'); if (!c) return; const s = c.dataset.s; c.checked ? nScr[s].delete(c.dataset.p) : nScr[s].add(c.dataset.p); renderNewRosters();
});
$('#nRost').addEventListener('input', e => {
  const sbn = e.target.closest('[data-subs]');
  if (sbn) { const p = nSubs[sbn.dataset.subs][+sbn.dataset.subi]; if (!p) return; p.num = sbn.value.trim().replace(/^#/, ''); const l = sbn.closest('li').querySelector('.loan'); if (l) l.classList.toggle('hide', !('rosterNum' in p) || String(p.num) === String(p.rosterNum || '')); return; }
  const n = e.target.closest('.pnum'); if (!n) return; const s = n.dataset.ns, id = n.dataset.np, t = teamOf(G(), s);
  const p = (t?.roster || []).find(x => x.id === id); const v = n.value.trim().replace(/^#/, '');
  if (p && v === String(p.num || '')) delete nNum[s][id]; else nNum[s][id] = v;
  n.closest('li').querySelector('.loan').classList.toggle('hide', !(id in nNum[s]));
});
$('#nRost').addEventListener('click', e => {
  const crm = e.target.closest('[data-cormv]'); if (crm) { nCoAdd[crm.dataset.cormv].splice(+crm.dataset.i, 1); renderNewRosters(); return; }
  const cad = e.target.closest('[data-coadd]'); if (cad) { const s = cad.dataset.coadd; modal('Add a coach', `<div style="margin:0 0 12px;background:var(--red);color:#fff;border-radius:10px;padding:12px 14px"><b>Only Blue Jackets Hockey League and USA Hockey certified coaches are allowed on the bench during games.</b> Anyone added here must have the proper certifications.</div><label for="coIn">Coach name</label><input id="coIn" autocomplete="off" placeholder="First and last name">`, () => { const v = ($('#coIn').value || '').trim(); if (!v) return err('Enter the coach\'s name.'); nCoAdd[s].push(v); renderNewRosters(); }, 'Add'); return; }
  const a = e.target.closest('[data-addsub]');
  if (a) { const s = a.dataset.addsub, t = teamOf(G(), s) || { name: side(G(), s), roster: [] }, n = $(`[data-subn="${s}"]`).value.trim(), m = $(`[data-subm="${s}"]`).value.trim(); if (!m) { toast('Enter the player name.'); return; } nSubs[s].push({ id: 's' + uid(), num: n, name: m, ...(openTeam(t) ? { added: true } : { sub: true }) }); renderNewRosters(); return; }
  const r = e.target.closest('[data-rmsub]'); if (r) { const rm = nSubs[r.dataset.rmsub].splice(+r.dataset.i, 1)[0]; if (rm) nG[r.dataset.rmsub].delete(rm.id); renderNewRosters(); }
});
$('#newForm').addEventListener('submit', async e => {
  e.preventDefault(); const g = G(); if (!g) return;
  const msg = m => { $('#nMsg').textContent = m; };
  if (!$('#nRef1').value.trim()) return msg('Enter the referee’s name.');
  const bad = ['home', 'away'].find(s => nSubOn[s] && !nSubs[s].some(p => p.sub)); if (bad) return msg(`Add the ${bad === 'home' ? 'home' : 'visiting'} team’s subs, or untick the subs box.`);
  const lineup = s => { const t = teamOf(g, s) || { roster: [] }; return [...(t.roster || []).filter(p => !nScr[s].has(p.id)).map(p => { const ov = nNum[s][p.id]; return ov !== undefined ? { ...p, num: ov, loaner: true, rosterNum: p.num || '' } : p; }), ...nSubs[s]].sort(byNum).map(p => ({ id: p.id, num: p.num || '', name: p.name, pos: p.pos || '', ...(p.sub ? { sub: true } : {}), ...(p.from ? { from: p.from, fromId: p.fromId } : {}), ...(p.added ? { added: true } : {}), ...(p.loaner ? { loaner: true, rosterNum: p.rosterNum } : {}), ...(nG[s].has(p.id) ? { goalie: true } : {}) })); };
  const noG = ['away', 'home'].filter(s => ![...nG[s]].some(id => !nScr[s].has(id)));
  const noC = ['away', 'home'].filter(s => { const all = splitCoaches((teamOf(g, s) || {}).coach); return !nCoAdd[s].length && (all.length ? all.every(c => nCoOff[s].has(c)) : true); });
  if (noC.length && !await confirmBox(`No coach is ticked for ${noC.map(s => side(g, s)).join(' or ')}. Start the game anyway?`, 'Start anyway')) return;
  if (noG.length && !await confirmBox(`No goalie is marked for ${noG.map(s => side(g, s)).join(' or ')}. Start the game anyway?`, 'Start anyway')) return;
  const scratch = s => ((teamOf(g, s) || {}).roster || []).filter(p => nScr[s].has(p.id)).map(p => ({ id: p.id, num: p.num || '', name: p.name }));
  const sk2 = $('#nSk').value.trim(); try { localStorage.setItem('sk-name', sk2); } catch {}
  const payload = { refs: [$('#nRef1').value.trim(), $('#nRef2').value.trim()].filter(Boolean), scorekeeper: sk2, lineups: { home: lineup('home'), away: lineup('away') }, scratches: { home: scratch('home'), away: scratch('away') }, subs: { home: nSubs.home.filter(p => p.sub).length, away: nSubs.away.filter(p => p.sub).length },
    coaches: Object.fromEntries(['home', 'away'].map(s => { const all = splitCoaches((teamOf(g, s) || {}).coach); return [s, { present: all.filter(c => !nCoOff[s].has(c)).concat(nCoAdd[s]), absent: all.filter(c => nCoOff[s].has(c)) }]; })) };
  $('#nGo').disabled = true;
  let ok;
  if (isAdmin && games[g.id]) { ok = await saveGame({ ...payload, status: 'live', period: '1', startedAt: Date.now() }); if (ok) { await claim(false); } else { const d = await sb.from('games').select('id,code,status,data').eq('id', g.id).maybeSingle(); if (d.data) games[g.id] = rowGame(d.data); lastKey = ''; render(); } }
  else ok = await enqueue('g' + g.id, async () => { try { chk(await sb.rpc('sk_start', { p_code: sk.code, p: payload, p_device: devId })); } catch (e) { if (/already started/i.test(errText(e))) { await openCode(sk.code, true); skHolder = false; render(); toast('Someone else already started this game. You are seeing it read-only.'); return; } throw e; } Object.assign(sk.game, payload, { status: 'live', period: '1', lock: { device: devId, at: Date.now() } }); skHolder = true; });
  $('#nGo').disabled = false;
  if (ok) { loadBoard(); render(); }
});

/* ---------- game sheet ---------- */
function enterGame() {
  $('#gSign').innerHTML = ''; $('#gSign').dataset.for = ''; sigs = {};
  $('#gBack').setAttribute('href', isAdmin ? '#schedule' : '#scorekeeper'); $('#gBack').textContent = isAdmin ? '← Schedule' : '← Score a game';
  const id = arg;
  skHolder = false; lastSnap = ''; pollStatus = '';
  if (isAdmin && games[id]) pollGame(false);
  const gg = G(); if (gg && gg.status === 'live') claim(false).then(() => { if (arg === id) refreshGame(); });
  if (isAdmin && games[id]) sb.from('signatures').select('data').eq('game_id', id).maybeSingle().then(r => { if (arg !== id) return; sigs = { ...(r.data?.data || {}) }; updateSign(); }, () => {});
  else if (sk && sk.id === id) sigs = { ...(sk.sigs || {}) };
}
const asAdmin = g => isAdmin && !!games[g.id];
function editable() { const g = G(); return !!g && g.status === 'live' && skHolder && (asAdmin(g) || (!!sk && sk.id === g.id)); }
async function claim(force) {
  const g = G(); if (!g) return;
  try {
    const r = asAdmin(g) ? chk(await sb.rpc('admin_claim', { p_id: g.id, p_device: devId, p_force: !!force }))
      : (sk && sk.id === g.id) ? chk(await sb.rpc('sk_claim', { p_code: sk.code, p_device: devId, p_force: !!force })) : null;
    if (r && G() && G().id === g.id) { skHolder = !!r.holder; if (r.now) skew = r.now - Date.now(); if ('req' in r) g.lockReq = r.req || undefined; }
    return r;
  } catch (e) { if (force) toast(errText(e)); }
}
// ---- Handing scoring to another device: a 30-second request ----
let skew = 0, pubTick = 0; // server clock minus this device's clock
const HANDOVER_MS = 30000;
const reqLeft = req => Math.max(0, Math.ceil((req.at + HANDOVER_MS - (Date.now() + skew)) / 1000));
const freshReq = g => g && g.status === 'live' && g.lockReq && (Date.now() + skew - g.lockReq.at) < 180000 ? g.lockReq : null;
async function respond(handover) {
  const g = G(); if (!g) return;
  try {
    if (asAdmin(g)) chk(await sb.rpc('admin_respond', { p_id: g.id, p_device: devId, p_handover: handover }));
    else chk(await sb.rpc('sk_respond', { p_code: sk.code, p_device: devId, p_handover: handover }));
    if (handover) skHolder = false; delete g.lockReq;
    toast(handover ? 'Scoring handed to the other device.' : 'You are still scoring this game.');
  } catch (e) { toast(errText(e)); }
  await pollGame(true);
}
let hoShown = 0, claiming = false;
function handoverTick() {
  const g = G(); if (!g || view !== 'game') return; const req = freshReq(g);
  if (req && skHolder && req.device !== devId) {
    // This device is scoring and someone asked to take over.
    const n = reqLeft(req);
    if (hoShown !== req.at && $('#ovl').classList.contains('hide')) {
      hoShown = req.at;
      modal('Another device wants to score this game', `<p style="margin:0">Scoring passes to the other device in <b id="hoN">${n}</b> seconds. Finish any goal or penalty you're entering first.</p><p class="small muted" style="margin:0">If you're still at the scorer's table, you can keep scoring here.</p>`,
        async () => { await respond(true); }, 'Hand over now', () => { if (freshReq(G()) && skHolder) respond(false); });
      $('#mX').textContent = 'Keep scoring';
    }
    const el = $('#hoN'); if (el) el.textContent = n;
    if (n === 0 && $('#hoN')) closeModal(false);
  } else if (hoShown && $('#hoN')) { closeModal(false); }
  if (req && !skHolder && req.device === devId && reqLeft(req) === 0 && !claiming) {
    claiming = true; claim(true).then(async r => { claiming = false; if (r && r.holder) { toast('This device is now scoring the game.'); await pollGame(true); } });
  }
  lockBanner();
}
setInterval(handoverTick, 1000);
function lockBanner() {
  const g = G(), el = $('#gLock'); if (!g || !el) return;
  const req = freshReq(g), live = g.status === 'live';
  const mine = req && req.device === devId, theirs = req && req.device !== devId;
  const denied = !skHolder && g.lockDenied && g.lockDenied.device === devId && (Date.now() + skew - g.lockDenied.at) < 600000;
  const show = live && (!skHolder || theirs);
  el.classList.toggle('hide', !show);
  if (!show) return;
  const html = skHolder ? `<div class="row" style="justify-content:space-between"><span><b>Another device asked to take over scoring.</b> It passes over in <b>${reqLeft(req)}</b> seconds unless you keep scoring.</span><div class="row"><button class="btn" type="button" id="hoKeep">Keep scoring</button><button class="btn red" type="button" id="hoGive">Hand over now</button></div></div>`
    : mine ? `<div class="row" style="justify-content:space-between"><span><b>Asking the other device to hand over.</b> Scoring passes to this device in <b>${reqLeft(req)}</b> seconds, or sooner if they hand over.</span></div>`
    : `<div class="row" style="justify-content:space-between"><span><b>This game is being scored on another device.</b> You're seeing it read-only, and it updates every few seconds. ${denied ? '<b>The other device chose to keep scoring.</b> ' : ''}If that device has stopped scoring (dead battery, hand-off), you can take over. They get 30 seconds to hand over first.</span><button class="btn red" type="button" id="takeOver">${denied ? 'Ask again' : 'Take over scoring'}</button></div>`;
  if (el.dataset.h !== html) { el.innerHTML = html; el.dataset.h = html; }
  const b = $('#takeOver'); if (b) b.onclick = async () => { if (!await confirmBox('Ask to take over scoring on this device? The device scoring now gets 30 seconds to hand over, then scoring passes to you.', 'Ask to take over')) return; const r = await claim(true); if (r && r.holder) toast('This device is now scoring the game.'); await pollGame(true); };
  const k = $('#hoKeep'); if (k) k.onclick = () => respond(false);
  const gv = $('#hoGive'); if (gv) gv.onclick = () => respond(true);
}
let lastSnap = '', pollStatus = '';
async function pollGame(force) {
  const g = G(); if (!g || view !== 'game') return; let newSigs = sigs;
  try {
    if (sk && sk.id === g.id && !isAdmin) {
      const r = chk(await sb.rpc('sk_open', { p_code: sk.code }));
      sk.game = { ...r.game, id: r.id, code: r.code, status: r.status }; sk.sigs = r.signatures || {};
    } else if (isAdmin && games[g.id]) {
      const [row, sg] = await Promise.all([sb.from('games').select('id,code,status,data').eq('id', g.id).maybeSingle(), sb.from('signatures').select('data').eq('game_id', g.id).maybeSingle()]);
      const d = chk(row); if (d) games[g.id] = rowGame(d); newSigs = sg.error ? sigs : (sg.data?.data || {});
    } else return;
  } catch { return; }
  const g2 = G(); if (!g2) return;
  if (sk && sk.id === g2.id && !isAdmin) newSigs = sk.sigs;
  if (g2.status === 'live' && g2.lock && g2.lock.device) skHolder = g2.lock.device === devId; else if (g2.status !== 'live') skHolder = false;
  const snap = JSON.stringify([g2.status, g2.period, g2.goals, g2.penalties, g2.lock?.device, g2.lockReq?.at, g2.lockDenied?.at, skHolder, Object.keys(newSigs || {}).sort()]);
  const wasStatus = pollStatus; pollStatus = g2.status;
  if (g2.status === 'scheduled' && (wasStatus === '' || wasStatus === 'scheduled')) { lastSnap = snap; return; } // don't wipe a lineup being filled in
  if (g2.status !== 'scheduled' && !$('#v-lineup').classList.contains('hide')) { lastSnap = snap; sigs = { ...(newSigs || {}) }; lastKey = ''; render(); if (wasStatus === 'scheduled' || wasStatus === '') toast('This game was started on another device.'); return; }
  if (!force && snap === lastSnap) { lockBanner(); return; }
  lastSnap = snap; sigs = { ...(newSigs || {}) };
  if (g2.status !== 'live' && g2.status !== 'final') { lastKey = ''; render(); return; }
  refreshGame();
}
async function saveEvent(kind, ev, del) {
  const g = G(); if (!g) return false; const f = kind === 'goal' ? 'goals' : 'penalties';
  g[f] = (g[f] || []).filter(y => y.id !== ev.id).concat(del ? [] : [ev]).sort(evSort); refreshGame();
  const ok = await enqueue('g' + g.id, async () => {
    if (isAdmin && games[g.id]) { try { chk(await sb.rpc('admin_event', { p_id: g.id, p_kind: kind, p_event: ev, p_delete: !!del, p_device: devId })); } catch (e) { if (otherDevice(e)) skHolder = false; throw e; } }
    else { try { chk(await sb.rpc('sk_event', { p_code: sk.code, p_kind: kind, p_event: ev, p_delete: !!del, p_device: devId })); } catch (e) { if (otherDevice(e)) skHolder = false; throw e; } }
  });
  if (!ok) await pollGame(true);
  return ok;
}
async function setPeriod(p) {
  const g = G(); if (!g) return; g.period = p; refreshGame();
  const ok = await enqueue('g' + g.id, async () => {
    if (isAdmin && games[g.id]) { try { chk(await sb.rpc('admin_period', { p_id: g.id, p_period: p, p_device: devId })); } catch (e) { if (otherDevice(e)) skHolder = false; throw e; } }
    else { try { chk(await sb.rpc('sk_period', { p_code: sk.code, p_period: p, p_device: devId })); } catch (e) { if (otherDevice(e)) skHolder = false; throw e; } }
  });
  if (!ok) await pollGame(true);
}
function refreshGame() {
  const g = G(); if (!g) return;
  const s = score(g), ed = editable();
  $('#gDone').classList.toggle('hide', !(g.status === 'final' && !isAdmin));
  const cap = $('#gCap'), ps = pubScore(g), lop = g.status === 'live' && Math.abs(s.home - s.away) > MAX_DIFF;
  cap.classList.toggle('hide', !lop);
  if (lop) cap.innerHTML = `<b>${MAX_DIFF} goal limit reached.</b> Please keep track of the full score here, but remember to only display a ${MAX_DIFF} goal difference on the scoreboard. Displayed score: <b>${ps.away}-${ps.home}</b>`;
  lockBanner();
  $('#gReset').classList.toggle('hide', !((g.status === 'live' && skHolder) || (g.status === 'final' && isAdmin)));
  $('#gSheet').classList.toggle('hide', !(g.status === 'final' || (isAdmin && g.status === 'live')));
  $('#gStatus').innerHTML = g.status === 'final' ? '<span class="pill final">Final</span>' : '<span class="pill live">Live</span>';
  $('#gSb').innerHTML = `<div class="sb"><div class="sbteams"><div class="sbteam"><div class="sd">Visitor (white)</div><div class="nm">${esc(g.awayName)}</div><div class="sbscore">${s.away}</div></div><div class="sbmid">${g.status === 'final' ? 'Final' : esc(PLBL[g.period] || g.period)}</div><div class="sbteam"><div class="sd">Home (blue)</div><div class="nm">${esc(g.homeName)}</div><div class="sbscore">${s.home}</div></div></div>
  <div class="sbinfo">${esc(g.division)} · ${esc(fmtDate(g.date))}${g.time ? ' · ' + esc(fmtTime(g.time)) : ''} · ${esc(g.rink)}${g.gameNo ? ' · Game ' + esc(g.gameNo) : ''}${esc(countsNote(g))}${subCount(g) ? ' · <span class="pill sub">Subs used</span>' : ''}${isImported(g) ? ' · <span class="pill">Imported result</span>' : ''}${isForfeit(g) ? ` · <span class="pill sub">Forfeit</span>` : ''}${pubScore(g).capped ? ` · <span class="pill loan">Shown publicly as ${pubScore(g).away}–${pubScore(g).home} (${MAX_DIFF}-goal limit)</span>` : ''}</div>
  ${ed ? `<div class="pers" role="group" aria-label="Current period">${PERIODS.map(p => `<button data-per="${p}" id="period-${p}" aria-pressed="${g.period === p}" aria-label="Set period to ${esc(PLBL[p])}" title="Set period to ${esc(PLBL[p])}">${PLBL[p]}</button>`).join('')}</div>` : ''}</div>`;
  $('#gAct').innerHTML = ed ? `<div class="acts">${['away', 'home'].map(t => `<div class="grp"><div class="lbl">${esc(side(g, t))}</div><button class="btn red" data-goal="${t}" id="add-${t}-goal" title="Add ${t} goal — ${esc(side(g, t))}" aria-label="Add ${t} goal for ${esc(side(g, t))}">+ ${t} goal</button><button class="btn navy" data-pen="${t}" id="add-${t}-penalty" title="Add ${t} penalty — ${esc(side(g, t))}" aria-label="Add ${t} penalty for ${esc(side(g, t))}">+ ${t} penalty</button></div>`).join('')}</div>` : '';
  const imp = isImported(g) || isForfeit(g), rowFor = t => { const c = PERIODS.map(p => imp ? '–' : (g.goals || []).filter(x => x.team === t && x.period === p).length); return `<tr><td>${esc(side(g, t))}</td>${c.map(n => `<td class="n">${n}</td>`).join('')}<td class="n"><b>${s[t]}</b></td><td class="n">${pimOf(g, t)}</td></tr>`; };
  $('#gBox').innerHTML = `<table><thead><tr><th>Team</th>${PERIODS.map(p => `<th class="n">${PLBL[p]}</th>`).join('')}<th class="n">Total</th><th class="n">PIM</th></tr></thead><tbody>${rowFor('away')}${rowFor('home')}</tbody></table>`;
  $('#gOff').innerHTML = `<table><tbody><tr><td class="muted">Referee${(g.refs || []).length > 1 ? 's' : ''}</td><td>${(g.refs || []).map(esc).join('<br>') || '—'}</td></tr><tr><td class="muted">Scorekeeper</td><td>${esc(g.scorekeeper) || '—'}</td></tr><tr><td class="muted">Home coaches</td><td>${coachTxt(g, 'home')}</td></tr><tr><td class="muted">Visiting coaches</td><td>${coachTxt(g, 'away')}</td></tr><tr><td class="muted">League-approved subs</td><td>${subCount(g) ? ['away', 'home'].filter(t => subList(g, t).length).map(t => `<b class="hot">${esc(side(g, t))}:</b> ${subList(g, t).map(p => esc(subLabel(p))).join(', ')}`).join('<br>') : 'None'}</td></tr>${isAdmin && subCount(g) && g.status === 'final' ? `<tr><td class="muted">Sub review</td><td>${g.subReview?.status === 'approved' ? 'Approved' : g.subReview?.status === 'not' ? '<b class="hot">Not approved</b>' : 'Not reviewed yet (see Schedule)'}</td></tr>` : ''}${isAdmin ? `<tr><td class="muted">Game code</td><td class="gcode">${esc(fmtCode(g.code))}</td></tr>` : ''}</tbody></table>`;
  const evs = [...playedGoals(g).map(x => ({ ...x, k: 'g' })), ...(g.penalties || []).map(x => ({ ...x, k: 'p' }))].sort(evSort);
  $('#gLog').innerHTML = (isForfeit(g) ? `<div class="done" style="background:var(--red)">${esc(forfeitTxt(g))}${g.forfeit ? ` Score as played: ${esc(side(g, 'away'))} ${playedGoals(g).filter(x => x.team === 'away').length}, ${esc(side(g, 'home'))} ${playedGoals(g).filter(x => x.team === 'home').length}.` : ''}</div>` : '') + (isImported(g) ? '<p class="muted">Final score imported from the paper scoresheet; no goal or penalty detail.</p>' : evs.length ? evs.map((x, i, l) => `<div class="ev${newPer(x, i, l)}"><div class="t">${esc(PLBL[x.period] || x.period)}<br><span class="muted" style="font-size:16px">${esc(x.clock)}</span></div><div>${x.k === 'g' ? `<span class="k g">Goal</span> · <b>${esc(side(g, x.team))}</b>` : `<span class="k p">Penalty</span> · ${esc(side(g, x.team))}<br><b>${esc(plabel(x))}</b> · ${esc(x.infraction)} <span class="${SERIOUS.has(x.ptype) ? 'hot' : 'muted'}">(${esc(x.ptype)}, ${pim(x)} min)</span>${x.enteredAt ? `<span class="muted small"> · entered ${esc(entTime(x.enteredAt))}</span>` : ''}`}</div><div class="row">${ed ? `<button class="btn sm" data-edit="${x.k}" data-id="${esc(x.id)}" aria-label="Edit this ${x.k === 'g' ? 'goal' : 'penalty'}" title="Edit this ${x.k === 'g' ? 'goal' : 'penalty'}">Edit</button><button class="btn sm" data-del="${x.k}" data-id="${esc(x.id)}" aria-label="Delete this ${x.k === 'g' ? 'goal' : 'penalty'}" title="Delete this ${x.k === 'g' ? 'goal' : 'penalty'}">✕</button>` : ''}</div></div>`).join('') : '<p class="muted">No goals or penalties yet. Use the buttons above as they happen.</p>');
  $('#gLine').innerHTML = ['away', 'home'].map(t => {
    const st = {}; (g.lineups?.[t] || []).forEach(p => { st[p.id] = 0; }); (g.penalties || []).filter(x => x.team === t).forEach(x => { if (x.pid in st) st[x.pid] += pim(x); });
    const sc = g.scratches?.[t] || [];
    return `<div class="card"><h3>${t === 'home' ? 'Home (blue)' : 'Visitor (white)'}: ${esc(side(g, t))}</h3><div class="scroll"><table><thead><tr><th class="n">#</th><th>Player</th><th class="n">PIM</th></tr></thead><tbody>${(g.lineups?.[t] || []).map(p => `<tr><td class="n">${esc(p.num)}</td><td>${esc(p.name)}${p.pos ? ' <span class="muted small">' + esc(p.pos) + '</span>' : ''}${p.goalie ? ' <span class="pill final">Goalie</span>' : ''}${p.sub ? ' <span class="pill sub">Sub</span>' : ''}${p.added ? ' <span class="pill">Added</span>' : ''}${p.loaner ? ` <span class="pill loan">Loaner${p.rosterNum ? ', usually #' + esc(p.rosterNum) : ''}</span>` : ''}</td><td class="n">${st[p.id] || ''}</td></tr>`).join('')}</tbody></table></div>${sc.length ? `<p class="small" style="margin-bottom:0"><b style="color:var(--redink)">Scratched:</b> ${sc.map(p => esc(plabel(p))).join(', ')}</p>` : ''}</div>`;
  }).join('');
  buildSign(); updateSign();
}
function saveGame(patch) {
  const g = G(); if (!g) return Promise.resolve(false); Object.assign(g, patch); const id = g.id;
  if (!(isAdmin && games[id])) return Promise.resolve(false);
  return enqueue('g' + id, async () => {
    // Re-read the latest copy first, so a scorekeeper's goals or penalties saved a moment ago aren't lost.
    const cur = chk(await sb.from('games').select('data,status').eq('id', id).maybeSingle());
    if (patch.status === 'live' && cur && cur.status !== 'scheduled') throw new Error('This game has already started on another device.');
    const { status: st, ...p } = patch; const data = { ...(cur?.data || {}), ...p }; const status = st || cur?.status || g.status;
    chk(await sb.from('games').update({ data, status, updated_at: new Date().toISOString() }).eq('id', id));
    games[id] = { ...data, id, code: g.code, status };
  });
}
$('#gSb').addEventListener('click', e => { const b = e.target.closest('[data-per]'); if (b && editable()) setPeriod(b.dataset.per); });
function playerOpts(g, t, selPid, none) { return (none ? opt('', none) : '') + (g.lineups?.[t] || []).map(p => opt(p.id, plabel(p), p.id === selPid)).join(''); }
const findP = (g, t, id) => { const p = (g.lineups?.[t] || []).find(x => x.id === id); return p ? { pid: p.id, num: p.num, name: p.name } : null; };
function clockFields(x, g) { return `<div class="grid"><div><label for="fPer">Period</label><select id="fPer">${PERIODS.map(p => opt(p, PLBL[p], (x?.period || g.period) === p)).join('')}</select></div><div><label for="fClk">Time remaining on clock</label><input id="fClk" inputmode="numeric" placeholder="5:43" value="${esc(x?.clock || '')}"></div></div>`; }
function goalModal(t, x) {
  const g = G();
  modal(`${x ? 'Edit goal' : 'Goal'}: ${side(g, t)}`, `${clockFields(x, g)}<p class="small muted" style="margin:0">Type the clock as 5:43 or 543.</p><p id="fErr" class="small" style="color:var(--redink);margin:0"></p>`,
    () => { const c = parseClock($('#fClk').value); if (!c) { $('#fErr').textContent = 'Enter the time remaining, such as 5:43.'; return false; } const pl = rulesFor(g.division)?.period; if (pl && c.secs > pl * 60) { $('#fErr').textContent = `Periods are ${pl} minutes in ${ageOf(g.division)}U, so the time left can't be more than ${pl}:00.`; return false; }
      const goal = { id: x?.id || 'e' + uid(), team: t, period: $('#fPer').value, ...c, enteredAt: x?.enteredAt || Date.now() };
      saveEvent('goal', goal, false); });
}
function penModal(t, x) {
  const g = G();
  modal(`${x ? 'Edit penalty' : 'Penalty'}: ${side(g, t)}`, `${clockFields(x, g)}<div><label for="fPl">Player</label><select id="fPl">${playerOpts(g, t, x?.pid, 'Choose the player')}${opt('__bench', 'Bench (team penalty)', x?.pid === '__bench')}</select></div><div><label for="fIn">Infraction</label><select id="fIn">${INFR.map(i => opt(i, i, x?.infraction === i)).join('')}</select></div><div id="fInOW" class="hide"><label for="fInO">Describe the infraction</label><input id="fInO" value="${esc(x && !INFR.includes(x.infraction) ? x.infraction : '')}"></div><div><label for="fPt">Penalty</label><select id="fPt">${PTYPES.map(([k]) => opt(k, `${k} (${fmtMin(penMinutes(g[t + 'Div'] || g.division, k))} min)`, (x?.ptype || 'Minor') === k)).join('')}</select></div><p id="fErr" class="small" style="color:var(--redink);margin:0"></p>`,
    () => { const err = m => { $('#fErr').textContent = m; return false; }; const c = parseClock($('#fClk').value); if (!c) return err('Enter the time remaining, such as 5:43.'); const pl = rulesFor(g.division)?.period; if (pl && c.secs > pl * 60) return err(`Periods are ${pl} minutes in ${ageOf(g.division)}U, so the time left can't be more than ${pl}:00.`); const pv = $('#fPl').value; const p = pv === '__bench' ? { pid: '__bench', num: '', name: 'Bench' } : findP(g, t, pv); if (!p) return err('Choose the player.'); let inf = $('#fIn').value; if (inf === 'Other') { inf = $('#fInO').value.trim(); if (!inf) return err('Describe the infraction.'); } const pt = PTYPES.find(z => z[0] === $('#fPt').value);
      const pen = { id: x?.id || 'e' + uid(), team: t, period: $('#fPer').value, ...c, ...p, infraction: inf, ptype: pt[0], min: penMinutes(g[t + 'Div'] || g.division, pt[0]), enteredAt: x?.enteredAt || Date.now() };
      saveEvent('penalty', pen, false); });
  const tog = () => $('#fInOW').classList.toggle('hide', $('#fIn').value !== 'Other');
  if (x && !INFR.includes(x.infraction)) $('#fIn').value = 'Other'; tog(); $('#fIn').onchange = tog;
}
$('#gAct').addEventListener('click', e => { const a = e.target.closest('[data-goal]'); if (a) return goalModal(a.dataset.goal); const b = e.target.closest('[data-pen]'); if (b) penModal(b.dataset.pen); });
$('#gLog').addEventListener('click', async e => {
  const g = G(); if (!g || !editable()) return;
  const ed = e.target.closest('[data-edit]'); if (ed) { const k = ed.dataset.edit, x = (k === 'g' ? g.goals : g.penalties).find(y => y.id === ed.dataset.id); if (x) (k === 'g' ? goalModal : penModal)(x.team, x); return; }
  const d = e.target.closest('[data-del]'); if (d) { const k = d.dataset.del; if (!await confirmBox(`Delete this ${k === 'g' ? 'goal' : 'penalty'} from the game sheet?`, 'Delete')) return; const f = k === 'g' ? 'goals' : 'penalties'; const ev = (g[f] || []).find(y => y.id === d.dataset.id); if (ev) saveEvent(k === 'g' ? 'goal' : 'penalty', ev, true); }
});

/* signatures */
const pads = {};
const coachTxt = (g, s) => { const c = g.coaches?.[s]; if (!c) return esc(g[s + 'Coach']) || '—'; return (c.present.map(esc).join(', ') || 'None at the game') + (c.absent.length ? ` <span class="muted small">(not at the game: ${c.absent.map(esc).join(', ')})</span>` : ''); };
const splitCoaches = s => String(s || '').split(',').map(x => x.trim()).filter(Boolean);
const coachList = (g, r) => g.coaches?.[r]?.present ? g.coaches[r].present : splitCoaches(g[r + 'Coach']);
function buildSign() {
  const g = G(); if (!g || $('#gSign').dataset.for === g.id) return;
  $('#gSign').dataset.for = g.id;
  $('#gSign').innerHTML = ROLES.map(([r, l]) => `<div data-role="${r}"><h3 style="font-size:20px">${l}${r !== 'ref' ? ': ' + esc(side(g, r)) : ''}</h3><div class="sv hide"><img class="sigimg" alt="${l} signature"><p class="signed" style="margin:6px 0"></p><button class="btn sm redo" type="button">Sign again</button></div><div class="sp"><label for="sn-${r}">Printed name</label><input id="sn-${r}" value="${esc(r === 'ref' ? (g.refs || [])[0] || '' : (coachList(g, r).length === 1 ? coachList(g, r)[0] : ''))}" ${r !== 'ref' ? `list="cl-${r}" placeholder="Choose or type the coach’s name"` : ''} autocomplete="off">${r !== 'ref' ? `<datalist id="cl-${r}">${coachList(g, r).map(n => `<option value="${esc(n)}">`).join('')}</datalist>` : ''}<label style="margin-top:8px">Signature</label><canvas class="pad" aria-label="${l} signature pad"></canvas><div class="row" style="margin-top:8px"><button class="btn sm clr" type="button">Clear</button><button class="btn sm navy sv-btn" type="button">Save signature</button></div></div></div>`).join('');
  ROLES.forEach(([r]) => { const box = $(`#gSign [data-role="${r}"]`); pads[r] = setupPad(box.querySelector('canvas')); box.querySelector('.clr').onclick = () => pads[r].clear(); box.querySelector('.sv-btn').onclick = () => saveSig(r); box.querySelector('.redo').onclick = () => { box.dataset.redo = '1'; updateSign(); }; });
}
function setupPad(cv) {
  let ctx, ink = false, drawing = false, last = null;
  const size = () => { const r = cv.getBoundingClientRect(); if (!r.width) return; const d = window.devicePixelRatio || 1; cv.width = r.width * d; cv.height = r.height * d; ctx = cv.getContext('2d'); ctx.scale(d, d); ctx.lineWidth = 2.4; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.strokeStyle = '#0b1f3a'; ink = false; };
  const pt = e => { const r = cv.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  cv.addEventListener('pointerdown', e => { if (!ctx || cv.width < 10) size(); drawing = true; last = pt(e); cv.setPointerCapture(e.pointerId); e.preventDefault(); });
  cv.addEventListener('pointermove', e => { if (!drawing) return; const p = pt(e); ctx.beginPath(); ctx.moveTo(...last); ctx.lineTo(...p); ctx.stroke(); last = p; ink = true; });
  const up = () => { drawing = false; }; cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up);
  const padRO = new ResizeObserver(() => { if (!ink) size(); }); padRO.observe(cv);
  return { clear: size, hasInk: () => ink, png: () => { const o = document.createElement('canvas'); o.width = 420; o.height = 150; const c = o.getContext('2d'); c.fillStyle = '#fff'; c.fillRect(0, 0, 420, 150); c.drawImage(cv, 0, 0, 420, 150); return o.toDataURL('image/png'); } };
}
async function saveSig(r) {
  const g = G(); if (!g) return;
  const name = $('#sn-' + r).value.trim(); if (!name) { toast('Type the printed name first.'); return; }
  if (!pads[r].hasInk()) { toast('Sign in the box first.'); return; }
  const entry = { name, img: pads[r].png(), at: Date.now() };
  const ok = await enqueue('s' + g.id, async () => {
    if (isAdmin && games[g.id]) chk(await sb.from('signatures').upsert({ game_id: g.id, data: { ...sigs, [r]: entry }, updated_at: new Date().toISOString() }));
    else chk(await sb.rpc('sk_sign', { p_code: sk.code, p_role: r, p_sig: entry }));
  });
  if (ok) { sigs = { ...sigs, [r]: entry }; if (sk && sk.id === g.id) sk.sigs = sigs; const box = $(`#gSign [data-role="${r}"]`); if (box) box.dataset.redo = ''; updateSign(); toast('Signature saved.'); }
}
function updateSign() {
  const g = G(); if (!g) return; const fin = g.status === 'final', ed = editable();
  $('#gSignH').textContent = fin ? 'Signatures' : 'Finish game: signatures';
  $('#gSignP').classList.toggle('hide', fin);
  ROLES.forEach(([r]) => { const box = $(`#gSign [data-role="${r}"]`); if (!box) return; const s = sigs[r]; const showSaved = !!s && box.dataset.redo !== '1';
    box.querySelector('.sv').classList.toggle('hide', !showSaved && !(fin && !s));
    box.querySelector('.sp').classList.toggle('hide', showSaved || fin || !ed);
    const img = box.querySelector('.sigimg');
    if (s) { if (typeof s.img === 'string' && s.img.startsWith('data:image/png') && img.getAttribute('src') !== s.img) img.src = s.img; img.classList.remove('hide'); box.querySelector('.signed').textContent = `Signed by ${s.name} · ${new Date(s.at).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}`; }
    else { img.classList.add('hide'); box.querySelector('.signed').textContent = fin ? 'Not signed' : ''; }
    box.querySelector('.redo').classList.toggle('hide', fin || !ed); });
  const n = ROLES.filter(([r]) => sigs[r]).length;
  $('#gFinRow').classList.toggle('hide', fin || !ed);
  $('#gFinal').disabled = n < 3;
  $('#gFinMsg').textContent = n < 3 ? `${n} of 3 signatures saved` : 'All signatures saved. Ready to finalize.';
  $('#gAdminRow').classList.toggle('hide', !isAdmin); $('#gReopen').classList.toggle('hide', !fin);
}
$('#gFinal').onclick = async () => {
  const g = G(); if (!g || !skHolder) return; const s = score(g);
  if (!await confirmBox(`Finalize ${g.awayName} ${s.away}, ${g.homeName} ${s.home}? The sheet will be locked and posted to the standings.`, 'Finalize')) return;
  let ok;
  if (isAdmin && games[g.id]) ok = await saveGame({ status: 'final', final: s, finalAt: Date.now() });
  else ok = await enqueue('g' + g.id, async () => { chk(await sb.rpc('sk_finalize', { p_code: sk.code, p_device: devId })); sk.game.status = 'final'; sk.game.final = s; });
  if (ok) { toast('Game finalized.'); await loadBoard(); render(); }
};
/* ---------- printable game sheet ---------- */
function sheetHTML(g, sg) {
  const s = score(g), imp = isImported(g), ff = isForfeit(g);
  const per = t => PERIODS.map(p => imp || ff ? '–' : (g.goals || []).filter(x => x.team === t && x.period === p).length);
  const players = t => (g.lineups?.[t] || []).map(p => `<tr><td class="n">${esc(p.num)}</td><td>${esc(p.name)}${p.goalie ? '<span class="tag g">G</span>' : ''}${p.sub ? '<span class="tag s">SUB</span>' : ''}${p.added ? '<span class="tag">ADDED</span>' : ''}${p.loaner ? `<span class="tag l">LOANER${p.rosterNum ? ', USUALLY #' + esc(p.rosterNum) : ''}</span>` : ''}</td></tr>`).join('') || '<tr><td colspan="2" style="color:#8a96a8">No lineup recorded</td></tr>';
  const team = t => `<div class="gs-team"><div class="gs-band">${t === 'home' ? 'HOME (BLUE)' : 'AWAY (WHITE)'} TEAM: ${esc(side(g, t))}</div><table><thead><tr><th>NUMBER</th><th>NAME</th></tr></thead><tbody>${players(t)}</tbody></table>${(g.scratches?.[t] || []).length ? `<div class="vol"><b>SCRATCHED</b> ${g.scratches[t].map(p => esc(plabel(p))).join(', ')}</div>` : ''}<div class="vol"><b>COACHES</b> ${esc(g[t + 'Coach'] || '—')}</div></div>`;
  const pens = t => { const r = (g.penalties || []).filter(p => p.team === t).sort(evSort); return `<div class="gs-team"><div class="gs-band">${t === 'home' ? 'HOME (BLUE)' : 'AWAY (WHITE)'} TEAM PENALTIES</div><table><thead><tr><th>NUMBER</th><th>NAME</th><th>PENALTY</th><th>PERIOD/TIME</th></tr></thead><tbody>${r.length ? r.map(p => `<tr><td class="n">${esc(p.num)}</td><td>${esc(p.name)}</td><td>${esc(p.infraction)}, ${esc(p.ptype)} (${pim(p)})</td><td class="pt">${esc(PLBL[p.period] || p.period)} · ${esc(p.clock)}${p.enteredAt ? `<br><span style="color:#53627a;font-size:7.5pt">entered ${esc(entTime(p.enteredAt))}</span>` : ''}</td></tr>`).join('') : '<tr><td colspan="4" style="color:#8a96a8">None</td></tr>'}</tbody></table></div>`; };
  const sig = (r, l) => { const x = sg?.[r]; return `<div class="gs-sig"><div class="l">${l}</div>${x && typeof x.img === 'string' && x.img.startsWith('data:image/png') ? `<img src="${x.img}" alt="">` : '<div class="none">Not signed</div>'}<div>${x ? esc(x.name) + ' · ' + esc(new Date(x.at).toLocaleString(undefined, { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' })) : ''}</div></div>`; };
  const status = g.status === 'final' ? 'Final' : g.status === 'live' ? 'In progress, not final' : 'Not started';
  return `<div class="gs">
  <div class="gs-top"><img src="img/logo-shield.png" alt=""><div><div class="t1">BLUE JACKETS HOCKEY LEAGUE</div><div class="t2">GAME SHEET</div></div><div class="code">Game code<b>${esc(fmtCode(g.code))}</b>${esc(status)}</div></div>
  ${imp ? '<div class="gs-note">Final score imported from the paper scoresheet; lineups, penalties and signatures are on the original.</div>' : ''}${ff ? `<div class="gs-note" style="background:#fbe3e7"><b>${esc(forfeitTxt(g))}</b>${g.forfeit ? ` Score as played: Home ${playedGoals(g).filter(x => x.team === 'home').length}, Away ${playedGoals(g).filter(x => x.team === 'away').length}.` : ''}</div>` : ''}
  <div class="gs-info"><div><span>TIME AND DATE:</span>${esc(fmtTime(g.time))} ${esc(fmtDate(g.date))}</div><div><span>RINK:</span>${esc(g.rink || '—')}</div><div><span>REFEREES:</span>${(g.refs || []).map(esc).join(' / ') || '—'}</div><div><span>DIVISION:</span>${esc(g.division)}${isExhib(g) ? ' (exhibition)' : countsNote(g) ? ' (' + esc(countsNote(g).slice(3)) + ')' : ''}</div><div><span>GAME #:</span>${esc(g.gameNo || '—')}</div><div><span>SUBS USED:</span>${subCount(g) ? ['away', 'home'].filter(t => subList(g, t).length).map(t => esc(side(g, t)) + ' ' + subList(g, t).map(p => esc(subLabel(p))).join(', ')).join('; ') : 'None'}</div></div>
  <div class="gs-mid">${team('home')}
    <div class="gs-center"><h4>SCOREKEEPING</h4><table><thead><tr><th></th>${PERIODS.map(p => `<th>${PLBL[p]}</th>`).join('')}<th>T</th></tr></thead><tbody><tr><td><b>HOME</b></td>${per('home').map(n => `<td>${n}</td>`).join('')}<td><b>${s.home}</b></td></tr><tr><td><b>AWAY</b></td>${per('away').map(n => `<td>${n}</td>`).join('')}<td><b>${s.away}</b></td></tr></tbody></table>
      <h4 style="margin-top:10px">FINAL SCORE</h4><div class="gs-final"><div>${s.home}<small>HOME</small></div>–<div>${s.away}<small>AWAY</small></div></div>
      ${pubScore(g).capped ? `<div style="font-size:7.5pt;color:#53627a">Posted as ${pubScore(g).home}–${pubScore(g).away} (${MAX_DIFF}-goal limit)</div>` : ''}
      <div class="gs-line"><span class="v">${esc(g.scorekeeper || '')}</span>SCOREKEEPER NAME</div>
      <div class="gs-line"><span class="v">${pimOf(g, 'home')} / ${pimOf(g, 'away')}</span>PENALTY MINUTES (HOME / AWAY)</div></div>
    ${team('away')}</div>
  <div class="gs-pen">${pens('home')}${pens('away')}</div>
  <div class="gs-sigs">${sig('home', 'HOME TEAM COACH SIGNATURE')}${sig('away', 'AWAY TEAM COACH SIGNATURE')}${sig('ref', 'REFEREE SIGNATURE')}</div>
  <div class="gs-foot"><span>${esc(g.awayName)} at ${esc(g.homeName)} · ${esc(g.division)}</span><span>Printed ${esc(new Date().toLocaleString(undefined, { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' }))} from the Blue Jackets Hockey League Scorekeeper</span></div>
</div>`;
}
async function printSheet(g, sg) {
  const box = $('#printSheet'); box.innerHTML = sheetHTML(g, sg);
  await Promise.all([...box.querySelectorAll('img')].map(i => i.complete ? 0 : new Promise(r => { i.onload = i.onerror = r; })));
  const t = document.title; document.title = `Game sheet ${g.date} ${g.awayName} at ${g.homeName}`;
  const done = () => { document.title = t; window.removeEventListener('afterprint', done); };
  window.addEventListener('afterprint', done); setTimeout(done, 60000);
  window.print();
}
const sheetBtn = () => { const g = G(); if (g) printSheet(g, sigs); };
$('#helpPrint').onclick = () => { document.body.classList.add('helpprint'); const off = () => { document.body.classList.remove('helpprint'); window.removeEventListener('afterprint', off); }; window.addEventListener('afterprint', off); setTimeout(off, 60000); window.print(); };
$('#gSheet').onclick = sheetBtn; $('#gSheet2').onclick = sheetBtn;
$('#gReset').onclick = async () => {
  const g = G(); if (!g) return; const fin = g.status === 'final';
  if (fin ? !isAdmin : !skHolder) return;
  if (!await confirmBox(`Reset ${g.awayName} at ${g.homeName} on ${fmtDate(g.date)}? This erases the lineups, officials, goals, penalties and signatures and puts the game back to not started${fin ? ', removing it from the standings' : ''}. Use this only if the wrong game was started.`, 'Reset game')) return;
  const clear = { refs: [], scorekeeper: '', lineups: {}, scratches: {}, subs: {}, goals: [], penalties: [], period: '1', startedAt: null, final: null, finalAt: null };
  let ok;
  if (isAdmin && games[g.id]) { ok = await enqueue('g' + g.id, async () => { const { id, code, status, ...data } = games[g.id]; ['refs', 'scorekeeper', 'lineups', 'scratches', 'subs', 'coaches', 'startedAt', 'final', 'finalAt', 'subReview', 'penReview', 'forfeit', 'lock'].forEach(k => delete data[k]); Object.assign(data, { period: '1', goals: [], penalties: [] }); chk(await sb.from('games').update({ data, status: 'scheduled', updated_at: new Date().toISOString() }).eq('id', id)); chk(await sb.from('signatures').delete().eq('game_id', id)); games[id] = { ...data, id, code, status: 'scheduled' }; }); }
  else ok = await enqueue('g' + g.id, async () => { chk(await sb.rpc('sk_reset', { p_code: sk.code, p_device: devId })); ['refs', 'scorekeeper', 'lineups', 'scratches', 'subs', 'coaches', 'startedAt', 'final', 'finalAt'].forEach(k => delete sk.game[k]); Object.assign(sk.game, { status: 'scheduled', period: '1', goals: [], penalties: [] }); sk.sigs = {}; });
  if (ok) { sigs = {}; $('#gSign').dataset.for = ''; toast('Game reset. It is back to not started.'); await loadBoard(); lastKey = ''; render(); }
};
$('#gReopen').onclick = async () => {
  const g = G(); if (!g || !isAdmin) return;
  if (!await confirmBox('Reopen this game? It leaves the standings and the coaches and referee will need to sign again.', 'Reopen')) return;
  if (await saveGame({ status: 'live', final: null, subReview: null, penReview: null, ...(g.forfeit ? { goals: g.forfeit.played || [], forfeit: null } : {}) })) { await enqueue('s' + g.id, async () => chk(await sb.from('signatures').delete().eq('game_id', g.id))); sigs = {}; $('#gSign').dataset.for = ''; await loadBoard(); render(); }
};
$('#gDel').onclick = async () => {
  const g = G(); if (!g || !isAdmin) return;
  if (!await confirmBox(`Delete the ${g.awayName} at ${g.homeName} game on ${fmtDate(g.date)}? This cannot be undone.`, 'Delete game')) return;
  if (await enqueue('g' + g.id, async () => chk(await sb.from('games').delete().eq('id', g.id)))) { delete games[g.id]; await loadBoard(); location.hash = 'schedule'; }
};

/* ---------- schedule (admin) ---------- */
function schRows() {
  const d = $('#schDiv').value, tm = $('#schTeam').value, st = $('#schSt').value, fr = $('#schFrom').value, to = $('#schTo').value;
  return Object.values(games).filter(g => (!d || g.division === d || g.homeDiv === d || g.awayDiv === d) && (!tm || g.homeId === tm || g.awayId === tm) && (!st || g.status === st) && (!fr || g.date >= fr) && (!to || g.date <= to)).sort((a, b) => gameDate(a).localeCompare(gameDate(b)));
}
const entTime = (ms, sec) => ms ? new Date(ms).toLocaleTimeString(undefined, sec ? { hour: 'numeric', minute: '2-digit', second: '2-digit' } : { hour: 'numeric', minute: '2-digit' }) : '';
const sinceStart = (g, ms) => { const s = g.startedAt; if (!ms || !s) return ''; const m = Math.round((ms - s) / 60000); return m >= 0 ? `, ${m} min after the game started` : ''; };
const REVIEW_PENS = new Set(['Major', 'Match', 'Misconduct', 'Game misconduct']);
const bigPens = g => (g.penalties || []).filter(p => REVIEW_PENS.has(p.ptype));
const needsSub = g => subCount(g) > 0, needsPen = g => bigPens(g).length > 0;
const pendingReview = g => (needsSub(g) && !g.subReview?.status) || (needsPen(g) && !g.penReview?.status);
function renderSubReview() {
  const all = Object.values(games).filter(g => g.status === 'final' && (needsSub(g) || needsPen(g))).sort((a, b) => gameDate(b).localeCompare(gameDate(a)));
  const pending = all.filter(pendingReview), showAll = $('#subAll').checked, list = showAll ? all : pending;
  $('#subRev').classList.toggle('hide', !loaded.admin || !all.length);
  $('#subRevH').textContent = pending.length ? `Games to review (${pending.length})` : 'Games to review';
  const sch = $('#nav a[href="#schedule"]'); if (sch) sch.textContent = pending.length ? `Schedule (${pending.length})` : 'Schedule';
  const who = r => `<div class="small muted">${esc(r.by || '')} · ${esc(new Date(r.at).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }))}</div>`;
  const subCell = g => { if (!needsSub(g)) return ''; const r = g.subReview; return `<div style="margin-bottom:8px"><b>Subs</b> ${['away', 'home'].filter(t => subList(g, t).length).map(t => `<div class="small"><b>${esc(side(g, t))}:</b> ${subList(g, t).map(p => esc(subLabel(p))).join(', ')}</div>`).join('')}<div class="row" style="margin-top:4px">${r?.status ? `<span class="pill ${r.status === 'approved' ? 'final' : 'sub'}">${r.status === 'approved' ? 'Approved' : 'Not approved · forfeit'}</span>${who(r)}<button class="btn sm" data-rev="" data-k="subReview" data-g="${esc(g.id)}">Undo</button>` : `<button class="btn sm navy" data-rev="approved" data-k="subReview" data-g="${esc(g.id)}">Approved</button><button class="btn sm" data-rev="not" data-k="subReview" data-g="${esc(g.id)}" style="color:var(--redink)">Not approved</button>`}</div></div>`; };
  const penCell = g => { if (!needsPen(g)) return ''; const r = g.penReview; return `<div><b class="hot">Major, match and misconduct penalties</b>${bigPens(g).sort(evSort).map(p => `<div class="small"><b>${esc(side(g, p.team))}:</b> ${esc(plabel(p))}, ${esc(p.infraction)}, ${esc(p.ptype)} (${esc(PLBL[p.period] || p.period)} ${esc(p.clock)})${p.enteredAt ? `<br><span class="muted">Entered at <b>${esc(entTime(p.enteredAt, true))}</b> on ${esc(new Date(p.enteredAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }))}${esc(sinceStart(g, p.enteredAt))}</span>` : ''}</div>`).join('')}<div class="row" style="margin-top:4px">${r?.status ? `<span class="pill final">Reviewed</span>${who(r)}<button class="btn sm" data-rev="" data-k="penReview" data-g="${esc(g.id)}">Undo</button>` : `<button class="btn sm navy" data-rev="reviewed" data-k="penReview" data-g="${esc(g.id)}">Mark reviewed</button>`}</div></div>`; };
  $('#subRevOut').innerHTML = list.length ? `<table class="stack"><thead><tr><th>Date</th><th>Game</th><th>Score</th><th>To review</th><th></th></tr></thead><tbody>${list.map(g => { const s = score(g); return `<tr><td>${esc(fmtDate(g.date))}</td><td><b>${esc(g.awayName)}</b> at <b>${esc(g.homeName)}</b><div class="small muted">${esc(g.division)}</div></td><td>${s.away}–${s.home}</td><td>${subCell(g)}${penCell(g)}</td><td><button class="btn sm" data-sheet="${esc(g.id)}">Game sheet</button></td></tr>`; }).join('')}</tbody></table>` : '<p class="muted" style="margin:0">Everything has been reviewed.</p>';
}
$('#subAll').onchange = renderSubReview;
$('#subRevOut').addEventListener('click', async e => {
  const sh = e.target.closest('[data-sheet]'); if (sh) { const g = games[sh.dataset.sheet]; let sg = {}; try { sg = chk(await sb.from('signatures').select('data').eq('game_id', g.id).maybeSingle())?.data || {}; } catch {} printSheet(g, sg); return; }
  const b = e.target.closest('[data-rev]'); if (!b) return; const g = games[b.dataset.g]; if (!g) return;
  const st = b.dataset.rev, key = b.dataset.k;
  let lose = null;
  if (st === 'not' && key === 'subReview') {
    const withSubs = ['away', 'home'].filter(t => subList(g, t).length);
    lose = withSubs.length === 1 ? withSubs[0] : null;
    const ok = await new Promise(res => {
      const pick = withSubs.length > 1 ? `<div><label for="ffT">Which team's subs were not approved?</label><select id="ffT">${withSubs.map(t => opt(t, side(g, t))).join('')}</select></div>` : '';
      modal('Subs not approved', `${pick}<p style="margin:0" id="ffMsg"></p>`, () => { if (withSubs.length > 1) lose = $('#ffT').value; res(true); }, 'Record forfeit', () => res(false));
      const msg = () => { const l = withSubs.length > 1 ? $('#ffT').value : lose, w = l === 'home' ? 'away' : 'home'; $('#ffMsg').textContent = `${side(g, l)} used subs that were not approved. The game becomes a 1–0 forfeit win for ${side(g, w)} and the standings update. The score as played (${side(g, 'away')} ${score(g).away}, ${side(g, 'home')} ${score(g).home}) stays on the game sheet, and Undo puts it back.`; };
      msg(); const sel = $('#ffT'); if (sel) sel.onchange = msg;
    });
    if (!ok) return;
  }
  let by = ''; try { by = (await sb.auth.getUser()).data.user?.email || ''; } catch {}
  const { id, code, status, ...data } = g; if (st) data[key] = { status: st, by, at: Date.now(), ...(lose ? { team: lose } : {}) }; else delete data[key];
  if (key === 'subReview') {
    if (lose) { const win = lose === 'home' ? 'away' : 'home'; data.forfeit = { team: lose, played: playedGoals(g), at: Date.now(), by }; data.goals = [{ id: 'ff' + uid(), team: win, period: 'F', clock: '', secs: 0 }]; data.final = { home: win === 'home' ? 1 : 0, away: win === 'away' ? 1 : 0 }; }
    else if (data.forfeit) { data.goals = data.forfeit.played || []; delete data.forfeit; const s2 = score({ goals: data.goals }); data.final = { home: s2.home, away: s2.away }; }
  }
  if (await enqueue('g' + id, async () => chk(await sb.from('games').update({ data, updated_at: new Date().toISOString() }).eq('id', id)))) { games[id] = { ...data, id, code, status }; renderSubReview(); if (lose || st === '') loadBoard(); if (lose) toast('Forfeit recorded and standings updated.'); }
});
function renderSchedule() {
  renderSubReview();
  fillDivSelect($('#schDiv'), 'All divisions');
  { const ts = $('#schTeam'), tv = ts.value; ts.innerHTML = opt('', 'All teams') + teamsIn($('#schDiv').value).map(x => opt(x.id, $('#schDiv').value ? x.name : x.name + ' (' + x.division + ')')).join(''); if ([...ts.options].some(o => o.value === tv)) ts.value = tv; }
  const rows = schRows();
  $('#schOut').innerHTML = !loaded.admin ? '<div class="empty">Loading…</div>' : rows.length ? `<div class="card scroll"><table class="stack"><thead><tr><th>Date</th><th>Time</th><th>Division</th><th>Game</th><th>Rink</th><th>Code</th><th>Status</th><th></th></tr></thead><tbody>${rows.map(g => `<tr><td>${esc(fmtDate(g.date))}</td><td>${esc(fmtTime(g.time))}</td><td>${esc(g.division)}</td><td><b>${esc(g.awayName)}</b> at <b>${esc(g.homeName)}</b>${g.status !== 'scheduled' ? ` <span class="muted">(${score(g).away}–${score(g).home})</span>` : ''}</td><td>${esc(g.rink)}</td><td><span class="gcode">${esc(fmtCode(g.code))}</span></td><td>${g.status === 'final' ? '<span class="pill final">Final</span>' : g.status === 'live' ? '<span class="pill live">Live</span>' : '<span class="pill">Scheduled</span>'}</td><td><div class="row" style="flex-wrap:nowrap"><a class="btn sm" href="#game-${esc(g.id)}">Open</a>${g.status !== 'scheduled' ? `<button class="btn sm" data-sheet="${esc(g.id)}">Game sheet</button>` : ''}<button class="btn sm" data-cp="${esc(g.id)}">Copy link</button><button class="btn sm" data-ed="${esc(g.id)}">Edit</button></div></td></tr>`).join('')}</tbody></table></div>` : '<div class="empty">No games match. Schedule a game or import a schedule below.</div>';
}
['#schSt', '#schFrom', '#schTo', '#schTeam'].forEach(s => $(s).addEventListener('change', renderSchedule));
$('#schDiv').addEventListener('change', () => { $('#schTeam').value = ''; renderSchedule(); });
$('#schJump').onclick = () => $('#schImport').scrollIntoView({ behavior: 'smooth', block: 'start' });
$('#schOut').addEventListener('click', async e => {
  const sh = e.target.closest('[data-sheet]'); if (sh) { const g = games[sh.dataset.sheet]; let sg = {}; try { sg = chk(await sb.from('signatures').select('data').eq('game_id', g.id).maybeSingle())?.data || {}; } catch (err) { toast('Could not load signatures: ' + errText(err)); } printSheet(g, sg); return; }
  const c = e.target.closest('[data-cp]'); if (c) { const g = games[c.dataset.cp]; copy(`${g.awayName} at ${g.homeName}, ${fmtDate(g.date)} ${fmtTime(g.time)}, ${g.rink}\nGame code: ${fmtCode(g.code)}\nScoresheet: ${gameLink(g.code)}`, 'Game code and link'); return; }
  const d = e.target.closest('[data-ed]'); if (d) gameModal(games[d.dataset.ed]);
});
$('#schNew').onclick = () => gameModal(null);
$('#schCsv').onclick = () => download(`Game codes ${today()}.csv`, toCsv([['Date', 'Time', 'Division', 'Home', 'Away', 'Rink', 'Game number', 'Game code', 'Scoresheet link', 'Status'], ...schRows().map(g => [g.date, g.time, g.division, g.homeName, g.awayName, g.rink, g.gameNo || '', fmtCode(g.code), gameLink(g.code), g.status])]));
function newGameData(h, a, f) { return { division: h.division, homeId: h.id, awayId: a.id, homeName: h.name, awayName: a.name, homeDiv: h.division, awayDiv: a.division, homeCoach: h.coach || '', awayCoach: a.coach || '', date: f.date, time: f.time || '', rink: f.rink || '', gameNo: f.gameNo || '', counts: f.counts === undefined ? true : f.counts, period: '1', goals: [], penalties: [], createdAt: Date.now() }; }
async function insertGames(list) {
  for (let i = 0; i < list.length; i += 200) {
    const batch = new Set(); const taken = c => batch.has(c) || Object.values(games).some(g => g.code === c);
    const chunk = list.slice(i, i + 200).map(x => { const { _status, _code, ...data } = x; const code = _code || freshCode(taken); batch.add(code); return { id: 'g' + uid() + i, code, fixed: !!_code, status: _status || 'scheduled', data }; });
    const strip = r => ({ id: r.id, code: r.code, status: r.status, data: r.data });
    try { chk(await sb.from('games').insert(chunk.map(strip))); chunk.forEach(r => { games[r.id] = rowGame(r); }); }
    catch (e) { if (e?.code !== '23505') throw e; for (const r of chunk) { for (let k = 0; k < 4; k++) { try { chk(await sb.from('games').insert(strip(r))); games[r.id] = rowGame(r); break; } catch (e2) { if (e2?.code !== '23505' || k === 3) throw e2; if (r.fixed) throw new Error(`Game code ${fmtCode(r.code)} (${r.data.awayName} at ${r.data.homeName}, ${r.data.date}) is already used by another game. Games before it were imported; change that code and import the rest.`); r.code = freshCode(c => c === r.code || Object.values(games).some(g => g.code === c)); } } } }
  }
}
// Flip everything that is recorded by side (home/away), so goals, penalties, lineups and a forfeit follow the teams.
const flipSide = t => t === 'home' ? 'away' : t === 'away' ? 'home' : t;
function swapSides(d) {
  d.goals = (d.goals || []).map(x => ({ ...x, team: flipSide(x.team) }));
  d.penalties = (d.penalties || []).map(x => ({ ...x, team: flipSide(x.team) }));
  ['lineups', 'scratches', 'subs', 'coaches'].forEach(k => { if (d[k] && typeof d[k] === 'object') d[k] = { home: d[k].away, away: d[k].home }; });
  if (d.forfeit) d.forfeit = { ...d.forfeit, team: flipSide(d.forfeit.team), played: (d.forfeit.played || []).map(x => ({ ...x, team: flipSide(x.team) })) };
  return d;
}
const impGoals = (home, away) => { const gl = []; [['home', home], ['away', away]].forEach(([t, n]) => { for (let k = 0; k < n; k++) gl.push({ id: 'e' + uid() + t + k, team: t, period: '', clock: '', secs: 0 }); }); return gl; };
function gameModal(g) {
  const imp = g?.status === 'final' && isImported(g);
  const sched = !g || g.status === 'scheduled', fin = g?.status === 'final', teamsOk = sched || fin, divs = allDivs();
  const div = g ? g.division : divs[0] || '';
  const cross = !!g && ((teams[g.homeId]?.division || g.homeDiv) !== (teams[g.awayId]?.division || g.awayDiv));
  const sameAge = d => teamsIn('').filter(t => ageOf(t.division) === ageOf(d));
  const tsel = (id, cur, d) => `<select id="${id}" ${teamsOk ? '' : 'disabled'}>${opt('', 'Choose a team')}${(cross ? sameAge(d) : teamsIn(d)).map(t => opt(t.id, cross ? t.name + ' (' + t.division + ')' : t.name, t.id === cur)).join('')}</select>`;
  modal(g ? 'Edit game' : 'Schedule a game', `<div class="grid"><div><label for="mDiv">Division</label><select id="mDiv" ${teamsOk ? '' : 'disabled'}>${divs.map(d => opt(d, d, d === div)).join('')}</select></div><div style="align-self:end"><label class="row" style="font-weight:500"><input type="checkbox" id="mAll" class="chk" ${teamsOk ? '' : 'disabled'} ${cross ? 'checked' : ''}> Cross-division game <span class="muted small">(same age group)</span></label></div></div>
  <div class="grid"><div><label for="mHome">Home team (blue)</label>${tsel('mHome', g?.homeId, div)}</div><div><label for="mAway">Visiting team (white)</label>${tsel('mAway', g?.awayId, div)}</div></div>
  ${g && !sched ? `<button type="button" class="btn sm" id="mSwap" style="justify-self:start" ${fin ? '' : 'disabled'}>Switch home and visitor</button>` : ''}
  ${g && g.status === 'live' ? '<p class="small muted" style="margin:0">Teams can be changed before a game starts or after it is final, not while it is being scored.</p>' : ''}
  ${imp ? `<div class="grid"><div><label for="mAS" id="mASL">Visitor goals</label><input type="number" id="mAS" min="0" max="99" inputmode="numeric" value="${score(g).away}"></div><div><label for="mHS" id="mHSL">Home goals</label><input type="number" id="mHS" min="0" max="99" inputmode="numeric" value="${score(g).home}"></div></div>
  <p class="small muted" style="margin:0">Imported from the paper scoresheet, so the final score can be changed here. Enter the real score; the 6-goal display limit is applied automatically.</p>` : ''}
  ${fin ? `<div id="mScoreW" class="hide" style="background:var(--bg2,#f3f5f8);border-radius:10px;padding:10px 12px">
    <div style="font-weight:600;margin-bottom:4px">The score</div>
    <label class="row" style="font-weight:500;flex-wrap:nowrap;align-items:flex-start;gap:8px"><input type="radio" name="mKeep" value="team" style="width:18px;height:18px;flex:none;margin:0" checked> Stays with each team <span class="muted small">(use when home and visitor were entered the wrong way round)</span></label>
    <label class="row" style="font-weight:500;flex-wrap:nowrap;align-items:flex-start;gap:8px"><input type="radio" name="mKeep" value="side" style="width:18px;height:18px;flex:none;margin:0"> Stays with home and visitor <span class="muted small">(use when the wrong teams were entered)</span></label>
  </div>
  <p class="small" id="mPrev" style="margin:0"></p>` : ''}
  <div class="grid"><div><label for="mDate">Date</label><input type="date" id="mDate" value="${esc(g?.date || today())}"></div><div><label for="mTime">Start time</label><input type="time" id="mTime" value="${esc(g?.time || '')}"></div></div>
  <div class="grid"><div><label for="mRink">Rink</label><select id="mRink">${opt('', 'Choose a rink')}${[...new Set([...(cfg.rinks || []), ...(g?.rink ? [g.rink] : [])])].map(r => opt(r, r, r === g?.rink)).join('')}</select></div><div><label for="mNo">Game number (optional)</label><input id="mNo" value="${esc(g?.gameNo || '')}"></div></div>
  <div><div style="font-weight:600;margin-bottom:4px">Counts toward standings</div>
    <div class="row" style="gap:18px"><label class="row" style="font-weight:500"><input type="checkbox" id="mCntH" class="chk" ${g && !countsFor(g, 'home') ? '' : 'checked'}> <span id="mCntHL">Home team</span></label>
    <label class="row" style="font-weight:500"><input type="checkbox" id="mCntA" class="chk" ${g && !countsFor(g, 'away') ? '' : 'checked'}> <span id="mCntAL">Visiting team</span></label></div>
    <p class="small muted" style="margin:4px 0 0">Untick a team if this game shouldn't count in its standings. Untick both for an exhibition.</p></div>
  ${g ? `<p class="small muted" style="margin:0">Game code: <b class="gcode" id="mCode">${esc(fmtCode(g.code))}</b>${g.status === 'live' ? '' : ' <button type="button" class="btn sm" id="mNewCode">New code</button>'}</p>` : ''}
  ${g && sched ? '<button type="button" class="btn sm" id="mDel" style="color:var(--redink);justify-self:start">Delete this game</button>' : ''}
  <p id="fErr" class="small" style="color:var(--redink);margin:0"></p>`,
    async () => {
      const err = m => { $('#fErr').textContent = m; return false; };
      const h = teams[$('#mHome').value], a = teams[$('#mAway').value];
      if (teamsOk && (!h || !a)) return err('Choose both teams.'); if (teamsOk && h.id === a.id) return err('A team cannot play itself.'); if (teamsOk && ageOf(h.division) !== ageOf(a.division)) return err('Both teams must be in the same age group.');
      const teamsChanged = g && teamsOk && (h.id !== g.homeId || a.id !== g.awayId);
      let newScore = null;
      if (imp) { const hs = $('#mHS').value.trim(), as = $('#mAS').value.trim(); if (!/^\d{1,2}$/.test(hs) || !/^\d{1,2}$/.test(as)) return err('Enter both scores as whole numbers.'); newScore = { home: +hs, away: +as }; }
      const scoreChanged = newScore && (newScore.home !== score(g).home || newScore.away !== score(g).away);
      if (!$('#mDate').value) return err('Choose the date.'); if (!$('#mRink').value) return err('Choose the rink.');
      const f = { date: $('#mDate').value, time: $('#mTime').value, rink: $('#mRink').value, gameNo: $('#mNo').value.trim(), counts: countsVal($('#mCntH').checked, $('#mCntA').checked) };
      if (!g) { try { await insertGames([newGameData(h, a, f)]); } catch (e) { return err(errText(e)); } toast('Game scheduled.'); }
      else {
        const d = { ...g }; delete d.id; delete d.code; delete d.status; Object.assign(d, f);
        if (imp) { if (scoreChanged || (teamsChanged && keepWithTeam())) d.goals = impGoals(newScore.home, newScore.away); }
        else if (fin && teamsChanged && keepWithTeam()) { swapSides(d); }
        if (teamsOk) Object.assign(d, { division: h.division, homeId: h.id, awayId: a.id, homeName: h.name, awayName: a.name, homeDiv: h.division, awayDiv: a.division, homeCoach: h.coach || '', awayCoach: a.coach || '' });
        try { chk(await sb.from('games').update({ data: d, updated_at: new Date().toISOString() }).eq('id', g.id)); } catch (e) { return err(errText(e)); }
        games[g.id] = { ...d, id: g.id, code: g.code, status: g.status };
        if (!imp && fin && teamsChanged && keepWithTeam()) { // the coaches' signatures follow their teams too
          try { const s = chk(await sb.from('signatures').select('data').eq('game_id', g.id).maybeSingle()); if (s?.data) { const sd = { ...s.data, home: s.data.away, away: s.data.home }; Object.keys(sd).forEach(k => sd[k] === undefined && delete sd[k]); chk(await sb.from('signatures').update({ data: sd }).eq('game_id', g.id)); } } catch (e) { toast('Teams saved, but the coach signatures could not be switched: ' + errText(e)); }
        }
        if (teamsChanged || scoreChanged) toast(fin ? `${scoreChanged && !teamsChanged ? 'Score' : 'Game'} updated. Standings now use the corrected result.` : 'Game saved.');
      }
      loadBoard(); renderSchedule();
    }, g ? 'Save' : 'Schedule game');
  const fillTeams = () => { const all = $('#mAll').checked, d = $('#mDiv').value; ['#mHome', '#mAway'].forEach(s => { const v = $(s).value; $(s).innerHTML = opt('', 'Choose a team') + (all ? sameAge(d) : teamsIn(d)).map(t => opt(t.id, all ? t.name + ' (' + t.division + ')' : t.name)).join(''); $(s).value = v; }); };
  const cntLbl = () => { const h = teams[$('#mHome').value], a = teams[$('#mAway').value]; $('#mCntHL').textContent = h ? h.name + ' (home)' : 'Home team'; $('#mCntAL').textContent = a ? a.name + ' (visitor)' : 'Visiting team'; };
  $('#mDiv').onchange = () => { fillTeams(); cntLbl(); }; $('#mAll').onchange = () => { fillTeams(); cntLbl(); };
  ['#mHome', '#mAway'].forEach(s => $(s).addEventListener('change', cntLbl)); setTimeout(cntLbl);
  function keepWithTeam() { if (imp) return true; const h = $('#mHome').value, a = $('#mAway').value; const r = document.querySelector('input[name="mKeep"]:checked'); return h === g.awayId && a === g.homeId ? (r ? r.value === 'team' : true) : false; }
  function prevTxt() {
    const h = teams[$('#mHome').value], a = teams[$('#mAway').value]; if (!h || !a) return '';
    const s = score(g), flip = keepWithTeam(); let hs = flip ? s.away : s.home, as = flip ? s.home : s.away;
    if (imp) { hs = $('#mHS').value || 0; as = $('#mAS').value || 0; }
    return `${a.name} ${as}, ${h.name} ${hs} (${h.name} at home)`;
  }
  const showPrev = () => {
    if (!fin) return; const swap = $('#mHome').value === g.awayId && $('#mAway').value === g.homeId, changed = $('#mHome').value !== g.homeId || $('#mAway').value !== g.awayId;
    $('#mScoreW').classList.toggle('hide', !swap || imp);
    if (imp) { const hn = teams[$('#mHome').value]?.name, an = teams[$('#mAway').value]?.name; $('#mHSL').textContent = (hn || 'Home') + ' goals (home)'; $('#mASL').textContent = (an || 'Visitor') + ' goals (visitor)';
      const sc = $('#mHS').value !== String(score(g).home) || $('#mAS').value !== String(score(g).away);
      $('#mPrev').innerHTML = (changed || sc) && prevTxt() ? `After saving: <b>${esc(prevTxt())}</b>` : ''; return; }
    $('#mPrev').innerHTML = changed && prevTxt() ? `After saving: <b>${esc(prevTxt())}</b>` + (swap ? '' : '<br><span class="muted">The goals and penalties stay with the home and visitor sides.</span>') : '';
  };
  if (fin) { ['#mHome', '#mAway'].forEach(s => $(s).addEventListener('change', showPrev)); if (imp) ['#mHS', '#mAS'].forEach(s => $(s).addEventListener('input', showPrev)); document.querySelectorAll('input[name="mKeep"]').forEach(r => r.onchange = showPrev);
    if (!teams[g.homeId] || !teams[g.awayId]) { $('#mAll').checked = true; fillTeams(); } showPrev(); }
  const nc = $('#mNewCode'); if (nc) nc.onclick = async () => {
    closeModal(false);
    if (!await confirmBox(`Make a new code for ${g.awayName} at ${g.homeName}, ${fmtDate(g.date)}? The old code and scoresheet link stop working right away, so update the calendar event.`, 'Make new code')) return;
    const c = freshCode(x => Object.values(games).some(y => y.code === x));
    const ok = await enqueue('g' + g.id, async () => {
      chk(await sb.from('games').update({ code: c, updated_at: new Date().toISOString() }).eq('id', g.id).eq('status', g.status));
      const now = chk(await sb.from('games').select('code').eq('id', g.id).maybeSingle());
      if (now?.code !== c) throw new Error('This game has just started, so its code was not changed.');
      games[g.id] = { ...games[g.id], code: c };
    });
    if (ok) { renderSchedule(); toast(`New code: ${fmtCode(c)}`); }
  };
  const sw = $('#mSwap'); if (sw && fin) sw.onclick = () => { const hv = $('#mHome').value; if ([...$('#mHome').options].every(o => o.value !== $('#mAway').value) || [...$('#mAway').options].every(o => o.value !== hv)) { $('#mAll').checked = true; fillTeams(); } $('#mHome').value = $('#mAway').value; $('#mAway').value = hv; { const c = $('#mCntH').checked; $('#mCntH').checked = $('#mCntA').checked; $('#mCntA').checked = c; } cntLbl(); if (imp) { const t = $('#mHS').value; $('#mHS').value = $('#mAS').value; $('#mAS').value = t; } showPrev(); };
  const del = $('#mDel'); if (del) del.onclick = async () => { closeModal(false); if (!await confirmBox(`Delete the ${g.awayName} at ${g.homeName} game on ${fmtDate(g.date)}?`, 'Delete game')) return; if (await enqueue('g' + g.id, async () => chk(await sb.from('games').delete().eq('id', g.id)))) { delete games[g.id]; loadBoard(); renderSchedule(); } };
}

/* schedule import */
const SCH_TPL = 'Date,Time,Rink,Home,Away,Game number,Division,Home score,Away score\r\n2026-12-12,9:00 AM,North 1,N10A,D10B,,10U Fantilli,3,2\r\n2027-01-09,9:00 AM,North 1,N10A,D10B,10UN1,10U Fantilli,,\r\n2027-01-09,10:30 AM,Dublin 1,D12A,E12B,12UD1,12U Fantilli\r\n';
$('#siTpl').onclick = () => download('Schedule import template.csv', SCH_TPL);
$('#siFile').onchange = async () => { const f = $('#siFile').files[0]; if (!f) return; $('#siText').value = await f.text(); schPreview(); };
$('#siPrev').onclick = schPreview;
let schPending = [];
function parseDate(s) { s = String(s || '').trim(); let m; if ((m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/))) return `${m[1]}-${pad2(m[2])}-${pad2(m[3])}`; if ((m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/))) { const y = m[3].length === 2 ? '20' + m[3] : m[3]; return `${y}-${pad2(m[1])}-${pad2(m[2])}`; } return ''; }
function parseTime(s) { s = String(s || '').trim().toLowerCase(); if (!s) return ''; const m = s.match(/^(\d{1,2})(?::(\d{2}))?\s*(am|pm|a|p)?$/); if (!m) return null; let h = +m[1]; const mi = +(m[2] || 0); if (m[3]) { const pm = m[3][0] === 'p'; if (h === 12) h = pm ? 12 : 0; else if (pm) h += 12; } if (h > 23 || mi > 59) return null; return pad2(h) + ':' + pad2(mi); }
function findTeam(name, div, other) { const n = String(name || '').trim().toLowerCase(); let c = Object.values(teams).filter(t => String(t.name).toLowerCase() === n); if (div) c = c.filter(t => t.division === div); if (c.length > 1 && other) { const same = c.filter(t => t.division === other.division); const age = String(other.division || '').split(' ')[0]; c = same.length ? same : c.filter(t => String(t.division).split(' ')[0] === age); } return c.length === 1 ? c[0] : null; }
function schPreview() {
  schPending = []; $('#siGoImp').disabled = true;
  const rows = parseCsv($('#siText').value); if (rows.length < 2) { $('#siImpMsg').textContent = 'Nothing to read yet.'; $('#siOut').innerHTML = ''; return; }
  const h = rows[0].map(x => x.toLowerCase().replace(/[^a-z]/g, '')); const col = (...n) => h.findIndex(x => n.includes(x));
  const ci = { date: col('date'), time: col('time', 'start', 'starttime'), rink: col('rink', 'facility', 'location'), home: col('home', 'hometeam'), away: col('away', 'awayteam', 'visitor', 'visitingteam'), no: col('gamenumber', 'game', 'gameno'), code: col('gamecode', 'scorekeepingcode', 'code'), counts: col('countstowardstandings', 'counts', 'standings'), div: col('division', 'div'), hs: col('homescore', 'homegoals', 'homepts', 'homefinal'), as: col('awayscore', 'awaygoals', 'visitorscore', 'visitorgoals', 'visitingscore', 'awayfinal') };
  if (ci.date < 0 || ci.home < 0 || ci.away < 0) { $('#siImpMsg').textContent = 'The first row needs headings: Date, Time, Rink, Home, Away, Game number.'; $('#siOut').innerHTML = ''; return; }
  const seen = new Set(), seenCodes = new Set();
  const out = rows.slice(1).map((r, i) => {
    const d = ci.div >= 0 ? r[ci.div] : ''; let a0 = findTeam(r[ci.away], d), h0 = findTeam(r[ci.home], d, a0); a0 = a0 || findTeam(r[ci.away], d, h0);
    const date = parseDate(r[ci.date]), time = ci.time >= 0 ? parseTime(r[ci.time]) : '', rink = ci.rink >= 0 ? r[ci.rink] : '';
    const hsv = ci.hs >= 0 ? String(r[ci.hs] ?? '').trim() : '', asv = ci.as >= 0 ? String(r[ci.as] ?? '').trim() : ''; const hasRes = hsv !== '' || asv !== ''; const result = hasRes && /^\d{1,2}$/.test(hsv) && /^\d{1,2}$/.test(asv) ? { home: +hsv, away: +asv } : null;
    const code = ci.code >= 0 ? normCode(r[ci.code]) : ''; const codeBad = code && !/^[A-Z0-9]{6,16}$/.test(code);
    const byCode = code && !codeBad ? Object.values(games).find(g => g.code === code) : null;
    const ex = h0 && a0 && date ? Object.values(games).find(g => g.date === date && g.homeId === h0.id && g.awayId === a0.id) : null;
    // A matching code reschedules that game in place; with a result it marks it final. Otherwise match by date + teams for a result upgrade.
    const upd = result ? ((byCode && byCode.status !== 'final' ? byCode : null) || (ex && ex.status === 'scheduled' ? ex : null)) : null;
    const resch = !result && byCode && byCode.status === 'scheduled' ? byCode : null;
    const dup = !upd && !resch && (ex || (byCode && byCode.status === 'final'));
    const codeUsed = code && !codeBad && seenCodes.has(code); if (code) seenCodes.add(code);
    const probs = []; if (!date) probs.push('date'); if (codeBad) probs.push('game code format'); if (codeUsed) probs.push('game code listed twice in this file'); if (byCode && byCode.status === 'final' && !result) probs.push('game code is on a finished game'); if (hasRes && !result) probs.push('score'); if (dup) probs.push('already in the schedule'); const key = h0 && a0 && date ? date + h0.id + a0.id : ''; if (key && seen.has(key)) probs.push('listed twice in this file'); if (key) seen.add(key); if (time === null) probs.push('time'); if (!resch) { if (!h0) probs.push('home team'); if (!a0) probs.push('visiting team'); if (h0 && a0 && h0.id === a0.id) probs.push('same team twice'); if (h0 && a0 && ageOf(h0.division) !== ageOf(a0.division)) probs.push('teams are in different age groups'); }
    return { row: i + 2, r, h: h0, a: a0, result, upd, resch, code, f: { date, time: time || '', rink, gameNo: ci.no >= 0 ? r[ci.no] : '', counts: !(ci.counts >= 0 && /^(n|no|false|0)$/i.test(String(r[ci.counts] || '').trim())) }, probs, newRink: rink && !(cfg.rinks || []).includes(rink) };
  });
  const good = out.filter(x => !x.probs.length); schPending = good;
  $('#siOut').innerHTML = `<table><thead><tr><th>Row</th><th>Date</th><th>Time</th><th>Game</th><th>Rink</th><th>Game #</th><th>Code</th><th></th></tr></thead><tbody>${out.map(x => `<tr><td>${x.row}</td><td>${esc(x.f.date || x.r[ci.date])}</td><td>${esc(x.f.time)}</td><td>${esc(x.r[ci.away])} at ${esc(x.r[ci.home])}${x.result ? ` <b>${x.result.away}–${x.result.home}</b> <span class="pill final">Final</span>` : ''}${x.upd ? ' <span class="pill">Updates the scheduled game</span>' : ''}${x.resch ? ' <span class="pill">Updates date, time and rink</span>' : ''}</td><td>${esc(x.f.rink)}${x.newRink ? ' <span class="pill">Not in rink list</span>' : ''}</td><td>${esc(x.f.gameNo)}${x.f.counts ? '' : ' <span class="pill">Not in standings</span>'}</td><td class="gcode">${x.code ? esc(fmtCode(x.code)) : '<span class="muted small">New</span>'}</td><td>${x.probs.length ? `<span class="hot">Check ${esc(x.probs.join(', '))}</span>` : 'Ready'}</td></tr>`).join('')}</tbody></table>`;
  $('#siImpMsg').textContent = `${good.length} of ${out.length} games ready.${out.length - good.length ? ' Fix the rows marked in red and preview again, or import the ready ones.' : ''}`;
  $('#siGoImp').disabled = !good.length; $('#siGoImp').textContent = `Import ${good.length} game${good.length === 1 ? '' : 's'}`;
}
$('#siGoImp').onclick = async () => {
  if (!schPending.length) return; $('#siGoImp').disabled = true; $('#siImpMsg').textContent = 'Importing…';
  try {
    const resGoals = res => { const gl = []; ['home', 'away'].forEach(t => { for (let k = 0; k < res[t]; k++) gl.push({ id: 'e' + uid() + t + k, team: t, period: '', clock: '', secs: 0 }); }); return gl; };
    for (const x of schPending.filter(x => x.upd)) { const g = games[x.upd.id]; const { id, code, status, ...data } = g; Object.assign(data, { goals: resGoals(x.result), final: x.result, imported: true, finalAt: Date.now() }, x.f.rink && !data.rink ? { rink: x.f.rink } : {}, x.f.time && !data.time ? { time: x.f.time } : {}); chk(await sb.from('games').update({ data, status: 'final', updated_at: new Date().toISOString() }).eq('id', id)); games[id] = { ...data, id, code, status: 'final' }; }
    for (const x of schPending.filter(x => x.resch)) { const g = games[x.resch.id]; const { id, code, status, ...data } = g; if (x.f.date) data.date = x.f.date; if (x.f.time) data.time = x.f.time; if (x.f.rink) data.rink = x.f.rink; if (x.f.gameNo) data.gameNo = x.f.gameNo; chk(await sb.from('games').update({ data, updated_at: new Date().toISOString() }).eq('id', id)); games[id] = { ...data, id, code, status }; }
    await insertGames(schPending.filter(x => !x.upd && !x.resch).map(x => { const d = newGameData(x.h, x.a, x.f); if (x.result) Object.assign(d, { goals: resGoals(x.result), final: x.result, imported: true, finalAt: Date.now(), _status: 'final' }); if (x.code) d._code = x.code; return d; }));
    const nRes = schPending.filter(x => x.result).length, nResch = schPending.filter(x => x.resch).length; $('#siImpMsg').textContent = `Imported ${schPending.length} games${nRes ? ` (${nRes} final results, now in the standings)` : ''}${nResch ? ` (${nResch} rescheduled)` : ''}. Scheduled games have their codes in the list above.`; schPending = []; $('#siOut').innerHTML = ''; $('#siText').value = ''; $('#siFile').value = ''; loadBoard(); renderSchedule(); }
  catch (e) { $('#siImpMsg').textContent = 'Import stopped: ' + errText(e); await loadAdmin(); renderSchedule(); }
};

/* ---------- penalty report (admin) ---------- */
let pPick = '';
function penRows() {
  const d = $('#pDiv').value, tm = $('#pTeam').value, q = $('#pQ').value.trim().toLowerCase(), fr = $('#pFrom').value, to = $('#pTo').value, live = $('#pLive').checked;
  const out = [];
  Object.values(games).forEach(g => {
    if (g.status === 'scheduled' || (!live && g.status !== 'final')) return; if (fr && g.date < fr || to && g.date > to) return;
    (g.penalties || []).forEach(p => {
      const tid = g[p.team + 'Id'], tdiv = g[p.team + 'Div'] || g.division; if (d && tdiv !== d) return; if (tm && tid !== tm) return;
      const key = tid + '|' + (p.pid === '__bench' ? 'bench' : /^(la-|p-)/.test(p.pid || '') ? p.pid : 'n:' + String(p.name).toLowerCase());
      if (q && !(String(p.name).toLowerCase().includes(q) || String(p.num) === q)) return;
      out.push({ g, p, key, tid, team: side(g, p.team), opp: side(g, p.team === 'home' ? 'away' : 'home'), div: tdiv });
    });
  });
  return out.sort((a, b) => gameDate(b.g).localeCompare(gameDate(a.g)) || evSort(a.p, b.p));
}
function renderPen() {
  const dsel = $('#pDiv'); fillDivSelect(dsel, 'All divisions');
  const ts = $('#pTeam'), tv = ts.value; ts.innerHTML = opt('', 'All teams') + teamsIn(dsel.value).map(t => opt(t.id, dsel.value ? t.name : t.name + ' (' + t.division + ')')).join(''); if ([...ts.options].some(o => o.value === tv)) ts.value = tv;
  const rows = penRows(), sum = {};
  rows.forEach(r => { const s = sum[r.key] || (sum[r.key] = { key: r.key, num: (teams[r.tid]?.roster || []).find(x => x.id === r.p.pid)?.num || r.p.num, name: r.p.name, team: r.team, div: r.div, n: 0, pim: 0, ser: 0, games: new Set(), last: '' }); s.n++; s.pim += pim(r.p); if (SERIOUS.has(r.p.ptype)) s.ser++; s.games.add(r.g.id); if (gameDate(r.g) > s.last) s.last = gameDate(r.g); });
  const list = Object.values(sum).sort((a, b) => b.pim - a.pim || b.n - a.n);
  const det = pPick ? rows.filter(r => r.key === pPick) : rows;
  $('#pKpi').innerHTML = `<div><b>${rows.length}</b><span class="muted small">penalties</span></div><div><b>${rows.reduce((a, r) => a + pim(r.p), 0)}</b><span class="muted small">penalty minutes</span></div><div><b class="${rows.some(r => SERIOUS.has(r.p.ptype)) ? 'hot' : ''}">${rows.filter(r => SERIOUS.has(r.p.ptype)).length}</b><span class="muted small">majors and misconducts</span></div><div><b>${list.filter(s => !s.key.endsWith('|bench')).length}</b><span class="muted small">players penalized</span></div>`;
  $('#pSum').innerHTML = list.length ? `<div class="card scroll"><table class="stack"><thead><tr><th class="n">#</th><th>Player</th><th>Team</th><th class="n">Games</th><th class="n">Penalties</th><th class="n">PIM</th><th class="n">Majors+</th><th>Most recent</th></tr></thead><tbody>${list.map(s => `<tr class="click" data-k="${esc(s.key)}" tabindex="0"${pPick === s.key ? ' style="outline:2px solid var(--red)"' : ''}><td class="n">${esc(s.num)}</td><td><b>${esc(s.name)}</b></td><td>${esc(s.team)}</td><td class="n">${s.games.size}</td><td class="n">${s.n}</td><td class="n"><b>${s.pim}</b></td><td class="n ${s.ser ? 'hot' : ''}">${s.ser || ''}</td><td>${esc(fmtDate(s.last.split(' ')[0]))}</td></tr>`).join('')}</tbody></table></div>` : `<div class="empty">${loaded.admin ? 'No penalties match these filters.' : 'Loading…'}</div>`;
  $('#pDet').innerHTML = (pPick ? `<div class="row" style="margin-bottom:8px"><span>Showing one player.</span><button class="btn sm" id="pClr">Show everyone</button></div>` : '') + (det.length ? `<div class="card scroll"><table class="stack"><thead><tr><th>Date</th><th>Team</th><th>Opponent</th><th>Period</th><th>Time left</th><th>Entered</th><th class="n">#</th><th>Player</th><th>Infraction</th><th>Penalty</th><th class="n">Min</th><th>Referee</th></tr></thead><tbody>${det.map(r => `<tr><td><a href="#game-${esc(r.g.id)}">${esc(fmtDate(r.g.date))}</a></td><td>${esc(r.team)}</td><td>${esc(r.opp)}</td><td>${esc(PLBL[r.p.period] || r.p.period)}</td><td>${esc(r.p.clock)}</td><td>${esc(entTime(r.p.enteredAt, true))}</td><td class="n">${esc(r.p.num)}</td><td>${esc(r.p.name)}</td><td>${esc(r.p.infraction)}</td><td class="${SERIOUS.has(r.p.ptype) ? 'hot' : ''}">${esc(r.p.ptype)}</td><td class="n">${pim(r.p)}</td><td>${esc((r.g.refs || []).join(', '))}</td></tr>`).join('')}</tbody></table></div>` : '');
}
['#pDiv', '#pTeam', '#pFrom', '#pTo', '#pLive'].forEach(s => $(s).addEventListener('change', () => { pPick = ''; renderPen(); }));
let pqT; $('#pQ').addEventListener('input', () => { clearTimeout(pqT); pqT = setTimeout(() => { pPick = ''; renderPen(); }, 200); });
$('#pSum').addEventListener('click', e => { const tr = e.target.closest('tr[data-k]'); if (tr) { pPick = pPick === tr.dataset.k ? '' : tr.dataset.k; renderPen(); $('#pDet').scrollIntoView({ behavior: 'smooth', block: 'start' }); } });
$('#pSum').addEventListener('keydown', e => { if (e.key === 'Enter') { const tr = e.target.closest('tr[data-k]'); tr && tr.click(); } });
$('#pDet').addEventListener('click', e => { if (e.target.id === 'pClr') { pPick = ''; renderPen(); } });
const repName = () => { const t = teams[$('#pTeam').value]; return (t ? t.name : $('#pDiv').value || 'All divisions') + ' ' + today(); };
$('#pCsvD').onclick = () => { const rows = penRows().filter(r => !pPick || r.key === pPick); download(`Penalty detail ${repName()}.csv`, toCsv([['Date', 'Division', 'Team', 'Opponent', 'Game number', 'Rink', 'Period', 'Time remaining', 'Entered at (clock time)', 'Player number', 'Player', 'Infraction', 'Penalty', 'Minutes', 'Referee', 'Game status'], ...rows.map(r => [r.g.date, r.div, r.team, r.opp, r.g.gameNo || '', r.g.rink, PLBL[r.p.period] || r.p.period, r.p.clock, r.p.enteredAt ? new Date(r.p.enteredAt).toLocaleString() : '', r.p.num, r.p.name, r.p.infraction, r.p.ptype, pim(r.p), (r.g.refs || []).join('; '), r.g.status === 'final' ? 'Final' : 'In progress'])])); };
$('#pCsvS').onclick = () => { const sum = {}; penRows().forEach(r => { const s = sum[r.key] || (sum[r.key] = { num: (teams[r.tid]?.roster || []).find(x => x.id === r.p.pid)?.num || r.p.num, name: r.p.name, team: r.team, div: r.div, n: 0, pim: 0, ser: 0, g: new Set(), inf: {} }); s.n++; s.pim += pim(r.p); if (SERIOUS.has(r.p.ptype)) s.ser++; s.g.add(r.g.id); s.inf[r.p.infraction] = (s.inf[r.p.infraction] || 0) + 1; }); download(`Penalty summary ${repName()}.csv`, toCsv([['Division', 'Team', 'Player number', 'Player', 'Games with a penalty', 'Penalties', 'PIM', 'Majors and misconducts', 'Infractions'], ...Object.values(sum).sort((a, b) => b.pim - a.pim).map(s => [s.div, s.team, s.num, s.name, s.g.size, s.n, s.pim, s.ser, Object.entries(s.inf).map(([k, v]) => k + ' x' + v).join('; ')])])); };

/* ---------- division reports (admin) ---------- */
const avg = a => a.length ? a.reduce((x, y) => x + y, 0) / a.length : null;
const f1 = v => v === null || isNaN(v) ? '–' : (Math.round(v * 10) / 10).toFixed(1);
const fpct = v => v === null || isNaN(v) ? '–' : v.toFixed(3).replace(/^0/, '');
const fper = v => v === null || isNaN(v) ? '–' : Math.round(v * 100) + '%';
function reportRows() {
  const fr = $('#rFrom').value, to = $('#rTo').value, ex = $('#rEx').checked;
  const gs = Object.values(games).filter(g => g.status === 'final' && (ex || !isExhib(g)) && (!fr || g.date >= fr) && (!to || g.date <= to));
  const calc = (label, list, teamIds) => {
    const sc = list.map(g => score(g)), dec = sc.filter(s => s.home !== s.away);
    const detail = list.filter(g => !isImported(g));
    const pims = detail.map(g => pimOf(g, 'home') + pimOf(g, 'away')), pens = detail.map(g => (g.penalties || []).length);
    const rec = {}; teamIds.forEach(id => { rec[id] = { gp: 0, pts: 0 }; });
    list.forEach(g => { const s = score(g); [['home', 'away'], ['away', 'home']].forEach(([me, op]) => { const r = rec[g[me + 'Id']]; if (!r) return; r.gp++; r.pts += s[me] > s[op] ? 2 : s[me] === s[op] ? 1 : 0; }); });
    const pcts = Object.values(rec).filter(r => r.gp).map(r => r.pts / (2 * r.gp));
    const m = avg(pcts), sd = pcts.length ? Math.sqrt(avg(pcts.map(p => (p - (m || 0)) ** 2))) : null;
    return { label, gp: list.length, win: avg(dec.map(s => Math.max(s.home, s.away))), lose: avg(dec.map(s => Math.min(s.home, s.away))), goals: avg(sc.map(s => s.home + s.away)), diff: avg(sc.map(s => Math.abs(s.home - s.away))),
      ties: list.length ? sc.filter(s => s.home === s.away).length / list.length : null, oneGoal: list.length ? sc.filter(s => Math.abs(s.home - s.away) === 1).length / list.length : null,
      over: sc.filter(s => Math.abs(s.home - s.away) > MAX_DIFF).length, homeWin: dec.length ? dec.filter(s => s.home > s.away).length / dec.length : null,
      shutouts: sc.filter(s => (s.home === 0) !== (s.away === 0)).length, pct: m, pctHi: pcts.length ? Math.max(...pcts) : null, pctLo: pcts.length ? Math.min(...pcts) : null, pctSd: sd,
      pim: avg(pims), pens: avg(pens), majors: detail.reduce((a, g) => a + (g.penalties || []).filter(p => SERIOUS.has(p.ptype)).length, 0), detailGames: detail.length, subs: list.filter(g => subCount(g)).length };
  };
  const divRows = allDivs().map(d => calc(d, gs.filter(g => g.division === d), teamsIn(d).map(t => t.id))).filter(r => r.gp);
  const ages = [...new Set(divRows.map(r => ageOf(r.label)))].filter(Boolean).sort((a, b) => a - b);
  const rows = [];
  ages.forEach(a => { const ds = divRows.filter(r => ageOf(r.label) === a); rows.push(...ds); const tot = calc(`${a}U total`, gs.filter(g => ageOf(g.division) === a), Object.values(teams).filter(t => ageOf(t.division) === a).map(t => t.id)); tot.age = true; rows.push(tot); });
  rows.push(...divRows.filter(r => !ageOf(r.label)));
  return { rows, all: calc('All divisions', gs, Object.keys(teams)) };
}
const REP_COLS = [['gp', 'Games', v => v], ['win', 'Avg winning score', f1], ['lose', 'Avg losing score', f1], ['goals', 'Avg total goals', f1], ['diff', 'Avg goal differential', f1], ['oneGoal', 'One-goal games', fper], ['ties', 'Ties', fper], ['over', 'Over 6-goal limit', v => v], ['shutouts', 'Shutouts', v => v], ['homeWin', 'Home win %', fper], ['pct', 'Avg point %', fpct], ['pctHi', 'Point % high', fpct], ['pctLo', 'Point % low', fpct], ['pctSd', 'Point % spread', fpct], ['pim', 'PIM per game', f1], ['pens', 'Penalties per game', f1], ['majors', 'Majors and misconducts', v => v], ['subs', 'Games with subs', v => v]];
function renderReports() {
  if (!loaded.admin) { $('#rOut').innerHTML = '<div class="empty">Loading…</div>'; return; }
  const { rows, all } = reportRows();
  $('#rKpi').innerHTML = all.gp ? `<div><b>${all.gp}</b><span class="muted small">final games</span></div><div><b>${f1(all.win)}–${f1(all.lose)}</b><span class="muted small">avg winning–losing score</span></div><div><b>${f1(all.diff)}</b><span class="muted small">avg goal differential</span></div><div><b class="${all.over ? 'hot' : ''}">${all.over}</b><span class="muted small">games over the 6-goal limit</span></div><div><b>${f1(all.pim)}</b><span class="muted small">penalty minutes per game</span></div>` : '';
  if (!rows.length) { $('#rOut').innerHTML = '<div class="empty">No finalized games in this date range.</div>'; renderPart(); return; }
  const maxDiff = Math.max(...rows.filter(r => !r.age).map(r => r.diff || 0));
  $('#rOut').innerHTML = `<div class="card scroll"><table class="rep"><thead><tr><th>Division</th>${REP_COLS.map(([, l]) => `<th class="n">${l}</th>`).join('')}</tr></thead><tbody>${[...rows, all].map((r, i) => `<tr${i === rows.length ? ' class="tot"' : r.age ? ' class="age"' : ''}><td><b>${esc(r.label)}</b></td>${REP_COLS.map(([k, , f]) => `<td class="n${k === 'over' && r.over ? ' hot' : ''}${k === 'diff' && rows.length > 1 && !r.age && r.diff === maxDiff && i < rows.length ? ' hot' : ''}">${esc(f(r[k]))}</td>`).join('')}</tr>`).join('')}</tbody></table></div>
  <p class="small muted">Red marks the division with the widest average margin and any games over the 6-goal limit. Penalty columns cover ${all.detailGames} of ${all.gp} games (those scored in the app).</p>`;
  renderPart();
}
['#rFrom', '#rTo', '#rEx'].forEach(s => $(s).addEventListener('change', renderReports));
/* ---------- participation ---------- */
const pctF = (a, b) => b ? Math.round(100 * a / b) + '%' : '–';
function partGames() {
  const fr = $('#rFrom').value, to = $('#rTo').value, ex = $('#rEx').checked;
  return Object.values(games).filter(g => g.status === 'final' && (ex || !isExhib(g)) && (!fr || g.date >= fr) && (!to || g.date <= to) && ((g.lineups?.home || []).length || (g.lineups?.away || []).length));
}
// One record per team per game: roster size, rostered players who played, subs used, coaches there.
function teamGames(gs) {
  const out = [];
  gs.forEach(g => ['home', 'away'].forEach(s => {
    const lu = g.lineups?.[s] || []; if (!lu.length) return;
    const own = lu.filter(p => !p.sub && !p.added), scr = g.scratches?.[s] || [], co = g.coaches?.[s];
    out.push({ g, s, teamId: g[s + 'Id'], div: teams[g[s + 'Id']]?.division || g[s + 'Div'] || g.division, roster: own.length + scr.length, played: own.length, subs: lu.filter(p => p.sub).length,
      ids: new Set(own.map(p => p.id)), gkIds: new Set(own.filter(p => p.goalie).map(p => p.id)), gk: lu.filter(p => p.goalie).length, subGk: lu.filter(p => p.goalie && p.sub).length, gkNames: lu.filter(p => p.goalie).map(p => p.sub ? 'sub:' + (p.fromId || '') + ':' + (p.rosterId || p.name) : p.id), scrIds: new Set(scr.map(p => p.id)), coIn: co ? co.present.length : null, coAll: co ? co.present.length + co.absent.length : null, coPresent: co ? co.present : null });
  }));
  return out;
}
function partRow(label, list) {
  const n = list.length, sum = k => list.reduce((a, x) => a + (x[k] || 0), 0), wc = list.filter(x => x.coAll);
  return { label, n, roster: n ? sum('roster') / n : 0, played: n ? sum('played') / n : 0, pct: sum('roster') ? sum('played') / sum('roster') : null,
    full: list.filter(x => x.played === x.roster).length, subs: n ? sum('subs') / n : 0, coN: wc.length, coPct: wc.length ? wc.reduce((a, x) => a + x.coIn, 0) / wc.reduce((a, x) => a + x.coAll, 0) : null };
}
function partRows() {
  const tg = teamGames(partGames()), rows = [];
  const divs = [...new Set(tg.map(x => x.div))].sort((a, b) => (+ageOf(a) - +ageOf(b)) || a.localeCompare(b));
  [...new Set(divs.map(ageOf))].forEach(age => {
    rows.push({ ...partRow(age + 'U total', tg.filter(x => ageOf(x.div) === age)), age: true });
    divs.filter(d => ageOf(d) === age).forEach(d => rows.push(partRow(d, tg.filter(x => x.div === d))));
  });
  const gk = [];
  [...new Set(divs.map(ageOf))].forEach(age => {
    gk.push({ ...gkRow(age + 'U total', tg.filter(x => ageOf(x.div) === age)), age: true });
    divs.filter(d => ageOf(d) === age).forEach(d => gk.push(gkRow(d, tg.filter(x => x.div === d))));
  });
  return { rows, all: partRow('All divisions', tg), tg, gk, gkAll: gkRow('All divisions', tg) };
}
function gkRow(label, list) {
  const n = list.length, teamsSeen = {};
  list.forEach(x => { const s = teamsSeen[x.teamId] || (teamsSeen[x.teamId] = new Set()); x.gkNames.forEach(k => s.add(k)); });
  const tc = Object.values(teamsSeen);
  return { label, n, avg: n ? list.reduce((a, x) => a + x.gk, 0) / n : 0, none: list.filter(x => !x.gk).length, one: list.filter(x => x.gk === 1).length, two: list.filter(x => x.gk >= 2).length,
    subGk: list.filter(x => x.subGk).length, diff: tc.length ? tc.reduce((a, s) => a + s.size, 0) / tc.length : 0 };
}
const cntPct = (v, r) => r.n ? `${v} <span class="muted small">(${Math.round(100 * v / r.n)}%)</span>` : '–';
const GK_COLS = [['n', 'Team games recorded', v => v], ['avg', 'Avg goalies marked', f1], ['none', 'No goalie marked', cntPct], ['one', 'One goalie', cntPct], ['two', 'Two or more goalies', cntPct], ['subGk', 'Sub in goal', cntPct], ['diff', 'Different goalies per team', f1]];
const PART_COLS = [['n', 'Team games recorded', v => v], ['roster', 'Avg roster size', f1], ['played', 'Avg rostered players playing', f1], ['pct', '% of roster playing', v => v === null ? '–' : Math.round(v * 100) + '%'], ['full', 'Full-roster games', v => v], ['subs', 'Avg subs per game', f1], ['coPct', '% of coaches at games', v => v === null ? '–' : Math.round(v * 100) + '%']];
function renderPart() {
  if (!loaded.admin) return;
  const { rows, all, gk, gkAll } = partRows();
  const tbl = (rs, tot, cols) => `<div class="card scroll"><table class="rep"><thead><tr><th>Division</th>${cols.map(([, l]) => `<th class="n">${l}</th>`).join('')}</tr></thead><tbody>${[...rs, tot].map((r, i) => `<tr${i === rs.length ? ' class="tot"' : r.age ? ' class="age"' : ''}><td>${esc(r.label)}</td>${cols.map(([k, , f]) => `<td class="n"${k === 'none' && r[k] && !r.age && i !== rs.length ? ' style="color:var(--redink);font-weight:700"' : ''}>${f(r[k], r)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
  $('#rGk').innerHTML = !gkAll.n ? '<div class="empty">No games with lineups in this date range yet.</div>' : tbl(gk, gkAll, GK_COLS) + '<p class="small muted">Red marks divisions where some games had no goalie marked. "Sub in goal" counts games where a league-approved sub was marked as a goalie. "Different goalies per team" is how many players each team has marked in goal, on average.</p>';
  $('#rPart').innerHTML = !all.n ? '<div class="empty">No games with lineups in this date range yet. Participation is recorded once games are scored in the app.</div>'
    : `<div class="card scroll"><table class="rep"><thead><tr><th>Division</th>${PART_COLS.map(([, l]) => `<th class="n">${l}</th>`).join('')}</tr></thead><tbody>${[...rows, all].map((r, i) => `<tr${i === rows.length ? ' class="tot"' : r.age ? ' class="age"' : ''}><td>${esc(r.label)}</td>${PART_COLS.map(([k, , f]) => `<td class="n">${f(r[k])}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
  renderGoalieReport();
  renderPlayers();
}

/* ---------- 6U/8U goalie-reps report (from the game-plan goalie tracker) ---------- */
// One row per team: roster size, how many have played goalie, game days, reps, averages.
function gkPlanRow(t, fr, to) {
  const log = (Array.isArray(t.goalies_log) ? t.goalies_log : []).filter(e => (!fr || e.d >= fr) && (!to || e.d <= to));
  const roster = t.roster || [], rosterIds = new Set(roster.map(p => String(p.id)));
  const played = new Set(log.map(e => String(e.p)).filter(id => rosterIds.has(id)));
  const days = new Set(log.map(e => e.d).filter(Boolean));
  return { team: t.name, div: t.division, roster: roster.length, played: played.size, days: days.size, reps: log.length,
    pct: roster.length ? played.size / roster.length : null, avgPerDay: days.size ? log.length / days.size : null, never: roster.length - played.size };
}
function gkPlanTotal(label, list, age) {
  const sum = k => list.reduce((a, r) => a + (r[k] || 0), 0);
  const roster = sum('roster'), played = sum('played'), days = sum('days'), reps = sum('reps');
  return { team: label, roster, played, days, reps, pct: roster ? played / roster : null, avgPerDay: days ? reps / days : null, never: roster - played, age };
}
const GKP_COLS = [['roster', 'Roster', v => v], ['played', 'Have played goalie', v => v], ['pct', '% of roster', v => v == null ? '–' : Math.round(v * 100) + '%'],
  ['never', 'Never in goal', v => v], ['days', 'Game days logged', v => v], ['reps', 'Total goalie reps', v => v], ['avgPerDay', 'Avg goalies / game day', f1]];
function gkPlanData() {
  const fr = $('#rFrom').value, to = $('#rTo').value;
  const rows = gpGk.map(t => gkPlanRow(t, fr, to)).sort((a, b) => String(a.team).localeCompare(String(b.team), undefined, { numeric: true }));
  const out = [];
  ['6', '8'].forEach(age => {
    const ds = rows.filter(r => ageOf(r.div) === age); if (!ds.length) return;
    out.push(gkPlanTotal(age + 'U total', ds, true)); out.push(...ds);
  });
  return { rows: out, all: gkPlanTotal('All 6U/8U teams', rows) };
}
function renderGoalieReport() {
  if (!$('#rGkPlan')) return;
  if (!gpGk.length) { $('#rGkPlan').innerHTML = '<div class="empty">No 6U/8U teams with a goalie log yet. Coaches log goalies on each team\'s Game Day page.</div>'; return; }
  const { rows, all } = gkPlanData();
  if (!all.reps) { $('#rGkPlan').innerHTML = '<div class="empty">No goalie reps logged in this date range yet.</div>'; return; }
  $('#rGkPlan').innerHTML = `<div class="card scroll"><table class="rep"><thead><tr><th>Team</th>${GKP_COLS.map(([, l]) => `<th class="n">${l}</th>`).join('')}</tr></thead><tbody>${[...rows, all].map((r, i) => `<tr${i === rows.length ? ' class="tot"' : r.age ? ' class="age"' : ''}><td><b>${esc(r.team)}</b></td>${GKP_COLS.map(([k, , f]) => `<td class="n${k === 'never' && r[k] && !r.age && i !== rows.length ? ' hot' : ''}">${esc(f(r[k]))}</td>`).join('')}</tr>`).join('')}</tbody></table></div>
  <p class="small muted">Red flags teams where some players haven't played goalie yet. "Avg goalies / game day" is total reps divided by the number of days goalies were logged.</p>`;
}
function renderPlayers() {
  const ds = $('#rpDiv'), ts = $('#rpTeam'), dv = ds.value; fillDivSelect(ds); if (dv) ds.value = dv; if (!ds.value && ds.options.length) ds.value = ds.options[0].value;
  const tv = ts.value, list = teamsIn(ds.value); ts.innerHTML = opt('', 'Choose a team') + list.map(t => opt(t.id, t.name)).join(''); if (list.some(t => t.id === tv)) ts.value = tv;
  const t = teams[ts.value]; if (!t) { $('#rPl').innerHTML = '<div class="empty">Choose a team to see each player\'s and coach\'s games.</div>'; return; }
  const r = teamDetail(t);
  if (!r.n) { $('#rPl').innerHTML = `<div class="empty">No games with lineups for ${esc(t.name)} in this date range yet.</div>`; return; }
  $('#rPl').innerHTML = `<p class="small muted" style="margin:0 0 8px">${esc(t.name)} · ${r.n} game${r.n === 1 ? '' : 's'} with a recorded lineup · Goalies: ${r.players.filter(p => p.gkG).length} player${r.players.filter(p => p.gkG).length === 1 ? '' : 's'} used in goal${r.gks.none ? ` · <b style="color:var(--redink)">no goalie marked in ${r.gks.none} game${r.gks.none === 1 ? '' : 's'}</b>` : ''}${r.gks.two ? ` · two or more goalies in ${r.gks.two}` : ''}${r.gks.sub ? ` · sub in goal in ${r.gks.sub}` : ''}.</p>
  <div class="two"><div class="card scroll"><h3>Players</h3><table class="rep"><thead><tr><th>Player</th><th class="n">Games played</th><th class="n">Scratched</th><th class="n">% of games</th><th class="n">In goal</th><th class="n">Subbed for other teams</th></tr></thead><tbody>${r.players.map(p => `<tr><td>${esc(plabel(p))}</td><td class="n">${p.gp} of ${r.n}</td><td class="n">${p.scr}</td><td class="n"${p.gp / r.n < 0.5 ? ' style="color:var(--redink);font-weight:700"' : ''}>${pctF(p.gp, r.n)}</td><td class="n">${p.gkG || ''}</td><td class="n">${p.subFor || ''}</td></tr>`).join('')}</tbody></table></div>
  <div class="card scroll"><h3>Coaches</h3>${r.coN ? `<table class="rep"><thead><tr><th>Coach</th><th class="n">Games at</th><th class="n">% of games</th></tr></thead><tbody>${r.coaches.map(c => `<tr><td>${esc(c.name)}</td><td class="n">${c.gp} of ${r.coN}</td><td class="n">${pctF(c.gp, r.coN)}</td></tr>`).join('')}</tbody></table>${r.coN < r.n ? `<p class="small muted">Coach attendance was recorded for ${r.coN} of ${r.n} games.</p>` : ''}` : '<p class="small muted">No coach attendance recorded yet for this team.</p>'}</div></div>
  <p class="small muted">Red marks players in fewer than half of the team's games. "Subbed for other teams" counts games this player was a league-approved sub for another team.</p>`;
}
function teamDetail(t) {
  const all = partGames(), mine = teamGames(all).filter(x => x.teamId === t.id), n = mine.length;
  const subFor = {}; all.forEach(g => ['home', 'away'].forEach(s => (g.lineups?.[s] || []).forEach(p => { if (p.sub && p.fromId === t.id && p.rosterId) subFor[p.rosterId] = (subFor[p.rosterId] || 0) + 1; })));
  const players = [...(t.roster || [])].sort(byNum).map(p => ({ ...p, gp: mine.filter(x => x.ids.has(p.id)).length, gkG: mine.filter(x => x.gkIds.has(p.id)).length, scr: mine.filter(x => x.scrIds.has(p.id)).length, subFor: subFor[p.id] || 0 }));
  const wc = mine.filter(x => x.coPresent), names = [...new Set([...splitCoaches(t.coach), ...wc.flatMap(x => x.coPresent)])];
  const gks = { none: mine.filter(x => !x.gk).length, two: mine.filter(x => x.gk >= 2).length, sub: mine.filter(x => x.subGk).length };
  return { n, players, gks, coN: wc.length, coaches: names.map(name => ({ name, gp: wc.filter(x => x.coPresent.includes(name)).length })) };
}
$('#rpDiv').onchange = () => { $('#rpTeam').value = ''; renderPlayers(); };
$('#rpTeam').onchange = renderPlayers;
$('#rpCsv').onclick = () => { const { rows, all, gk, gkAll } = partRows(); const plain = v => typeof v === 'number' ? v : String(v).replace(/<[^>]+>/g, '');
  download('Participation.csv', toCsv([['Division', ...PART_COLS.map(([, l]) => l)], ...[...rows, all].map(r => [r.label, ...PART_COLS.map(([k, , f]) => f(r[k]))]), [], ['Goalies'], ['Division', ...GK_COLS.map(([, l]) => l)], ...[...gk, gkAll].map(r => [r.label, ...GK_COLS.map(([k]) => k === 'avg' || k === 'diff' ? f1(r[k]) : r[k])])])); };
$('#rGkCsv').onclick = () => { const { rows, all } = gkPlanData(); if (!all.reps) { toast('No goalie reps in this range yet.'); return; }
  download('6U-8U goalie rotation.csv', toCsv([['Team', ...GKP_COLS.map(([, l]) => l)], ...[...rows, all].map(r => [r.team, ...GKP_COLS.map(([k, , f]) => k === 'pct' ? (r.pct == null ? '' : Math.round(r.pct * 100) + '%') : k === 'avgPerDay' ? f1(r[k]) : r[k])])])); };
$('#rpTCsv').onclick = () => { const t = teams[$('#rpTeam').value]; if (!t) { toast('Choose a team first.'); return; } const r = teamDetail(t);
  download(`Participation ${t.name}.csv`, toCsv([['Type', 'Number', 'Name', 'Games', 'Out of', 'Percent', 'Scratched', 'In goal', 'Subbed for other teams'], ...r.players.map(p => ['Player', p.num || '', p.name, p.gp, r.n, pctF(p.gp, r.n), p.scr, p.gkG, p.subFor]), ...r.coaches.map(c => ['Coach', '', c.name, c.gp, r.coN, pctF(c.gp, r.coN), '', '', ''])])); };
// "Clear filters" on every page that has filters. The button is greyed out when nothing is filtered.
function clearFilters(btn, ids, after) {
  const els = ids.map(s => $(s)); const blank = e => e.type === 'checkbox' ? !e.checked : !e.value;
  const sync = () => { btn.disabled = els.every(blank); };
  btn.onclick = () => { els.forEach(e => { if (e.type === 'checkbox') e.checked = false; else e.value = ''; e.dataset.want = ''; }); after(); sync(); };
  els.forEach(e => { e.addEventListener('change', sync); e.addEventListener('input', sync); });
  return sync;
}
const syncSchClr = clearFilters($('#schClr'), ['#schSt', '#schDiv', '#schTeam', '#schFrom', '#schTo'], () => renderSchedule());
const syncPClr = clearFilters($('#pClr'), ['#pDiv', '#pTeam', '#pQ', '#pFrom', '#pTo', '#pLive'], () => { pPick = ''; renderPen(); });
const syncRClr = clearFilters($('#rClr'), ['#rFrom', '#rTo', '#rEx'], () => renderReports());
const syncGClr = () => { $('#gClrF').disabled = !$('#gDivF').value && !$('#gTeamF').value; };
const afterRender = (fn, sync) => function (...a) { const r = fn.apply(this, a); Promise.resolve(r).then(sync, () => {}); sync(); return r; };
renderScores = afterRender(renderScores, syncGClr); renderSchedule = afterRender(renderSchedule, syncSchClr);
renderPen = afterRender(renderPen, syncPClr); renderReports = afterRender(renderReports, syncRClr);

$('#rCsv').onclick = () => { const { rows, all } = reportRows(); download(`Division report ${today()}.csv`, toCsv([['Division', ...REP_COLS.map(([, l]) => l)], ...[...rows, all].map(r => [r.label, ...REP_COLS.map(([k, , f]) => f(r[k]))])])); };

/* ---------- setup (admin) ---------- */
let cfgDirty = false;
function fillCfgForm(force) { if (cfgDirty && !force) return; cfgDirty = false; $('#cSeason').value = cfg.season || ''; $('#cDivs').value = (cfg.divisions || []).join('\n'); $('#cRinks').value = (cfg.rinks || []).join('\n'); }
['#cSeason', '#cDivs', '#cRinks'].forEach(s => $(s).addEventListener('input', () => { cfgDirty = true; }));
const lines = s => [...new Set(s.split('\n').map(x => x.trim()).filter(Boolean))];
const saveCfg = next => enqueue('config', async () => { chk(await sb.from('config').upsert({ id: 1, data: next, updated_at: new Date().toISOString() })); cfg = { ...cfg, ...next }; });
$('#cfgForm').addEventListener('submit', async e => { e.preventDefault(); if (!isAdmin) return; const next = { season: $('#cSeason').value.trim(), divisions: lines($('#cDivs').value), rinks: lines($('#cRinks').value) }; if (await saveCfg(next)) { cfgDirty = false; $('#cMsg').textContent = 'Saved.'; loadBoard(); render(); } });

const TPL = 'Division,Team,Number,Player,Role\r\n10U Fantilli,N10A,7,Alex Kim,Skater\r\n10U Fantilli,N10A,30,Sam Lee,Goalie\r\n10U Fantilli,N10A,,Jordan Smith,Coach\r\n';
$('#uTpl').onclick = () => download('Roster upload template.csv', TPL);
$('#uFile').onchange = async () => { const f = $('#uFile').files[0]; if (!f) return; $('#uText').value = await f.text(); preview(); };
$('#uPrev').onclick = preview;
let pending = [];
function preview() {
  pending = []; $('#uGo').disabled = true;
  const rows = parseCsv($('#uText').value); if (!rows.length) { $('#uMsg').textContent = 'Nothing to read yet.'; $('#uOut').innerHTML = ''; return; }
  const h = rows[0].map(x => x.toLowerCase().replace(/[^a-z]/g, '')); const col = (...n) => h.findIndex(x => n.includes(x));
  const ci = { div: col('division', 'div', 'agegroup'), team: col('team', 'teamname', 'teamcode'), coach: col('coach', 'headcoach', 'coachname'), num: col('number', 'num', 'no', 'jersey', 'jerseynumber'), name: col('player', 'playername', 'name'), first: col('firstname', 'first'), last: col('lastname', 'last'), pos: col('position', 'pos'), role: col('role'), lid: col('leagueappsuserid', 'userid', 'playerid', 'memberid', 'id') };
  if (ci.team < 0 || (ci.name < 0 && ci.first < 0)) { $('#uMsg').textContent = 'The first row needs headings: Division, Team, Number, Player (or First Name, Last Name), and Role or Position.'; $('#uOut').innerHTML = ''; return; }
  const byName = {}; Object.values(teams).forEach(t => { (byName[String(t.name).toLowerCase()] = byName[String(t.name).toLowerCase()] || []).push(t.division); });
  const map = {}, warn = [], noDiv = new Set(); const STAFF = /coach|manager|coordinator|trainer|staff/i;
  rows.slice(1).forEach((r, i) => {
    const tn = r[ci.team] || ''; let div = ci.div >= 0 ? r[ci.div] || '' : ''; if (!tn) { warn.push(`Row ${i + 2}: missing team`); return; }
    if (!div) { const m = byName[tn.toLowerCase()] || []; if (m.length === 1) div = m[0]; else { noDiv.add(tn); return; } }
    const id = slug(div + '-' + tn), t = map[id] || (map[id] = { id, division: div, name: tn, staff: [], roster: [], ids: new Set() });
    const name = ci.name >= 0 && r[ci.name] ? r[ci.name] : [r[ci.first] || '', r[ci.last] || ''].join(' ').trim(); const role = ci.role >= 0 ? r[ci.role] || '' : '';
    if (ci.coach >= 0 && r[ci.coach] && !t.staff.some(x => x.name === r[ci.coach])) t.staff.push({ name: r[ci.coach], role: 'Coach' });
    if (!name) return;
    if (role && STAFF.test(role)) { if (!t.staff.some(x => x.name === name && x.role === role)) t.staff.push({ name, role }); return; }
    const num = ci.num >= 0 ? (r[ci.num] || '').replace(/^#/, '') : ''; const base = ci.lid >= 0 && r[ci.lid] ? 'la-' + slug(r[ci.lid]) : 'p-' + slug(num + '-' + name); let pid = base, k = 2; while (t.ids.has(pid)) pid = base + '-' + k++; t.ids.add(pid);
    if (num && t.roster.some(p => p.num === num)) warn.push(`${tn}: number ${num} is used twice`);
    const pos = ci.pos >= 0 ? r[ci.pos] || '' : /^goalie$/i.test(role) ? 'G' : /goalie/i.test(role) ? 'S/G' : '';
    t.roster.push({ id: pid, num, name, pos });
  });
  if (noDiv.size) warn.unshift(`No division found for ${[...noDiv].join(', ')}. Add a Division column or create these teams first.`);
  pending = Object.values(map).map(({ ids, ...t }) => ({ ...t, coach: t.staff.filter(x => /coach/i.test(x.role) && !/student/i.test(x.role)).map(x => x.name).join(', ') }));
  const known = new Set(allDivs());
  $('#uOut').innerHTML = `<table><thead><tr><th>Division</th><th>Team</th><th>Coaches</th><th class="n">Players</th><th></th></tr></thead><tbody>${pending.map(t => `<tr><td>${esc(t.division)}${known.has(t.division) ? '' : ' <span class="pill">New division</span>'}</td><td><b>${esc(t.name)}</b></td><td>${esc(t.coach)}</td><td class="n">${t.roster.length}</td><td>${teams[t.id] ? 'Replaces roster' : 'New team'}</td></tr>`).join('')}</tbody></table>${warn.length ? `<p class="small" style="color:var(--redink)">${warn.slice(0, 8).map(esc).join('<br>')}${warn.length > 8 ? '<br>…and ' + (warn.length - 8) + ' more' : ''}</p>` : ''}`;
  $('#uMsg').textContent = `${pending.length} teams, ${pending.reduce((a, t) => a + t.roster.length, 0)} players ready.`;
  $('#uGo').disabled = !pending.length; $('#uGo').textContent = `Import ${pending.length} team${pending.length === 1 ? '' : 's'}`;
}
$('#uGo').onclick = async () => {
  if (!isAdmin || !pending.length) return; $('#uGo').disabled = true; $('#uMsg').textContent = 'Importing…';
  const newDivs = [...new Set(pending.map(t => t.division))].filter(d => !(cfg.divisions || []).includes(d));
  if (newDivs.length) await saveCfg({ season: cfg.season || '', divisions: [...(cfg.divisions || []), ...newDivs], rinks: cfg.rinks || [] });
  const ok = await enqueue('teams', async () => { chk(await sb.from('teams').upsert(pending.map(t => ({ id: t.id, data: { ...t, updatedAt: Date.now() }, updated_at: new Date().toISOString() })))); pending.forEach(t => { teams[t.id] = normTeam(t.id, t); }); });
  if (ok) { $('#uMsg').textContent = `Imported ${pending.length} teams.`; pending = []; $('#uOut').innerHTML = ''; $('#uText').value = ''; $('#uFile').value = ''; loadBoard(); renderTeams(); }
  else $('#uMsg').textContent = 'Import failed.';
};
function renderTeams() {
  $('#tOut').innerHTML = !loaded.admin ? '<div class="empty">Loading teams…</div>' : !Object.keys(teams).length ? '<div class="empty">No teams yet. Upload a roster CSV above or add a team.</div>' : allDivs().map(d => { const ts = teamsIn(d); if (!ts.length) return ''; return `<h3 class="sec">${esc(d)} <span class="muted small" style="font-family:Inter">${ts.length} teams</span></h3><div class="tcards">${ts.map(t => `<div class="tcard"><div><b>${esc(t.name)}</b><span class="small muted">${(t.roster || []).length} players${t.coach ? ' · ' + esc(t.coach) : ''}</span></div><button class="btn sm" data-team="${esc(t.id)}">Edit</button></div>`).join('')}</div>`; }).join('');
}
$('#tOut').addEventListener('click', e => { const b = e.target.closest('[data-team]'); if (b) teamModal(teams[b.dataset.team]); });
$('#tNew').onclick = () => teamModal(null);
function teamModal(t) {
  const ros = t ? [...(t.roster || [])].sort(byNum) : [];
  const rowH = p => `<tr data-id="${esc(p.id)}"><td><input class="rn" value="${esc(p.num)}" style="width:64px" inputmode="numeric" aria-label="Number"></td><td><input class="rm" value="${esc(p.name)}" aria-label="Name"></td><td><input class="rp" value="${esc(p.pos)}" style="width:60px" aria-label="Position"></td><td><button type="button" class="btn sm rx" aria-label="Remove player">✕</button></td></tr>`;
  modal(t ? 'Edit ' + t.name : 'Add a team', `<div class="grid"><div><label for="tN">Team name</label><input id="tN" value="${esc(t?.name || '')}"></div><div><label for="tD">Division</label><select id="tD">${allDivs().map(d => opt(d, d, t?.division === d)).join('')}</select></div><div><label for="tC">Coaches</label><input id="tC" value="${esc(t?.coach || '')}"></div></div>${(t?.staff || []).length ? `<p class="small muted" style="margin:0">Staff: ${t.staff.map(x => esc(x.name) + ' (' + esc(x.role) + ')').join(', ')}</p>` : ''}<div class="scroll"><table><thead><tr><th>#</th><th>Player</th><th>Pos</th><th></th></tr></thead><tbody id="tR">${ros.map(rowH).join('')}</tbody></table></div><div class="row"><button type="button" class="btn sm" id="tAdd">Add player</button>${t ? '<button type="button" class="btn sm" id="tDel" style="color:var(--redink)">Delete team</button>' : ''}</div><p id="fErr" class="small" style="color:var(--redink);margin:0"></p>`,
    async () => {
      const name = $('#tN').value.trim(), division = $('#tD').value; if (!name || !division) { $('#fErr').textContent = 'Enter a team name and choose a division (add divisions in League settings first).'; return false; }
      const roster = [...$('#tR').rows].map(r => ({ id: r.dataset.id, num: r.querySelector('.rn').value.trim(), name: r.querySelector('.rm').value.trim(), pos: r.querySelector('.rp').value.trim() })).filter(p => p.name);
      const id = t?.id || slug(division + '-' + name); if (!t && teams[id]) { $('#fErr').textContent = 'That team already exists in this division.'; return false; }
      const data = { id, name, division, coach: $('#tC').value.trim(), staff: t?.staff || [], roster, updatedAt: Date.now() };
      const ok = await enqueue('teams', async () => { chk(await sb.from('teams').upsert({ id, data, updated_at: new Date().toISOString() })); teams[id] = normTeam(id, data); });
      if (!ok) return false; loadBoard(); renderTeams();
    }, 'Save team');
  $('#tR').addEventListener('click', e => { const x = e.target.closest('.rx'); if (x) x.closest('tr').remove(); });
  $('#tAdd').onclick = () => { $('#tR').insertAdjacentHTML('beforeend', rowH({ id: 'p-' + uid(), num: '', name: '', pos: '' })); $('#tR').lastElementChild.querySelector('.rn').focus(); };
  const d = $('#tDel'); if (d) d.onclick = async () => { closeModal(false); if (await confirmBox(`Delete ${t.name} and its roster? Games already played keep their lineups.`, 'Delete team')) { if (await enqueue('teams', async () => chk(await sb.from('teams').delete().eq('id', t.id)))) { delete teams[t.id]; loadBoard(); renderTeams(); } } };
}

/* ---------- boot ---------- */
window.addEventListener('hashchange', route);
(async () => {
  if (!sb) { setConn('This copy of the app is not connected to a database yet. Add the Supabase URL and key to config.js.'); route(); return; }
  route();
  await loadBoard();
  try { const { data } = await sb.auth.getSession(); await checkAdmin(data.session); } catch {}
  let code = ''; try { code = localStorage.getItem('sk-code') || ''; } catch {}
  if (code && !isAdmin) { try { await openCode(code, true); } catch { try { localStorage.removeItem('sk-code'); } catch {} } }
  render();
  sb.auth.onAuthStateChange((ev, s) => { if (ev === 'SIGNED_OUT' && isAdmin) setTimeout(() => { isAdmin = false; loaded.admin = false; render(); }, 0); });
  setInterval(() => { if (document.hidden || view !== 'game') return; const g = G(); if (g && (g.status === 'live' || g.status === 'scheduled')) pollGame(false); else if (!g && ++pubTick % 5 === 0 && (board.games || []).some(x => x.id === arg && x.status === 'live')) loadBoard().then(render); }, 3000);
  setInterval(async () => { if (document.hidden) return; if (['scores', 'standings'].includes(view) || (view === 'game' && !G())) { await loadBoard(); render(); } }, 60000);
})();
})();
