import { DEMO, AS } from './env.js';
import { newConfig, compute, summarize, cleanName, cleanEvent, cleanEvents, cleanConfig, MAX_EVENTS } from './game.js';
import { startComputer as realComputer, startCamera, newRoomSecret, validSecret, validKey, deriveRoomKey } from './net.js';
import { mountAuto, validCal } from './autocam.js';
import { calibrateModal } from './calib.js';
import { h, esc, icon, gameView, setupForm, wireSegs, segVal, statRows, niceSelect } from './ui.js';
import { t, lang, setLang, locale } from './i18n.js';
import * as realCloud from './cloud.js';
import * as demoCloud from './cloud-demo.js';
const cloud = DEMO ? demoCloud : realCloud;
import { startComputer as demoComputer } from './net-demo.js';
const startComputer = DEMO ? demoComputer : realComputer;
import { COUNTRIES, flag, countryName, guessCountry } from './countries.js';

const $app = document.getElementById('app');
// Staging (front-end demo): see demoBar() at the end.
// Fond : pièce sombre unie (l'ancien dégradé animé et les fléchettes volantes ont été retirés).
(() => { const bg = document.createElement('div'); bg.className = 'bg'; document.body.prepend(bg); })();
// Loading screen (in index.html): hidden once the 3D intro has drawn, or right away on any other page.
function hideBoot() {
  const b = document.getElementById('boot');
  if (!b || b.classList.contains('out')) return;
  b.classList.add('out');
  setTimeout(() => b.remove(), 600);
}
setTimeout(hideBoot, 8000); // never stay stuck on it
addEventListener('dd-ready', hideBoot);
const setBg = (mode, keepBoot) => { if (!keepBoot) hideBoot(); document.body.classList.toggle('nobg', mode === false); document.body.classList.toggle('calm', mode === 'calm'); };
// Le secret de la salle est toujours après le # : il n'est jamais envoyé au serveur web.
let params = new URLSearchParams(location.hash.slice(1));
const isLocalDev = ['localhost', '127.0.0.1'].includes(location.hostname);
const baseUrl = location.origin + location.pathname + (isLocalDev ? location.search : '');
const store = {
  get name() { return localStorage.getItem('dd.name') || ''; },
  set name(v) { localStorage.setItem('dd.name', v); },
  get matches() { try { const m = JSON.parse(localStorage.getItem('dd.matches') || '[]'); return Array.isArray(m) ? m : []; } catch { return []; } },
  set matches(v) { localStorage.setItem('dd.matches', JSON.stringify(v)); },
};
const fmt = (x, d = 1) => Number.isFinite(x) ? x.toFixed(d) : '–';

function qrImg(text) {
  const q = qrcode(0, 'M'); q.addData(text); q.make();
  return q.createDataURL(5, 2);
}

// ---------- Historique / stats ----------
function saveMatch(st, online) {
  const all = store.matches;
  if (all.some((m) => m.id === st.cfg.id)) return;
  const m = { id: st.cfg.id, date: Date.now(), mode: st.cfg.mode, start: st.cfg.startScore, online, names: st.cfg.names, legsWon: st.legsWon, winner: st.winner, stats: st.cfg.names.map((_, i) => summarize(st, i)) };
  all.push(m);
  store.matches = all;
  // Signed in: copy to the account. Offline or failing: it stays queued and goes up at the next sync.
  cloud.pushMatch(m).catch(() => {});
}

// A player who leaves a match alone loses it by forfeit: the legs played so far count in the stats.
function saveForfeit(st, loser) {
  if (!st || st.cfg.names.length !== 2) return;
  const all = store.matches;
  if (all.some((m) => m.id === st.cfg.id)) return;
  const m = { id: st.cfg.id, date: Date.now(), mode: st.cfg.mode, start: st.cfg.startScore, online: true, names: st.cfg.names, legsWon: st.legsWon, winner: 1 - loser, forfeit: loser, stats: st.cfg.names.map((_, i) => summarize(st, i)) };
  all.push(m);
  store.matches = all;
  cloud.pushMatch(m).catch(() => {});
}
const gameText = (c) => `${c.mode === 'cricket' ? 'Cricket' : c.startScore} · ${t('first to {n}', { n: c.legsToWin })}${c.mode !== 'cricket' && c.doubleOut ? ' · ' + t('double out') : ''}`;

// ---------- Compte Google (facultatif) ----------
// Merges the account's matches into this device's list; calls back only if something changed.
let syncing = null;
function syncStats(onChange) {
  if (!cloud.account()) return Promise.resolve();
  syncing ||= cloud.sync(store.matches).then((list) => {
    const before = JSON.stringify(store.matches);
    store.matches = list;
    if (JSON.stringify(list) !== before) onChange?.();
  }).catch((e) => { if (e.message === 'signed-out') onChange?.(); }).finally(() => { syncing = null; });
  return syncing;
}
function friendsBox() {
  if (!cloud.account()?.username) return '';
  return `<section><h2 class="m-h2">${t('Friends')}</h2><button class="ghost m-stats" id="friends">${t('View')}</button></section>`;
}

// Match category for the stats: 501, 301 (x01 from another start) or cricket.
const catOf = (m) => (m.mode === 'cricket' ? 'cricket' : String(m.start || 501));
function aggregate(name, cat) {
  const a = { matches: 0, wins: 0, legs: 0, x01: { n: 0, darts: 0, points: 0, f9p: 0, f9d: 0, coA: 0, coH: 0, bestCo: 0, bestLeg: 0, legDarts: [], best: 0, n180: 0, n140: 0, n100: 0, n60: 0 }, cr: { n: 0, darts: 0, marks: 0 } };
  for (const m of store.matches) {
    if (cat && catOf(m) !== cat) continue;
    const i = m.names.indexOf(name); if (i < 0) continue;
    const s = m.stats[i] || {};
    a.matches++; if (m.winner === i) a.wins++; a.legs += m.legsWon[i] || 0;
    if (m.mode === '501') {
      const x = a.x01; x.n++;
      x.darts += s.darts || 0; x.points += s.points || 0; x.f9p += s.f9Points || 0; x.f9d += s.f9Darts || 0;
      x.coA += s.coAttempts || 0; x.coH += s.coHits || 0; x.bestCo = Math.max(x.bestCo, s.bestCheckout || 0);
      if (s.bestLeg) x.bestLeg = x.bestLeg ? Math.min(x.bestLeg, s.bestLeg) : s.bestLeg;
      x.legDarts.push(...(s.wonLegDarts || []));
      x.best = Math.max(x.best, s.best || 0);
      for (const k of ['n180', 'n140', 'n100', 'n60']) x[k] += s[k] || 0;
    } else { a.cr.n++; a.cr.darts += s.darts || 0; a.cr.marks += s.marks || 0; }
  }
  return a;
}

// Stats: the player's profile first, then 501 / 301 / Cricket, then every match (tap one for its details).
// who = a friend's username to see their figures from the matches played together on this account.
let statsCat = '501';
function statsPage(who) {
  setBg(true);
  const mine = store.name;
  const names = [...new Set(store.matches.flatMap((m) => m.names))];
  const me = who && who !== mine ? who : mine;
  const friendView = me !== mine;
  $app.innerHTML = '';
  const el = h(`<div class="page wide stats">
    <header class="topbar"><button class="ghost" id="back">${icon.back}${t('Home')}</button><h2>${t('Stats')}</h2><span></span></header>
    <div id="body"></div>
  </div>`);
  el.querySelector('#back').onclick = home;
  const body = el.querySelector('#body');
  const acc = cloud.account();
  const all = aggregate(me);
  const cats = [['501', '501'], ['301', '301'], ['cricket', 'Cricket']];
  const a = aggregate(me, statsCat), x = a.x01;
  const tile = (label, value, note = '') => `<div class="tile"><span class="lbl">${label}</span><b>${value}</b>${note ? `<small>${note}</small>` : ''}</div>`;
  const pct = (w, n) => (n ? Math.round(w / n * 100) : 0);
  const tiles = statsCat === 'cricket' ? `
      ${tile(t('Matches'), a.matches, t('{w} won · {p}%', { w: a.wins, p: pct(a.wins, a.matches) }))}
      ${tile(t('Marks per round'), a.cr.darts ? fmt(a.cr.marks / a.cr.darts * 3, 2) : '–')}
      ${tile(t('Darts thrown'), a.cr.darts || '–')}` : `
      ${tile(t('Matches'), a.matches, t('{w} won · {p}%', { w: a.wins, p: pct(a.wins, a.matches) }))}
      ${tile(t('Average'), x.darts ? fmt(x.points / x.darts * 3, 2) : '–')}
      ${tile(t('First 9 average'), x.f9d ? fmt(x.f9p / x.f9d * 3, 2) : '–')}
      ${tile('Checkout %', x.coA ? fmt(x.coH / x.coA * 100, 1) + '%' : '–', t('{h} of {a}', { h: x.coH, a: x.coA }))}
      ${tile(t('Best checkout'), x.bestCo || '–')}
      ${tile(t('Best leg'), x.bestLeg ? t('{n} darts', { n: x.bestLeg }) : '–', x.legDarts.length ? t('avg {x} darts', { x: fmt(x.legDarts.reduce((p, q) => p + q, 0) / x.legDarts.length, 1) }) : '')}
      ${tile(t('Highest score'), x.best || '–')}
      ${tile('180', x.n180, `140+ ${x.n140} · 100+ ${x.n100} · 60+ ${x.n60}`)}
      ${tile(t('Legs won'), a.legs)}`;
  const list = store.matches.map((m, k) => ({ m, k })).filter(({ m }) => m.names.includes(me) && catOf(m) === statsCat).reverse();
  const hist = list.map(({ m, k }) => {
    const i = m.names.indexOf(me), others = m.names.map((_, j) => j).filter((j) => j !== i), s = m.stats[i] || {};
    const won = m.winner === i;
    return `<tr class="hm ${won ? 'w' : 'l'}" data-k="${k}"><td class="d">${new Date(m.date).toLocaleDateString(locale(), { day: '2-digit', month: 'short' })}</td><td>${m.online ? `<span class="tag">${t('online')}</span>` : `<span class="tag">${t('local')}</span>`}${Number.isInteger(m.forfeit) ? `<span class="tag ff">${t('forfeit')}</span>` : ''}</td><td>${others.length ? `${t('vs')} ${others.map((o) => esc(m.names[o])).join(', ')}` : t('Solo')}</td><td class="res">${won ? t('W') : t('L')} ${[m.legsWon[i], ...others.map((o) => m.legsWon[o])].join('–')}</td><td class="n">${m.mode === 'cricket' ? fmt(s.mpr, 2) + ' MPR' : fmt(s.avg, 1) + ' ' + t('avg')}</td><td class="chev">›</td></tr>`;
  }).join('');
  const friendNames = names.filter((n) => n !== mine);
  body.innerHTML = `
    <section class="st-prof">
      <div class="st-id">
        <span class="st-av">${esc(me.slice(0, 2).toUpperCase())}</span>
        <div><b>${!friendView && acc?.country ? `<span class="flag">${flag(acc.country)}</span>` : ''}${esc(me)}</b>
        <small>${t('{n} matches', { n: all.matches })} · ${t('{w} won · {p}%', { w: all.wins, p: pct(all.wins, all.matches) })}</small></div>
      </div>
      <div class="st-acts">
        ${friendView ? `<button class="ghost" id="mine">${t('My statistics')}</button>` : ''}
        <div class="st-pick"><span>${t('Friend statistics')}</span><select id="pick"><option value="">${t('Choose a friend')}</option>${friendNames.map((n) => `<option ${n === me ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select></div>
      </div>
    </section>
    ${friendView ? `<p class="note">${t('From the matches you played together.')}</p>` : ''}
    <div class="seg st-cat">${cats.map(([v, l]) => `<button data-c="${v}" class="${v === statsCat ? 'on' : ''}">${l}</button>`).join('')}</div>
    <div class="tiles kpi">${tiles}</div>
    <h3 class="sec">${t('Matches')}</h3>
    ${hist ? `<table class="hist">${hist}</table>` : `<div class="empty">${t('No matches yet.')}</div>`}
    ${friendView ? '' : `<p class="note">${acc ? t('Synced with your Google account.') : t('Saved on this device only.')}</p>
    <button class="ghost danger" id="clear">${t('Clear history')}</button>`}`;
  body.querySelectorAll('[data-c]').forEach((b) => b.onclick = () => { statsCat = b.dataset.c; statsPage(me); });
  niceSelect(body.querySelector('#pick'), { search: friendNames.length > 8, placeholder: t('Choose a friend') });
  body.querySelector('#pick').onchange = (e) => { if (e.target.value) statsPage(e.target.value); };
  body.querySelector('#mine')?.addEventListener('click', () => statsPage());
  // Tap a match: its full stat sheet opens below it.
  body.querySelector('.hist')?.addEventListener('click', (e) => {
    const r = e.target.closest('tr.hm'); if (!r) return;
    const open = r.nextElementSibling?.classList.contains('hd');
    body.querySelectorAll('tr.hd').forEach((d) => d.remove());
    body.querySelectorAll('tr.hm.open').forEach((d) => d.classList.remove('open'));
    if (open) return;
    const m = store.matches[+r.dataset.k];
    const detail = m.names.length === 2
      ? `<table class="cmp"><tr class="hd-names"><td>${esc(m.names[0])}</td><th></th><td>${esc(m.names[1])}</td></tr>${statRows({ mode: m.mode }, m.stats[0] || {}, m.stats[1] || {})}</table>`
      : `<table class="cmp three">${m.names.map((n, i) => `<tr><th>${esc(n)}</th><td>${m.legsWon[i]}</td><td>${m.mode === 'cricket' ? fmt(m.stats[i]?.mpr, 2) + ' MPR' : fmt(m.stats[i]?.avg, 1) + ' ' + t('avg')}</td></tr>`).join('')}</table>`;
    r.classList.add('open');
    r.insertAdjacentHTML('afterend', `<tr class="hd"><td colspan="6"><div class="hd-in"><div class="hd-meta">${new Date(m.date).toLocaleString(locale(), { dateStyle: 'medium', timeStyle: 'short' })} · ${m.mode === 'cricket' ? 'Cricket' : m.start || 501} · ${m.online ? t('online') : t('local')}</div>${detail}</div></td></tr>`);
  });
  body.querySelector('#clear')?.addEventListener('click', async () => {
    const signed = !!cloud.account();
    if (!confirm(signed ? t('Delete all stats, on every device signed in to this account?') : t('Delete all stats on this device?'))) return;
    if (signed) { try { await cloud.deleteAll(); } catch { alert(t('Could not reach the server. Nothing was deleted.')); return; } }
    store.matches = []; statsPage();
  });
  $app.append(el);
  syncStats(() => { if (el.isConnected) statsPage(who); });
}

// Point d'entrée pour un futur comptage automatique : window.dartInput(20, 3) = triple 20.
let currentDartSink = null;
window.dartInput = (s, m = 1) => currentDartSink?.({ t: 'd', s, m });

function readSetup(el, names) {
  const mode = segVal(el, 'mode');
  const f = segVal(el, 'first');
  return newConfig({ mode: mode === 'cricket' ? 'cricket' : '501', startScore: mode === '301' ? 301 : 501, legsToWin: +segVal(el, 'legs'), doubleOut: segVal(el, 'dout') === '1', names, firstPlayer: f === 'r' ? Math.floor(Math.random() * names.length) : Math.min(+f, names.length - 1) });
}

// ---------- Partie locale ----------
// Local match: player 1 is me; the others are either DartDuel players (picked from my friends or by username)
// or guests with any name.
function localGame() {
  const acct = cloud.account()?.username ? cloud.account() : null;
  setBg(true);
  $app.innerHTML = '';
  const el = h(`<div class="page">
    <header class="topbar"><button class="ghost" id="back">${icon.back}${t('Home')}</button><h2>${t('Local')}</h2><span></span></header>
    <div class="card">
      <div class="setup"><label class="lbl">${t('Players')}</label><div class="seg" data-name="np"><button type="button" data-v="1">1</button><button type="button" data-v="2" class="on">2</button><button type="button" data-v="3">3</button></div></div>
      <div class="lp">
        ${acct ? `<div class="field"><span class="lbl">${t('Player 1')}</span><div class="pp-me">${acct.country ? `<span class="flag">${flag(acct.country)}</span>` : ''}${esc(store.name)}</div><input id="n1" type="hidden" value="${esc(store.name)}"></div>`
          : `<label class="field"><span class="lbl">${t('Player 1')}</span><input id="n1" value="${esc(store.name)}" placeholder="${t('Player 1')}" maxlength="20"></label>`}
        ${[2, 3].map((i) => `<div class="field pp" id="f${i}" ${i === 3 ? 'hidden' : ''}><span class="lbl">${t('Player {n}', { n: i })}</span>
          ${acct ? `<div class="seg pp-kind" data-name="k${i}"><button type="button" data-v="user" class="on">${t('App player')}</button><button type="button" data-v="guest">${t('Guest')}</button></div>` : ''}
          <div class="f-q"><input id="n${i}" maxlength="20" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="${acct ? t('Search a username') : t('Player {n}', { n: i })}"><ul class="f-sug ns-list" hidden role="listbox"></ul></div></div>`).join('')}
      </div>
      <div class="err" id="lerr"></div>
      ${setupForm({ three: true })}
      <button class="primary block" id="go">${t('Start match')}</button>
    </div>
  </div>`);
  wireSegs(el);
  const np = () => +(segVal(el, 'np') || 2);
  // Throws first: the third player's button only exists with 3 players.
  const syncPlayers = () => {
    el.querySelector('#f3').hidden = np() !== 3;
    el.querySelector('#f2').hidden = np() === 1;
    // Solo: nobody else throws first.
    el.querySelectorAll('.setup .lbl, .setup .seg').forEach((x) => { if (x.matches('[data-name="first"]') || (x.classList.contains('lbl') && x.nextElementSibling?.matches('[data-name="first"]'))) x.hidden = np() === 1; });
    const b3 = el.querySelector('.seg[data-name="first"] [data-v="2"]');
    if (b3) { b3.hidden = np() !== 3; if (b3.hidden && b3.classList.contains('on')) { b3.classList.remove('on'); el.querySelector('.seg[data-name="first"] [data-v="0"]').classList.add('on'); } }
  };
  el.querySelector('.seg[data-name="np"]').addEventListener('change', syncPlayers);
  syncPlayers();
  let friends = [];
  if (acct) cloud.listFriends().then((l) => { friends = l.filter((f) => f.status === 'friend'); }).catch(() => {});
  const kind = (i) => (acct ? segVal(el, 'k' + i) : 'guest');
  const picked = {}; // i -> username chosen from the list
  [2, 3].forEach((i) => {
    const box = el.querySelector('#f' + i), inp = box.querySelector('input'), sug = box.querySelector('.f-sug');
    let qN = 0, qT = 0;
    const show = (list) => {
      const taken = [store.name, picked[5 - i]].filter(Boolean).map((x) => x.toLowerCase());
      list = list.filter((p) => !taken.includes(p.username.toLowerCase()));
      sug.innerHTML = list.map((p) => `<li data-u="${esc(p.username)}">${p.country ? `<span class="flag">${flag(p.country)}</span>` : ''}${esc(p.username)}${p.friend ? `<small>${t('friend')}</small>` : ''}</li>`).join('');
      sug.hidden = !list.length;
    };
    const suggest = () => {
      if (kind(i) !== 'user') { sug.hidden = true; return; }
      const v = inp.value.trim().toLowerCase();
      const fr = friends.filter((f) => f.username.toLowerCase().startsWith(v)).map((f) => ({ username: f.username, friend: true }));
      show(fr);
      clearTimeout(qT);
      if (!v) return;
      qT = setTimeout(async () => {
        const n = ++qN;
        let r = []; try { r = await cloud.searchUsers(v); } catch {}
        if (n !== qN) return;
        const seen = new Set(fr.map((f) => f.username.toLowerCase()));
        show([...fr, ...r.filter((p) => !seen.has(p.username.toLowerCase()))]);
      }, 220);
    };
    inp.addEventListener('focus', suggest);
    inp.addEventListener('input', () => { delete picked[i]; inp.classList.remove('ok'); suggest(); });
    sug.onclick = (e) => { const li = e.target.closest('li[data-u]'); if (!li) return; inp.value = li.dataset.u; picked[i] = li.dataset.u; inp.classList.add('ok'); sug.hidden = true; };
    box.querySelector('.pp-kind')?.addEventListener('change', () => {
      delete picked[i]; inp.value = ''; inp.classList.remove('ok'); sug.hidden = true;
      inp.placeholder = kind(i) === 'user' ? t('Search a username') : t('Guest name');
    });
  });
  document.addEventListener('pointerdown', (e) => { if (el.isConnected && !e.target.closest('.f-q')) el.querySelectorAll('.lp .f-sug').forEach((x) => { x.hidden = true; }); });
  // "Throws first" shows the players' names as they are filled in.
  const syncFirst = () => [1, 2, 3].forEach((i) => { const b = el.querySelector(`.seg[data-name="first"] [data-v="${i - 1}"]`); const v = el.querySelector('#n' + i)?.value.trim(); if (b) b.textContent = v || t('Player {n}', { n: i }); });
  el.addEventListener('input', syncFirst); el.addEventListener('click', () => setTimeout(syncFirst)); syncFirst();
  el.querySelector('#back').onclick = home;
  el.querySelector('#go').onclick = () => {
    const lerr = el.querySelector('#lerr'); lerr.textContent = '';
    const names = [cleanName(el.querySelector('#n1').value, t('Player 1'))];
    for (let i = 2; i <= np(); i++) {
      if (kind(i) === 'user' && !picked[i]) { lerr.textContent = t('Player {n}: pick a DartDuel player from the list, or choose Guest.', { n: i }); el.querySelector('#n' + i).focus(); return; }
      names.push(kind(i) === 'user' ? picked[i] : cleanName(el.querySelector('#n' + i).value, t('Guest {n}', { n: i - 1 })));
    }
    if (new Set(names.map((n) => n.toLowerCase())).size !== names.length) { lerr.textContent = t('Two players have the same name.'); return; }
    const state = { cfg: readSetup(el, names), events: [] };
    localStorage.setItem('dd.local', JSON.stringify(state));
    playLocal(state);
  };
  $app.append(el);
}
function playLocal(state) {
  setBg('calm');
  state.cfg = cleanConfig(state.cfg); state.events = cleanEvents(state.events);
  $app.innerHTML = '';
  // Same layout as the online screen: match stats on the left, score and input in the side column.
  // Score and keypad on the left, match stats on the right, full width on a computer.
  const page = h(`<div class="online localg"><aside class="side"><header class="topbar"><button class="ghost" id="back">${icon.back}${t('Home')}</button><span class="brand-s">DartDuel</span><span></span></header></aside><section class="lstats"></section></div>`);
  const persist = () => localStorage.setItem('dd.local', JSON.stringify(state));
  const push = (ev) => { state.events.push(ev); persist(); gv.render(); };
  const gv = gameView({
    statsEl: page.querySelector('.lstats'),
    getState: () => state,
    onEvent: push,
    onUndo: () => { state.events.pop(); if (state.saved === false) delete state.saved; persist(); gv.render(); },
    canInput: () => true,
    onSaveMatch: (st) => saveMatch(st, false),
    // Local match over: the player chooses whether it goes into the stats.
    askSave: () => state.saved ?? null,
    onSaveChoice: (yes, st) => { if (yes) saveMatch(st, false); state.saved = yes; persist(); gv.render(); },
    onEnd: () => { localStorage.removeItem('dd.local'); home(); }, // dropped, not saved to the stats
    onRematch: () => { const c = state.cfg; const ns = { cfg: newConfig({ ...c, firstPlayer: (c.firstPlayer + 1) % c.names.length }), events: [] }; localStorage.setItem('dd.local', JSON.stringify(ns)); playLocal(ns); },
  });
  currentDartSink = push;
  page.querySelector('.side').append(gv.el);
  page.querySelector('#back').onclick = home;
  // Line the stats up with the score panel on the right (side-by-side layout only).
  const lstats = page.querySelector('.lstats');
  const align = () => {
    const b = page.querySelector('.side .board');
    const side = page.querySelector('.side');
    lstats.style.paddingTop = b && getComputedStyle(page).gridTemplateColumns.split(' ').length > 1 ? `${Math.round(b.getBoundingClientRect().top - side.getBoundingClientRect().top + side.scrollTop)}px` : '';
  };
  new ResizeObserver(align).observe(page.querySelector('.side'));
  new MutationObserver(align).observe(gv.el, { childList: true });
  $app.append(page);
}

// ---------- Partie en ligne (ordinateur) ----------
// room = clé dérivée (lien + mot de passe), link = secret du lien
async function onlineGame(room, link, slot) {
  setBg(true);
  const isHost = slot === 'A';
  const myName = cleanName(store.name, isHost ? t('Player 1') : t('Player 2'));
  const state = { cfg: null, events: [], names: isHost ? [myName, t('Opponent')] : [t('Host'), myName] };
  if (isHost) { try { const saved = JSON.parse(sessionStorage.getItem('dd.host.' + room) || 'null'); if (saved) { state.cfg = cleanConfig(saved.cfg); state.events = cleanEvents(saved.events); state.names = [cleanName(saved.names?.[0]), cleanName(saved.names?.[1])]; } } catch {} }
  // Le QR du téléphone contient directement la clé (il n'est affiché que sur ton propre écran).
  const camUrl = `${baseUrl}#k=${room}&s=${slot}&cam=1`;
  // Game started from a friend invite: the opponent is already known and verified by the account.
  const vs = sessionStorage.getItem('dd.vs.' + link) || '';
  if (vs && isHost) state.names[1] = vs;
  const joinUrl = `${baseUrl}#join=${link}`;
  $app.innerHTML = '';
  const el = h(`<div class="online ${isHost ? 'host' : ''}">
    <section class="stage">
      <div class="vbox board opp focus" id="oppBoardBox"><video id="oppBoard" autoplay playsinline muted></video><span class="vl">${t('Opponent’s board')}</span><span class="vempty">${t('No feed yet')}</span></div>
      <div class="vbox board" id="myBoardBox"><video id="myBoard" autoplay playsinline muted></video><span class="vl">${t('My board')}</span><span class="vempty">${t('Scan the QR with your iPhone')}</span><button class="ghost vbtn" id="autoCal" hidden>Auto score</button></div>
      <div class="vbox face opp" id="oppFaceBox"><video id="oppFace" autoplay playsinline></video><span class="vl">${t('Opponent')}</span></div>
      <div class="vbox face"><video id="myFace" autoplay playsinline muted></video><span class="vl">${t('Me')}</span></div>
    </section>
    <aside class="side">
      <header class="topbar"><button class="ghost" id="back">${icon.back}${t('Leave')}</button><span class="conn" id="conn"><i></i><span>${t('Connecting…')}</span></span><span class="tb-r"><button class="ghost icon" id="snd" hidden title="${t('Turn sound on')}">${icon.sound}</button><button class="ghost icon" id="mic" title="${t('Mute mic')}">${icon.mic}</button></span></header>
      <details class="card fold" id="setup" ${state.cfg ? '' : 'open'}><summary>${icon.lock}<span>${t('Board camera')}</span></summary>
        <div class="qrrow"><div class="qr"><img alt="${t('Phone QR code')}" src="${qrImg(camUrl)}"></div><div><ol class="steps"><li>${t('Scan this QR with the iPhone camera')}</li><li>${t('Stand the iPhone next to your board')}</li><li>${t('Put headphones on (no echo)')}</li></ol><p class="warnq">${icon.lock}${t('Keep this QR private: it opens the room.')}</p></div></div>
        <button class="ghost block" id="nocam">${t('Play without cam')}</button>${DEMO ? `<button class="ghost block demo-only" id="simcam">Simulate phone scan (staging)</button>` : ''}
        ${isHost && !vs ? `<div class="invite"><b>${t('Opponent')}</b><p>${t('Send this link. Give the password another way.')}</p><div class="copyrow"><input readonly value="${esc(joinUrl)}" id="jl"><button class="ghost" id="copy">${t('Copy')}</button></div></div>` : ''}
      </details>
      <div id="approve"></div>
      ${isHost ? `<details class="card fold" id="matchsetup" ${state.cfg ? '' : 'open'}><summary><span>${t('New match')}</span></summary>${setupForm({ p1: state.names[0], p2: t('Opponent') })}<button class="primary block" id="go">${t('Start match')}</button></details>` : ''}
      <div id="gv"></div>
    </aside>
  </div>`);
  $app.append(el);
  wireSegs(el);
  cloud.loadLayout().then((l) => { if (el.isConnected) applyLayout(el, l); }).catch(() => {});
  const leave = async () => {
    const inv = sessionStorage.getItem('dd.inv.' + link);
    if (inv) await cloud.deleteInvite(inv).catch(() => {});
    location.href = baseUrl;
  };
  el.querySelector('#copy')?.addEventListener('click', (e) => { navigator.clipboard?.writeText(joinUrl); e.target.textContent = t('Copied'); });

  const connEl = el.querySelector('#conn');
  const setConn = (s, text) => { connEl.dataset.s = s; connEl.querySelector('span').textContent = text; };

  let localStream = null;
  if (!DEMO) try {
    localStream = await navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 640 }, height: { ideal: 480 } }, audio: { echoCancellation: true, noiseSuppression: true } });
  } catch (e) {
    try { localStream = await navigator.mediaDevices.getUserMedia({ video: true }); } catch { /* pas de webcam : on joue quand même */ }
  }
  if (DEMO) el.querySelector('#oppFace').muted = true;
  if (localStream) { el.querySelector('#myFace').srcObject = localStream; el.querySelector('#myFace').closest('.vbox').classList.add('live'); }
  const micBtn = el.querySelector('#mic');
  const setMic = (on) => { localStream?.getAudioTracks().forEach((t) => t.enabled = on); micBtn.innerHTML = on ? icon.mic : icon.micOff; micBtn.classList.toggle('off', !on); micBtn.title = on ? t('Mute mic') : t('Unmute mic'); };
  micBtn.onclick = () => setMic(!(localStream?.getAudioTracks()[0]?.enabled));
  if (!localStream?.getAudioTracks().length) micBtn.disabled = true;

  // Board camera: the phone's QR shows when a match starts, unless the phone is already on or the player chose to play without.
  let phoneLive = false, noCam = sessionStorage.getItem('dd.nocam.' + room) === '1';
  const camCard = () => { const c = el.querySelector('#setup'); c.hidden = phoneLive || noCam; if (!c.hidden) c.open = true; };
  // Auto score: place the 4 calibration points with the mouse on my phone's video; the phone then counts my darts.
  el.querySelector('#autoCal').onclick = async () => {
    const pts = await calibrateModal(el.querySelector('#myBoard'));
    if (pts && !net?.sendCam({ type: 'autocal', pts })) alert('Phone not reachable: calibration not sent.');
  };
  el.querySelector('#nocam').onclick = () => { noCam = true; sessionStorage.setItem('dd.nocam.' + room, '1'); camCard(); };
  if (noCam) camCard();
  const sndBtn = el.querySelector('#snd');
  const showVideo = (kind, stream) => {
    const v = el.querySelector('#' + kind);
    v.srcObject = stream;
    v.closest('.vbox').classList.toggle('live', !!stream);
    if (kind === 'myBoard') { phoneLive = !!stream; el.querySelector('#setup').hidden = phoneLive || noCam; el.querySelector('#autoCal').hidden = !stream; } // phone connected: no need for its QR any more
    if (stream) v.play().catch(() => { sndBtn.hidden = false; });
  };
  sndBtn.onclick = () => { el.querySelectorAll('video').forEach((v) => v.play().catch(() => {})); sndBtn.hidden = true; };

  // La grande vue montre la cible du joueur qui lance ; l'autre cible passe en vignette.
  const myIndex = isHost ? 0 : 1;
  const focusBoard = (st) => {
    const mine = st && st.winner === null && st.current === myIndex;
    el.querySelector('#myBoardBox').classList.toggle('focus', mine);
    el.querySelector('#oppBoardBox').classList.toggle('focus', !mine);
    el.querySelector('.stage').classList.toggle('me-up', mine); // the player throwing sits on the top row
    const oppName = st ? st.cfg.names[1 - myIndex] : t('Opponent');
    el.querySelector('#myBoardBox .vl').textContent = mine ? t('My board · your throw') : t('My board');
    el.querySelector('#oppBoardBox .vl').textContent = st && !mine && st.winner === null ? t('{n}’s board · their throw', { n: oppName }) : (st ? t('{n}’s board', { n: oppName }) : t('Opponent’s board'));
  };

  let net;
  // L'hôte valide qui entre : rien n'est envoyé ni reçu (score, vidéo, voix) avant son accord.
  let approval = isHost ? (sessionStorage.getItem('dd.ok.' + room) || 'pending') : 'yes';
  const approvalWaiters = [];
  let pendingName = null;
  const decide = (v) => {
    approval = v;
    sessionStorage.setItem('dd.ok.' + room, v);
    approvalWaiters.splice(0).forEach((w) => w(v === 'yes'));
    el.querySelector('#approve').innerHTML = '';
    if (v === 'yes') { if (pendingName) { state.names[1] = pendingName; if (state.cfg) state.cfg.names[1] = pendingName; } gv.render(); broadcast(); } else net?.kick();
  };
  const approve = () => approval === 'pending' ? new Promise((r) => approvalWaiters.push(r)) : Promise.resolve(approval === 'yes');
  const askApproval = (name) => {
    pendingName = name;
    if (approval === 'no') { net?.kick(); return; }
    if (approval !== 'pending') return;
    const box = el.querySelector('#approve');
    box.innerHTML = `<div class="card alert"><p>${t('{name} wants to join.', { name: `<b>${esc(name)}</b>` })}</p><div class="two"><button class="primary" id="ok">${t('Accept')}</button><button class="ghost" id="ko">${t('Decline')}</button></div></div>`;
    box.querySelector('#ok').onclick = () => decide('yes');
    box.querySelector('#ko').onclick = () => decide('no');
  };
  const broadcast = () => { sessionStorage.setItem('dd.host.' + room, JSON.stringify({ cfg: state.cfg, events: state.events, names: state.names })); if (approval === 'yes') net?.send({ type: 'state', cfg: state.cfg, events: state.events, names: state.names }); };
  const apply = (msg) => {
    if (!state.cfg || !msg) return;
    if (msg.type === 'ev') { const ev = cleanEvent(msg.ev); if (!ev || state.events.length >= MAX_EVENTS) return; state.events.push(ev); }
    else if (msg.type === 'undo') { if (lastOwner() !== (msg.by ?? 0)) return; state.events.pop(); }
    else return;
    gv.render(); broadcast();
  };
  // Ending a match before its end: the other player has to agree. The match is then dropped for both, not saved.
  const oppName = () => state.names[1 - myIndex] || t('Opponent');
  const box = () => el.querySelector('#approve');
  let endWait = 0;
  // Leaving during a match: ask first; the match is then cancelled for both players.
  el.querySelector('#back').onclick = () => {
    const playing = state.cfg && compute(state.cfg, state.events).winner === null;
    if (!playing) { leave(); return; }
    box().innerHTML = `<div class="card alert"><p>${t('Leave the match? You lose by forfeit and {n} wins. The legs played count in the stats.', { n: `<b>${esc(oppName())}</b>` })}</p><div class="two"><button class="primary end-m" id="leaveyes">${t('Leave and forfeit')}</button><button class="ghost" id="leaveno">${t('Stay')}</button></div></div>`;
    box().querySelector('#leaveyes').onclick = () => { saveForfeit(compute(state.cfg, state.events), myIndex); net?.send({ type: 'left' }); setTimeout(leave, 150); };
    box().querySelector('#leaveno').onclick = () => { box().innerHTML = ''; };
    box().scrollIntoView({ block: 'nearest' });
  };
  const notice = (html, ms = 5000) => {
    box().innerHTML = `<div class="card alert note-end"><p>${html}</p></div>`;
    const n = box().firstChild;
    if (ms) setTimeout(() => { if (n.isConnected) n.remove(); }, ms);
  };
  const cancelMatch = () => { // host only
    state.cfg = null; state.events = [];
    el.querySelector('#matchsetup').hidden = false; el.querySelector('#matchsetup').open = true;
    gv.render(); broadcast();
  };
  const requestEnd = () => {
    if (!state.cfg) return;
    if (!net?.connected) { // nobody to ask
      if (isHost) { cancelMatch(); notice(t('Match cancelled. It was not saved.')); }
      return;
    }
    net.send({ type: 'endreq' });
    clearTimeout(endWait);
    box().innerHTML = `<div class="card alert"><p>${t('Waiting for {n} to confirm the end of the match…', { n: `<b>${esc(oppName())}</b>` })}</p><div class="two"><button class="ghost" id="endcancel">${t('Keep playing')}</button></div></div>`;
    box().querySelector('#endcancel').onclick = () => { net?.send({ type: 'endno', withdrawn: true }); box().innerHTML = ''; };
    endWait = setTimeout(() => { if (box().querySelector('#endcancel')) notice(t('{n} did not answer. The match goes on.', { n: esc(oppName()) })); }, 60000);
  };
  const askEnd = () => {
    if (!state.cfg) return;
    box().innerHTML = `<div class="card alert"><p>${t('{n} wants to end the match. It will not be saved.', { n: `<b>${esc(oppName())}</b>` })}</p><div class="two"><button class="primary end-m" id="endyes">${t('End match')}</button><button class="ghost" id="endno">${t('Keep playing')}</button></div></div>`;
    box().querySelector('#endyes').onclick = () => {
      if (isHost) { cancelMatch(); net?.send({ type: 'ended' }); } else net?.send({ type: 'endok' });
      notice(t('Match cancelled. It was not saved.'));
    };
    box().querySelector('#endno').onclick = () => { net?.send({ type: 'endno' }); box().innerHTML = ''; };
  };
  const onEndMsg = (type, msg) => {
    if (type === 'endreq') askEnd();
    else if (type === 'endno') { clearTimeout(endWait); if (msg?.withdrawn === true) { if (box().querySelector('#endyes')) box().innerHTML = ''; } else notice(t('{n} wants to keep playing.', { n: `<b>${esc(oppName())}</b>` })); }
    else if (type === 'endok' && isHost && box().querySelector('#endcancel')) { clearTimeout(endWait); cancelMatch(); net?.send({ type: 'ended' }); notice(t('Match cancelled. It was not saved.')); }
    else if (type === 'ended' && !isHost) { clearTimeout(endWait); notice(t('Match cancelled. It was not saved.')); }
    else if (type === 'left') {
      clearTimeout(endWait);
      if (state.cfg && compute(state.cfg, state.events).winner === null) {
        saveForfeit(compute(state.cfg, state.events), 1 - myIndex);
        if (isHost) cancelMatch(); else { state.cfg = null; state.events = []; gv.render(); }
        notice(t('{n} left the match: you win by forfeit.', { n: `<b>${esc(oppName())}</b>` }), 0);
      }
    }
  };
  const END_MSGS = ['endreq', 'endok', 'endno', 'ended', 'left'];
  // Who entered the last score: the player whose turn it was just before it. Undo only takes back your own.
  const lastOwner = () => (state.cfg && state.events.length ? compute(state.cfg, state.events.slice(0, -1)).current : -1);
  const startMatch = (cfg) => {
    state.cfg = cfg; state.events = [];
    el.querySelector('#matchsetup').open = false;
    camCard();
    gv.render(); broadcast();
  };
  const gv = gameView({
    getState: () => state,
    onEvent: (ev) => isHost ? apply({ type: 'ev', ev }) : net?.send({ type: 'ev', ev }),
    onUndo: () => isHost ? apply({ type: 'undo', by: 0 }) : net?.send({ type: 'undo' }),
    canUndo: () => lastOwner() === myIndex,
    canInput: () => isHost || !!net?.connected,
    onSaveMatch: (st) => saveMatch(st, true),
    onState: (st) => { focusBoard(st); el.querySelector('#matchsetup')?.toggleAttribute('hidden', !!state.cfg); },
    // Either player can ask; the other confirms. The host then drops the match and goes back to the match setup.
    onEnd: requestEnd,
    onRematch: isHost ? () => { const c = state.cfg; startMatch(newConfig({ ...c, names: state.names.slice(), firstPlayer: 1 - c.firstPlayer })); } : undefined,
  });
  currentDartSink = (ev) => isHost ? apply({ type: 'ev', ev }) : net?.send({ type: 'ev', ev });
  el.querySelector('#gv').append(gv.el);
  if (isHost) el.querySelector('#go').onclick = () => startMatch(readSetup(el.querySelector('#matchsetup'), state.names.slice()));
  // Invite sent from the menu with its match settings: wait for the friend, then start that match straight away.
  let pending = null;
  try { pending = isHost && !state.cfg ? cleanConfig(JSON.parse(sessionStorage.getItem('dd.pend.' + room) || 'null')) : null; } catch {}
  const invId = sessionStorage.getItem('dd.inv.' + link);
  const startPending = () => {
    if (!pending) return;
    const c = pending; pending = null;
    sessionStorage.removeItem('dd.pend.' + room);
    if (invId) cloud.deleteInvite(invId).catch(() => {});
    box().innerHTML = '';
    startMatch(c);
  };
  if (pending) {
    el.querySelector('#matchsetup').hidden = true;
    box().innerHTML = `<div class="card alert wait"><p>${t('Waiting for {n} to accept', { n: `<b>${esc(vs || t('your friend'))}</b>` })}</p><small>${esc(gameText(pending))}</small><div class="two"><button class="ghost" id="pendx">${t('Cancel invite')}</button></div></div>`;
    box().querySelector('#pendx').onclick = () => leave();
    // The friend declined (invite deleted without them joining).
    const poll = async () => {
      if (!pending || !el.isConnected) return;
      const there = invId ? await cloud.inviteExists(invId).catch(() => true) : true;
      if (!there && pending && !net?.connected) {
        pending = null; sessionStorage.removeItem('dd.pend.' + room);
        box().innerHTML = `<div class="card alert"><p>${t('{n} declined the match.', { n: `<b>${esc(vs)}</b>` })}</p><div class="two"><button class="ghost" id="pendback">${t('Back to menu')}</button></div></div>`;
        box().querySelector('#pendback').onclick = () => leave();
        return;
      }
      setTimeout(poll, 6000);
    };
    setTimeout(poll, 6000);
  }

  try {
    el.querySelector('#simcam')?.addEventListener('click', () => net?.simPhone?.());
    net = await startComputer({
      secret: room, slot, localStream, approve: isHost ? approve : undefined,
      onVideo: showVideo,
      onView: (kind, v) => {
        const vid = el.querySelector('#' + kind);
        if (!vid) return;
        vid.style.transformOrigin = `${(v.x * 100).toFixed(1)}% ${(v.y * 100).toFixed(1)}%`;
        vid.style.transform = v.z > 1.01 ? `scale(${v.z.toFixed(3)})` : '';
      },
      // Auto-scoring from my own phone: a seen dart counts only during my throw.
      onAuto: (mine, a) => {
        if (!mine || a.e !== 'dart' || !state.cfg) return;
        const st = compute(state.cfg, state.events);
        if (st.winner === null && st.current === myIndex) window.dartInput(a.s, a.m);
      },
      onStatus: (s) => setConn('warn', s),
      onConn: (ok) => {
        if (ok) setConn('ok', isHost ? t('Opponent connected') : t('Connected · waiting for the host'));
        else setConn('wait', vs ? t('Waiting for {n}', { n: vs }) : t('Waiting for opponent'));
        if (ok && !isHost) net?.send({ type: 'hello', name: myName });
        if (ok && isHost) { broadcast(); if (approval === 'yes') startPending(); }
        gv.render();
      },
      onData: (msg) => {
        if (isHost) {
          if (msg?.type === 'hello') {
            const nm = vs || cleanName(msg.name, t('Player 2'));
            if (approval === 'pending') { askApproval(nm); return; }
            if (approval !== 'yes') { net?.kick(); return; }
            state.names[1] = nm; if (state.cfg) state.cfg.names[1] = nm; gv.render(); broadcast();
          } else if (approval === 'yes') { if (END_MSGS.includes(msg?.type)) onEndMsg(msg.type, msg); else if (msg?.type === 'undo') apply({ type: 'undo', by: 1 }); else apply(msg); }
        } else if (END_MSGS.includes(msg?.type)) onEndMsg(msg.type, msg);
        else if (msg?.type === 'state') {
          if (msg.cfg && !state.cfg) setTimeout(camCard); // match starting: scan the phone or play without
          state.cfg = msg.cfg ? cleanConfig(msg.cfg) : null;
          state.events = cleanEvents(msg.events);
          state.names = [cleanName(msg.names?.[0], t('Player 1')), cleanName(msg.names?.[1], t('Player 2'))];
          setConn('ok', t('Opponent connected'));
          gv.render();
        }
      },
    });
    setConn('wait', t('Waiting for opponent'));
    if (!isHost) setTimeout(() => { if (!net.connected) setConn('warn', t('Host not found: check the link and the password')); }, 20000);
  } catch (e) {
    setConn('err', t('Server unreachable: ') + (e.type || e.message));
  }
}

// ---------- Téléphone = caméra de la cible ----------
async function cameraMode(room, slot, lab = false) { // room = clé dérivée ; lab = auto-score test, no connection
  setBg(false);
  $app.innerHTML = '';
  const el = h(`<div class="cam"><video autoplay playsinline muted></video>
    <div class="cam-bar"><button class="ghost" id="sw">${t('Switch lens')}</button><span id="st">${t('Starting…')}</span></div></div>`);
  $app.append(el);
  const video = el.querySelector('video');
  const stEl = el.querySelector('#st');
  let devices = [];
  let idx = -1;
  const res = lab ? { width: { ideal: 1920 }, height: { ideal: 1080 } } : { width: { ideal: 1280 }, height: { ideal: 720 } };
  const getStream = async (deviceId) => navigator.mediaDevices.getUserMedia({
    audio: false,
    video: deviceId ? { deviceId: { exact: deviceId }, ...res } : { facingMode: 'environment', ...res },
  });
  let stream;
  try { stream = await getStream(); } catch (e) { stEl.textContent = t('Camera blocked: ') + e.message; return; }
  video.srcObject = stream;
  try { devices = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'videoinput'); } catch {}
  const curId = stream.getVideoTracks()[0]?.getSettings().deviceId;
  idx = devices.findIndex((d) => d.deviceId === curId);
  if (devices.length < 2) el.querySelector('#sw').hidden = true;
  // Garder l'écran allumé
  const wake = async () => { try { await navigator.wakeLock?.request('screen'); } catch {} };
  wake(); document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') wake(); });

  let cam, auto;
  // Real camera zoom, asked by my computer (more pixels on the board than a digital zoom). A zoom change makes the
  // calibration wrong, so auto score stops until the next calibration.
  const setZoom = async (z) => {
    const tr = stream.getVideoTracks()[0], cap = tr?.getCapabilities?.().zoom;
    if (!cap) { cam?.auto({ e: 'zoom', ok: false }); return; }
    if (Number.isFinite(Number(z))) {
      const v = Math.min(cap.max, Math.max(cap.min, Number(z)));
      try { await tr.applyConstraints({ advanced: [{ zoom: v }] }); auto?.stop(); } catch {}
    }
    cam?.auto({ e: 'zoom', ok: true, z: tr.getSettings().zoom ?? cap.min, min: cap.min, max: Math.min(cap.max, 10) });
  };
  if (lab) document.body.classList.add('lab');
  if (room) {
    try {
      cam = await startCamera({
        secret: room, slot, stream, onStatus: (s) => stEl.textContent = s,
        // From my own computer: calibration placed with the mouse, auto score on / off.
        onCtl: (m) => {
          if (m?.type === 'autocal' && validCal(m.pts)) auto?.setCal(m.pts);
          else if (m?.type === 'autoctl') (m.on ? auto?.start() : auto?.stop());
          else if (m?.type === 'autozoom') setZoom(m.z);
        },
      });
    } catch (e) { stEl.textContent = t('Server unreachable: ') + (e.type || e.message); }
  } else stEl.textContent = 'Auto-score test';
  auto = mountAuto(el, video, {
    lab,
    onDart: (d, img) => cam?.auto({ e: 'dart', s: d.s, m: d.m }, img),
    onClear: () => cam?.auto({ e: 'clear' }),
    onState: (st) => cam?.auto({ e: 'state', on: st.on, text: st.text }),
    onDebug: (text) => cam?.auto({ e: 'dbg', text }),
  });
  // Pinch to zoom on the phone (digital zoom); the computers mirror the same framing. Double tap resets.
  const view = { z: 1, x: 0.5, y: 0.5 };
  let lastSent = 0, sendT = null;
  const applyView = () => {
    video.style.transformOrigin = `${view.x * 100}% ${view.y * 100}%`;
    video.style.transform = view.z > 1.01 ? `scale(${view.z})` : '';
    const now = Date.now();
    clearTimeout(sendT);
    if (now - lastSent > 90) { lastSent = now; cam?.view(view); } else sendT = setTimeout(() => { lastSent = Date.now(); cam?.view(view); }, 90);
  };
  let pinch = null, lastTap = 0;
  const dist = (a, b) => Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
  video.addEventListener('touchstart', (e) => {
    if (auto.running) return; // no zoom while auto-scoring: the overlay follows the full frame
    if (e.touches.length === 2) {
      const [a, b] = e.touches, r = video.getBoundingClientRect();
      pinch = { d: dist(a, b), z: view.z };
      if (view.z <= 1.01) { view.x = Math.min(1, Math.max(0, ((a.clientX + b.clientX) / 2 - r.left) / r.width)); view.y = Math.min(1, Math.max(0, ((a.clientY + b.clientY) / 2 - r.top) / r.height)); }
    } else if (e.touches.length === 1) {
      const now = Date.now();
      if (now - lastTap < 300) { view.z = 1; view.x = view.y = 0.5; applyView(); }
      lastTap = now;
    }
  }, { passive: true });
  video.addEventListener('touchmove', (e) => {
    if (!pinch || e.touches.length !== 2) return;
    e.preventDefault();
    view.z = Math.min(4, Math.max(1, pinch.z * dist(e.touches[0], e.touches[1]) / pinch.d));
    applyView();
  }, { passive: false });
  video.addEventListener('touchend', () => { if (pinch) { pinch = null; cam?.view(view); } });
  el.querySelector('#sw').onclick = async () => {
    if (devices.length < 2) return;
    idx = (idx + 1) % devices.length;
    stream.getTracks().forEach((t) => t.stop());
    stream = await getStream(devices[idx].deviceId);
    video.srcObject = stream;
    cam?.setStream(stream);
  };
}

// ---------- Accueil ----------
// Ligne de résumé sous « Stats » : chiffres réels du joueur, rien si aucun match.
function statsLine() {
  const a = aggregate(store.name);
  if (!a.matches) return t('View');
  const x = a.x01;
  return `<span class="mono">${t(a.matches > 1 ? '{n} matches' : '1 match', { n: a.matches })}${x.darts ? ` · ${t('avg')} ${fmt(x.points / x.darts * 3, 1)}` : ''}</span>`;
}
// Online with an account: play against a friend. The host sends a private invite (room link + random key)
// that only that friend can read; no password, no link to copy, and the friend is let in automatically.
function startFriendGame(friend, cfg) {
  const link = newRoomSecret();
  const key = [...crypto.getRandomValues(new Uint8Array(32))].map((b) => b.toString(16).padStart(2, '0')).join('');
  return cloud.sendInvite(friend, link, key, gameText(cfg)).then(() => {
    sessionStorage.setItem('dd.pend.' + key, JSON.stringify(cfg)); // starts as soon as the friend is in
    sessionStorage.setItem('dd.key.' + link, key);
    sessionStorage.setItem('dd.ok.' + key, 'yes');
    sessionStorage.setItem('dd.vs.' + link, friend.username);
    sessionStorage.setItem('dd.inv.' + link, cloud.inviteId(friend.uid));
    history.replaceState(null, '', `${baseUrl}#r=${link}&s=A`);
    onlineGame(key, link, 'A');
  });
}
function joinFriendGame(inv) {
  sessionStorage.setItem('dd.key.' + inv.link, inv.key);
  history.replaceState(null, '', `${baseUrl}#r=${inv.link}&s=B`);
  onlineGame(inv.key, inv.link, 'B');
}
// "2 min ago", "3 h ago", "12 Dec": when a friend was last on DartDuel.
function seenText(at) {
  if (!at) return t('Not seen yet');
  const d = Date.now() - at;
  if (d < cloud.ONLINE_MS) return t('Online');
  if (d < 3600e3) return t('Last seen {n} min ago', { n: Math.max(1, Math.round(d / 60e3)) });
  if (d < 86400e3) return t('Last seen {n} h ago', { n: Math.round(d / 3600e3) });
  return t('Last seen {d}', { d: new Date(at).toLocaleDateString(locale(), { day: 'numeric', month: 'short' }) });
}
// Online: only the friends who have the app open right now (green dot), refreshed every 30 s.
// Friend requests waiting for me show as a notice at the top of the menu.
function playWithFriends(el, perr) {
  const box = el.querySelector('#playlist'), invBox = el.querySelector('#invites');
  box.innerHTML = `<div class="note">${t('Loading…')}</div>`;
  let reqShown = false;
  const refresh = async () => {
    if (!box.isConnected) return;
    if (box.hidden) { setTimeout(refresh, 30000); return; } // setting up an invite: leave the list alone
    try {
      const l = await cloud.listFriends();
      const fr = l.filter((f) => f.status === 'friend'), inc = l.filter((f) => f.status === 'incoming');
      const seen = fr.length ? await cloud.lastSeen(fr.map((f) => f.uid)) : {};
      const on = fr.filter((f) => Date.now() - (seen[f.uid] || 0) < cloud.ONLINE_MS);
      box.innerHTML = on.length
        ? `<ul class="f-list">${on.map((f) => `<li><span class="nm"><i class="dot on"></i>${esc(f.username)}</span><span class="acts"><button class="primary" data-uid="${esc(f.uid)}" data-n="${esc(f.username)}">${t('Invite')}</button></span></li>`).join('')}</ul>`
        : `<p class="note">${fr.length ? t('None of your friends is online right now.') : t('Add a friend to play online.')}</p><div class="m-actions"><button class="ghost" id="tofriends">${t('Friends')}</button></div>`;
      box.querySelector('#tofriends')?.addEventListener('click', () => friendsPage());
      if (inc.length && !reqShown) {
        reqShown = true;
        el.querySelector('#menu .m-top')?.insertAdjacentHTML('afterend', `<div class="m-req"><i class="dot req"></i><span>${inc.length > 1 ? t('{n} friend requests', { n: inc.length }) : t('{n} wants to be your friend', { n: `<b>${esc(inc[0].username)}</b>` })}</span><button class="ghost" id="seereq">${t('See')}</button></div>`);
        el.querySelector('#seereq').onclick = () => friendsPage('requests');
      }
    } catch { box.innerHTML = `<p class="note">${t('Could not reach the server. Try again.')}</p>`; }
    setTimeout(refresh, 30000);
  };
  setTimeout(refresh, 0); // after the menu is on the page
  // Invite = set the match up first (game, legs, who throws first); the friend accepts that match.
  box.onclick = (e) => {
    const b = e.target.closest('button[data-uid]'); if (!b) return;
    const friend = { uid: b.dataset.uid, username: b.dataset.n };
    el.querySelector('.m-invset')?.remove();
    const me = store.name;
    const panel = h(`<div class="m-invset"><div class="m-invset-h"><b>${t('Match against {n}', { n: esc(friend.username) })}</b><button class="ghost icon" id="invx" title="${t('Cancel')}">×</button></div>${setupForm({ p1: me, p2: friend.username })}<div class="two"><button class="primary" id="invgo">${t('Send invite')}</button><button class="ghost" id="invno">${t('Cancel')}</button></div></div>`);
    box.after(panel); wireSegs(panel); box.hidden = true;
    const close = () => { panel.remove(); box.hidden = false; };
    panel.querySelector('#invx').onclick = close; panel.querySelector('#invno').onclick = close;
    panel.querySelector('#invgo').onclick = async (ev) => {
      ev.target.disabled = true; perr.textContent = '';
      try { await startFriendGame(friend, readSetup(panel, [me, friend.username])); }
      catch { ev.target.disabled = false; perr.textContent = t('Could not send the invite. Try again.'); }
    };
  };
  // Incoming invites: checked now, then every 8 s while the menu is on screen.
  let shown = '';
  const check = async () => {
    if (!invBox.isConnected) return; // menu left: stop checking
    let list = [];
    try { list = await cloud.listInvites(); } catch { /* réseau : on réessaie plus tard */ }
    const sig = list.map((i) => i.id + i.link).join();
    if (sig !== shown) {
      shown = sig;
      invBox.innerHTML = list.map((i) => `<div class="m-invite" data-id="${esc(i.id)}"><i class="dot req"></i><span><span>${t('{n} wants to play', { n: `<b>${esc(i.username)}</b>` })}</span>${i.game ? `<small>${esc(i.game)}</small>` : ''}</span><button class="primary" data-a="join">${t('Accept')}</button><button class="ghost" data-a="no">${t('Decline')}</button></div>`).join('');
      invBox.onclick = (e) => {
        const b = e.target.closest('button[data-a]'); if (!b) return;
        const inv = list.find((i) => i.id === b.closest('[data-id]').dataset.id); if (!inv) return;
        if (b.dataset.a === 'join') joinFriendGame(inv);
        else { cloud.deleteInvite(inv.id).catch(() => {}); b.closest('.m-invite').remove(); }
      };
      if (list.length) requestAnimationFrame(() => el.querySelector('#menu')?.scrollIntoView({ behavior: 'smooth' }));
    }
    setTimeout(check, document.hidden ? 20000 : 8000);
  };
  setTimeout(check, 0); // after the menu is on the page
}
function home() {
  currentDartSink = null;
  const pendingJoin = validSecret(params.get('join')) ? params.get('join') : '';
  history.replaceState(null, '', baseUrl + (pendingJoin ? '#join=' + pendingJoin : ''));
  $app.innerHTML = '';
  const hasLocal = !!localStorage.getItem('dd.local');
  const me = cloud.account()?.username ? cloud.account() : null;
  if (me) store.name = me.username;
  setBg(true, !me);
  // With an account the 3D intro plays on the sign-in page; the menu opens straight away with the logo on top.
  const el = h(`<div class="homewrap">
  ${me ? '' : `<a class="skip" href="#menu" id="skip">${t('Skip to game')}</a>
  <section class="landing" id="landing">
    <div class="ld-layer ld-l1"><h1 class="ld-title">DartDuel</h1></div>
  </section>`}
  <div class="page home ${me ? 'm-direct' : ''}" id="menu">
    ${me ? '<img class="m-logo" src="icons/logo-lockup.png" alt="DartDuel">' : ''}
    <div class="m-top">
      ${me ? `<div class="m-me"><span class="lbl">${t('Player')}</span><b>${me.country ? `<span class="flag">${flag(me.country)}</span>` : ''}${esc(me.username)}</b><button class="ghost" id="signout">${t('Sign out')}</button><input id="name" type="hidden" value="${esc(me.username)}"></div>`
        : `<label class="m-name"><span>${t('Name')}</span><input id="name" value="${esc(store.name)}" placeholder="${t('Name')}" maxlength="20" autocomplete="nickname"></label>`}
    </div>
    <div class="m-modes">
    <section class="m-mode m-online">
      <h2 class="m-h1">${t('Online')}</h2>
      ${me ? `<div id="invites"></div><div id="playlist" class="m-friends"></div>` : `
      <label class="field"><span class="lbl">${t('Password')}</span><input id="pwd" type="password" placeholder="${t('8+ characters')}" autocomplete="off"></label>
      <div class="m-actions"><button class="primary m-go" id="host">${t('Create game')}</button><button class="ghost" id="showjoin">${t('Join')}</button></div>
      <div class="joinrow" ${pendingJoin ? '' : 'hidden'}><input id="code" placeholder="${t('Paste the invite link')}" value="${pendingJoin ? esc(baseUrl + '#join=' + pendingJoin) : ''}"><button class="primary" id="join">${t('Join')}</button></div>`}
      <div class="err" id="perr"></div>
    </section>
    <section class="m-mode m-local">
      <h2 class="m-h1">${t('Local')}</h2>
      <div class="m-actions"><button class="primary m-go" id="local">${t('New match')}</button>${hasLocal ? `<button class="ghost" id="resume">${t('Resume')}</button>` : ''}</div>
    </section>
    </div>
    <div class="m-second">
      <section><h2 class="m-h2">${t('Stats')}</h2><button class="ghost m-stats" id="stats">${statsLine()}</button></section>
      ${friendsBox()}
    </div>
  </div></div>`);
  if (!me) el.querySelector('#skip').onclick = (e) => { e.preventDefault(); el.querySelector('#menu').scrollIntoView(); el.querySelector('#name').type !== 'hidden' && el.querySelector('#name').focus({ preventScroll: true }); };
  // Scène 3D chargée à part : si WebGL ou le module échoue, le titre statique reste affiché.
  if (!me) mountIntro(el);
  const saveName = () => { store.name = cleanName(el.querySelector('#name').value, ''); };
  const perr = el.querySelector('#perr');
  const getPwd = () => { const p = el.querySelector('#pwd').value; if (p.length < 8) { perr.textContent = t('Password: 8 characters minimum.'); el.querySelector('#pwd').focus(); return null; } return p; };
  if (!me) {
  el.querySelector('#host').onclick = () => { saveName(); const p = getPwd(); if (!p) return; perr.textContent = ''; enterRoom(newRoomSecret(), p, 'A'); };
  el.querySelector('#showjoin').onclick = () => { const r = el.querySelector('.joinrow'); if (!r.hidden && pendingJoin) { el.querySelector('#join').click(); return; } r.hidden = false; el.querySelector('#code').focus(); };
  el.querySelector('#join').onclick = () => {
    saveName();
    const v = el.querySelector('#code').value.trim();
    const r = (v.match(/join=([A-Za-z0-9]{22})/) || v.match(/^([A-Za-z0-9]{22})$/) || [])[1];
    if (!r) { perr.textContent = t('Invalid link.'); return; }
    const p = getPwd(); if (!p) return;
    perr.textContent = '';
    enterRoom(r, p, 'B');
  };
  } else playWithFriends(el, perr);
  el.querySelector('#local').onclick = () => { saveName(); localGame(); };
  el.querySelector('#resume')?.addEventListener('click', () => { try { playLocal(JSON.parse(localStorage.getItem('dd.local'))); } catch { localGame(); } });
  el.querySelector('#stats').onclick = () => statsPage();
  el.querySelector('#signout')?.addEventListener('click', () => { cloud.signOut(); route(); });
  el.querySelector('#friends')?.addEventListener('click', () => friendsPage());
  if (me) friendsCount().then((n) => { const b = el.querySelector('#friends'); if (b?.isConnected && n) b.innerHTML = n; }).catch(() => {});
  if (me) cloud.isAdmin().then((ok) => {
    const sec = el.querySelector('.m-second');
    if (!ok || !sec?.isConnected) return;
    sec.insertAdjacentHTML('beforeend', `<section><h2 class="m-h2">${t('Admin')}</h2><button class="ghost" id="admin">${t('Online screen')}</button></section>`);
    sec.querySelector('#admin').onclick = () => adminPage();
  }).catch(() => {});
  if (homeNote) { el.querySelector('#menu').insertAdjacentHTML('afterbegin', `<p class="m-note">${esc(homeNote)}</p>`); homeNote = ''; }
  syncStats(() => { const b = el.querySelector('#stats'); if (b?.isConnected) b.innerHTML = statsLine(); });
  $app.append(el);
  if (pendingJoin) el.querySelector('#menu').scrollIntoView();
}

// ---------- Admin: online screen layout ----------
// Applies the shared layout to an online screen (.online element). Values are already clamped by cloud.cleanLayout.
function applyLayout(el, l) {
  const stage = el.querySelector('.stage'), side = el.querySelector('.side');
  if (!stage || !side || matchMedia('(max-width: 980px)').matches) return;
  const left = l.side === 'left';
  el.style.gridTemplateColumns = left ? `${l.score}px minmax(0, 1fr)` : `minmax(0, 1fr) ${l.score}px`;
  side.style.order = left ? '-1' : '';
  stage.style.gridTemplateColumns = `minmax(0, ${l.board}fr) minmax(0, ${100 - l.board}fr)`;
}

async function adminPage() {
  setBg('calm');
  $app.innerHTML = '';
  if (!(await cloud.isAdmin().catch(() => false))) { home(); return; }
  let l = await cloud.loadLayout();
  const el = h(`<div class="page admin">
    <header class="topbar"><button class="ghost" id="back">${icon.back}${t('Home')}</button><h2>${t('Online screen')}</h2><span></span></header>
    <div class="ad-grid">
      <section class="card ad-form">
        <label class="field"><span>${t('Scores side')}</span><select id="side"><option value="left">${t('Left')}</option><option value="right">${t('Right')}</option></select></label>
        <label class="field"><span>${t('Score column width')} <b id="v-score"></b></span><input type="range" id="score" min="360" max="760" step="10"></label>
        <label class="field"><span>${t('Board column')} <b id="v-board"></b></span><input type="range" id="board" min="30" max="80" step="1"></label>
        <input type="hidden" id="thumbs"><b id="v-thumbs" hidden></b>
        <div class="row-actions"><button class="primary" id="save">${t('Save for everyone')}</button><button class="ghost" id="reset">${t('Reset')}</button></div>
        <p class="ad-msg" id="msg"></p>
      </section>
      <div class="ad-prev"><div class="online">
        <section class="stage">
          <div class="vbox board opp focus"><span class="vl">${t('Opponent’s board')}</span></div>
          <div class="vbox board"><span class="vl">${t('My board')}</span></div>
          <div class="vbox face opp"><span class="vl">${t('Opponent')}</span></div>
          <div class="vbox face"><span class="vl">${t('Me')}</span></div>
        </section>
        <aside class="side"><div class="ad-score">${t('Scores')}</div><div class="ad-keys">${t('Keypad')}</div></aside>
      </div></div>
    </div>
  </div>`);
  const $ = (q) => el.querySelector(q);
  const prev = $('.ad-prev .online');
  const show = () => {
    $('#side').value = l.side; $('#score').value = l.score; $('#board').value = l.board; $('#thumbs').value = l.thumbs;
    $('#v-score').textContent = l.score + ' px'; $('#v-board').textContent = l.board + ' %'; $('#v-thumbs').textContent = l.thumbs + ' px';
    // The preview is drawn at a fixed 1440 px wide screen, scaled down to fit.
    const w = $('.ad-prev').clientWidth || 720;
    prev.style.transform = `scale(${w / 1440})`;
    $('.ad-prev').style.height = `${Math.round(900 * w / 1440)}px`;
    const left = l.side === 'left';
    prev.style.gridTemplateColumns = left ? `${l.score}px minmax(0, 1fr)` : `minmax(0, 1fr) ${l.score}px`;
    prev.querySelector('.side').style.order = left ? '-1' : '';
    const st = prev.querySelector('.stage');
    st.style.gridTemplateColumns = `minmax(0, ${l.board}fr) minmax(0, ${100 - l.board}fr)`;
  };
  const read = () => { l = cloud.cleanLayout({ side: $('#side').value, score: $('#score').value, board: $('#board').value, thumbs: $('#thumbs').value }); show(); $('#msg').textContent = ''; };
  el.querySelectorAll('select, input').forEach((i) => i.addEventListener('input', read));
  $('#reset').onclick = () => { l = { ...cloud.LAYOUT_DEFAULT }; show(); };
  $('#save').onclick = async () => {
    $('#msg').textContent = t('Saving…');
    try { l = await cloud.saveLayout(l); $('#msg').textContent = t('Saved. New online games use this layout.'); }
    catch { $('#msg').textContent = t('Could not save. Check that your account is an admin.'); }
  };
  $('#back').onclick = home;
  $app.append(el);
  new ResizeObserver(show).observe($('.ad-prev'));
  show();
}

async function enterRoom(link, password, slot) {
  const key = await deriveRoomKey(link, password);
  sessionStorage.setItem('dd.key.' + link, key); // pour survivre à un rechargement de page (effacé à la fermeture de l'onglet)
  history.replaceState(null, '', `${baseUrl}#r=${link}&s=${slot}`);
  onlineGame(key, link, slot);
}
// Rechargement d'une salle sans clé en mémoire : on redemande le mot de passe.
function passwordPage(link, slot) {
  $app.innerHTML = '';
  const el = h(`<div class="page narrow"><section class="card"><div class="card-h"><h2>${t('Game password')}</h2></div><label class="field"><input id="pwd" type="password" autocomplete="off"></label><button class="primary block" id="ok">${t('Enter')}</button></section><button class="ghost" id="back">${icon.back}${t('Home')}</button></div>`);
  el.querySelector('#ok').onclick = () => { const p = el.querySelector('#pwd').value; if (p) enterRoom(link, p, slot); };
  el.querySelector('#back').onclick = () => { location.href = baseUrl; };
  $app.append(el);
}

// ---------- Compte : connexion Google, pseudo, amis ----------
// Back from Google: the token leaves the address bar at once, then the session is opened.
let authMsg = '', authNote = '', homeNote = '';
async function finishSignIn(p) {
  try {
    await cloud.completeSignIn(p);
    cloud.markPending(store.matches.map((m) => m.id)); // this device's matches go up to the account
  } catch (e) {
    authMsg = e.message === 'cancelled' ? '' : t('Sign-in failed. Try again.');
  }
  const next = sessionStorage.getItem('dd.next') || '';
  sessionStorage.removeItem('dd.next');
  history.replaceState(null, '', baseUrl + (/^#(join=[A-Za-z0-9]{22}|r=[A-Za-z0-9]{22}&s=[AB])$/.test(next) ? next : ''));
  params = new URLSearchParams(location.hash.slice(1));
  route();
}

// 3D intro (rotating board, then the logo) above a panel; WebGL or module failure leaves the static title.
function mountIntro(el) {
  import('./landing/landing.js?v=32').then((m) => { try { m.mountLanding(el.querySelector('#landing')); } catch (e) { console.warn(e); hideBoot(); } }).catch(hideBoot);
}

// Simple pages of the account flow (choose a username): logo on top, form below.
function authShell(inner) {
  setBg(true);
  $app.innerHTML = '';
  const el = h(`<div class="page narrow auth">
    <img class="auth-logo" src="icons/logo-lockup.png" alt="DartDuel">
    ${inner}
  </div>`);
  $app.append(el);
  return el;
}

// Entry page: the 3D intro, then Sign up / Sign in, then Google.
let authMode = sessionStorage.getItem('dd.authmode') === 'signin' ? 'signin' : 'signup';
function signInPage() {
  setBg(true, true);
  $app.innerHTML = '';
  const el = h(`<div class="homewrap">
  <a class="skip" href="#menu" id="skip">${t('Skip to sign in')}</a>
  <section class="landing" id="landing">
    <div class="ld-layer ld-l1"><h1 class="ld-title">DartDuel</h1></div>
  </section>
  <div class="page home a-menu" id="menu">
    <div class="a-panel">
      <div class="a-tabs" role="tablist">
        <button role="tab" data-m="signup">${t('Sign up')}</button>
        <button role="tab" data-m="signin">${t('Sign in')}</button>
      </div>
      <h2 class="a-h" id="ah"></h2>
      <div class="a-form" id="aform">
        <div class="a-two"><label class="field"><span class="lbl">${t('First name')}</span><input id="fn" maxlength="40" autocomplete="given-name"></label>
        <label class="field"><span class="lbl">${t('Last name')}</span><input id="ln" maxlength="40" autocomplete="family-name"></label></div>
        <label class="field"><span class="lbl">${t('Username')}</span><input id="un" maxlength="16" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="${t('3 to 16 letters, digits or _')}"></label>
        <label class="field"><span class="lbl">${t('Nationality')}</span><select id="cc"><option value="">—</option>${countryOptions(guessCountry())}</select></label>
      </div>
      <button class="primary a-google" id="signin">${icon.google}<span id="gl"></span></button>
      <div class="err" id="aerr">${esc(authMsg)}</div>
    </div>
  </div></div>`);
  authMsg = '';
  const set = (m) => {
    authMode = m;
    el.querySelectorAll('.a-tabs button').forEach((b) => { const on = b.dataset.m === m; b.classList.toggle('on', on); b.setAttribute('aria-selected', on); });
    el.querySelector('#ah').textContent = m === 'signup' ? t('Create your account') : t('Welcome back');
    el.querySelector('#aform').hidden = m !== 'signup';
    el.querySelector('#gl').textContent = m === 'signup' ? t('Finish with Google') : t('Continue with Google');
  };
  // Sign-up details are kept for the return from Google (same tab), then written with the profile.
  try { const d = JSON.parse(sessionStorage.getItem('dd.signup') || 'null'); if (d) { el.querySelector('#fn').value = d.first || ''; el.querySelector('#ln').value = d.last || ''; el.querySelector('#un').value = d.username || ''; if (d.country) el.querySelector('#cc').value = d.country; } } catch {}
  set(authMode);
  el.querySelector('.a-tabs').onclick = (e) => { const b = e.target.closest('button'); if (b) set(b.dataset.m); };
  el.querySelector('#signin').onclick = () => {
    const err = el.querySelector('#aerr');
    if (authMode === 'signup') {
      const d = { first: cloud.cleanPersonName(el.querySelector('#fn').value), last: cloud.cleanPersonName(el.querySelector('#ln').value), username: el.querySelector('#un').value.trim(), country: el.querySelector('#cc').value };
      if (!d.first || !d.last) { err.textContent = t('Enter your first and last name.'); return; }
      if (!cloud.USERNAME_RE.test(d.username)) { err.textContent = t('Username: 3 to 16 letters, digits or _.'); return; }
      if (!d.country) { err.textContent = t('Choose your country.'); return; }
      sessionStorage.setItem('dd.signup', JSON.stringify(d));
    }
    sessionStorage.setItem('dd.next', location.hash); sessionStorage.setItem('dd.authmode', authMode); cloud.signIn();
  };
  el.querySelector('#skip').onclick = (e) => { e.preventDefault(); el.querySelector('#menu').scrollIntoView(); };
  niceSelect(el.querySelector('#cc'), { search: true, placeholder: t('Choose your country') });
  $app.append(el);
  mountIntro(el);
}

function countryOptions(sel) {
  const loc = locale();
  return COUNTRIES.map((c) => [c, countryName(c, loc)]).sort((a, b) => a[1].localeCompare(b[1], loc))
    .map(([c, n]) => `<option value="${c}" ${c === sel ? 'selected' : ''}>${flag(c)} ${esc(n)}</option>`).join('');
}

function profilePage(pre) {
  const a = cloud.account();
  const suggest = pre?.username || cleanName(a?.name || store.name || '', '').normalize('NFD').replace(/[^A-Za-z0-9_]/g, '').slice(0, 16);
  const el = authShell(`${authNote ? `<p class="auth-note">${esc(authNote)}</p>` : ''}<h2 class="auth-h">${t('Create your player')}</h2>
    <label class="field"><span class="lbl">${t('Username')}</span><input id="un" value="${esc(suggest)}" maxlength="16" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="${t('3 to 16 letters, digits or _')}"></label>
    <label class="field"><span class="lbl">${t('Country')}</span><select id="cc"><option value="">—</option>${countryOptions(pre?.country || guessCountry())}</select></label>
    <button class="primary block" id="ok">${t('Create account')}</button>
    <div class="err" id="aerr"></div>
    <button class="ghost" id="out">${t('Sign out')}</button>`);
  niceSelect(el.querySelector('#cc'), { search: true, placeholder: t('Choose your country') });
  const err = el.querySelector('#aerr'), ok = el.querySelector('#ok');
  ok.onclick = async () => {
    const un = el.querySelector('#un').value.trim(), cc = el.querySelector('#cc').value;
    if (!cloud.USERNAME_RE.test(un)) { err.textContent = t('Username: 3 to 16 letters, digits or _.'); return; }
    if (!cc) { err.textContent = t('Choose your country.'); return; }
    ok.disabled = true; err.textContent = '';
    try { await cloud.claimUsername(un, cc, pre); sessionStorage.removeItem('dd.signup'); store.name = un; syncStats(); route(); }
    catch (e) {
      ok.disabled = false;
      err.textContent = { taken: t('This username is taken.'), denied: t('This Google account is not allowed on DartDuel.'), 'signed-out': t('Session expired. Sign in again.') }[e.message] || t('Could not reach the server. Try again.');
      if (e.message === 'signed-out') route();
    }
  };
  el.querySelector('#out').onclick = () => { cloud.signOut(); route(); };
}

async function friendsCount() {
  const l = await cloud.listFriends();
  const f = l.filter((x) => x.status === 'friend').length, inc = l.filter((x) => x.status === 'incoming').length;
  return (f ? `<span class="mono">${t(f > 1 ? '{n} friends' : '1 friend', { n: f })}</span>` : (inc ? t('Requests') : '')) + (inc ? `<span class="badge">${inc}</span>` : '');
}

function friendsPage(tab = 'friends') {
  setBg(true);
  $app.innerHTML = '';
  const el = h(`<div class="page friends">
    <header class="topbar"><button class="ghost" id="back">${icon.back}${t('Home')}</button><h2>${t('Friends')}</h2><span></span></header>
    <div class="f-add"><div class="f-q"><input id="who" maxlength="16" placeholder="${t('Find a player by username')}" autocomplete="off" autocapitalize="off" spellcheck="false" role="combobox" aria-expanded="false"><ul class="f-sug ns-list" id="sug" hidden role="listbox"></ul></div><button class="primary" id="add" disabled>${t('Add')}</button></div>
    <div class="err" id="ferr"></div>
    <div class="seg f-tabs" id="ftabs"></div>
    <div id="lists"><div class="empty">${t('Loading…')}</div></div>
  </div>`);
  el.querySelector('#back').onclick = () => { home(); requestAnimationFrame(() => document.getElementById('menu')?.scrollIntoView()); };
  const err = el.querySelector('#ferr'), lists = el.querySelector('#lists');
  const row = (f, actions, sub = '') => `<li data-id="${esc(f.id)}"><span class="nm">${esc(f.username)}${sub}</span><span class="acts">${actions}</span></li>`;
  // Three tabs: Friends (with when they were last on, and their stats), Requests (to me), Sent (by me).
  const tabsEl = el.querySelector('#ftabs');
  async function load() {
    let l, seen = {};
    try { l = await cloud.listFriends(); } catch { lists.innerHTML = `<div class="empty">${t('Could not reach the server. Try again.')}</div>`; return; }
    const inc = l.filter((f) => f.status === 'incoming'), sent = l.filter((f) => f.status === 'sent'), fr = l.filter((f) => f.status === 'friend');
    if (fr.length) seen = await cloud.lastSeen(fr.map((f) => f.uid)).catch(() => ({}));
    tabsEl.innerHTML = [['friends', t('Friends'), fr.length], ['requests', t('Requests'), inc.length], ['sent', t('Sent'), sent.length]]
      .map(([v, n, c]) => `<button data-t="${v}" class="${v === tab ? 'on' : ''}">${n}${c ? ` <span class="${v === 'requests' ? 'badge' : 'cnt'}">${c}</span>` : ''}</button>`).join('');
    const seenSub = (f) => { const at = seen[f.uid] || 0, on = Date.now() - at < cloud.ONLINE_MS; return `<small class="seen ${on ? 'on' : ''}"><i class="dot ${on ? 'on' : ''}"></i>${seenText(at)}</small>`; };
    lists.innerHTML = tab === 'requests'
      ? (inc.length ? `<ul class="f-list">${inc.map((f) => row(f, `<button class="primary" data-a="accept">${t('Accept')}</button><button class="ghost" data-a="remove">${t('Decline')}</button>`)).join('')}</ul>` : `<div class="empty">${t('No requests.')}</div>`)
      : tab === 'sent'
        ? (sent.length ? `<ul class="f-list">${sent.map((f) => row(f, `<button class="ghost" data-a="remove">${t('Cancel')}</button>`)).join('')}</ul>` : `<div class="empty">${t('No pending requests.')}</div>`)
        : (fr.length ? `<ul class="f-list">${fr.map((f) => row(f, `<button class="ghost" data-a="stats" data-n="${esc(f.username)}">${t('See statistics')}</button><button class="ghost" data-a="remove" data-confirm="1">${t('Remove')}</button>`, seenSub(f))).join('')}</ul>` : `<div class="empty">${t('No friends yet.')}</div>`);
  }
  tabsEl.onclick = (e) => { const b = e.target.closest('[data-t]'); if (b) { tab = b.dataset.t; load(); } };
  lists.onclick = async (e) => {
    const b = e.target.closest('button[data-a]'); if (!b) return;
    if (b.dataset.a === 'stats') { statsPage(b.dataset.n); return; }
    const id = b.closest('li').dataset.id;
    if (b.dataset.confirm && !confirm(t('Remove {n} from your friends?', { n: b.closest('li').querySelector('.nm').textContent }))) return;
    b.disabled = true;
    try { await (b.dataset.a === 'accept' ? cloud.acceptFriend(id) : cloud.removeFriend(id)); err.textContent = ''; } catch { err.textContent = t('Could not reach the server. Try again.'); }
    load();
  };
  // Suggestions while typing; a request can only go to a player picked from them (exact username).
  const who = el.querySelector('#who'), sug = el.querySelector('#sug'), addBtn = el.querySelector('#add');
  let found = [], qT = 0, qN = 0;
  const exact = () => found.find((p) => p.username.toLowerCase() === who.value.trim().toLowerCase());
  const showSug = () => {
    sug.hidden = !found.length || !!exact() && found.length === 1;
    who.setAttribute('aria-expanded', String(!sug.hidden));
    sug.innerHTML = found.map((p) => `<li role="option" data-u="${esc(p.username)}">${p.country ? `<span class="flag">${flag(p.country)}</span>` : ''}${esc(p.username)}</li>`).join('');
    addBtn.disabled = !exact();
  };
  who.addEventListener('input', () => {
    clearTimeout(qT); err.textContent = '';
    const v = who.value.trim();
    if (!v) { found = []; showSug(); return; }
    addBtn.disabled = !exact();
    qT = setTimeout(async () => {
      const n = ++qN;
      let r = []; try { r = await cloud.searchUsers(v); } catch {}
      if (n !== qN) return;
      found = r;
      showSug();
      if (!r.length && v.length >= 3) err.textContent = t('No player with this username.');
    }, 220);
  });
  sug.onclick = (e) => { const li = e.target.closest('li[data-u]'); if (!li) return; who.value = li.dataset.u; showSug(); sug.hidden = true; addBtn.focus(); };
  document.addEventListener('pointerdown', (e) => { if (!el.querySelector('.f-q')?.contains(e.target)) sug.hidden = true; });
  const add = async () => {
    const p0 = exact();
    if (!p0) { err.textContent = t('Pick a player from the list.'); return; }
    const who = p0.username;
    el.querySelector('#add').disabled = true;
    try { const p = await cloud.addFriend(who); err.textContent = ''; el.querySelector('#who').value = ''; found = []; showSug(); err.innerHTML = `<span class="okmsg">${t('Request sent to {n}.', { n: esc(p.username) })}</span>`; }
    catch (e2) { err.textContent = { unknown: t('No player with this username.'), self: t('That’s you.'), exists: t('Already friends or request pending.') }[e2.message] || t('Could not reach the server. Try again.'); }
    addBtn.disabled = !exact();
    load();
  };
  el.querySelector('#add').onclick = add;
  el.querySelector('#who').onkeydown = (e) => { if (e.key === 'Enter') add(); };
  $app.append(el);
  load();
}

// Account first (when the cloud is set up), then the page the URL asks for.
// The phone camera page never asks: it is opened from the QR code of an already signed-in computer.
async function route() {
  if (AS && params.has('duo')) return duoJoin();
  // Staging: auto-score test. Computer page shows a QR; the phone opens it (#lab=1&k=…) and connects to it.
  if (DEMO && params.has('autolab')) return autoLabPage();
  if (DEMO && params.get('lab') === '1') return cameraMode(validKey(params.get('k')) ? params.get('k') : null, 'A', true);
  if (cloud.cloudEnabled && !(validKey(params.get('k')) && params.get('cam') === '1')) {
    const a = cloud.account();
    if (!a) return signInPage();
    const mode = sessionStorage.getItem('dd.authmode'); // only set right after a Google sign-in
    sessionStorage.removeItem('dd.authmode');
    if (!a.username) {
      let p = null;
      try { p = await cloud.loadProfile(); } catch (e) { if (e.message === 'signed-out') return signInPage(); }
      if (!p && mode === 'signin') {
        // Sign in never creates an account: back to the sign-up form.
        cloud.signOut(); authMode = 'signup';
        authMsg = t('No DartDuel account for this Google account. Sign up first.');
        return signInPage();
      }
      if (!p) {
        let d = null; try { d = JSON.parse(sessionStorage.getItem('dd.signup') || 'null'); } catch {}
        if (d && cloud.USERNAME_RE.test(d.username || '') && /^[A-Z]{2}$/.test(d.country || '')) {
          try { await cloud.claimUsername(d.username, d.country, d); sessionStorage.removeItem('dd.signup'); syncStats(); }
          catch (e) { authNote = { taken: t('This username is taken. Choose another one.'), denied: t('This Google account is not allowed on DartDuel.') }[e.message] || t('Could not reach the server. Try again.'); return profilePage(d); }
        } else { authNote = ''; return profilePage(); }
      }
      if (p) sessionStorage.removeItem('dd.signup');
      if (mode === 'signup') homeNote = t('You already have an account with this Google account. You are signed in.');
    }
    store.name = cloud.account().username;
    cloud.startPresence();
  }
  const room = params.get('r');
  const slot = params.get('s');
  if (validKey(params.get('k')) && (slot === 'A' || slot === 'B') && params.get('cam') === '1') cameraMode(params.get('k'), slot);
  else if (validSecret(room) && (slot === 'A' || slot === 'B')) {
    const key = sessionStorage.getItem('dd.key.' + room);
    if (validKey(key)) onlineGame(key, room, slot); else passwordPage(room, slot);
  }
  else home();
}

// ---------- Staging: front-end demo ----------
// Fake matches for the stats page, played out with the real engine.
function demoSeed() {
  if (store.matches.length && localStorage.getItem('dd.seed') === '2') return;
  localStorage.setItem('dd.seed', '2');
  const opp = ['Vincent', 'MaxTreble', 'Lea_180'];
  const out = [];
  let seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let k = 0; k < 12; k++) {
    const start = k % 3 === 1 ? 301 : 501;
    const cfg = newConfig({ names: ['Theo_gtch75', opp[k % 3]], legsToWin: 3, startScore: start });
    const ev = [];
    for (let n = 0; n < 400; n++) {
      const st = compute(cfg, ev);
      if (st.winner !== null) break;
      const rem = st.leg.remaining[st.current];
      const skill = st.current === 0 ? 0.62 : 0.55;
      if (rem <= 40 && rem % 2 === 0 && rnd() < skill) { ev.push({ t: 'tot', v: rem, d: 2, dd: 1 }); continue; }
      let v = Math.round(25 + rnd() * 75 * (skill + 0.4)); if (rnd() < 0.06) v = 140; if (rnd() < 0.02) v = 180;
      if (v > rem - 2) v = Math.max(0, rem - 40);
      ev.push({ t: 'tot', v, d: 3, dd: rem - v <= 40 ? 1 : 0 });
    }
    const st = compute(cfg, ev);
    if (st.winner === null) continue;
    out.push({ id: cfg.id, date: Date.now() - (12 - k) * 86400e3, mode: '501', start, online: k % 2 === 0, names: cfg.names, legsWon: st.legsWon, winner: st.winner, stats: cfg.names.map((_, i) => summarize(st, i)) });
  }
  store.matches = out;
}
function demoGame() {
  const cfg = newConfig({ names: ['Theo_gtch75', 'Vincent'], legsToWin: 3 });
  const ev = [60, 100, 45, 140, 81, 26, 100, 60].map((v) => ({ t: 'tot', v, d: 3, dd: 0 }));
  localStorage.setItem('dd.local', JSON.stringify({ cfg, events: ev }));
  playLocal({ cfg, events: ev });
}
// Staging: auto-score test on the computer. Real connection to the phone (not the demo one), calibration with the mouse.
async function autoLabPage() {
  setBg(false);
  $app.innerHTML = '';
  // A new key on every visit: a reloaded or duplicated tab would otherwise clash with the old one (unavailable-id).
  const key = [...crypto.getRandomValues(new Uint8Array(32))].map((b) => b.toString(16).padStart(2, '0')).join('');
  sessionStorage.setItem('dd.labkey', key);
  const camUrl = `${baseUrl}#lab=1&k=${key}&s=A`;
  const el = h(`<div class="lab-pc">
    <div class="lab-main"><div class="vbox board live-wait" id="labBox"><video id="labVid" autoplay playsinline muted></video><span class="vempty">Scan the QR with the iPhone</span></div></div>
    <aside class="lab-side">
      <h2>Auto score test</h2>
      <div class="lab-qr" id="labQr"><img alt="Phone QR code" src="${qrImg(camUrl)}"><p>Scan with the iPhone, then stand it in its place.</p></div>
      <p class="lab-st" id="labSt">Waiting for the phone</p>
      <label class="lab-zoom" id="labZoomBox" hidden><span>Camera zoom <b id="labZv">1.0×</b></span><input type="range" id="labZoom" min="1" max="3" step="0.1" value="1"></label>
      <p class="lab-st" id="labZn" hidden></p>
      <div class="two"><button class="primary" id="labCal" disabled>Calibrate</button><button class="ghost" id="labOn" disabled>Start</button></div>
      <div class="auto-chips lab-chips"><span>·</span><span>·</span><span>·</span></div>
      <p class="lab-total" id="labTot"></p>
      <p class="lab-st mono" id="labDbg"></p>
      <div class="lab-log" id="labLog"></div>
    </aside></div>`);
  $app.append(el);
  const vid = el.querySelector('#labVid'), st = el.querySelector('#labSt'), chips = [...el.querySelectorAll('.lab-chips span')];
  let darts = [], on = false, net = null;
  const setChips = () => { chips.forEach((c, i) => { c.textContent = darts[i]?.label || '·'; c.classList.toggle('on', !!darts[i]); }); el.querySelector('#labTot').textContent = darts.length ? `Visit: ${darts.reduce((a, d) => a + d.s * d.m, 0)}` : ''; };
  const label = (s, m) => (s === 0 ? 'MISS' : s === 25 ? (m === 2 ? 'BULL' : '25') : (m === 3 ? 'T' : m === 2 ? 'D' : '') + s);
  try {
    net = await realComputer({
      secret: key, slot: 'A', localStream: null,
      onVideo: (kind, stream) => {
        if (kind !== 'myBoard') return;
        vid.srcObject = stream; vid.play().catch(() => {});
        el.querySelector('#labBox').classList.toggle('live', !!stream);
        el.querySelector('#labQr').hidden = !!stream;
        el.querySelector('#labCal').disabled = el.querySelector('#labOn').disabled = !stream;
        st.textContent = stream ? 'Phone connected. Zoom if needed, then Calibrate.' : 'Waiting for the phone';
        if (stream) setTimeout(() => net?.sendCam({ type: 'autozoom' }), 800); // ask the phone what zoom it can do
      },
      onView: (kind, v) => {
        if (kind !== 'myBoard') return;
        vid.style.transformOrigin = `${(v.x * 100).toFixed(1)}% ${(v.y * 100).toFixed(1)}%`;
        vid.style.transform = v.z > 1.01 ? `scale(${v.z.toFixed(3)})` : '';
      },
      onAuto: (mine, a) => {
        if (!mine) return;
        if (a.e === 'zoom') {
          const zb = el.querySelector('#labZoomBox'), zn = el.querySelector('#labZn');
          zb.hidden = !a.ok; zn.hidden = a.ok;
          if (a.ok) { const r = el.querySelector('#labZoom'); r.min = a.min; r.max = a.max; r.value = a.z; el.querySelector('#labZv').textContent = Number(a.z).toFixed(1) + '×'; }
          else zn.textContent = 'This phone does not let the page zoom the camera: move the phone closer instead.';
          return;
        }
        if (a.e === 'dbg') { el.querySelector('#labDbg').textContent = a.text; return; }
        if (a.e === 'state') { on = a.on; el.querySelector('#labOn').textContent = on ? 'Stop' : 'Start'; st.textContent = a.text; return; }
        if (a.e === 'clear') { darts = []; setChips(); st.textContent = 'Board cleared'; return; }
        if (a.e === 'dart') {
          if (darts.length >= 3) darts = [];
          darts.push({ s: a.s, m: a.m, label: label(a.s, a.m) }); setChips();
          const row = h(`<div class="auto-row"><img alt=""><span><b>${esc(label(a.s, a.m))}</b><small>${new Date().toLocaleTimeString()}</small></span></div>`);
          if (a.img) row.querySelector('img').src = a.img; else row.querySelector('img').remove();
          el.querySelector('#labLog').prepend(row);
        }
      },
      onStatus: (s) => { st.textContent = s; },
    });
  } catch (e) { st.textContent = 'Server unreachable: ' + (e.type || e.message); }
  el.querySelector('#labCal').onclick = async () => {
    let last = null; try { last = JSON.parse(localStorage.getItem('dd.labcal') || 'null'); } catch {}
    const pts = await calibrateModal(vid, { initial: validCal(last) ? last : null });
    if (pts) localStorage.setItem('dd.labcal', JSON.stringify(pts));
    if (pts && net?.sendCam({ type: 'autocal', pts })) st.textContent = 'Calibration sent to the phone';
    else if (pts) st.textContent = 'Phone not reachable: calibration not sent';
  };
  let zt = null;
  el.querySelector('#labZoom').oninput = (e) => {
    el.querySelector('#labZv').textContent = Number(e.target.value).toFixed(1) + '×';
    clearTimeout(zt); zt = setTimeout(() => net?.sendCam({ type: 'autozoom', z: Number(e.target.value) }), 150);
  };
  el.querySelector('#labOn').onclick = () => net?.sendCam({ type: 'autoctl', on: !on });
}
function demoBar() {
  const screens = [
    ['Sign in', () => { cloud.signOut(); signInPage(); }],
    ['Profile', () => { sessionStorage.setItem('dd.demo.in', '1'); profilePage(); }],
    ['Menu', () => { sessionStorage.setItem('dd.demo.in', '1'); home(); }],
    ['Game', () => { sessionStorage.setItem('dd.demo.in', '1'); demoGame(); }],
    ['Stats', () => { sessionStorage.setItem('dd.demo.in', '1'); statsPage(); }],
    ['Friends', () => { sessionStorage.setItem('dd.demo.in', '1'); friendsPage(); }],
    ['Admin', () => { sessionStorage.setItem('dd.demo.in', '1'); adminPage(); }],
    ['Duo', () => { sessionStorage.setItem('dd.demo.in', '1'); duoPage(); }],
    ['Auto score', () => { sessionStorage.setItem('dd.demo.in', '1'); autoLabPage(); }],
  ];
  const bar = h(`<nav class="demo-bar" aria-label="Staging screens"><b>Staging</b>${screens.map(([n], i) => `<button data-i="${i}">${n}</button>`).join('')}<button data-x title="Hide">×</button></nav>`);
  bar.addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.hasAttribute('data-x')) { bar.classList.toggle('min'); return; }
    scrollTo(0, 0); screens[+b.dataset.i][1]();
  });
  document.body.append(bar);
}
// Duo view: Théo (host) and Vincent (guest) side by side, Vincent has already accepted the invite.
// Each side is the real app in a frame, scaled down from a 1440×900 computer screen.
const DUO_LINK = 'DuoDemoRoomLink000000A', DUO_KEY = 'd'.repeat(64);
function duoJoin() {
  sessionStorage.setItem('dd.demo.in', '1');
  store.name = cloud.account().username;
  if (AS === 'theo') {
    sessionStorage.setItem('dd.ok.' + DUO_KEY, 'yes'); sessionStorage.setItem('dd.vs.' + DUO_LINK, 'Vincent');
    // Théo set up a 501 first to 3 and Vincent accepted: it starts as soon as both screens are up.
    if (!sessionStorage.getItem('dd.duo.init')) { sessionStorage.setItem('dd.duo.init', '1'); sessionStorage.setItem('dd.pend.' + DUO_KEY, JSON.stringify(newConfig({ names: ['Theo_gtch75', 'Vincent'], legsToWin: 3 }))); }
  }
  onlineGame(DUO_KEY, DUO_LINK, AS === 'theo' ? 'A' : 'B');
}
function duoPage() {
  setBg('calm');
  const src = baseUrl.split('#')[0] + (location.hostname === 'localhost' && !location.search.includes('demo') ? (location.search ? '&' : '?') + 'demo' : '') + '#duo';
  $app.innerHTML = '';
  const el = h(`<div class="duo">
    <div class="duo-pane"><div class="duo-h"><b>Theo_gtch75</b><span>Host</span><button class="ghost" data-r="0">Reload</button></div><div class="duo-fit"><iframe name="duo-theo" title="Theo, host" src="${esc(src)}"></iframe></div></div>
    <div class="duo-pane"><div class="duo-h"><b>Vincent</b><span>Guest · invite accepted</span><button class="ghost" data-r="1">Reload</button></div><div class="duo-fit"><iframe name="duo-vincent" title="Vincent, guest" src="${esc(src)}"></iframe></div></div>
  </div>`);
  const fit = () => el.querySelectorAll('.duo-fit').forEach((f) => { const sc = Math.min(f.clientWidth / 1440, f.clientHeight / 900); f.style.setProperty('--sc', sc.toFixed(4)); });
  el.addEventListener('click', (e) => { const b = e.target.closest('[data-r]'); if (b) el.querySelectorAll('iframe')[+b.dataset.r].contentWindow.location.reload(); });
  $app.append(el);
  new ResizeObserver(fit).observe(el);
  fit();
}
if (DEMO && !AS) { demoSeed(); demoBar(); }

if (!window.isSecureContext || !crypto.subtle) $app.innerHTML = `<div class="page narrow"><div class="empty">${t('This site must be opened over HTTPS.')}</div></div>`;
else if (cloud.isAuthReturn(params)) { history.replaceState(null, '', baseUrl); finishSignIn(params); }
else route();

// Installable app: service worker for offline local games (not on localhost test ports other than the main one).
if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
  navigator.serviceWorker.register('sw.js', { scope: './' }).catch(() => {});
}
