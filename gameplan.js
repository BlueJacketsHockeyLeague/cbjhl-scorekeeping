(() => {
'use strict';
const $ = s => document.querySelector(s);
const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const sb = window.supabase.createClient(window.APP_CONFIG.supabaseUrl, window.APP_CONFIG.supabaseAnonKey);
const ageOf = d => (String(d || '').match(/(\d+)\s*U/i) || [])[1] || '';

let team = null;       // { id, name, division, roster:[], plan:{}, playmakers:{} }
let plan = {};         // editable plan
let saveTimer = null, dirty = false;

// ---- static tri-fold text ----
const COMM = ['Speak eye to eye.', 'Be curious, not judgmental.', 'Be aware of body language and tone.', 'Create a learning environment for all.'];
const SHIFT = ['Players should aim for 60-90 second shifts to avoid fatigue and ensure equal playtime.', 'Change on the fly during play \u2014 no need to wait for a whistle.', 'A good rule of thumb is \u201Cup-down-up\u201D (3 trips), but this can be extended.'];
const GOALIE = age => [
  `${age}U goalies should still be focused on stopping the puck first and foremost!`,
  'With most goalies still rotating, feedback can focus on goalie stance, active hands, and having a bounce back mindset.',
  'Make sure you include the goalie in feedback between periods and in timeouts!',
  'Have a coach assigned to check in with the goalie(s).'];
const ROT = {
  '10': ['At 10U, players should rotate positions every period at the minimum.', 'If you have more than 1 goalie they should rotate every half period.', 'Rotation should stay the same for half ice games!'],
  '12': ['At 12U, players should rotate positions every period at the minimum.', 'If you have more than 1 goalie they should rotate every half period.'],
  '14': ['At 14U, players should rotate positions every game.', 'If you have more than 1 goalie, they should rotate halfway through the game.']
};
// roster grid shape per age
const SHAPE = {
  '10': { periods: ['Period 1', 'Period 2', 'Period 3'], fwd: 6, def: 5, g: 2 },
  '12': { periods: ['Period 1', 'Period 2', 'Period 3'], fwd: 6, def: 5, g: 2 },
  '14': { periods: null, fwd: 4, def: 3, g: 2 }
};
const COACHTIPS = `
  <h3>Coaching Tips for Great Game Day!</h3>
  <p>A great game day comes from the coaches and their focus on fun, development, and positive reinforcement. The following are some tips from USA Hockey's How-To-Coach skills for a great game day.</p>
  <ol>
    <li><b>A clear plan for all coaches</b> helps players stay focused and not get distracted. Work with your coaching team to determine the focus for the players today. <span class="tip-s">Tip: what is something you have been focusing on in practice?</span></li>
    <li><b class="n">Observe and let the kids play.</b> <span class="tip-s">Tip: step back before stepping in!</span>
      <ul><li>Look at the whole action</li><li>Break down to focus on your focus for the game</li><li>Observe from different angles</li><li>Observe several times</li></ul></li>
    <li><b class="n">Decide to step in or step back.</b> <span class="tip-s">Tip: you do not have to coach every shift!</span>
      <ul><li>Compare observations against your picture of a good example</li><li>Identify the matches and mismatches</li><li>Decide whether to reinforce, modify, or take no action</li></ul></li>
    <li><b class="n">Feedback.</b> <span class="tip-s">Tip: feedback does not need to be given every time, but specific, positive reinforcement is crucial at this age!</span>
      <ul><li>Don't say "Don't" \u2014 keep focused on what they can do</li><li>Promote self-awareness: What did you see? What did you do well?</li><li>End with a goal: What is your goal for next shift?</li></ul></li>
  </ol>`;

function rinkSVG() {
  // Drawn in landscape (300x150) then rotated 90deg into a portrait 150x300
  // box so it fills the tall tri-fold panel instead of leaving empty space.
  const content = `
    <rect x="3" y="3" width="294" height="144" rx="40" fill="#fff" stroke="#1b2a42" stroke-width="2"/>
    <line x1="150" y1="3" x2="150" y2="147" stroke="#c8102e" stroke-width="2"/>
    <line x1="105" y1="3" x2="105" y2="147" stroke="#1f4e9b" stroke-width="2"/>
    <line x1="195" y1="3" x2="195" y2="147" stroke="#1f4e9b" stroke-width="2"/>
    <circle cx="150" cy="75" r="22" fill="none" stroke="#1f4e9b" stroke-width="1.5"/>
    <circle cx="150" cy="75" r="2" fill="#c8102e"/>
    ${[[45,45],[45,105],[255,45],[255,105]].map(([x,y])=>`<circle cx="${x}" cy="${y}" r="16" fill="none" stroke="#c8102e" stroke-width="1.5"/><circle cx="${x}" cy="${y}" r="2" fill="#c8102e"/>`).join('')}
    ${[[122,45],[122,105],[178,45],[178,105]].map(([x,y])=>`<circle cx="${x}" cy="${y}" r="2" fill="#c8102e"/>`).join('')}
    <path d="M3 63 a12 12 0 0 1 0 24" fill="#dce8f6" stroke="#c8102e" stroke-width="1"/>
    <path d="M297 63 a12 12 0 0 0 0 24" fill="#dce8f6" stroke="#c8102e" stroke-width="1"/>`;
  return `<svg viewBox="0 0 150 300" class="rink" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto">
    <g transform="translate(150,0) rotate(90)">${content}</g>
  </svg>`;
}

// ---- roster helpers ----
function rosterSorted() {
  return [...(team.roster || [])].sort((a, b) =>
    (parseInt(a.num) || 999) - (parseInt(b.num) || 999) || String(a.name).localeCompare(String(b.name)));
}
const playerLabel = p => (p.num ? '#' + p.num + ' ' : '') + p.name;
const playerById = id => (team.roster || []).find(p => String(p.id) === String(id));
const labelFor = id => { const p = playerById(id); return p ? playerLabel(p) : ''; };
// <option> list for a player dropdown, with `sel` pre-selected.
function playerOptions(sel) {
  return `<option value="">\u2014</option>` + rosterSorted().map(p =>
    `<option value="${esc(p.id)}"${String(p.id) === String(sel) ? ' selected' : ''}>${esc(playerLabel(p))}</option>`).join('');
}

// ---- grid cell helpers ----
const cellVal = (sec, r, c) => (plan.grid && plan.grid[sec] && plan.grid[sec][r + '-' + c]) || '';
function setCell(sec, r, c, v) { plan.grid = plan.grid || {}; plan.grid[sec] = plan.grid[sec] || {}; plan.grid[sec][r + '-' + c] = v; markDirty(); }

function gridTable(title, sec, rows, periods) {
  const cols = periods || ['Lines'];
  const head = periods ? `<tr><th></th>${periods.map(p => `<th>${esc(p)}</th>`).join('')}</tr>` : '';
  let body = '';
  for (let r = 0; r < rows; r++) {
    body += '<tr>' + (periods ? '<td></td>' : '') + cols.map((_, c) =>
      `<td><select class="cell" data-sec="${sec}" data-r="${r}" data-c="${c}">${playerOptions(cellVal(sec, r, c))}</select><span class="cellname">${esc(labelFor(cellVal(sec, r, c)))}</span></td>`).join('') + '</tr>';
  }
  return `<table class="grid"><caption>${esc(title)}</caption>${head}${body}</table>`;
}

// Grey out a player once they're picked. For 10U+ the scope is one period
// (so a player can't be chosen twice in the same period, across Fwd/Def/Goalies).
// For 6U/8U the scope is the whole sheet: a player can be in only one game.
let uniqScope = 'col';   // 'col' = per period column; 'all' = whole sheet
function refreshGridAvailability() {
  const groups = {};
  document.querySelectorAll('#fold select.cell').forEach(s => { const k = uniqScope === 'all' ? 'all' : s.dataset.c; (groups[k] = groups[k] || []).push(s); });
  Object.values(groups).forEach(group => {
    const taken = new Set(group.map(s => s.value).filter(Boolean));
    group.forEach(s => {
      for (const o of s.options) { if (o.value) o.disabled = taken.has(o.value) && o.value !== s.value; }
    });
  });
}

// ---- full-ice tri-fold (10U/12U/14U) ----
function foldFull() {
  const age = ageOf(team.division), sh = SHAPE[age] || SHAPE['12'], per = sh.periods;
  const inp = (key, ph) => `<input class="field" data-plan="${key}" value="${esc(plan[key] || '')}" placeholder="${esc(ph || '')}">`;
  const page1 = `
  <div class="sheet"><div class="tri">
    <div class="panel gray"><div class="panel card-white">
      <p class="off"><span class="who"><b>Official 1</b> Name:</span><span class="wline"></span></p>
      <p class="off"><span class="who"><b>Official 2</b> Name:</span><span class="wline"></span></p>
      <div class="lbl" style="margin-top:12px">Communication Points</div>
      <ul>${COMM.map(x => `<li>${esc(x)}</li>`).join('')}</ul>
      <div class="h-red" style="font-size:18px;margin:14px 0 8px">Goalie tips:</div>
      <ul>${GOALIE(age).map(x => `<li>${esc(x)}</li>`).join('')}</ul>
    </div></div>
    <div class="panel">
      <div class="lbl">Game Day Roster</div>
      ${gridTable('Forwards', 'fwd', sh.fwd, per)}
      ${gridTable('Defense', 'def', sh.def, per)}
      ${gridTable('Goalies', 'g', sh.g, per)}
      <div class="h-navy" style="font-size:14px;margin-top:10px">Player Rotations:</div>
      <ul>${ROT[age].map(x => `<li>${esc(x)}</li>`).join('')}</ul>
      <div class="h-navy" style="font-size:14px">Shift Length:</div>
      <ul>${SHIFT.map(x => `<li>${esc(x)}</li>`).join('')}</ul>
      <p style="font-size:12px"><b>Encourage Early Changes:</b> Use stoppages to rotate players and prevent long ice times. <b>Fair Ice Time:</b> All players deserve ice time \u2014 hold players accountable for sharing time with teammates.</p>
    </div>
    <div class="panel gray">
      <div class="hdrwrap">
        <div><div class="h-red">${esc(age)}U GAME DAY</div>
        <div style="color:var(--navy);font-weight:700;margin-top:2px">Coaches Notes:</div></div>
        <img src="img/logo-shield.png" alt="">
      </div>
      <div style="margin:10px 0 2px"><div class="lbl" style="margin-bottom:2px">Opponent</div>${inp('opponent', '')}</div>
      <div class="row" style="gap:10px;margin:6px 0 4px"><div style="flex:1"><div class="lbl" style="margin-bottom:2px">Date</div>${inp('date', '')}</div><div style="flex:1"><div class="lbl" style="margin-bottom:2px">Rink</div>${inp('rink', '')}</div></div>
      <textarea class="notesbox" data-plan="notes" placeholder="Game-day notes, focus for today, matchups\u2026">${esc(plan.notes || '')}</textarea>
    </div>
  </div></div>`;
  const page2 = `
  <div class="sheet"><div class="tri">
    <div class="panel" style="padding:0"><div class="rinks" style="padding:16px 8px"><div class="rink">${rinkSVG()}</div></div></div>
    <div class="panel" style="padding:0"><div class="rinks" style="padding:16px 8px"><div class="rink">${rinkSVG()}</div></div></div>
    <div class="panel gray"><div class="panel card-white coachtips">${COACHTIPS}</div></div>
  </div></div>`;
  return page1 + page2;
}

// ---- 6U / 8U cross-ice game plan (lines A-D per game, with a fishbowl) ----
const GAMES68 = { '6': 4, '8': 2 };
const ROT68 = [
  'Even lines \u2014 3 lines: game \u2192 fishbowl \u2192 resting. 4 lines: game \u2192 fishbowl \u2192 fishbowl \u2192 resting.',
  'Uneven lines \u2014 number the players 1, 2, 3, \u2026 and start 1-2, 3-4, 5-6, 7-1, etc.',
  'Players wait in the fishbowl until they are next up into the game.'];
const SKILLS8 = ['Offensive positioning: getting open and getting to the net.', 'Defensive positioning: protect the net, cover open players, keep the puck on your stick.'];
const GAMEDAYTIPS68 = [
  'Safety first \u2014 if you see something dangerous, stop play immediately.',
  'Watch behind you: players are in the fishbowl, so stand with your back to the wall.',
  'Talk with the other team\u2019s coaches to set the player split for the game.',
  'Have lines set before getting on the ice, and make sure players know where to go.'];
const GOALIE68 = ['Have players use their normal stick while playing goalie.', 'Focus on stopping the puck \u2014 no need to over-coach.', 'Rotate multiple players per day, no more than 15 minutes in net.'];
const PENALTIES68 = [
  ['Tripping', 'placing a stick, knee, foot, arm, hand or elbow so an opponent loses balance or falls.'],
  ['Slashing', 'swinging a stick at an opponent, whether or not contact is made.'],
  ['Body Check', 'intentional physical contact with shoulder, forearm or torso to gain possession.'],
  ['Boarding', 'pushing, tripping or checking an opponent dangerously into the boards.'],
  ['Interference', 'using the body to impede a player who does not have the puck.'],
  ['High Sticking', 'carrying the stick above an opponent\u2019s shoulders and making contact.']];

function crossIceSVG(age) {
  // League's own cross-ice layout diagram (4 games + fishbowls for 6U, 2 for 8U).
  return `<img class="crossice" src="img/cross-ice-${esc(age)}u.png" alt="${esc(age)}U cross-ice game layout">`;
}
function pickRow(label, sec, r, c) {
  const v = cellVal(sec, r, c);
  return `<div class="pickrow"><span class="pl">${esc(label)}</span><select class="cell" data-sec="${sec}" data-r="${r}" data-c="${c}">${playerOptions(v)}</select><span class="cellname">${esc(labelFor(v))}</span></div>`;
}
const LINE_SLOTS = { '6': 2, '8': 3 };   // 6U lines are pairs; 8U lines are groups of 3
function lineRow(label, gi, li, slots) {
  let cells = '';
  for (let s = 0; s < slots; s++) {
    const r = li * slots + s, v = cellVal('ln', r, gi);
    cells += `<div class="lcell"><select class="cell" data-sec="ln" data-r="${r}" data-c="${gi}">${playerOptions(v)}</select><span class="cellname">${esc(labelFor(v))}</span></div>`;
  }
  return `<div class="lrow"><span class="pl">${esc(label)}</span>${cells}</div>`;
}
function gameBlock(gi, slots) {
  let h = `<div class="gblock"><div class="gname">Game ${gi + 1}</div>`;
  ['A', 'B', 'C', 'D'].forEach((L, li) => { h += lineRow('Line ' + L, gi, li, slots); });
  h += `<div class="glbl">Goalies (15-min shift max)</div>`;
  h += pickRow('Goalie', 'gk', 0, gi) + pickRow('Goalie', 'gk', 1, gi) + pickRow('Goalie', 'gk', 2, gi);
  return h + `</div>`;
}
function foldSmall(age) {
  const n = GAMES68[age] || 2, half = Math.ceil(n / 2), slots = LINE_SLOTS[age] || 2;
  const inp = (key, ph) => `<input class="field" data-plan="${key}" value="${esc(plan[key] || '')}" placeholder="${esc(ph || '')}">`;
  const games = []; for (let i = 0; i < n; i++) games.push(gameBlock(i, slots));
  const tips = age === '8'
    ? `<div class="h-red" style="font-size:18px">Skills to Focus On</div><ul>${SKILLS8.map(x => `<li>${esc(x)}</li>`).join('')}</ul><div class="h-red" style="font-size:18px;margin-top:12px">Rotation Tips</div><ul>${ROT68.map(x => `<li>${esc(x)}</li>`).join('')}</ul>`
    : `<div class="h-red" style="font-size:18px">Rotation Tips</div><ul>${ROT68.map(x => `<li>${esc(x)}</li>`).join('')}</ul>`;
  const page1 = `
  <div class="sheet"><div class="tri">
    <div class="panel gray"><div class="panel card-white">
      ${tips}
      <div class="lbl" style="margin-top:12px">Notes</div>
      <textarea class="notesbox" data-plan="notes" style="min-height:200px" placeholder="Game-day notes\u2026">${esc(plan.notes || '')}</textarea>
    </div></div>
    <div class="panel">
      <div class="hdrwrap"><div><div class="h-red">${esc(age)}U GAME DAY</div><div style="color:var(--navy);font-weight:700;margin-top:2px">Coaches Tri-Fold</div></div><img src="img/logo-shield.png" alt=""></div>
      <div class="row" style="gap:10px;margin:8px 0 12px"><div style="flex:1"><div class="lbl" style="margin-bottom:2px">Date</div>${inp('date')}</div><div style="flex:1"><div class="lbl" style="margin-bottom:2px">Rink</div>${inp('rink')}</div></div>
      ${games.slice(0, half).join('')}
    </div>
    <div class="panel">
      ${games.slice(half).join('')}
      <div class="lbl" style="margin-top:4px">Cross-ice setup</div>
      ${crossIceSVG(age)}
    </div>
  </div></div>`;
  const page2 = `
  <div class="sheet"><div class="tri">
    <div class="panel gray"><div class="panel card-white">
      <div class="h-red" style="font-size:18px">Game Day Tips</div><ul>${GAMEDAYTIPS68.map(x => `<li>${esc(x)}</li>`).join('')}</ul>
      <div class="h-red" style="font-size:18px;margin-top:12px">Goalie Tips</div><ul>${GOALIE68.map(x => `<li>${esc(x)}</li>`).join('')}</ul>
    </div></div>
    <div class="panel gray"><div class="panel card-white coachtips">${COACHTIPS}</div></div>
    <div class="panel gray"><div class="panel card-white">
      <div class="h-red" style="font-size:18px">Common Penalties</div>
      <p style="font-size:12px;margin:4px 0 8px">There are no formal penalties in ${esc(age)}U, but it helps to teach players not to commit them.</p>
      <div class="pentbl">${PENALTIES68.map(([t, d]) => `<p style="font-size:12px;margin:0 0 6px"><b>${esc(t)}:</b> ${esc(d)}</p>`).join('')}</div>
    </div></div>
  </div></div>`;
  return page1 + page2;
}

// ---- playmaker (running log that accumulates across games) ----
let pmRows = [''];   // player ids currently being entered
let pmDate = '';     // date for the batch being entered
const todayISO = () => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };

function pmLog() { return Array.isArray(team.playmakers) ? team.playmakers : []; }
function pmCounts() { const c = {}; pmLog().forEach(e => { c[e.p] = (c[e.p] || 0) + 1; }); return c; }

function renderPlaymaker() {
  if (!pmDate) pmDate = todayISO();
  const log = pmLog(), counts = pmCounts(), roster = rosterSorted();
  const dates = [...new Set(log.map(e => e.d).filter(Boolean))].sort();   // award dates, oldest first
  const fmtMD = d => { const m = String(d).split('-'); return m.length === 3 ? (+m[1]) + '/' + (+m[2]) : d; };
  const cellCount = (pid, d) => log.filter(e => e.p === pid && e.d === d).length;
  const max = Math.max(0, ...roster.map(p => counts[p.id] || 0));
  const leaders = max > 0 ? roster.filter(p => (counts[p.id] || 0) === max).map(p => p.name).join(', ') : '';
  const rows = pmRows.map((sel, i) => `
    <div class="pmrow row" style="gap:8px;margin-bottom:8px">
      <select class="pmsel" data-i="${i}" aria-label="Playmaker player">${playerOptions(sel)}</select>
      ${pmRows.length > 1 ? `<button class="btn ghost sm" data-pmrmrow="${i}" type="button" aria-label="Remove this row">\u2715</button>` : ''}
    </div>`).join('');
  const nameOf = id => { const p = playerById(id); return p ? playerLabel(p) : '(removed player)'; };
  const logSorted = [...log].sort((a, b) => String(b.d).localeCompare(String(a.d)));
  $('#pmBox').innerHTML = `
    <h2>Playmaker Stickers</h2>
    <p class="muted" style="margin:0 0 12px">After the game, the coaches choose who earned the playmaker sticker. Pick the player(s), set the date, and Save. Totals add up across the whole season.</p>
    <div class="pmentry">
      <div class="lbl">Add playmaker(s)</div>
      ${rows}
      <button class="btn ghost sm" id="pmAdd" type="button">+ Add another</button>
      <div class="row" style="gap:12px;margin-top:12px;align-items:flex-end">
        <div><div class="lbl" style="margin-bottom:2px">Date</div><input type="date" id="pmDate" value="${esc(pmDate)}"></div>
        <button class="btn red sm" id="pmSave" type="button">Save playmaker(s)</button>
        <span id="pmMsg" class="muted" style="font-size:13px"></span>
      </div>
    </div>
    ${leaders ? `<p class="lead" style="display:inline-block;margin:14px 0 0">\u2605 Season leader${leaders.includes(',') ? 's' : ''}: <b>${esc(leaders)}</b> (${max})</p>` : ''}
    <div style="overflow-x:auto;margin-top:10px"><table class="matrix"><thead><tr><th>Player</th>${dates.map(d => `<th>${esc(fmtMD(d))}</th>`).join('')}<th class="tot">Total</th></tr></thead><tbody>
    ${roster.map(p => `<tr><td>${esc(playerLabel(p))}</td>${dates.map(d => { const c = cellCount(p.id, d); return `<td>${c ? c : ''}</td>`; }).join('')}<td class="tot">${counts[p.id] || 0}</td></tr>`).join('')}
    </tbody></table></div>
    ${log.length ? `
      <div class="lbl" style="margin-top:16px">Playmaker log</div>
      <table><thead><tr><th style="width:120px">Date</th><th>Player</th><th style="width:90px"></th></tr></thead><tbody>
      ${logSorted.map(e => `<tr><td>${esc(e.d || '')}</td><td>${esc(nameOf(e.p))}</td><td style="text-align:right"><button class="btn ghost sm" data-pmdel="${esc(e.id)}" type="button">Remove</button></td></tr>`).join('')}
      </tbody></table>` : ''}`;
}
async function savePlaymakers() {
  const pids = pmRows.filter(Boolean);
  const date = ($('#pmDate') && $('#pmDate').value) || todayISO();
  if (!pids.length) { $('#pmMsg').textContent = 'Pick at least one player.'; return; }
  try {
    $('#pmMsg').textContent = 'Saving\u2026';
    const { data, error } = await sb.rpc('gp_playmaker_add', { p_code: code, p_entries: pids.map(p => ({ p, d: date })) });
    if (error) throw error;
    team.playmakers = Array.isArray(data) ? data : [];
    pmRows = ['']; renderPlaymaker();
    $('#pmMsg').textContent = 'Saved';
  } catch (e) { $('#pmMsg').textContent = 'Could not save: ' + (e.message || e); }
}
async function removePlaymaker(id) {
  try {
    const { data, error } = await sb.rpc('gp_playmaker_remove', { p_code: code, p_id: id });
    if (error) throw error;
    team.playmakers = Array.isArray(data) ? data : [];
    renderPlaymaker();
  } catch (e) { flash('Could not remove: ' + (e.message || e), true); }
}

// ---- goalie reps (6U/8U): running log of who played goalie, by date ----
let gkRows = [''];
let gkDate = '';
function gkLog() { return Array.isArray(team.goalies) ? team.goalies : []; }
function gkCounts() { const c = {}; gkLog().forEach(e => { c[e.p] = (c[e.p] || 0) + 1; }); return c; }
function renderGoalies() {
  if (!gkDate) gkDate = todayISO();
  const log = gkLog(), counts = gkCounts(), roster = rosterSorted();
  const dates = [...new Set(log.map(e => e.d).filter(Boolean))].sort();
  const fmtMD = d => { const m = String(d).split('-'); return m.length === 3 ? (+m[1]) + '/' + (+m[2]) : d; };
  const cellCount = (pid, d) => log.filter(e => e.p === pid && e.d === d).length;
  const rows = gkRows.map((sel, i) => `
    <div class="pmrow row" style="gap:8px;margin-bottom:8px">
      <select class="gksel" data-i="${i}" aria-label="Goalie player">${playerOptions(sel)}</select>
      ${gkRows.length > 1 ? `<button class="btn ghost sm" data-gkrmrow="${i}" type="button" aria-label="Remove this row">\u2715</button>` : ''}
    </div>`).join('');
  const nameOf = id => { const p = playerById(id); return p ? playerLabel(p) : '(removed player)'; };
  const logSorted = [...log].sort((a, b) => String(b.d).localeCompare(String(a.d)));
  $('#gkBox').innerHTML = `
    <h2>Goalie Reps</h2>
    <p class="muted" style="margin:0 0 12px">After the game, log who played goalie. Pick the player(s), set the date, and Save. Totals add up across the season so you can keep the rotation fair.</p>
    <div class="pmentry">
      <div class="lbl">Add goalie(s)</div>
      ${rows}
      <button class="btn ghost sm" id="gkAdd" type="button">+ Add another</button>
      <div class="row" style="gap:12px;margin-top:12px;align-items:flex-end">
        <div><div class="lbl" style="margin-bottom:2px">Date</div><input type="date" id="gkDate" value="${esc(gkDate)}"></div>
        <button class="btn red sm" id="gkSave" type="button">Save goalie(s)</button>
        <span id="gkMsg" class="muted" style="font-size:13px"></span>
      </div>
    </div>
    <div style="overflow-x:auto;margin-top:14px"><table class="matrix"><thead><tr><th>Player</th>${dates.map(d => `<th>${esc(fmtMD(d))}</th>`).join('')}<th class="tot">Total</th></tr></thead><tbody>
    ${roster.map(p => `<tr><td>${esc(playerLabel(p))}</td>${dates.map(d => { const c = cellCount(p.id, d); return `<td>${c ? c : ''}</td>`; }).join('')}<td class="tot">${counts[p.id] || 0}</td></tr>`).join('')}
    </tbody></table></div>
    ${log.length ? `
      <div class="lbl" style="margin-top:16px">Goalie log</div>
      <table><thead><tr><th style="width:120px">Date</th><th>Player</th><th style="width:90px"></th></tr></thead><tbody>
      ${logSorted.map(e => `<tr><td>${esc(e.d || '')}</td><td>${esc(nameOf(e.p))}</td><td style="text-align:right"><button class="btn ghost sm" data-gkdel="${esc(e.id)}" type="button">Remove</button></td></tr>`).join('')}
      </tbody></table>` : ''}`;
}
async function saveGoalies() {
  const pids = gkRows.filter(Boolean);
  const date = ($('#gkDate') && $('#gkDate').value) || todayISO();
  if (!pids.length) { $('#gkMsg').textContent = 'Pick at least one player.'; return; }
  try {
    $('#gkMsg').textContent = 'Saving\u2026';
    const { data, error } = await sb.rpc('gp_goalie_add', { p_code: code, p_entries: pids.map(p => ({ p, d: date })) });
    if (error) throw error;
    team.goalies = Array.isArray(data) ? data : [];
    gkRows = ['']; renderGoalies();
    $('#gkMsg').textContent = 'Saved';
  } catch (e) { $('#gkMsg').textContent = 'Could not save: ' + (e.message || e); }
}
async function removeGoalie(id) {
  try {
    const { data, error } = await sb.rpc('gp_goalie_remove', { p_code: code, p_id: id });
    if (error) throw error;
    team.goalies = Array.isArray(data) ? data : [];
    renderGoalies();
  } catch (e) { flash('Could not remove: ' + (e.message || e), true); }
}

// ---- save ----
function markDirty() { dirty = true; $('#saveMsg').textContent = 'Unsaved changes'; clearTimeout(saveTimer); saveTimer = setTimeout(save, 2500); }
async function save() {
  if (!dirty) return;
  clearTimeout(saveTimer);
  try {
    const { error } = await sb.rpc('gp_save', { p_code: code, p_plan: plan });
    if (error) throw error;
    dirty = false; $('#saveMsg').textContent = 'Saved';
  } catch (e) { $('#saveMsg').textContent = 'Save failed'; flash('Could not save: ' + (e.message || e), true); }
}
function flash(msg, bad) { const m = $('#saveMsg'); m.textContent = msg; m.style.color = bad ? '#ffb4b4' : '#bcd2f0'; }

// ---- load / render ----
function render() {
  $('#enter').style.display = 'none';
  $('#app').style.display = '';
  $('#barTeam').textContent = `${team.name} \u00B7 ${team.division}`;
  plan = team.plan && typeof team.plan === 'object' ? team.plan : {};
  pmRows = ['']; pmDate = '';
  renderPlaymaker();
  const age = ageOf(team.division);
  const small = (age === '6' || age === '8');
  uniqScope = small ? 'all' : 'col';
  $('#fold').innerHTML = small ? foldSmall(age) : foldFull();
  refreshGridAvailability();
  // Goalie-reps tracker: 6U/8U only
  gkRows = ['']; gkDate = '';
  if (small) { $('#gkBox').style.display = ''; renderGoalies(); }
  else { $('#gkBox').style.display = 'none'; $('#gkBox').innerHTML = ''; }
}
let code = '';   // the private team code this page was opened with; every save uses it
async function openTeam(entered) {
  $('#tcMsg').textContent = 'Loading\u2026';
  try {
    const { data, error } = await sb.rpc('gp_team', { p_code: entered });
    if (error) throw error;
    const age = ageOf(data.division);
    if (!['6', '8', '10', '12', '14'].includes(age)) { $('#tcMsg').textContent = `${data.name} is ${data.division}, which doesn't have a game-day tri-fold.`; return; }
    team = data; code = entered; dirty = false;
    try { localStorage.setItem('gp-code', entered); } catch {}
    render();
  } catch (e) {
    $('#tcMsg').textContent = /not found/i.test(e.message || '') ? "That code was not found. Use your team's private code from the league, not the team name." : ('Could not load: ' + (e.message || e));
  }
}

// ---- events ----
$('#tcForm').addEventListener('submit', e => { e.preventDefault(); const v = $('#tc').value.trim(); if (v) openTeam(v); });
const foldChange = e => {
  const c = e.target.closest('[data-plan]'); if (c) { plan[c.dataset.plan] = c.value; markDirty(); return; }
  const g = e.target.closest('[data-sec]'); if (g) {
    setCell(g.dataset.sec, +g.dataset.r, +g.dataset.c, g.value);
    const span = g.parentElement.querySelector('.cellname'); if (span) span.textContent = labelFor(g.value);
    refreshGridAvailability();
  }
};
$('#fold').addEventListener('input', foldChange);
$('#fold').addEventListener('change', foldChange);
$('#pmBox').addEventListener('change', e => {
  const s = e.target.closest('.pmsel'); if (s) { pmRows[+s.dataset.i] = s.value; return; }
  if (e.target.id === 'pmDate') { pmDate = e.target.value; }
});
$('#pmBox').addEventListener('click', e => {
  if (e.target.id === 'pmAdd') { pmRows.push(''); renderPlaymaker(); return; }
  const rm = e.target.closest('[data-pmrmrow]'); if (rm) { pmRows.splice(+rm.dataset.pmrmrow, 1); if (!pmRows.length) pmRows = ['']; renderPlaymaker(); return; }
  if (e.target.id === 'pmSave') { savePlaymakers(); return; }
  const del = e.target.closest('[data-pmdel]'); if (del) { removePlaymaker(del.dataset.pmdel); }
});
$('#gkBox').addEventListener('change', e => {
  const s = e.target.closest('.gksel'); if (s) { gkRows[+s.dataset.i] = s.value; return; }
  if (e.target.id === 'gkDate') { gkDate = e.target.value; }
});
$('#gkBox').addEventListener('click', e => {
  if (e.target.id === 'gkAdd') { gkRows.push(''); renderGoalies(); return; }
  const rm = e.target.closest('[data-gkrmrow]'); if (rm) { gkRows.splice(+rm.dataset.gkrmrow, 1); if (!gkRows.length) gkRows = ['']; renderGoalies(); return; }
  if (e.target.id === 'gkSave') { saveGoalies(); return; }
  const del = e.target.closest('[data-gkdel]'); if (del) { removeGoalie(del.dataset.gkdel); }
});
$('#btnSave').addEventListener('click', save);
$('#btnPrint').addEventListener('click', async () => { await save(); setTimeout(() => window.print(), 150); });
$('#btnSwitch').addEventListener('click', async () => { await save(); team = null; code = ''; try { localStorage.removeItem('gp-code'); } catch {} $('#app').style.display = 'none'; $('#enter').style.display = ''; $('#tc').value = ''; $('#tcMsg').textContent = ''; });
window.addEventListener('beforeunload', e => { if (dirty) { e.preventDefault(); e.returnValue = ''; } });

// remember last team
try { const last = localStorage.getItem('gp-code'); if (last) { $('#tc').value = last; } } catch {}
})();
