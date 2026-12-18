'use strict';
/* Muscu — suivi d'entraînement (PWA). Toutes les données restent dans le stockage local de l'appareil. */

// ---------- Utilitaires
const $ = (s, el = document) => el.querySelector(s);
const KEY = 'muscu-v1';
const APP_VERSION = 'v7';
const uid = () => Math.random().toString(36).slice(2, 9) + Date.now().toString(36);
const norm = s => String(s || '').trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const num = v => { if (v == null || v === '') return null; const n = parseFloat(String(v).replace(',', '.')); return isFinite(n) ? n : null; };
const fmt = n => n == null || n === '' ? '' : String(Math.round(n * 10) / 10).replace('.', ',');
const round25 = n => Math.round(n / 2.5) * 2.5;
// Epley : 1RM ≈ poids × (1 + reps/30)
const e1rm = (w, r) => (w > 0 && r > 0) ? (r === 1 ? w : w * (1 + r / 30)) : 0;
const repMax = (orm, r) => r === 1 ? orm : orm / (1 + r / 30);

const DAYS = ['Lundi', 'Mardi', 'Mercredi', 'Jeudi', 'Vendredi', 'Samedi', 'Dimanche'];
const DAYS_S = ['Lun', 'Mar', 'Mer', 'Jeu', 'Ven', 'Sam', 'Dim'];
const DAY_KEYS = [['lundi', 'monday', 'lun', 'mon'], ['mardi', 'tuesday', 'mar', 'tue'], ['mercredi', 'wednesday', 'mer', 'wed'],
  ['jeudi', 'thursday', 'jeu', 'thu'], ['vendredi', 'friday', 'ven', 'fri'], ['samedi', 'saturday', 'sam', 'sat'], ['dimanche', 'sunday', 'dim', 'sun']];

// Dates locales au format AAAA-MM-JJ
const pad = n => String(n).padStart(2, '0');
const iso = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const parseISO = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const today = () => iso(new Date());
const addDays = (s, n) => { const d = parseISO(s); d.setDate(d.getDate() + n); return iso(d); };
const wd = s => (parseISO(s).getDay() + 6) % 7; // 0 = lundi
const nextMonday = () => { const t = today(); const w = wd(t); return w === 0 ? t : addDays(t, 7 - w); };
const fmtDate = (s, opts = { weekday: 'short', day: 'numeric', month: 'short' }) => parseISO(s).toLocaleDateString('fr-CA', opts);
const daysBetween = (a, b) => Math.round((parseISO(b) - parseISO(a)) / 86400000);

// ---------- État
const DEFAULT = { blocks: [], workouts: [], current: null, unit: 'kg', rest: 90, timerEnd: null, profile: { maxes: {} } };
let state = load();
function load() {
  try { const st = Object.assign({}, DEFAULT, JSON.parse(localStorage.getItem(KEY) || '{}')); st.profile = st.profile && st.profile.maxes ? st.profile : { maxes: {} }; return st; }
  catch { return { ...DEFAULT }; }
}
function maxFor(name) { const m = state.profile && state.profile.maxes[norm(name)]; return m && m.value > 0 ? m : null; }
function save() { localStorage.setItem(KEY, JSON.stringify(state)); }
if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});

let ui = { tab: state.current ? 'jour' : 'jour', exo: null, calMonth: today().slice(0, 7), calSel: today(), openHist: null, remote: null, blockView: null, histBlock: '', details: new Set() };

// ---------- Blocs et planification
const blockEnd = b => addDays(b.start, b.weeks * 7 - 1);
function blockFor(date) {
  return state.blocks.filter(b => b.start <= date && date <= blockEnd(b)).sort((a, b) => b.start.localeCompare(a.start))[0] || null;
}
function scheduledFor(date) {
  const b = blockFor(date);
  if (!b) return null;
  const s = b.sessions.find(s => s.weekday === wd(date));
  return s ? { block: b, session: s, week: Math.floor(daysBetween(b.start, date) / 7) + 1 } : null;
}
function workoutsOn(date) { return state.workouts.filter(w => w.date === date); }
function findSession(blockId, sessionId) {
  const b = state.blocks.find(b => b.id === blockId);
  return b && b.sessions.find(s => s.id === sessionId);
}

// ---------- Import du programme (texte simple ou JSON)
function dayFromText(t) {
  const words = norm(t).split(/[^a-z]+/);
  for (let i = 0; i < 7; i++) if (DAY_KEYS[i].some(k => words.includes(k))) return i;
  return null;
}
function parseProgram(text) {
  text = text.trim();
  if (!text) return [];
  if (text[0] === '{' || text[0] === '[') {
    const j = JSON.parse(text);
    const arr = Array.isArray(j) ? j : (j.seances || j.sessions || [j]);
    return arr.map(s => ({
      id: uid(), name: s.nom || s.name || 'Séance',
      weekday: s.jour != null ? (typeof s.jour === 'number' ? s.jour : dayFromText(s.jour)) : dayFromText(s.nom || s.name || ''),
      exercises: (s.exercices || s.exercises || []).map(e => ({
        name: e.nom || e.name, sets: parseInt(e.series || e.sets) || 3, reps: String(e.reps || '10'),
        weight: num(e.poids ?? e.weight), note: e.note || '', rest: num(e.repos ?? e.rest) ?? parseRest(e.note)
      }))
    }));
  }
  const out = []; let cur = null; const meta = {};
  for (const raw of text.split(/\r?\n/)) {
    let line = raw.trim().replace(/^(\d+[.)]\s+|[-*•]\s*)/, '').trim();
    if (!line || line.startsWith('//')) continue;
    // Métadonnées du bloc : « nom: … », « debut: 2027-01-04 », « semaines: 8 »
    const mm = !cur && line.match(/^(nom|name|bloc|d[ée]but|start|semaines|weeks|tm|training max)\s*[:=]\s*(.+)$/i);
    if (mm) {
      const k = norm(mm[1]), v = mm[2].trim();
      if (['nom', 'name', 'bloc'].includes(k)) meta.name = v;
      else if (['semaines', 'weeks'].includes(k)) meta.weeks = parseInt(v) || null;
      else if (['tm', 'training max'].includes(k)) meta.tm = num(v.replace('%', '')) || null;
      else { const d = v.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/) || v.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
        if (d) meta.start = d[1].length === 4 ? `${d[1]}-${pad(d[2])}-${pad(d[3])}` : `${d[3]}-${pad(d[2])}-${pad(d[1])}`; }
      continue;
    }
    // Lien vidéo optionnel sur la ligne (YouTube ou autre)
    let url = null; const um = line.match(/https?:\/\/[^\s)]+/);
    if (um) { url = um[0]; line = line.replace(um[0], '').replace(/\(\s*[,;]?\s*\)/, '').replace(/,\s*\)/, ')').replace(/\(\s*,\s*/, '(').replace(/\s+/g, ' ').trim(); }
    // Échauffement : lignes qui commencent par « ~ »
    if (line.startsWith('~')) {
      const t = line.slice(1).trim(); const pm = t.match(/^(.*?)\s*\((.*)\)\s*$/);
      let name = (pm ? pm[1] : t).trim(); const note = pm ? pm[2].trim() : '';
      const minM = (name + ' ' + note).match(/(\d+(?:[.,]\d+)?)\s*min/i);
      name = name.replace(/\s*\d+(?:[.,]\d+)?\s*min\b/i, '').trim() || name;
      if (!cur) { cur = { id: uid(), name: 'Séance ' + (out.length + 1), weekday: null, exercises: [] }; out.push(cur); }
      (cur.warmup = cur.warmup || []).push({ name, note, url, minutes: minM ? num(minM[1]) : null,
        cardio: /treadmill|tapis|bike|v[ée]lo|rameur|rower|elliptique|elliptical|run|course/i.test(name) });
      continue;
    }
    // Prescription par semaine : « Back Squat S1 5x5 @ 70% · S2 5x5 @ 75% · S3-4 5x3 @ 80% (repos 3 min) »
    const WK = /S(\d+)(?:\s*-\s*S?(\d+))?\s*:?\s*(\d+)\s*[x×X*]\s*(\d+(?:\s*-\s*\d+)?)(?:\s*@\s*([\d.,]+)\s*(%|kg|lbs?)?)?/g;
    const first = line.search(/\bS\d+(?:\s*-\s*S?\d+)?\s*:?\s*\d+\s*[x×X*]/);
    if (first > 0) {
      const paren = line.indexOf('(', first);
      const spec = paren > 0 ? line.slice(first, paren) : line.slice(first);
      const note = paren > 0 ? line.slice(paren).replace(/^\(|\)$/g, '').trim() : '';
      const weeks = {}; let mm2;
      while ((mm2 = WK.exec(spec))) {
        const a = +mm2[1], b = mm2[2] ? +mm2[2] : a;
        for (let k = a; k <= b; k++) weeks[k] = { sets: +mm2[3], reps: mm2[4].replace(/\s/g, ''),
          pct: mm2[6] === '%' ? num(mm2[5]) : null, weight: mm2[5] && mm2[6] !== '%' ? num(mm2[5]) : null };
      }
      if (!cur) { cur = { id: uid(), name: 'Séance ' + (out.length + 1), weekday: null, exercises: [] }; out.push(cur); }
      const w1 = weeks[Math.min(...Object.keys(weeks).map(Number))];
      cur.exercises.push({ name: line.slice(0, first).replace(/[\s:–-]+$/, '').trim(), sets: w1.sets, reps: w1.reps, pct: w1.pct, weight: w1.weight,
        weeks, note, rest: parseRest(note), url });
      continue;
    }
    const m = line.match(/^(.*?)[\s:–-]+(\d+)\s*[x×X*]\s*(\d+(?:\s*[-–à]\s*\d+)?)(.*)$/);
    if (m && m[1].replace(/[#\s]/g, '')) {
      if (!cur) { cur = { id: uid(), name: 'Séance ' + (out.length + 1), weekday: null, exercises: [] }; out.push(cur); }
      let rest = m[4] || '';
      const wm = rest.match(/@\s*([\d.,]+)\s*(%)?/);
      const note = rest.replace(/@\s*[\d.,]+\s*(%|kg|lbs?|livres)?/i, '').replace(/^\s*(reps?|rép\.?|répétitions)\b/i, '')
        .replace(/[()[\]]/g, '').replace(/^[\s,;–-]+/, '').trim();
      cur.exercises.push({ name: m[1].replace(/[:–-]+$/, '').trim(), sets: parseInt(m[2]), reps: m[3].replace(/\s/g, '').replace('à', '-').replace('–', '-'), weight: wm && !wm[2] ? num(wm[1]) : null, pct: wm && wm[2] ? num(wm[1]) : null, note, rest: parseRest(note), url });
    } else {
      const full = line.replace(/^#+\s*/, '').replace(/:\s*$/, '').trim();
      const weekday = dayFromText(full);
      // « Lundi - Haut du corps » -> nom « Haut du corps », jour lundi
      const name = weekday != null ? (full.replace(/^\S+\s*[-–:]\s*/, '').trim() || DAYS[weekday]) : full;
      cur = { id: uid(), name: weekday != null && /^\S+\s*[-–:]/.test(full) ? name : full, weekday, exercises: [] };
      out.push(cur);
    }
  }
  const res = out.filter(s => s.exercises.length || (s.warmup && s.warmup.length)); res.meta = meta;
  return res;
}
// Début par défaut d'un nouveau bloc : le lendemain de la fin du dernier bloc, sinon lundi prochain
function defaultStart() {
  const ends = state.blocks.map(blockEnd).sort(); const last = ends[ends.length - 1];
  return last && last >= today() ? addDays(last, 1) : nextMonday();
}
function workoutsInBlock(b) {
  return state.workouts.filter(w => w.blockId ? w.blockId === b.id : (b.start <= w.date && w.date <= blockEnd(b)));
}
// Dépôt GitHub qui héberge l'app (ex. termitemorin.github.io/muscu -> termitemorin/muscu)
function repoInfo() {
  const h = location.hostname;
  if (h.endsWith('.github.io')) return { owner: h.split('.')[0], repo: location.pathname.split('/').filter(Boolean)[0] || h };
  return { owner: 'termitemorin', repo: 'muscu' };
}
async function loadRemote() {
  const { owner, repo } = repoInfo();
  ui.remote = 'loading'; render();
  try {
    const r = await fetch(`https://api.github.com/repos/${owner}/${repo}/contents/programmes?ref=main&t=${Date.now()}`, { cache: 'no-store' });
    if (r.status === 404) throw new Error('Le dossier « programmes » est introuvable dans ton dépôt.');
    if (!r.ok) throw new Error(`GitHub a répondu ${r.status}. Réessaie dans quelques minutes.`);
    const list = (await r.json()).filter(f => f.type === 'file' && /\.txt$/i.test(f.name));
    const files = await Promise.all(list.map(async f => {
      const text = await (await fetch(f.download_url, { cache: 'no-store' })).text();
      let sessions = []; try { sessions = parseProgram(text); } catch {}
      return { name: f.name, sha: f.sha, text, sessions, meta: sessions.meta || {} };
    }));
    ui.remote = { files: files.sort((a, b) => a.name.localeCompare(b.name)) };
  } catch (err) { ui.remote = { error: err.message || 'Connexion impossible.' }; }
  render();
}
function importBlock(sessions, opts) {
  const m = sessions.meta || {};
  const existing = opts.source && state.blocks.find(b => b.source === opts.source);
  if (existing) {
    // Mise à jour d'un bloc déjà importé : on garde son id (et l'historique lié) et les ids des séances de même nom
    for (const s of sessions) { const old = existing.sessions.find(o => norm(o.name) === norm(s.name)); if (old) s.id = old.id; }
    Object.assign(existing, { name: m.name || existing.name, start: m.start || existing.start, weeks: m.weeks || existing.weeks, tm: m.tm || null, sessions, sha: opts.sha });
    save(); return existing;
  }
  const b = { id: uid(), name: opts.name || m.name || `Bloc ${state.blocks.length + 1}`, start: opts.start || m.start || defaultStart(),
    weeks: Math.max(1, opts.weeks || m.weeks || 4), tm: m.tm || null, sessions, source: opts.source || null, sha: opts.sha || null };
  state.blocks.push(b); save(); return b;
}
function importedToast(sessions) {
  const unassigned = sessions.filter(s => s.weekday == null).length;
  toast(`${sessions.length} séance(s) importée(s)` + (unassigned ? ` · assigne un jour aux ${unassigned} séance(s) sans jour` : ' ✓'));
}

const AI_PROMPT = `Convertis mon programme d'entraînement dans ce format exact, sans autre texte :

# Lundi - Nom de la séance
Nom de l'exercice 4x8
Nom de l'exercice 3x10-12 @ 40 (repos 90 s, note optionnelle)

Option : "tm: 90%" en tête de fichier = les % sont calculés sur un training max (90 % du 1RM).
Charges en % du 1RM, différentes chaque semaine : "Back Squat S1 5x5 @ 70% · S2 5x5 @ 75% · S3-4 5x3 @ 80% (repos 3 min)". Un seul % pour tout le bloc : "Bench Press 5x5 @ 75%".
Échauffement : lignes qui commencent par "~", ex. "~ Treadmill 5 min" ou "~ Mobility (squat x10, inchworm x5)".
Lien vidéo optionnel : ajoute une URL YouTube à la fin de la ligne.

Règles : une ligne "# Jour - Nom" par séance (jour de la semaine en français), puis une ligne par exercice avec séries x répétitions. "@ 40" = poids de départ en kg (optionnel). Parenthèses = note ; écris le temps de repos sous la forme « repos 90 s » ou « repos 2 min » pour régler le minuteur.

Mon programme :
`;

// Temps de repos lu dans la note : « repos 90 s », « repos 2 min », « repos 1:30 », « repos 1min30 », « repos 2' »
function parseRest(note) {
  const m = String(note || '').match(/repos\s*:?\s*(\d+)\s*(?:(:|min|mn|m|')\s*(\d{1,2})?|(s|sec|secondes?|"))?/i);
  if (!m) return null;
  const a = parseInt(m[1]);
  if (m[2]) return a * 60 + (parseInt(m[3]) || 0);
  return a <= 10 && !m[4] ? a * 60 : a; // « repos 3 » = 3 min
}
const fmtRest = s => s >= 60 ? `${Math.floor(s / 60)} min${s % 60 ? ' ' + pad(s % 60) : ''}` : `${s} s`;

// ---------- Historique et statistiques
function exerciseSessions(name) {
  const k = norm(name); const res = [];
  for (const w of state.workouts) for (const e of w.exercises) {
    if (norm(e.name) !== k || !e.sets.length) continue;
    let best = 0, top = 0, vol = 0, bestSet = null;
    for (const s of e.sets) {
      const v = e1rm(s.weight || 0, s.reps || 0);
      if (v > best) { best = v; bestSet = s; }
      top = Math.max(top, s.weight || 0); vol += (s.weight || 0) * (s.reps || 0);
    }
    res.push({ date: w.date, ts: w.startedAt || 0, wid: w.id, sets: e.sets, best, top, vol, bestSet, name: e.name });
  }
  return res.sort((a, b) => a.date.localeCompare(b.date) || a.ts - b.ts);
}
function lastPerf(name) { const s = exerciseSessions(name); return s[s.length - 1] || null; }
function bestE1(name) { return exerciseSessions(name).reduce((m, s) => Math.max(m, s.best), 0); }
function allExercises() {
  const map = new Map();
  for (const w of state.workouts) for (const e of w.exercises) if (e.sets.length) {
    const k = norm(e.name); const prev = map.get(k);
    if (!prev || w.date >= prev.date) map.set(k, { name: e.name, date: w.date });
  }
  return [...map.values()].sort((a, b) => b.date.localeCompare(a.date));
}
const setsStr = sets => sets.map(s => `${fmt(s.weight)}×${s.reps}`).join(' · ');

function lastWarmup(name) {
  const k = norm(name);
  for (let i = state.workouts.length - 1; i >= 0; i--) {
    const w = (state.workouts[i].warmup || []).find(x => norm(x.name) === k && x.speed != null);
    if (w) return { ...w, date: state.workouts[i].date };
  }
  return null;
}
const videoUrl = (name, url) => url || `https://www.youtube.com/results?search_query=${encodeURIComponent(name + ' how to')}`;
function detailsBlock(key, name, url, extra) {
  const open = ui.details.has(key);
  return `<button class="btn ghost small" data-action="details" data-key="${key}" style="padding-left:0">${open ? 'Moins de détails ▴' : 'Plus de détails ▾'}</button>
    ${open ? `<div class="details">${extra || ''}<a class="btn small" href="${esc(videoUrl(name, url))}" target="_blank" rel="noopener">▶︎ ${url ? 'Voir la vidéo' : 'Vidéos sur YouTube'}</a></div>` : ''}`;
}

function specFor(e, week) {
  if (e.weeks && Object.keys(e.weeks).length) {
    const ks = Object.keys(e.weeks).map(Number).sort((a, b) => a - b);
    const k = ks.filter(k => k <= (week || 1)).pop() ?? ks[0];
    return { ...e.weeks[k], week: k };
  }
  return { sets: e.sets, reps: e.reps, pct: e.pct ?? null, weight: e.weight ?? null };
}
const specStr = sp => `${sp.sets}×${sp.reps}${sp.pct ? ` @ ${fmt(sp.pct)} %` : sp.weight ? ` @ ${fmt(sp.weight)}` : ''}`;
function weekOf(block, date) { return block ? Math.min(block.weeks, Math.max(1, Math.floor(daysBetween(block.start, date) / 7) + 1)) : null; }
// 1RM de référence : celui du profil, sinon le meilleur 1RM estimé des 3 dernières séances
function refMax(name) {
  const m = maxFor(name); if (m) return { value: m.value, src: 'profil' };
  const s = exerciseSessions(name).slice(-3); const v = Math.max(0, ...s.map(x => x.best));
  return v ? { value: v, src: 'estimé' } : null;
}

// ---------- Séance en cours
function startWorkout(sessionRef, date) {
  if (state.current && !confirm('Une séance est déjà en cours. La remplacer ?')) return;
  const s = sessionRef || { name: 'Séance libre', exercises: [] };
  state.current = {
    id: uid(), name: s.name, date: date || today(), startedAt: Date.now(),
    blockId: sessionRef ? sessionRef.blockId : null, sessionId: sessionRef ? sessionRef.id : null,
    week: sessionRef ? weekOf(state.blocks.find(b => b.id === sessionRef.blockId), date || today()) : null,
    exercises: s.exercises.map(e => newExercise(e, sessionRef ? weekOf(state.blocks.find(b => b.id === sessionRef.blockId), date || today()) : null, sessionRef ? (state.blocks.find(b => b.id === sessionRef.blockId) || {}).tm : null)),
    warmup: (s.warmup || []).map(w => ({ ...w, done: false, speed: null, duration: w.minutes }))
  };
  save(); ui.tab = 'jour'; ui.details.clear(); render(); window.scrollTo(0, 0);
}
function newExercise(e, week, tm) {
  const last = lastPerf(e.name); const sp = specFor(e, week);
  const n = sp.sets || (last ? last.sets.length : 3);
  return { name: e.name, target: sp.sets ? `${sp.sets}×${sp.reps}` : '', reps: sp.reps || '', tw: sp.weight ?? null, pct: sp.pct ?? null, tm: sp.pct && tm ? tm : null, week: e.weeks ? sp.week : null, note: e.note || '', url: e.url || null, rest: e.rest ?? parseRest(e.note),
    sets: Array.from({ length: n }, () => ({ weight: null, reps: null, done: false })) };
}
function suggested(ex) {
  if (!ex.pct) return null;
  const m = refMax(ex.name); if (!m) return null;
  const base = ex.tm ? m.value * ex.tm / 100 : m.value;
  return { weight: round25(base * ex.pct / 100), src: m.src, max: m.value, base };
}
function placeholders(ex, j) {
  const last = lastPerf(ex.name);
  const ls = last ? (last.sets[j] || last.sets[last.sets.length - 1]) : null;
  const sug = suggested(ex);
  const w = sug ? sug.weight : ls ? ls.weight : ex.tw;
  const r = parseInt(ex.reps) || (ls ? ls.reps : null);
  return { w, r };
}
function finishWorkout() {
  const c = state.current; if (!c) return;
  const exercises = c.exercises.map(e => ({
    name: e.name, target: e.target,
    sets: e.sets.filter(s => s.done || (s.reps > 0 && s.weight != null)).map(s => ({ weight: s.weight ?? 0, reps: s.reps || 0 }))
      .filter(s => s.reps > 0)
  })).filter(e => e.sets.length);
  if (!exercises.length) {
    if (confirm('Aucune série remplie. Abandonner la séance ?')) { state.current = null; save(); render(); }
    return;
  }
  const records = exercises.filter(e => {
    const prev = bestE1(e.name); const now = Math.max(...e.sets.map(s => e1rm(s.weight, s.reps)));
    return prev > 0 && now > prev + 0.01;
  }).map(e => e.name);
  state.workouts.push({ id: c.id, name: c.name, date: c.date, startedAt: c.startedAt, duration: Math.round((Date.now() - c.startedAt) / 60000),
    blockId: c.blockId, sessionId: c.sessionId, exercises,
    warmup: (c.warmup || []).filter(w => w.done || w.speed != null).map(w => ({ name: w.name, speed: w.speed, duration: w.duration })) });
  state.workouts.sort((a, b) => a.date.localeCompare(b.date) || (a.startedAt || 0) - (b.startedAt || 0));
  state.current = null; state.timerEnd = null; save();
  ui.tab = 'historique'; ui.openHist = c.id; render(); window.scrollTo(0, 0);
  toast(records.length ? `Séance enregistrée 💪 Nouveau record : ${records.join(', ')} !` : 'Séance enregistrée 💪');
}

// ---------- Minuterie de repos
let timerInt = null;
function startTimer(sec) { state.timerEnd = Date.now() + sec * 1000; save(); renderTimer(); }
function renderTimer() {
  const el = $('#timer');
  if (!state.timerEnd || !state.current) { el.classList.add('hidden'); clearInterval(timerInt); timerInt = null; return; }
  const left = Math.round((state.timerEnd - Date.now()) / 1000);
  const a = Math.abs(left);
  el.classList.remove('hidden'); el.classList.toggle('over', left <= 0);
  el.innerHTML = `<span>⏱️</span><span class="t">${left < 0 ? '+' : ''}${Math.floor(a / 60)}:${pad(a % 60)}</span>
    <button class="btn small" data-action="timer-add">+30 s</button><button class="btn small" data-action="timer-stop">OK</button>`;
  if (!timerInt) timerInt = setInterval(renderTimer, 500);
}

// ---------- Vues
function render() {
  document.querySelectorAll('.tab').forEach(b => b.classList.toggle('active', b.dataset.tab === ui.tab));
  const v = { jour: state.current ? viewWorkout : viewToday, calendrier: viewCalendar, progres: ui.exo ? viewExercise : viewProgress,
    historique: viewHistory, programme: viewProgramme, profil: viewProfil }[ui.tab];
  $('#main').innerHTML = v();
  renderTimer();
}

function sessionCard(sch, date, highlight) {
  const s = sch.session; const done = workoutsOn(date).some(w => w.sessionId === s.id);
  return `<div class="card ${highlight ? 'hl' : ''}">
    <div class="row between"><h3>${esc(s.name)}</h3>${done ? '<span class="pill good">Fait ✓</span>' : `<span class="pill accent">Semaine ${sch.week}/${sch.block.weeks}</span>`}</div>
    <p class="muted small">${s.exercises.map(e => esc(e.name)).join(' · ')}</p>
    ${done ? '' : `<button class="btn primary block" data-action="start" data-block="${sch.block.id}" data-session="${s.id}" data-date="${date}">Commencer</button>`}
  </div>`;
}

function viewToday() {
  const t = today(); const sch = scheduledFor(t); const b = blockFor(t);
  let h = `<h1>Aujourd'hui</h1><p class="muted">${fmtDate(t, { weekday: 'long', day: 'numeric', month: 'long' })}</p>`;
  if (!state.blocks.length) {
    return h + `<div class="empty"><p>Aucun programme pour l'instant.</p>
      <button class="btn primary" data-action="goto" data-tab="programme">Importer mon programme</button></div>
      <button class="btn block" data-action="start-free">Séance libre</button>`;
  }
  if (sch) h += sessionCard(sch, t, true);
  else h += `<div class="card"><p>${b ? 'Repos aujourd\'hui 😴' : 'Aucun bloc actif aujourd\'hui.'}</p></div>`;
  // Prochaine séance prévue
  for (let i = 1; i <= 14 && !sch; i++) {
    const d = addDays(t, i); const n = scheduledFor(d);
    if (n) { h += `<p class="muted small">Prochaine séance : <b>${esc(n.session.name)}</b>, ${fmtDate(d)}</p>`; break; }
  }
  const blk = b || state.blocks[state.blocks.length - 1];
  const others = blk.sessions.filter(s => !sch || s.id !== sch.session.id);
  if (others.length) {
    h += `<h2>Autres séances du bloc</h2>`;
    for (const s of others) h += `<div class="card row between"><div><h3>${esc(s.name)}</h3><span class="muted small">${s.weekday != null ? DAYS[s.weekday] : 'Jour non assigné'} · ${s.exercises.length} exercices</span></div>
      <button class="btn small" data-action="start" data-block="${blk.id}" data-session="${s.id}" data-date="${t}">Faire</button></div>`;
  }
  return h + `<button class="btn block" data-action="start-free">Séance libre</button>`;
}

function viewWorkout() {
  const c = state.current; const u = state.unit;
  let h = `<div class="row between"><h1 style="margin-bottom:0">${esc(c.name)}</h1></div>
    <p class="muted small">${fmtDate(c.date, { weekday: 'long', day: 'numeric', month: 'long' })} · commencée à ${new Date(c.startedAt).toLocaleTimeString('fr-CA', { hour: '2-digit', minute: '2-digit' })}</p>`;
  if (c.warmup && c.warmup.length) {
    const nd = c.warmup.filter(w => w.done).length;
    h += `<div class="card"><div class="row between"><h3>🔥 Échauffement</h3><span class="pill ${nd === c.warmup.length ? 'good' : ''}">${nd}/${c.warmup.length}</span></div>`;
    c.warmup.forEach((w, k) => {
      const last = w.cardio ? lastWarmup(w.name) : null;
      h += `<div class="wu ${w.done ? 'done' : ''}">
        <div class="row between"><div class="grow"><b>${k + 1}. ${esc(w.name)}</b>${w.minutes && !w.cardio ? ` <span class="muted small">${fmt(w.minutes)} min</span>` : ''}
          ${w.note ? `<br><span class="muted small">${esc(w.note)}</span>` : ''}</div>
          <button class="chk" data-action="wu-check" data-k="${k}">✓</button></div>
        ${w.cardio ? `<div class="row"><div class="grow"><label>Vitesse (km/h)</label><input inputmode="decimal" data-wu="${k}" data-f="speed" value="${fmt(w.speed)}" placeholder="${last ? fmt(last.speed) : ''}"></div>
          <div class="grow"><label>Durée (min)</label><input inputmode="decimal" data-wu="${k}" data-f="duration" value="${fmt(w.duration)}"></div></div>
          ${last ? `<div class="last">Dernière fois (${fmtDate(last.date)}) : ${fmt(last.speed)} km/h${last.duration ? ` · ${fmt(last.duration)} min` : ''}</div>` : ''}` : ''}
        ${detailsBlock('wu-' + k, w.name, w.url)}
      </div>`;
    });
    h += `</div>`;
  }
  c.exercises.forEach((ex, i) => {
    const last = lastPerf(ex.name); const best = bestE1(ex.name);
    const todayBest = Math.max(0, ...ex.sets.filter(s => s.done).map(s => e1rm(s.weight || 0, s.reps || 0)));
    h += `<div class="card" id="ex-${i}">
      <div class="ex-head"><h3>${esc(ex.name)}</h3><span class="row">${ex.target ? `<span class="pill">${ex.week ? `S${ex.week} · ` : ''}${esc(ex.target)}${ex.pct ? ` @ ${fmt(ex.pct)} %${ex.tm ? ' TM' : ''}` : ex.tw ? ' @ ' + fmt(ex.tw) : ''}</span>` : ''}${ex.rest ? `<span class="pill">⏱️ ${fmtRest(ex.rest)}</span>` : ''}</span></div>
      ${(() => { const n = ex.rest ? ex.note.replace(/repos\s*:?\s*\d+\s*(:\s*\d+|min\s*\d*|mn|m|'|s|sec|secondes?|")?/i, '').replace(/^[\s,;–-]+|[\s,;–-]+$/g, '') : ex.note; return n ? `<p class="muted small">${esc(n)}</p>` : ''; })()}
      ${ex.pct ? (() => { const sg = suggested(ex); return sg
        ? `<div class="sug">Suggéré : <b>${fmt(sg.weight)} ${u}</b> <span class="muted small">(${ex.tm ? `${fmt(ex.pct)} % du training max ${fmt(round25(sg.base))} ${u} = ${fmt(ex.tm)} % de ton 1RM ${sg.src} ${fmt(round25(sg.max))} ${u}` : `${fmt(ex.pct)} % de ${fmt(round25(sg.max))} ${u}, 1RM ${sg.src}`})</span></div>`
        : `<div class="sug"><span class="muted small">Entre ton 1RM dans </span><button class="btn ghost small" data-action="goto" data-tab="profil" style="padding:0">Profil</button><span class="muted small"> pour voir le poids suggéré.</span></div>`; })() : ''}
      <div class="last">${last ? `Dernière fois (${fmtDate(last.date)}) : ${setsStr(last.sets)}` : 'Première fois 🎉'}</div>
      <div class="e1">${best ? `1RM estimé record : ${fmt(round25(best))} ${u}` : ''}${todayBest ? `${best ? ' · ' : ''}aujourd'hui : <b>${fmt(round25(todayBest))} ${u}</b>${todayBest > best + 0.01 && best ? ' 🔥' : ''}` : ''}</div>
      <table class="sets"><tr><th>#</th><th>Poids (${u})</th><th>Reps</th><th></th></tr>
      ${ex.sets.map((s, j) => { const p = placeholders(ex, j); return `<tr class="${s.done ? 'done' : ''}">
        <td class="n">${j + 1}</td>
        <td><input inputmode="decimal" data-ex="${i}" data-set="${j}" data-f="weight" value="${fmt(s.weight)}" placeholder="${fmt(p.w)}"></td>
        <td><input inputmode="numeric" data-ex="${i}" data-set="${j}" data-f="reps" value="${s.reps ?? ''}" placeholder="${p.r ?? ''}"></td>
        <td><button class="chk" data-action="check" data-ex="${i}" data-set="${j}">✓</button></td></tr>`; }).join('')}
      </table>
      <div class="row between" style="margin-top:6px">
        <div class="row"><button class="btn ghost" data-action="add-set" data-ex="${i}">+ Série</button><button class="btn ghost" data-action="del-set" data-ex="${i}">− Série</button></div>
        <button class="btn ghost" data-action="del-ex" data-ex="${i}" style="color:var(--muted)">Retirer</button>
      </div>
      ${detailsBlock('ex-' + i, ex.name, ex.url, (() => {
        const hist = exerciseSessions(ex.name).slice(-3).reverse();
        return (ex.note ? `<p class="small">${esc(ex.note)}</p>` : '') + (hist.length ? `<p class="small muted">${hist.map(x => `${fmtDate(x.date)} : ${setsStr(x.sets)}`).join('<br>')}</p>` : '');
      })())}</div>`;
  });
  h += `<button class="btn block" data-action="add-ex">+ Ajouter un exercice</button>
    <button class="btn primary block" data-action="finish" style="margin-top:18px">Terminer la séance</button>
    <button class="btn danger block" data-action="cancel">Abandonner</button>`;
  return h;
}

function viewCalendar() {
  const [y, m] = ui.calMonth.split('-').map(Number);
  const first = new Date(y, m - 1, 1); const start = addDays(iso(first), -((first.getDay() + 6) % 7));
  const t = today();
  let h = `<div class="row between"><button class="btn ghost" data-action="cal-prev">‹</button>
    <h1 style="margin:0;font-size:22px;text-transform:capitalize">${first.toLocaleDateString('fr-CA', { month: 'long', year: 'numeric' })}</h1>
    <button class="btn ghost" data-action="cal-next">›</button></div>
    <div class="cal" style="margin-top:10px">${DAYS_S.map(d => `<div class="dow">${d}</div>`).join('')}`;
  for (let i = 0; i < 42; i++) {
    const d = addDays(start, i); const dt = parseISO(d);
    if (i >= 35 && dt.getMonth() !== m - 1) break;
    const sch = scheduledFor(d); const done = workoutsOn(d);
    const cls = ['day', dt.getMonth() !== m - 1 && 'out', blockFor(d) && 'inblock', d === t && 'today', d === ui.calSel && 'sel'].filter(Boolean).join(' ');
    h += `<div class="${cls}" data-action="cal-day" data-date="${d}"><span class="d">${dt.getDate()}</span>
      ${done.map(w => `<span class="s done">✓ ${esc(w.name)}</span>`).join('')}
      ${sch && !done.some(w => w.sessionId === sch.session.id) ? `<span class="s">${esc(sch.session.name)}</span>` : ''}</div>`;
  }
  h += `</div>`;
  // Détail du jour sélectionné
  const d = ui.calSel; const sch = scheduledFor(d); const done = workoutsOn(d);
  h += `<h2 style="text-transform:capitalize">${fmtDate(d, { weekday: 'long', day: 'numeric', month: 'long' })}</h2>`;
  if (sch) {
    h += `<p class="muted small">${esc(sch.block.name)} · semaine ${sch.week}/${sch.block.weeks}</p>`;
    h += sessionCard(sch, d, d === t);
    h += `<div class="card"><table class="tbl">${sch.session.exercises.map(e => { const sp = specFor(e, sch.week); const sg = sp.pct ? suggested({ name: e.name, pct: sp.pct, tm: sch.block.tm }) : null; const l = lastPerf(e.name);
      return `<tr><td>${esc(e.name)}</td><td>${esc(specStr(sp))}</td><td class="muted">${sg ? fmt(sg.weight) + ' ' + state.unit : l ? fmt(l.top) + ' ' + state.unit : ''}</td></tr>`; }).join('')}</table></div>`;
  } else if (!done.length) h += `<p class="muted">Rien de prévu.</p>`;
  for (const w of done) h += workoutCard(w, true);
  return h;
}

function workoutCard(w, open) {
  return `<div class="card"><div class="row between" data-action="hist-toggle" data-id="${w.id}">
    <div><h3>${esc(w.name)}</h3><span class="muted small">${fmtDate(w.date, { weekday: 'long', day: 'numeric', month: 'long' })}${w.duration ? ` · ${w.duration} min` : ''}</span></div>
    <span class="muted">${open ? '▾' : '▸'}</span></div>
    ${open && w.warmup && w.warmup.some(x => x.speed != null) ? `<p class="small muted" style="margin-top:8px">Échauffement : ${w.warmup.filter(x => x.speed != null).map(x => `${esc(x.name)} ${fmt(x.speed)} km/h${x.duration ? ` · ${fmt(x.duration)} min` : ''}`).join(', ')}</p>` : ''}
    ${open ? `<table class="tbl" style="margin-top:8px">${w.exercises.map(e => `<tr><td><b>${esc(e.name)}</b><br><span class="muted small">${setsStr(e.sets)}</span></td>
      <td class="small" style="text-align:right">${fmt(round25(Math.max(...e.sets.map(s => e1rm(s.weight, s.reps)))))}<br><span class="muted">1RM est.</span></td></tr>`).join('')}</table>
      <div class="row between"><span></span><button class="btn danger small" data-action="del-workout" data-id="${w.id}">Supprimer</button></div>` : ''}
  </div>`;
}

function viewHistory() {
  if (!state.workouts.length) return `<h1>Historique</h1><div class="empty">Aucune séance enregistrée pour l'instant.</div>`;
  const blocks = [...state.blocks].sort((a, b) => b.start.localeCompare(a.start)).filter(b => workoutsInBlock(b).length);
  const fb = blocks.find(b => b.id === ui.histBlock);
  const ws = [...(fb ? workoutsInBlock(fb) : state.workouts)].reverse();
  const last7 = state.workouts.filter(w => daysBetween(w.date, today()) < 7).length;
  const chips = blocks.length ? `<div class="row wrap" style="margin-bottom:6px">${[{ id: '', name: 'Tout' }, ...blocks].map(b =>
    `<button class="btn small ${ui.histBlock === b.id ? 'primary' : ''}" data-action="hist-block" data-block="${b.id}">${esc(b.name)}</button>`).join('')}</div>` : '';
  return `<h1>Historique</h1><p class="muted">${state.workouts.length} séances au total · ${last7} ces 7 derniers jours</p>` + chips
    + (fb ? `<button class="btn ghost" data-action="block-view" data-block="${fb.id}">📊 Voir le bilan de ${esc(fb.name)}</button>` : '')
    + ws.map(w => workoutCard(w, ui.openHist === w.id)).join('');
}

function viewProgress() {
  const ex = allExercises();
  if (!ex.length) return `<h1>Progrès</h1><div class="empty">Termine une première séance pour voir ta progression.</div>`;
  return `<h1>Progrès</h1><div class="card">${ex.map(e => {
    const s = exerciseSessions(e.name); const l = s[s.length - 1]; const p = s[s.length - 2]; const best = Math.max(...s.map(x => x.best));
    const diff = p ? l.best - p.best : 0;
    return `<div class="list-item" data-action="exo" data-name="${esc(e.name)}"><div><b>${esc(e.name)}</b><br>
      <span class="muted small">${s.length} séance${s.length > 1 ? 's' : ''} · dernière ${fmtDate(l.date)}</span></div>
      <div style="text-align:right"><b>${fmt(round25(best))} ${state.unit}</b><br><span class="small ${diff > 0 ? 'up' : diff < 0 ? 'down' : 'muted'}">${p ? (diff > 0 ? '▲' : diff < 0 ? '▼' : '=') + ' ' + fmt(Math.abs(diff)) : '1RM est.'}</span></div></div>`;
  }).join('')}</div>`;
}

function chart(points, series) {
  const W = 340, H = 180, P = { l: 34, r: 10, t: 12, b: 22 };
  const vals = series.flatMap(s => points.map(p => p[s.key])).filter(v => v > 0);
  if (points.length < 2) return `<p class="muted small">Le graphique apparaîtra après 2 séances.</p>`;
  let min = Math.min(...vals), max = Math.max(...vals); const pad_ = Math.max(2.5, (max - min) * 0.1); min -= pad_; max += pad_;
  const t0 = parseISO(points[0].date).getTime(), t1 = parseISO(points[points.length - 1].date).getTime() || t0 + 1;
  const x = d => P.l + (W - P.l - P.r) * ((parseISO(d).getTime() - t0) / Math.max(1, t1 - t0));
  const yv = v => P.t + (H - P.t - P.b) * (1 - (v - min) / (max - min));
  let g = '';
  for (let i = 0; i <= 3; i++) { const v = min + (max - min) * i / 3; g += `<line x1="${P.l}" x2="${W - P.r}" y1="${yv(v)}" y2="${yv(v)}" stroke="#2e333e"/><text x="2" y="${yv(v) + 3}">${Math.round(v)}</text>`; }
  g += `<text x="${P.l}" y="${H - 4}">${fmtDate(points[0].date, { day: 'numeric', month: 'short' })}</text><text x="${W - P.r}" y="${H - 4}" text-anchor="end">${fmtDate(points[points.length - 1].date, { day: 'numeric', month: 'short' })}</text>`;
  for (const s of series) {
    const pts = points.filter(p => p[s.key] > 0).map(p => `${x(p.date).toFixed(1)},${yv(p[s.key]).toFixed(1)}`);
    g += `<polyline fill="none" stroke="${s.color}" stroke-width="2.5" stroke-linejoin="round" points="${pts.join(' ')}"/>`;
    g += pts.map(pt => `<circle cx="${pt.split(',')[0]}" cy="${pt.split(',')[1]}" r="3" fill="${s.color}"/>`).join('');
  }
  return `<svg viewBox="0 0 ${W} ${H}" width="100%">${g}</svg>
    <div class="row small">${series.map(s => `<span><span style="color:${s.color}">●</span> ${s.label}</span>`).join('&nbsp;&nbsp;')}</div>`;
}

function viewExercise() {
  const s = exerciseSessions(ui.exo); const u = state.unit;
  if (!s.length) { ui.exo = null; return viewProgress(); }
  const bestS = s.reduce((a, b) => b.best > a.best ? b : a);
  const topS = s.reduce((a, b) => b.top > a.top ? b : a);
  const orm = bestS.best;
  // 1RM actuel = meilleur des 3 dernières séances (plus représentatif que le record absolu)
  const recent = Math.max(...s.slice(-3).map(x => x.best));
  return `<button class="btn ghost" data-action="exo-back">‹ Progrès</button>
    <h1>${esc(s[0].name)}</h1>
    <div class="row">
      <div class="card grow"><div class="muted small">1RM estimé (récent)</div><div class="big">${fmt(round25(recent))} ${u}</div></div>
      <div class="card grow"><div class="muted small">Record 1RM estimé</div><div class="big">${fmt(round25(orm))} ${u}</div><div class="muted small">${fmtDate(bestS.date)} · ${fmt(bestS.bestSet.weight)}×${bestS.bestSet.reps}</div></div>
    </div>
    <div class="card">${chart(s, [{ key: 'best', label: '1RM estimé', color: '#ff7a1a' }, { key: 'top', label: 'Charge max', color: '#6aa6ff' }])}</div>
    <h2>Charges estimées</h2>
    <div class="card"><table class="tbl"><tr><th>Reps</th><th>Charge max estimée</th><th>% 1RM</th></tr>
      ${[1, 2, 3, 5, 6, 8, 10, 12].map(r => `<tr><td>${r}</td><td>${fmt(round25(repMax(recent, r)))} ${u}</td><td class="muted">${Math.round(100 / (1 + (r === 1 ? 0 : r / 30)))} %</td></tr>`).join('')}
    </table><p class="muted small">Formule d'Epley, basée sur ton 1RM estimé récent.</p></div>
    <h2>Records</h2>
    <div class="card"><p>Charge la plus lourde : <b>${fmt(topS.top)} ${u}</b> <span class="muted small">(${fmtDate(topS.date)})</span></p>
      <p>Meilleur volume : <b>${fmt(Math.max(...s.map(x => x.vol)))} ${u}</b> <span class="muted small">(séries × reps × poids)</span></p></div>
    <h2>Séances</h2>
    <div class="card"><table class="tbl">${[...s].reverse().map(x => `<tr><td class="small">${fmtDate(x.date)}</td><td class="small">${setsStr(x.sets)}</td><td class="small" style="text-align:right">${fmt(round25(x.best))}</td></tr>`).join('')}</table></div>`;
}

function viewRemote() {
  const r = ui.remote;
  let h = `<div class="card"><p class="small muted">Dépose tes programmes en fichiers <code>.txt</code> dans le dossier <code>programmes</code> de ton dépôt GitHub (depuis ton ordi, ou demande à Claude), puis charge-les ici.</p>`;
  if (r === 'loading') h += `<p class="muted">Chargement…</p>`;
  else if (r && r.error) h += `<p class="down small">${esc(r.error)}</p>`;
  else if (r && r.files) {
    if (!r.files.length) h += `<p class="muted small">Aucun fichier .txt dans le dossier programmes.</p>`;
    for (const f of r.files) {
      const b = state.blocks.find(b => b.source === f.name);
      const status = !b ? '' : b.sha === f.sha ? '<span class="pill good">Importé ✓</span>' : '<span class="pill accent">Modifié</span>';
      h += `<div class="list-item"><div class="grow"><b>${esc(f.meta.name || f.name.replace(/\.txt$/i, ''))}</b> ${status}<br>
        <span class="muted small">${f.sessions.length} séance(s)${f.meta.weeks ? ` · ${f.meta.weeks} sem.` : ''}${f.meta.start ? ` · début ${fmtDate(f.meta.start)}` : ''}</span></div>
        ${!b ? `<button class="btn small primary" data-action="remote-import" data-name="${esc(f.name)}">Importer</button>`
          : b.sha !== f.sha ? `<button class="btn small" data-action="remote-import" data-name="${esc(f.name)}">Mettre à jour</button>` : ''}</div>`;
    }
  }
  return h + `<button class="btn block" data-action="remote-list">${r && r.files ? '↻ Actualiser' : 'Charger un programme'}</button></div>`;
}

function viewBlock(b) {
  const u = state.unit; const t = today(); const ws = workoutsInBlock(b);
  const until = t < blockEnd(b) ? t : blockEnd(b);
  let planned = 0;
  for (let d = b.start; d <= until; d = addDays(d, 1)) if (b.sessions.some(s => s.weekday === wd(d))) planned++;
  // Progression par exercice dans le bloc : 1re séance vs meilleure séance
  const ex = new Map();
  for (const w of ws) for (const e of w.exercises) {
    const best = Math.max(0, ...e.sets.map(s => e1rm(s.weight, s.reps))); if (!best) continue;
    const k = norm(e.name); const x = ex.get(k) || { name: e.name, first: best, last: best, best: 0, n: 0 };
    x.last = best; x.best = Math.max(x.best, best); x.n++; ex.set(k, x);
  }
  let h = `<button class="btn ghost" data-action="block-back">‹ Programme</button><h1>${esc(b.name)}</h1>
    <p class="muted">Du ${fmtDate(b.start, { day: 'numeric', month: 'long', year: 'numeric' })} au ${fmtDate(blockEnd(b), { day: 'numeric', month: 'long', year: 'numeric' })} · ${b.weeks} semaines</p>
    <div class="row"><div class="card grow"><div class="muted small">Séances faites</div><div class="big">${ws.length}${planned ? `<span class="muted" style="font-size:16px"> / ${planned} prévues</span>` : ''}</div></div>
    <div class="card grow"><div class="muted small">Assiduité</div><div class="big">${planned ? Math.round(100 * Math.min(1, ws.length / planned)) + ' %' : '—'}</div></div></div>`;
  if (ex.size) {
    h += `<h2>Progression dans le bloc</h2><div class="card"><table class="tbl"><tr><th>Exercice</th><th>Début</th><th>Meilleur</th><th></th></tr>`;
    for (const x of ex.values()) {
      const pct = x.first ? (x.best / x.first - 1) * 100 : 0;
      h += `<tr data-action="exo" data-name="${esc(x.name)}"><td>${esc(x.name)}</td><td>${fmt(round25(x.first))}</td><td><b>${fmt(round25(x.best))}</b></td>
        <td class="small ${pct > 0.5 ? 'up' : 'muted'}">${pct > 0.5 ? '+' + Math.round(pct) + ' %' : '='}</td></tr>`;
    }
    h += `</table><p class="muted small">1RM estimé en ${u}. Touche un exercice pour son graphique.</p></div>`;
  }
  h += `<h2>Séances du bloc</h2>` + (ws.length ? [...ws].reverse().map(w => workoutCard(w, ui.openHist === w.id)).join('') : `<p class="muted">Aucune séance enregistrée dans ce bloc.</p>`);
  return h;
}

function viewProgramme() {
  const bv = ui.blockView && state.blocks.find(b => b.id === ui.blockView);
  if (bv) return viewBlock(bv);
  ui.blockView = null;
  let h = `<h1>Programme</h1><h2>Charger un programme</h2>` + viewRemote();
  const t = today();
  if (state.blocks.length) {
    h += `<h2>Mes blocs</h2>`;
    for (const b of [...state.blocks].sort((a, b) => b.start.localeCompare(a.start))) {
      const active = b.start <= t && t <= blockEnd(b);
      h += `<div class="card ${active ? 'hl' : ''}">
        <div class="row between"><h3>${esc(b.name)}</h3>${active ? '<span class="pill accent">En cours</span>' : b.start > t ? '<span class="pill">À venir</span>' : '<span class="pill">Terminé</span>'}</div>
        <div class="row wrap" style="margin-top:6px">
          <div class="grow"><label>Début</label><input type="date" data-bf="start" data-block="${b.id}" value="${b.start}"></div>
          <div style="width:110px"><label>Semaines</label><input type="number" inputmode="numeric" min="1" max="52" data-bf="weeks" data-block="${b.id}" value="${b.weeks}"></div>
        </div>
        <p class="muted small">Du ${fmtDate(b.start)} au ${fmtDate(blockEnd(b))}</p>
        ${b.sessions.map(s => `<div class="list-item"><div class="grow"><b>${esc(s.name)}</b><br><span class="muted small">${s.exercises.map(e => `${esc(e.name)} ${e.weeks ? `S1–S${Math.max(...Object.keys(e.weeks).map(Number))} (${esc(specStr(specFor(e, 1)))}…)` : esc(specStr(e))}`).join(' · ')}</span></div>
          <select style="width:120px;margin-left:8px" data-sf="weekday" data-block="${b.id}" data-session="${s.id}">
            <option value="">—</option>${DAYS.map((d, i) => `<option value="${i}" ${s.weekday === i ? 'selected' : ''}>${d}</option>`).join('')}
          </select></div>`).join('')}
        <div class="row between"><button class="btn small" data-action="block-view" data-block="${b.id}">📊 Bilan du bloc (${workoutsInBlock(b).length} séances)</button>
        <button class="btn danger small" data-action="del-block" data-block="${b.id}">Supprimer</button></div>
      </div>`;
    }
  }
  h += `<h2>${state.blocks.length ? 'Ou coller un nouveau bloc' : 'Ou coller mon programme'}</h2>
    <div class="card">
      <p class="small muted">Colle ton programme : une ligne « # Jour - Nom » par séance, puis une ligne par exercice avec séries x reps.</p>
      <pre># Lundi - Haut du corps
Développé couché 4x6-8 @ 80
Rowing barre 4x8
Élévations latérales 3x12-15 (repos 60 s)

# Jeudi - Bas du corps
Squat 4x5
Soulevé de terre roumain 3x8</pre>
      <button class="btn small" data-action="copy-prompt">📋 Copier une consigne pour ChatGPT / Claude</button>
      <label>Programme</label>
      <textarea id="imp-text" placeholder="Colle ton programme ici…"></textarea>
      <button class="btn small" data-action="paste">Coller depuis le presse-papiers</button>
      <label>Nom du bloc</label><input id="imp-name" value="Bloc ${state.blocks.length + 1}">
      <div class="row"><div class="grow"><label>Début</label><input id="imp-start" type="date" value="${defaultStart()}"></div>
        <div style="width:110px"><label>Semaines</label><input id="imp-weeks" type="number" inputmode="numeric" value="4" min="1" max="52"></div></div>
      <button class="btn primary block" data-action="import">Créer le bloc</button>
    </div>
    <p class="muted small" style="text-align:center">Tes 1RM, réglages et sauvegardes sont dans l'onglet Profil. · Muscu ${APP_VERSION}</p>`;
  return h;
}

function viewProfil() {
  const u = state.unit;
  // Exercices avec un % prescrit dans un bloc + ceux déjà dans le profil
  const names = new Map();
  for (const b of [...state.blocks].sort((a, b) => b.start.localeCompare(a.start))) for (const se of b.sessions) for (const e of se.exercises)
    if (e.pct || (e.weeks && Object.values(e.weeks).some(w => w.pct))) names.set(norm(e.name), e.name);
  for (const [k, m] of Object.entries(state.profile.maxes)) if (!names.has(k)) names.set(k, m.name);
  let h = `<h1>Profil</h1><h2>Mes 1RM</h2>
    <div class="card"><p class="small muted">Entre ton 1RM (ou un 1RM estimé) pour chaque mouvement. L'app s'en sert pour suggérer les poids des exercices en % du programme.</p>`;
  if (!names.size) h += `<p class="muted small">Aucun exercice en % dans tes blocs pour l'instant. Tu peux en ajouter un ci-dessous.</p>`;
  for (const [k, name] of names) {
    const m = state.profile.maxes[k]; const s = exerciseSessions(name).slice(-3); const est = Math.max(0, ...s.map(x => x.best));
    h += `<div class="list-item" style="flex-wrap:wrap"><div class="grow"><b>${esc(name)}</b><br><span class="muted small">${m && m.date ? `mis à jour le ${fmtDate(m.date)}` : 'pas encore entré'}</span>
        ${est ? `<br><span class="small">1RM estimé récent : <b>${fmt(round25(est))} ${u}</b></span> ${!m || Math.abs(m.value - round25(est)) > 0.1 ? `<button class="btn ghost small" data-action="use-est" data-name="${esc(name)}" data-v="${round25(est)}" style="padding:0 4px">Utiliser</button>` : ''}` : ''}</div>
      <div style="width:120px"><input inputmode="decimal" data-max="${esc(name)}" value="${m && m.value ? fmt(m.value) : ''}" placeholder="1RM (${u})"></div></div>`;
  }
  h += `<div class="row" style="margin-top:10px"><input id="new-max-name" placeholder="Autre exercice (ex. Front Squat)" class="grow"><button class="btn small" data-action="add-max">Ajouter</button></div></div>
    <h2>Réglages</h2>
    <div class="card">
      <div class="row"><div class="grow"><label>Unité</label><select id="set-unit"><option value="kg" ${u === 'kg' ? 'selected' : ''}>kg</option><option value="lb" ${u === 'lb' ? 'selected' : ''}>lb</option></select></div>
      <div class="grow"><label>Repos par défaut (s)</label><input id="set-rest" type="number" inputmode="numeric" value="${state.rest}"></div></div>
    </div>
    <h2>Sauvegarde</h2>
    <div class="card"><p class="small muted">Tes données restent sur ce téléphone. Exporte une sauvegarde de temps en temps (Fichiers, iCloud Drive…).</p>
      <button class="btn block" data-action="export">Exporter mes données</button>
      <label for="imp-file" class="btn block" style="text-align:center;color:var(--text);font-size:16px">Restaurer une sauvegarde</label>
      <input id="imp-file" type="file" accept="application/json,.json" class="hidden">
    </div>
    <p class="muted small" style="text-align:center">Muscu ${APP_VERSION} · ${state.workouts.length} séances enregistrées</p>`;
  return h;
}
function setMax(name, value) {
  const k = norm(name);
  if (value == null || value <= 0) delete state.profile.maxes[k];
  else state.profile.maxes[k] = { name, value, date: today() };
  save();
}

// ---------- Interactions
function toast(msg) {
  const el = $('#toast'); el.textContent = msg; el.classList.remove('hidden');
  clearTimeout(toast.t); toast.t = setTimeout(() => el.classList.add('hidden'), 3500);
}

document.addEventListener('click', async e => {
  const tabBtn = e.target.closest('.tab');
  if (tabBtn) { ui.tab = tabBtn.dataset.tab; if (ui.tab === 'progres') ui.exo = null; if (ui.tab === 'programme') ui.blockView = null; render(); window.scrollTo(0, 0); return; }
  const a = e.target.closest('[data-action]'); if (!a) return;
  const d = a.dataset; const c = state.current;
  switch (d.action) {
    case 'goto': ui.tab = d.tab; render(); break;
    case 'start': { const s = findSession(d.block, d.session); if (s) startWorkout({ ...s, blockId: d.block }, d.date === today() || d.date < today() ? d.date : today()); break; }
    case 'start-free': startWorkout(null); break;
    case 'wu-check': {
      const w = c.warmup[d.k];
      if (!w.done && w.cardio && w.speed == null) { const l = lastWarmup(w.name); if (l) w.speed = l.speed; }
      w.done = !w.done; save(); render(); break;
    }
    case 'use-est': setMax(d.name, num(d.v)); toast(`1RM ${d.name} : ${fmt(num(d.v))} ${state.unit}`); render(); break;
    case 'add-max': { const n = $('#new-max-name').value.trim(); if (n) { state.profile.maxes[norm(n)] = { name: n, value: 0, date: null }; save(); render(); } break; }
    case 'details': ui.details.has(d.key) ? ui.details.delete(d.key) : ui.details.add(d.key); render(); break;
    case 'check': {
      const ex = c.exercises[d.ex]; const s = ex.sets[d.set];
      if (!s.done) {
        const p = placeholders(ex, +d.set);
        if (s.weight == null && p.w != null) s.weight = p.w;
        if (s.reps == null && p.r != null) s.reps = p.r;
        s.done = true; startTimer(ex.rest || state.rest);
      } else s.done = false;
      save(); render(); break;
    }
    case 'add-set': { const ex = c.exercises[d.ex]; const l = ex.sets[ex.sets.length - 1]; ex.sets.push({ weight: l ? l.weight : null, reps: null, done: false }); save(); render(); break; }
    case 'del-set': { const ex = c.exercises[d.ex]; if (ex.sets.length > 1) ex.sets.pop(); save(); render(); break; }
    case 'del-ex': if (confirm(`Retirer ${c.exercises[d.ex].name} de cette séance ?`)) { c.exercises.splice(d.ex, 1); save(); render(); } break;
    case 'add-ex': {
      const known = allExercises().map(x => x.name).slice(0, 12).join(', ');
      const name = prompt('Nom de l\'exercice' + (known ? `\n(déjà faits : ${known})` : ''));
      if (name && name.trim()) { c.exercises.push(newExercise({ name: name.trim() })); save(); render(); }
      break;
    }
    case 'finish': finishWorkout(); break;
    case 'cancel': if (confirm('Abandonner cette séance ? Les séries saisies seront perdues.')) { state.current = null; state.timerEnd = null; save(); render(); } break;
    case 'timer-add': state.timerEnd += 30000; save(); renderTimer(); break;
    case 'timer-stop': state.timerEnd = null; save(); renderTimer(); break;
    case 'cal-prev': case 'cal-next': {
      const [y, m] = ui.calMonth.split('-').map(Number); const nd = new Date(y, m - 1 + (d.action === 'cal-next' ? 1 : -1), 1);
      ui.calMonth = iso(nd).slice(0, 7); render(); break;
    }
    case 'cal-day': ui.calSel = d.date; render(); break;
    case 'hist-toggle': if (ui.tab !== 'calendrier') { ui.openHist = ui.openHist === d.id ? null : d.id; render(); } break;
    case 'del-workout': if (confirm('Supprimer cette séance de l\'historique ?')) { state.workouts = state.workouts.filter(w => w.id !== d.id); save(); render(); } break;
    case 'exo': ui.exo = d.name; ui.tab = 'progres'; render(); window.scrollTo(0, 0); break;
    case 'exo-back': ui.exo = null; render(); break;
    case 'del-block': if (confirm('Supprimer ce bloc ? Les séances déjà faites restent dans l\'historique.')) { state.blocks = state.blocks.filter(b => b.id !== d.block); save(); render(); } break;
    case 'paste': try { $('#imp-text').value = await navigator.clipboard.readText(); } catch { toast('Colle le texte directement dans la zone (appui long › Coller).'); } break;
    case 'copy-prompt': try { await navigator.clipboard.writeText(AI_PROMPT); toast('Consigne copiée : colle-la dans ChatGPT ou Claude avec ton programme.'); } catch { toast('Copie impossible sur cet appareil.'); } break;
    case 'import': {
      let sessions;
      try { sessions = parseProgram($('#imp-text').value); } catch { toast('Format non reconnu.'); break; }
      if (!sessions.length) { toast('Aucun exercice trouvé. Vérifie le format (ex. « Squat 4x8 »).'); break; }
      importBlock(sessions, { name: $('#imp-name').value.trim(), start: $('#imp-start').value, weeks: parseInt($('#imp-weeks').value) });
      importedToast(sessions); render(); window.scrollTo(0, 0); break;
    }
    case 'remote-list': loadRemote(); break;
    case 'remote-import': {
      const f = ui.remote && ui.remote.files && ui.remote.files.find(f => f.name === d.name); if (!f) break;
      const sessions = parseProgram(f.text);
      if (!sessions.length) { toast('Aucun exercice trouvé dans ce fichier.'); break; }
      importBlock(sessions, { source: f.name, sha: f.sha }); importedToast(sessions); render(); window.scrollTo(0, 0); break;
    }
    case 'block-view': ui.blockView = d.block; ui.tab = 'programme'; render(); window.scrollTo(0, 0); break;
    case 'block-back': ui.blockView = null; render(); break;
    case 'hist-block': ui.histBlock = d.block; render(); break;
    case 'export': {
      const blob = new Blob([JSON.stringify({ app: 'muscu', version: 1, exportedAt: new Date().toISOString(), ...state, current: null }, null, 1)], { type: 'application/json' });
      const file = new File([blob], `muscu-sauvegarde-${today()}.json`, { type: 'application/json' });
      if (navigator.canShare && navigator.canShare({ files: [file] })) { try { await navigator.share({ files: [file], title: 'Sauvegarde Muscu' }); } catch {} }
      else { const url = URL.createObjectURL(blob); const l = document.createElement('a'); l.href = url; l.download = file.name; l.click(); setTimeout(() => URL.revokeObjectURL(url), 2000); }
      break;
    }
  }
});

document.addEventListener('input', e => {
  const t = e.target; const c = state.current;
  if (t.dataset.max != null) { setMax(t.dataset.max, num(t.value)); return; }
  if (t.dataset.wu != null && c) { c.warmup[t.dataset.wu][t.dataset.f] = num(t.value); save(); return; }
  if (t.dataset.f && c) {
    const s = c.exercises[t.dataset.ex].sets[t.dataset.set];
    s[t.dataset.f] = t.dataset.f === 'reps' ? (parseInt(t.value) || null) : num(t.value);
    save();
  }
});

document.addEventListener('change', async e => {
  const t = e.target;
  if (t.dataset.bf) {
    const b = state.blocks.find(b => b.id === t.dataset.block);
    if (t.dataset.bf === 'start' && t.value) b.start = t.value;
    if (t.dataset.bf === 'weeks') b.weeks = Math.max(1, parseInt(t.value) || 1);
    save(); render();
  } else if (t.dataset.sf) {
    const s = findSession(t.dataset.block, t.dataset.session); s.weekday = t.value === '' ? null : +t.value; save(); render();
  } else if (t.id === 'set-unit') { state.unit = t.value; save(); }
  else if (t.id === 'set-rest') { state.rest = Math.max(10, parseInt(t.value) || 90); save(); }
  else if (t.id === 'imp-file' && t.files[0]) {
    try {
      const j = JSON.parse(await t.files[0].text());
      if (!Array.isArray(j.workouts) || !Array.isArray(j.blocks)) throw new Error();
      if (!confirm(`Restaurer ${j.workouts.length} séances et ${j.blocks.length} blocs ? Les données actuelles seront remplacées.`)) return;
      state = Object.assign({}, DEFAULT, { blocks: j.blocks, workouts: j.workouts, unit: j.unit || 'kg', rest: j.rest || 90, profile: j.profile || { maxes: {} } });
      save(); toast('Sauvegarde restaurée ✓'); render();
    } catch { toast('Fichier de sauvegarde invalide.'); }
  }
});

document.addEventListener('visibilitychange', () => { if (!document.hidden) render(); });
render();
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
