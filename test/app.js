// Soirée films — application (étape 1)
{
const CFG = {
  tmdbKey: '3cec9c1b5efd8809678b1f5f99a4329a',
  supaUrl: 'https://uulxfdsyxdkrjntndpql.supabase.co',
  supaKey: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InV1bHhmZHN5eGRrcmpudG5kcHFsIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTY2NjQ4MzQsImV4cCI6MjExMjI0MDgzNH0.bQaPva7OjIATJJOIIDeERVTkCxc9tXyvL-0v3aAtq6Q'
};
const IMG = 'https://image.tmdb.org/t/p/';
const COULEURS = ['#e4572e', '#2e86ab', '#76b041', '#f2a541', '#a14ebf', '#e84a8a', '#17bebb', '#8d99ae'];
const ACTIFS = ['propositions', 'vote', 'resultat', 'en_cours'];
const STALE = 12 * 3600e3;

const $ = s => document.querySelector(s);
const app = $('#app'), modalEl = $('#modal'), bannerEl = $('#banner');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const enc = encodeURIComponent;
const store = {
  get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* rien */ } }
};

const S = {
  me: null, profils: [], abos: [], providers: null, tab: 'liste', filtre: 'dispo',
  liste: [], mesIds: new Set(), films: {}, hist: [], actives: [],
  sorties: { type: 'now', page: 1, items: [], fin: false }, recherche: { q: '', items: [] },
  soireeId: null, soireeSig: '', timers: {}, skipNotes: new Set(), modalOpen: false
};

/* ---------- Accès aux données ---------- */
const DB = {
  async req(method, path, body, prefer) {
    const headers = { apikey: CFG.supaKey, Authorization: 'Bearer ' + CFG.supaKey, 'Content-Type': 'application/json' };
    if (prefer) headers.Prefer = prefer;
    const r = await fetch(CFG.supaUrl + '/rest/v1/' + path, { method, headers, body: body ? JSON.stringify(body) : undefined });
    const t = await r.text();
    if (!r.ok) throw new Error('Base de données (' + r.status + ') : ' + t.slice(0, 200));
    return t ? JSON.parse(t) : null;
  },
  sel(t, q = '') { return this.req('GET', t + '?' + q); },
  ins(t, rows) { return this.req('POST', t, rows, 'return=representation'); },
  ups(t, rows, conflict) { return this.req('POST', t + '?on_conflict=' + conflict, rows, 'return=representation,resolution=merge-duplicates'); },
  upd(t, q, patch) { return this.req('PATCH', t + '?' + q, patch, 'return=representation'); },
  del(t, q) { return this.req('DELETE', t + '?' + q); }
};

async function TMDB(path, params = {}) {
  const u = new URL('https://api.themoviedb.org/3' + path);
  u.searchParams.set('api_key', CFG.tmdbKey);
  u.searchParams.set('language', 'fr-FR');
  Object.entries(params).forEach(([k, v]) => u.searchParams.set(k, v));
  const r = await fetch(u);
  if (!r.ok) throw new Error('TMDB (' + r.status + ')');
  return r.json();
}

/* ---------- Films et disponibilités ---------- */
const CATS = [['flatrate', 'abonnement'], ['free', 'gratuit'], ['ads', 'gratuit avec pub'], ['rent', 'location'], ['buy', 'achat']];

function compactOffres(fr) {
  if (!fr) return {};
  const m = a => (a || []).map(p => ({ id: p.provider_id, n: p.provider_name, l: p.logo_path }));
  return { link: fr.link, flatrate: m(fr.flatrate), free: m(fr.free), ads: m(fr.ads), rent: m(fr.rent), buy: m(fr.buy) };
}

function diffOffres(a, b) {
  const parts = [];
  CATS.forEach(([k, lab]) => {
    const av = (a[k] || []).map(p => p.n), bv = (b[k] || []).map(p => p.n);
    bv.filter(n => !av.includes(n)).forEach(n => parts.push('+ ' + n + ' (' + lab + ')'));
    av.filter(n => !bv.includes(n)).forEach(n => parts.push('− ' + n + ' (' + lab + ')'));
  });
  return parts.join(' · ');
}

function pickVideo(d) {
  const v = ((d.videos && d.videos.results) || []).filter(x => x.site === 'YouTube');
  const sc = x => (x.type === 'Trailer' ? 4 : x.type === 'Teaser' ? 2 : 0) + (x.iso_639_1 === 'fr' ? 3 : 0) + (x.official ? 1 : 0);
  v.sort((a, b) => sc(b) - sc(a));
  return v[0] ? v[0].key : null;
}

function rowFromTmdb(d) {
  const wp = d['watch/providers'];
  return {
    tmdb_id: d.id, titre: d.title, titre_original: d.original_title,
    sortie: d.release_date || null, affiche: d.poster_path, duree: d.runtime || null,
    resume: d.overview, genres: (d.genres || []).map(g => g.name).join(', '),
    video: pickVideo(d), offres: compactOffres(wp && wp.results && wp.results.FR),
    offres_maj: new Date().toISOString()
  };
}

async function getFilm(id, refresh = false) {
  id = +id;
  let f = S.films[id];
  if (!f) { const r = await DB.sel('films', 'tmdb_id=eq.' + id); f = r[0]; if (f) S.films[id] = f; }
  const stale = !f || !f.offres_maj || Date.now() - new Date(f.offres_maj) > STALE;
  if (f && !stale && !refresh) return f;
  const d = await TMDB('/movie/' + id, { append_to_response: 'watch/providers,videos', include_video_language: 'fr,en,null' });
  const row = rowFromTmdb(d);
  if (f && f.offres && f.offres_maj) {
    const resume = diffOffres(f.offres, row.offres);
    if (resume) await DB.ins('historique_offres', [{ tmdb_id: id, resume, avant: f.offres, apres: row.offres }]);
  }
  const saved = await DB.ups('films', [row], 'tmdb_id');
  S.films[id] = (saved && saved[0]) || row;
  return S.films[id];
}

async function filmsEnCache(ids) {
  const manquants = [...new Set(ids)].filter(id => !S.films[id]);
  if (manquants.length) (await DB.sel('films', 'tmdb_id=in.(' + manquants.join(',') + ')')).forEach(f => { S.films[f.tmdb_id] = f; });
}

const dedupe = a => a.filter((p, i) => a.findIndex(q => q.id === p.id) === i);
function fmtDate(s) { if (!s) return ''; const [y, m, d] = String(s).slice(0, 10).split('-'); return d + '/' + m + '/' + y; }
function fmtJour(ts) { const d = new Date(ts); return d.toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' }); }
function fmtHeure(ts) { return new Date(ts).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }); }
function dateLocale(s) { if (!s) return null; const [y, m, d] = String(s).slice(0, 10).split('-'); return new Date(+y, m - 1, +d); }

function statut(f) {
  const o = (f && f.offres) || {};
  const inAbo = (o.flatrate || []).filter(p => S.abos.includes(p.id));
  if (inAbo.length) return { code: 'abo', label: 'Sur nos abonnements', provs: inAbo, rang: 0 };
  const free = dedupe([...(o.free || []), ...(o.ads || [])]);
  if (free.length) return { code: 'gratuit', label: 'Gratuit', provs: free, rang: 1 };
  if ((o.flatrate || []).length) return { code: 'autre', label: 'Autre plateforme', provs: o.flatrate, rang: 2 };
  const pay = dedupe([...(o.rent || []), ...(o.buy || [])]);
  if (pay.length) return { code: 'payant', label: 'Location / achat', provs: pay, rang: 3 };
  const s = dateLocale(f && f.sortie), now = new Date();
  if (s && s > now) return { code: 'salle', label: 'Sortie le ' + fmtDate(f.sortie), provs: [], rang: 4 };
  if (s && now - s < 150 * 864e5) return { code: 'salle', label: 'Au cinéma', provs: [], rang: 4 };
  return { code: 'indispo', label: 'Pas dispo en streaming', provs: [], rang: 5 };
}
const dispo = f => ['abo', 'gratuit'].includes(statut(f).code);

const RECHERCHE = [
  [/netflix/i, t => 'https://www.netflix.com/search?q=' + enc(t)],
  [/prime video/i, t => 'https://www.primevideo.com/search?phrase=' + enc(t)],
  [/^arte/i, t => 'https://www.arte.tv/fr/search/?q=' + enc(t)],
  [/disney/i, t => 'https://www.disneyplus.com/search?q=' + enc(t)],
  [/apple tv/i, t => 'https://tv.apple.com/fr/search?term=' + enc(t)]
];
function lienPlateforme(p, f) {
  for (const [re, fn] of RECHERCHE) if (re.test(p.n)) return fn(f.titre);
  return lienOffres(f);
}
const lienOffres = f => (f.offres && f.offres.link) || 'https://www.themoviedb.org/movie/' + f.tmdb_id + '/watch?locale=FR';

/* ---------- Petits morceaux d'interface ---------- */
const poster = (path, size = 'w185') => path ? '<img src="' + IMG + size + esc(path) + '" alt="" loading="lazy">' : '<div class="ph"></div>';
const logo = p => p.l ? '<img class="logo" src="' + IMG + 'w92' + esc(p.l) + '" alt="' + esc(p.n) + '" title="' + esc(p.n) + '">' : '';
const profil = id => S.profils.find(p => p.id === id) || { nom: '?', couleur: '#555' };
const av = (p, cls = '') => '<span class="av ' + cls + '" style="background:' + esc(p.couleur) + '">' + esc((p.nom || '?')[0].toUpperCase()) + '</span>';
const BCLS = { abo: 'b-abo', gratuit: 'b-gratuit', autre: 'b-autre', payant: 'b-payant', salle: 'b-salle', indispo: 'b-payant' };
function badgeStatut(f) {
  const st = statut(f);
  return '<span class="badge ' + BCLS[st.code] + '">' + esc(st.label) + '</span>' + st.provs.slice(0, 4).map(logo).join('');
}
function annee(f) { return f && f.sortie ? String(f.sortie).slice(0, 4) : ''; }
const rangTxt = r => r === 1 ? '1er' : r + 'e';

function propositionsDe(tmdbId) {
  const out = [];
  S.hist.forEach(s => ((s.resultat && s.resultat.final) || []).forEach(c => { if (c.tmdb_id === +tmdbId) out.push({ soiree: s, ...c }); }));
  return out;
}
function badgeProp(tmdbId) {
  const p = propositionsDe(tmdbId);
  if (!p.length) return '';
  return '<span class="badge b-prop">Proposé ' + p.length + '× (' + p.map(x => rangTxt(x.rang)).join(', ') + ')</span>';
}

function toast(msg) {
  const t = document.createElement('div');
  t.className = 'toast'; t.textContent = msg;
  document.body.appendChild(t);
  setTimeout(() => t.remove(), 2600);
}
function erreur(e) { console.error(e); toast(e.message || 'Erreur'); }

function openModal(html) {
  if (!S.modalOpen) { try { history.pushState({ m: 1 }, ''); } catch (e) { /* rien */ } }
  S.modalOpen = true;
  modalEl.innerHTML = '<div class="sheet-bg" data-act="fond"><div class="sheet" role="dialog">' +
    '<button class="icon-btn close" data-act="fermer" aria-label="Fermer">✕</button>' + html + '</div></div>';
}
function closeModal(fromPop) {
  modalEl.innerHTML = '';
  if (S.modalOpen && !fromPop) { S.modalOpen = false; try { history.back(); } catch (e) { /* rien */ } }
  S.modalOpen = false;
}
window.addEventListener('popstate', () => { if (S.modalOpen) closeModal(true); });

/* ---------- Démarrage ---------- */
async function loadProviders() {
  if (S.providers) return S.providers;
  const r = await TMDB('/watch/providers/movie', { watch_region: 'FR' });
  S.providers = (r.results || []).sort((a, b) => ((a.display_priorities || {}).FR ?? 999) - ((b.display_priorities || {}).FR ?? 999));
  return S.providers;
}

async function loadBase() {
  S.profils = await DB.sel('profils', 'order=cree_le');
  const r = await DB.sel('reglages', 'cle=eq.abonnements');
  if (r.length) S.abos = r[0].valeur || [];
  else {
    await loadProviders();
    S.abos = S.providers.filter(p => /^(netflix|canal\+|amazon prime video|arte)$/i.test(p.provider_name)).map(p => p.provider_id);
    await DB.ups('reglages', [{ cle: 'abonnements', valeur: S.abos }], 'cle');
  }
  await loadHist();
}
async function loadHist() {
  S.hist = await DB.sel('soirees', 'etat=in.(en_cours,terminee)&select=id,resultat,gagnant_tmdb,gagnant_profil,cree_le,lancee_le&order=cree_le.desc');
}

async function init() {
  if (/\/test\//.test(location.pathname)) { document.querySelector('header h1').innerHTML = 'Soirée <span style="color:var(--gold)">TEST</span>'; document.title = 'TEST Soirée films'; }
  try { await loadBase(); }
  catch (e) { app.innerHTML = '<div class="err">Impossible de charger les données. ' + esc(e.message) + '</div>'; return; }
  const id = store.get('sf_me');
  S.me = S.profils.find(p => p.id === id && p.actif) || null;
  if (!S.me) showProfils(); else startApp();
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
}

function showProfils() {
  clearInterval(S.timers.soiree); clearInterval(S.timers.veille);
  $('#top').hidden = true; $('#tabs').hidden = true; bannerEl.innerHTML = '';
  const ps = S.profils.filter(p => p.actif);
  app.innerHTML = '<div style="padding-top:8vh;text-align:center"><h1>Qui regarde ?</h1>' +
    '<p class="muted">Choisis ton profil sur cet appareil.</p></div>' +
    '<div class="profils">' + ps.map(p => '<button data-act="choisir" data-id="' + p.id + '">' + av(p, 'lg') + esc(p.nom) +
      (p.invite ? '<span class="small muted">invité</span>' : '') + '</button>').join('') +
    '<button data-act="nouveau-profil"><span class="av lg" style="background:var(--bg3)">+</span>Nouveau profil</button></div>';
}

async function startApp() {
  $('#top').hidden = false; $('#tabs').hidden = false;
  $('#me-chip').innerHTML = av(S.me) + '<span>' + esc(S.me.nom) + '</span>';
  await chargerMesIds();
  go(S.tab === 'soiree' ? 'soirees' : S.tab);
  veille();
  clearInterval(S.timers.veille);
  S.timers.veille = setInterval(veille, 20000);
}

async function chargerMesIds() {
  const r = await DB.sel('liste', 'profil_id=eq.' + S.me.id + '&select=tmdb_id,vu');
  S.mesIds = new Set(r.map(x => x.tmdb_id));
}

function go(tab) {
  S.tab = tab;
  clearInterval(S.timers.soiree);
  document.querySelectorAll('#tabs button').forEach(b => b.classList.toggle('on', b.dataset.tab === tab));
  window.scrollTo(0, 0);
  drawBanner();
  ({ liste: renderListe, sorties: renderSorties, chercher: renderChercher, soirees: renderSoirees, reglages: renderReglages }[tab] || renderListe)();
}

/* ---------- Veille : soirées en cours et notes à donner ---------- */
async function veille() {
  if (!S.me) return;
  try {
    const r = await DB.sel('participants', 'profil_id=eq.' + S.me.id + '&select=soiree_id,soirees(*)');
    const mes = r.map(x => x.soirees).filter(Boolean);
    S.actives = mes.filter(s => ACTIFS.includes(s.etat));
    drawBanner();
    const now = Date.now();
    const dues = mes.filter(s => ['en_cours', 'terminee'].includes(s.etat) && s.fin_prevue && s.mode_vote === 'telephones' &&
      now > new Date(s.fin_prevue).getTime() + 30 * 60e3 && now - new Date(s.lancee_le).getTime() < 7 * 864e5 && !S.skipNotes.has(s.id));
    if (!dues.length || S.modalOpen) return;
    const notes = await DB.sel('notes', 'profil_id=eq.' + S.me.id + '&soiree_id=in.(' + dues.map(s => s.id).join(',') + ')');
    const s = dues.find(d => !notes.some(n => n.soiree_id === d.id));
    if (s) { S.skipNotes.add(s.id); await filmsEnCache([s.gagnant_tmdb]); modalNote(s, S.me.id); }
  } catch (e) { console.warn(e); }
}

function drawBanner() {
  if (S.tab === 'soiree' || !S.actives.length) { bannerEl.innerHTML = ''; return; }
  const ETAT = { propositions: 'Propositions en cours', vote: 'Vote en cours', resultat: 'Résultat disponible', en_cours: 'Film en cours' };
  bannerEl.innerHTML = S.actives.map(s => '<button class="banner" data-act="ouvrir-soiree" data-id="' + s.id + '">' +
    '<span style="font-size:26px">🎬</span><span style="flex:1"><b>Soirée films : ' + ETAT[s.etat] + '</b>' +
    '<span class="small">Tu es invité·e. Touche pour rejoindre.</span></span>›</button>').join('');
}

/* ---------- Ma liste ---------- */
const FILTRES = [['dispo', 'Dispo pour nous'], ['ailleurs', 'Ailleurs'], ['attente', 'En attente'], ['tous', 'Tous'], ['vus', 'Vus']];
function filtrer(r) {
  const f = S.films[r.tmdb_id], c = statut(f).code;
  if (S.filtre === 'vus') return r.vu;
  if (r.vu) return false;
  if (S.filtre === 'dispo') return c === 'abo' || c === 'gratuit';
  if (S.filtre === 'ailleurs') return c === 'autre' || c === 'payant';
  if (S.filtre === 'attente') return c === 'salle' || c === 'indispo';
  return true;
}

async function renderListe() {
  app.innerHTML = '<div class="loader">Chargement de ta liste…</div>';
  try {
    const rows = await DB.sel('liste', 'profil_id=eq.' + S.me.id + '&select=*,films(*)&order=ajoute_le.desc');
    rows.forEach(r => { if (r.films) S.films[r.tmdb_id] = r.films; });
    S.liste = rows; S.mesIds = new Set(rows.map(r => r.tmdb_id));
    if (S.tab !== 'liste') return;
    drawListe();
    rafraichir(rows.map(r => r.tmdb_id));
  } catch (e) { app.innerHTML = '<div class="err">' + esc(e.message) + '</div>'; }
}

function drawListe() {
  const nb = k => { const old = S.filtre; S.filtre = k; const n = S.liste.filter(filtrer).length; S.filtre = old; return n; };
  const rows = S.liste.filter(filtrer).sort((a, b) => statut(S.films[a.tmdb_id]).rang - statut(S.films[b.tmdb_id]).rang);
  app.innerHTML = '<div class="filters">' + FILTRES.map(([k, l]) => '<button class="' + (S.filtre === k ? 'on' : '') +
      '" data-act="filtre" data-k="' + k + '">' + l + ' · ' + nb(k) + '</button>').join('') + '</div>' +
    (rows.length ? '<div class="cards">' + rows.map(r => carte(S.films[r.tmdb_id])).join('') + '</div>'
      : '<div class="empty">' + (S.liste.length ? 'Aucun film dans cette catégorie.' :
        'Ta liste est vide.<br>Ajoute des films depuis <b>Sorties</b> ou <b>Chercher</b>.') + '</div>');
}

function carte(f) {
  if (!f) return '';
  return '<button class="card" data-act="film" data-id="' + f.tmdb_id + '">' + poster(f.affiche, 'w154') +
    '<span><span class="t">' + esc(f.titre) + '</span><span class="m">' + [annee(f), f.duree ? f.duree + ' min' : '', f.genres].filter(Boolean).map(esc).join(' · ') +
    '</span><span class="badges">' + badgeStatut(f) + badgeProp(f.tmdb_id) + '</span></span></button>';
}

async function rafraichir(ids) {
  const vieux = ids.filter(id => { const f = S.films[id]; return !f || !f.offres_maj || Date.now() - new Date(f.offres_maj) > STALE; }).slice(0, 25);
  if (!vieux.length) return;
  for (const id of vieux) { try { await getFilm(id, true); } catch (e) { console.warn(e); } }
  if (S.tab === 'liste' && !S.modalOpen) drawListe();
}

async function basculerListe(id) {
  id = +id;
  try {
    if (S.mesIds.has(id)) {
      await DB.del('liste', 'profil_id=eq.' + S.me.id + '&tmdb_id=eq.' + id);
      S.mesIds.delete(id); toast('Retiré de ta liste');
    } else {
      await getFilm(id);
      await DB.ins('liste', [{ profil_id: S.me.id, tmdb_id: id }]);
      S.mesIds.add(id); toast('Ajouté à ta liste');
    }
    document.querySelectorAll('[data-act="liste"][data-id="' + id + '"]').forEach(b => {
      const on = S.mesIds.has(id);
      b.classList.toggle('on', on);
      b.textContent = b.classList.contains('add') ? (on ? '✓' : '+') : (on ? '✓ Dans ma liste' : '+ Ma liste');
    });
  } catch (e) { erreur(e); }
}

/* ---------- Sorties et recherche ---------- */
function tuile(m) {
  const on = S.mesIds.has(m.id);
  return '<div class="poster"><button style="width:100%;text-align:left" data-act="film" data-id="' + m.id + '">' + poster(m.poster_path, 'w342') +
    '<div class="t">' + esc(m.title) + '</div><div class="m">' + esc(fmtDate(m.release_date)) + '</div></button>' +
    '<button class="add ' + (on ? 'on' : '') + '" data-act="liste" data-id="' + m.id + '" aria-label="Ajouter à ma liste">' + (on ? '✓' : '+') + '</button></div>';
}

async function renderSorties(plus) {
  const so = S.sorties;
  if (!plus) { so.page = 1; so.items = []; so.fin = false; }
  if (!plus) app.innerHTML = '<div class="filters"><button class="' + (so.type === 'now' ? 'on' : '') + '" data-act="sorties" data-k="now">À l\'affiche</button>' +
    '<button class="' + (so.type === 'up' ? 'on' : '') + '" data-act="sorties" data-k="up">Bientôt</button></div><div class="loader">Chargement…</div>';
  try {
    const r = await TMDB(so.type === 'now' ? '/movie/now_playing' : '/movie/upcoming', { region: 'FR', page: so.page });
    if (S.tab !== 'sorties') return;
    const vus = new Set(so.items.map(m => m.id));
    so.items = so.items.concat((r.results || []).filter(m => !vus.has(m.id)));
    so.fin = so.page >= (r.total_pages || 1);
    if (so.type === 'up') so.items.sort((a, b) => String(a.release_date).localeCompare(String(b.release_date)));
    app.innerHTML = app.querySelector('.filters').outerHTML + '<div class="grid">' + so.items.map(tuile).join('') + '</div>' +
      (so.fin ? '' : '<div style="text-align:center;margin-top:16px"><button class="btn ghost" data-act="plus">Voir plus</button></div>');
  } catch (e) { app.innerHTML += '<div class="err">' + esc(e.message) + '</div>'; }
}

function renderChercher() {
  app.innerHTML = '<input type="search" id="q" placeholder="Titre d\'un film…" value="' + esc(S.recherche.q) + '" autocomplete="off">' +
    '<div id="res" style="margin-top:14px"></div>';
  const q = $('#q');
  q.addEventListener('input', () => { clearTimeout(S.timers.q); S.timers.q = setTimeout(() => chercher(q.value), 400); });
  if (S.recherche.items.length) drawRecherche(); else q.focus();
}
async function chercher(q) {
  S.recherche.q = q;
  if (q.trim().length < 2) { S.recherche.items = []; drawRecherche(); return; }
  try {
    const r = await TMDB('/search/movie', { query: q, include_adult: 'false', region: 'FR' });
    if (S.recherche.q !== q) return;
    S.recherche.items = r.results || [];
    drawRecherche();
  } catch (e) { erreur(e); }
}
function drawRecherche() {
  const el = $('#res'); if (!el) return;
  el.innerHTML = S.recherche.items.length ? '<div class="grid">' + S.recherche.items.map(tuile).join('') + '</div>'
    : (S.recherche.q.trim().length >= 2 ? '<div class="empty">Aucun film trouvé.</div>' : '');
}

/* ---------- Fiche film ---------- */
function offresHtml(f, compact) {
  const o = f.offres || {};
  let html = '';
  CATS.forEach(([k, lab]) => {
    const ps = o[k] || [];
    if (!ps.length) return;
    if (compact && !['flatrate', 'free', 'ads'].includes(k)) return;
    html += ps.filter(p => !compact || k !== 'flatrate' || S.abos.includes(p.id)).map(p => {
      const nous = k === 'flatrate' && S.abos.includes(p.id);
      const ouvrir = nous || k === 'free' || k === 'ads';
      return '<div class="offre">' + logo(p) + '<span class="n">' + esc(p.n) + '<br><span class="small muted">' + lab + (nous ? ' · on est abonnés' : '') + '</span></span>' +
        '<a class="btn ' + (ouvrir ? 'red' : 'ghost') + '" href="' + esc(lienPlateforme(p, f)) + '" target="_blank" rel="noopener">Ouvrir</a></div>';
    }).join('');
  });
  return html || '<p class="muted">Aucune offre en streaming en France pour l\'instant.</p>';
}

async function openFilm(id) {
  openModal('<div class="loader">Chargement…</div>');
  try {
    const f = await getFilm(id);
    if (!S.modalOpen) return;
    const on = S.mesIds.has(f.tmdb_id);
    const props = propositionsDe(f.tmdb_id);
    $('#modal .sheet').innerHTML = '<button class="icon-btn close" data-act="fermer" aria-label="Fermer">✕</button>' +
      '<div class="hero">' + poster(f.affiche, 'w342') + '<div><h2>' + esc(f.titre) + '</h2>' +
      (f.titre_original && f.titre_original !== f.titre ? '<div class="small muted">' + esc(f.titre_original) + '</div>' : '') +
      '<div class="small muted" style="margin-top:6px">' + [annee(f), f.duree ? f.duree + ' min' : '', f.genres].filter(Boolean).map(esc).join(' · ') + '</div>' +
      '<div class="badges">' + badgeStatut(f) + '</div></div></div>' +
      '<div class="row" style="margin-top:14px"><button class="btn ' + (on ? 'on' : '') + '" data-act="liste" data-id="' + f.tmdb_id + '">' + (on ? '✓ Dans ma liste' : '+ Ma liste') + '</button>' +
      (f.video ? '<button class="btn gold" data-act="video" data-k="' + esc(f.video) + '">▶ Bande-annonce</button>' : '') +
      (on ? '<button class="btn ghost" data-act="vu" data-id="' + f.tmdb_id + '">Marquer vu</button>' : '') + '</div>' +
      '<div id="video"></div>' +
      (f.resume ? '<p>' + esc(f.resume) + '</p>' : '') +
      '<div class="sec"><h3>Où le voir</h3>' + offresHtml(f) +
      '<p class="small"><a href="' + esc(lienOffres(f)) + '" target="_blank" rel="noopener">Toutes les offres (TMDB / JustWatch)</a></p></div>' +
      '<div class="sec" id="envies"></div>' +
      (props.length ? '<div class="sec"><h3>En soirée films</h3>' + props.map(p => '<div class="offre">' + av(profil(p.profil_id)) +
        '<span class="n">' + esc(fmtJour(p.soiree.cree_le)) + '<br><span class="small muted">proposé par ' + esc(profil(p.profil_id).nom) + ' · ' + p.points + ' pts</span></span><b>' + rangTxt(p.rang) + '</b></div>').join('') + '</div>' : '') +
      '<div class="sec" id="histo"></div>';
    const [envies, histo] = await Promise.all([
      DB.sel('liste', 'tmdb_id=eq.' + f.tmdb_id + '&vu=eq.false&select=profil_id'),
      DB.sel('historique_offres', 'tmdb_id=eq.' + f.tmdb_id + '&order=date.desc&limit=10')
    ]);
    const autres = envies.map(e => profil(e.profil_id)).filter(p => p.id && p.id !== S.me.id && !p.invite);
    if ($('#envies') && autres.length) $('#envies').innerHTML = '<h3>Aussi envie de le voir</h3><div class="who">' + autres.map(p => '<span>' + av(p) + esc(p.nom) + '</span>').join('') + '</div>';
    if ($('#histo') && histo.length) $('#histo').innerHTML = '<h3>Changements de disponibilité</h3>' + histo.map(h => '<div class="offre"><span class="small muted" style="width:76px;flex:none">' +
      esc(new Date(h.date).toLocaleDateString('fr-FR')) + '</span><span class="n small">' + esc(h.resume) + '</span></div>').join('');
  } catch (e) { if (S.modalOpen) $('#modal .sheet').innerHTML = '<button class="icon-btn close" data-act="fermer">✕</button><div class="err">' + esc(e.message) + '</div>'; }
}

async function marquerVu(id) {
  try {
    await DB.upd('liste', 'profil_id=eq.' + S.me.id + '&tmdb_id=eq.' + id, { vu: true, vu_le: new Date().toISOString() });
    toast('Marqué comme vu'); closeModal();
    if (S.tab === 'liste') renderListe();
  } catch (e) { erreur(e); }
}

/* ---------- Soirées : accueil et historique ---------- */
async function renderSoirees() {
  app.innerHTML = '<div class="loader">Chargement…</div>';
  try {
    const [actives, passees] = await Promise.all([
      DB.sel('soirees', 'etat=in.(' + ACTIFS.join(',') + ')&order=cree_le.desc'),
      DB.sel('soirees', 'etat=eq.terminee&order=cree_le.desc&limit=60')
    ]);
    await filmsEnCache(passees.map(s => s.gagnant_tmdb).filter(Boolean));
    const notes = passees.length ? await DB.sel('notes', 'soiree_id=in.(' + passees.map(s => s.id).join(',') + ')') : [];
    if (S.tab !== 'soirees') return;
    const moy = id => { const n = notes.filter(x => x.soiree_id === id); return n.length ? (n.reduce((a, x) => a + x.etoiles, 0) / n.length).toFixed(1).replace('.', ',') : null; };
    const victoires = {};
    passees.forEach(s => { if (s.gagnant_profil) victoires[s.gagnant_profil] = (victoires[s.gagnant_profil] || 0) + 1; });
    const podium = Object.entries(victoires).sort((a, b) => b[1] - a[1]);
    app.innerHTML = '<button class="btn red block" data-act="nouvelle-soiree" style="min-height:54px;font-size:17px">🎬 Nouvelle soirée films</button>' +
      (actives.length ? '<div class="sec"><h3>En cours</h3><div class="stack">' + actives.map(s => '<button class="banner" data-act="ouvrir-soiree" data-id="' + s.id + '">' +
        '<span style="flex:1"><b>Soirée créée par ' + esc(profil(s.cree_par).nom) + '</b><span class="small">' + esc(fmtJour(s.cree_le)) + '</span></span>›</button>').join('') + '</div></div>' : '') +
      (podium.length ? '<div class="sec"><h3>Victoires</h3><div class="who">' + podium.map(([id, n]) => '<span>' + av(profil(id)) + esc(profil(id).nom) + ' · ' + n + '</span>').join('') + '</div></div>' : '') +
      '<div class="sec"><h3>Historique</h3>' + (passees.length ? '<div class="stack">' + passees.map(s => {
        const f = S.films[s.gagnant_tmdb] || {}; const m = moy(s.id);
        return '<button class="hist" data-act="ouvrir-soiree" data-id="' + s.id + '">' + poster(f.affiche, 'w92') + '<span><b>' + esc(f.titre || 'Film') + '</b><br>' +
          '<span class="small muted">' + esc(fmtJour(s.cree_le)) + ' · proposé par ' + esc(profil(s.gagnant_profil).nom) + (m ? ' · ★ ' + m : '') + '</span></span></button>';
      }).join('') + '</div>' : '<p class="muted">Aucune soirée pour l\'instant.</p>') + '</div>';
  } catch (e) { app.innerHTML = '<div class="err">' + esc(e.message) + '</div>'; }
}

function modalNouvelleSoiree() {
  const ps = S.profils.filter(p => p.actif && !p.invite);
  S.nouvelle = { invites: [] };
  openModal('<h2>Nouvelle soirée films</h2>' +
    '<div class="sec"><h3>Qui est là ?</h3><div class="stack">' + ps.map(p => '<label class="opt"><input type="checkbox" name="part" value="' + p.id + '"' + (p.id === S.me.id ? ' checked' : '') + '>' + av(p) + esc(p.nom) + '</label>').join('') +
    '</div><div id="invites" class="who" style="margin-top:10px"></div>' +
    '<div class="row" style="margin-top:10px;flex-wrap:nowrap"><input type="text" id="inv" placeholder="Invité·e d\'un soir (prénom)"><button class="btn" data-act="ajout-invite">Ajouter</button></div></div>' +
    '<div class="sec"><h3>Formule</h3><div class="stack">' +
    '<label class="opt"><input type="radio" name="formule" value="un_chacun" checked><span><b>Un film chacun</b><br><span class="small muted">Chacun propose un film, on vote 3-2-1 pour les films des autres.</span></span></label>' +
    '<label class="opt"><input type="radio" name="formule" value="trois_films"><span><b>Trois films d\'un proposeur</b><br><span class="small muted">Une personne propose trois films, les autres votent 3-2-1.</span></span></label>' +
    '</div><div id="prop-zone" hidden style="margin-top:10px"><select id="proposeur"></select></div></div>' +
    '<div class="sec"><h3>Comment on vote ?</h3><div class="stack">' +
    '<label class="opt"><input type="radio" name="mode" value="telephones" checked><span><b>Chacun sur son téléphone</b></span></label>' +
    '<label class="opt"><input type="radio" name="mode" value="appareil"><span><b>Un seul appareil qui tourne</b></span></label></div></div>' +
    '<button class="btn red block" data-act="creer-soiree" style="margin-top:20px">Créer la soirée</button>');
  majProposeur();
}

function participantsChoisis() {
  const ids = [...document.querySelectorAll('input[name=part]:checked')].map(i => ({ key: i.value, nom: profil(i.value).nom }));
  return ids.concat(S.nouvelle.invites.map((n, i) => ({ key: 'inv' + i, nom: n })));
}
function majProposeur() {
  const zone = $('#prop-zone'); if (!zone) return;
  const f = document.querySelector('input[name=formule]:checked');
  zone.hidden = !f || f.value !== 'trois_films';
  const sel = $('#proposeur'), cur = sel.value;
  sel.innerHTML = participantsChoisis().map(p => '<option value="' + esc(p.key) + '">' + esc(p.nom) + ' propose</option>').join('');
  if ([...sel.options].some(o => o.value === cur)) sel.value = cur;
  $('#invites').innerHTML = S.nouvelle.invites.map((n, i) => '<span>' + esc(n) + ' <button data-act="suppr-invite" data-k="' + i + '" aria-label="Retirer">✕</button></span>').join('');
}

async function creerSoiree() {
  const parts = participantsChoisis();
  if (parts.length < 2) { toast('Il faut au moins deux participants'); return; }
  const formule = document.querySelector('input[name=formule]:checked').value;
  const mode = document.querySelector('input[name=mode]:checked').value;
  const propKey = $('#proposeur').value;
  if (formule === 'trois_films' && parts.length < 2) { toast('Il faut au moins un votant'); return; }
  try {
    const ids = {};
    parts.filter(p => !p.key.startsWith('inv')).forEach(p => { ids[p.key] = p.key; });
    const invites = parts.filter(p => p.key.startsWith('inv'));
    if (invites.length) {
      const crees = await DB.ins('profils', invites.map((p, i) => ({ nom: p.nom, invite: true, couleur: COULEURS[(i + 5) % COULEURS.length] })));
      crees.forEach((c, i) => { ids[invites[i].key] = c.id; S.profils.push(c); });
    }
    const [s] = await DB.ins('soirees', [{ cree_par: S.me.id, formule, mode_vote: mode, proposeur_id: formule === 'trois_films' ? ids[propKey] : null }]);
    await DB.ins('participants', Object.values(ids).map(id => ({ soiree_id: s.id, profil_id: id })));
    closeModal();
    openSoiree(s.id);
  } catch (e) { erreur(e); }
}

/* ---------- Soirée : déroulé ---------- */
async function chargerSoiree(id) {
  const [ss, parts, props, votes, notes] = await Promise.all([
    DB.sel('soirees', 'id=eq.' + id),
    DB.sel('participants', 'soiree_id=eq.' + id + '&select=profil_id,profils(*)'),
    DB.sel('propositions', 'soiree_id=eq.' + id + '&order=cree_le'),
    DB.sel('votes', 'soiree_id=eq.' + id),
    DB.sel('notes', 'soiree_id=eq.' + id)
  ]);
  parts.forEach(p => { if (p.profils && !S.profils.some(x => x.id === p.profil_id)) S.profils.push(p.profils); });
  await filmsEnCache(props.map(p => p.tmdb_id));
  return { s: ss[0], parts: parts.map(p => p.profil_id), props, votes, notes };
}

function openSoiree(id) {
  S.soireeId = id; S.soireeSig = '';
  S.tab = 'soiree';
  document.querySelectorAll('#tabs button').forEach(b => b.classList.toggle('on', b.dataset.tab === 'soirees'));
  drawBanner();
  app.innerHTML = '<div class="loader">Chargement de la soirée…</div>';
  window.scrollTo(0, 0);
  majSoiree();
  clearInterval(S.timers.soiree);
  S.timers.soiree = setInterval(() => { if (!S.modalOpen) majSoiree(); }, 3000);
}

async function majSoiree(force) {
  try {
    const D = await chargerSoiree(S.soireeId);
    if (S.tab !== 'soiree') return;
    const sig = JSON.stringify([D.s, D.parts, D.props.map(p => p.id), D.votes.length, D.notes]);
    if (sig === S.soireeSig && !force) return;
    S.soireeSig = sig; S.D = D;
    renderSoiree(D);
  } catch (e) { console.warn(e); }
}

const acteurs = D => D.s.mode_vote === 'appareil' ? D.parts : (D.parts.includes(S.me.id) ? [S.me.id] : []);

function candCard(p, extra = '', act = 'film', data = '') {
  const f = S.films[p.tmdb_id] || {};
  return '<button class="cand" data-act="' + act + '" data-id="' + (act === 'film' ? p.tmdb_id : p.id) + '"' + data + '>' + poster(f.affiche, 'w154') +
    '<span><b>' + esc(f.titre || '…') + '</b><br><span class="small muted">' + [annee(f), f.duree ? f.duree + ' min' : ''].filter(Boolean).join(' · ') +
    '</span><span class="badges">' + av(profil(p.profil_id)) + '<span class="small">' + esc(profil(p.profil_id).nom) + '</span>' + badgeStatut(f) + '</span></span>' + extra + '</button>';
}

function renderSoiree(D) {
  const s = D.s;
  if (!s) { app.innerHTML = '<div class="empty">Soirée introuvable.</div>'; return; }
  const etapes = ['propositions', 'vote', 'resultat', 'en_cours'];
  const idx = s.etat === 'terminee' ? 4 : etapes.indexOf(s.etat);
  const titre = { propositions: 'Propositions', vote: s.tour > 1 ? 'Revote — tour ' + s.tour : 'Vote', resultat: 'Résultat', en_cours: 'Bon film !', terminee: 'Soirée terminée', annulee: 'Soirée annulée' }[s.etat];
  let html = '<div class="row"><button class="btn ghost" data-act="tab" data-k="soirees">← Soirées</button><span class="spacer"></span>' +
    '<span class="small muted">' + (s.formule === 'un_chacun' ? 'Un film chacun' : 'Trois films de ' + esc(profil(s.proposeur_id).nom)) + ' · ' +
    (s.mode_vote === 'appareil' ? 'un appareil' : 'téléphones') + '</span></div>' +
    '<h1 style="margin-top:14px">' + titre + '</h1><div class="small muted">' + esc(fmtJour(s.cree_le)) + '</div>' +
    '<div class="step">' + etapes.map((e, i) => '<i class="' + (i <= idx ? 'on' : '') + '"></i>').join('') + '</div>';
  html += ({ propositions: phasePropositions, vote: phaseVote, resultat: phaseResultat, en_cours: phaseFilm, terminee: phaseFilm, annulee: () => '<p class="muted">Cette soirée a été annulée.</p>' }[s.etat])(D);
  if (['propositions', 'vote'].includes(s.etat) && (s.cree_par === S.me.id)) html += '<div style="margin-top:28px;text-align:center"><button class="btn ghost" data-act="annuler-soiree">Annuler la soirée</button></div>';
  app.innerHTML = html;
}

function phasePropositions(D) {
  const s = D.s, A = acteurs(D);
  let html = '';
  if (s.formule === 'un_chacun') {
    html += '<div class="stack">' + D.parts.map(pid => {
      const p = D.props.find(x => x.profil_id === pid);
      const peut = A.includes(pid);
      if (p) return candCard(p, peut ? '<span class="btn ghost" data-act="proposer" data-p="' + pid + '">Changer</span>' : '<span class="badge b-abo">✓</span>');
      return '<div class="cand" style="grid-template-columns:auto 1fr auto">' + av(profil(pid)) + '<span>' + esc(profil(pid).nom) + '<br><span class="small muted">n\'a pas encore proposé</span></span>' +
        (peut ? '<button class="btn red" data-act="proposer" data-p="' + pid + '">Proposer</button>' : '') + '</div>';
    }).join('') + '</div>';
  } else {
    const mine = D.props.filter(p => p.profil_id === s.proposeur_id);
    const peut = A.includes(s.proposeur_id);
    html += '<p class="muted">' + esc(profil(s.proposeur_id).nom) + ' choisit trois films (' + mine.length + '/3).</p><div class="stack">' +
      mine.map(p => candCard(p, peut ? '<span class="btn ghost" data-act="retirer-prop" data-id="' + p.id + '">Retirer</span>' : '')).join('') + '</div>' +
      (peut && mine.length < 3 ? '<button class="btn red block" style="margin-top:12px" data-act="proposer" data-p="' + s.proposeur_id + '">+ Ajouter un film</button>' : '');
  }
  const ok = Logic.propositionsCompletes(s, D.parts, D.props);
  if (D.parts.includes(S.me.id) || s.mode_vote === 'appareil')
    html += '<button class="btn gold block" style="margin-top:20px;min-height:52px" data-act="lancer-vote"' + (ok ? '' : ' disabled') + '>' + (ok ? 'Passer au vote' : 'En attente des propositions…') + '</button>';
  return html;
}

function candidatsDe(D) { return D.s.candidats.map(id => D.props.find(p => p.id === id)).filter(Boolean); }

function phaseVote(D) {
  const s = D.s, cands = candidatsDe(D);
  const attendus = Logic.votantsAttendus(s, D.parts, cands);
  const ontVote = new Set(D.votes.filter(v => v.tour === s.tour).map(v => v.votant_id));
  const A = acteurs(D).filter(id => attendus.includes(id) && !ontVote.has(id));
  let html = (s.tour > 1 ? '<p class="muted">Égalité au tour précédent : on revote entre les ex-aequo.</p>' : '') +
    '<div class="stack">' + cands.map(p => candCard(p)).join('') + '</div>' +
    '<div class="sec"><h3>' + [...ontVote].filter(id => attendus.includes(id)).length + ' / ' + attendus.length + ' ont voté</h3><div class="who">' +
    attendus.map(id => '<span class="' + (ontVote.has(id) ? 'done' : '') + '">' + av(profil(id)) + esc(profil(id).nom) + '</span>').join('') + '</div></div>';
  if (A.length) html += '<div class="stack" style="margin-top:16px">' + A.map(id => '<button class="btn red block" style="min-height:52px" data-act="voter" data-p="' + id + '">' +
    (s.mode_vote === 'appareil' ? 'Bulletin de ' + esc(profil(id).nom) : 'Voter') + '</button>').join('') + '</div>';
  else if (attendus.includes(S.me.id) && ontVote.has(S.me.id)) html += '<p class="muted" style="text-align:center;margin-top:16px">A voté ✓ En attente des autres…</p>';
  const tous = attendus.every(id => ontVote.has(id));
  if (tous) html += '<button class="btn gold block" style="margin-top:16px;min-height:52px" data-act="depouiller">Découvrir le résultat</button>';
  return html;
}

function phaseResultat(D) {
  const s = D.s, r = s.resultat || {};
  const f = S.films[s.gagnant_tmdb] || {};
  let html = '<div class="hero" style="margin-top:8px">' + poster(f.affiche, 'w342') + '<div><div class="badge" style="background:var(--gold);color:#2a1a00;display:inline-block">🏆 Gagnant</div>' +
    '<h2 style="margin-top:8px">' + esc(f.titre) + '</h2><div class="small muted">proposé par ' + esc(profil(s.gagnant_profil).nom) + '</div>' +
    (r.tirage ? '<div class="small muted">départagé par tirage au sort</div>' : '') +
    (f.video ? '<button class="btn gold" style="margin-top:10px" data-act="film" data-id="' + f.tmdb_id + '">Fiche et bande-annonce</button>' : '') + '</div></div>';
  html += classementHtml(D);
  html += '<div class="sec"><h3>Où le regarder</h3>' + offresHtml(f, true) + '<p class="small"><a href="' + esc(lienOffres(f)) + '" target="_blank" rel="noopener">Toutes les offres</a></p></div>';
  if (D.parts.includes(S.me.id) || s.mode_vote === 'appareil') html += '<button class="btn red block" style="margin-top:16px;min-height:54px;font-size:17px" data-act="lancer-film">▶ On lance le film !</button>';
  return html;
}

function classementHtml(D) {
  const r = D.s.resultat || {};
  const tours = r.tours || [];
  return '<div class="sec podium"><h3>Classement</h3><div class="stack">' + (r.final || []).map(c => {
    const p = D.props.find(x => x.id === c.id);
    if (!p) return '';
    const autres = tours.slice(1).filter(t => c.id in t.totaux).map(t => 'tour ' + t.tour + ' : ' + t.totaux[c.id] + ' pts').join(' · ');
    return candCard(p, '<span style="text-align:center"><span class="pts ' + (c.rang <= 3 ? 'p' + (4 - c.rang) : '') + '">' + c.points + '</span><span class="small muted">' + rangTxt(c.rang) + '</span></span>') +
      (autres ? '<div class="small muted" style="margin:-6px 0 0 86px">' + autres + '</div>' : '');
  }).join('') + '</div><p class="small muted">Points du premier tour.</p></div>';
}

function phaseFilm(D) {
  const s = D.s, f = S.films[s.gagnant_tmdb] || {};
  const A = acteurs(D).filter(id => !D.notes.some(n => n.profil_id === id));
  const moy = D.notes.length ? (D.notes.reduce((a, n) => a + n.etoiles, 0) / D.notes.length).toFixed(1).replace('.', ',') : null;
  let html = '<div class="hero" style="margin-top:8px">' + poster(f.affiche, 'w342') + '<div><h2>' + esc(f.titre) + '</h2>' +
    '<div class="small muted">proposé par ' + esc(profil(s.gagnant_profil).nom) + '</div>' +
    (s.lancee_le ? '<p class="small">Lancé à ' + fmtHeure(s.lancee_le) + (s.fin_prevue ? ', fin prévue vers ' + fmtHeure(s.fin_prevue) : '') + '</p>' : '') +
    (moy ? '<div style="font-size:22px;color:var(--gold);font-weight:800">★ ' + moy + '<span class="small muted"> / 5</span></div>' : '') + '</div></div>';
  html += '<div class="sec"><h3>Notes</h3><div class="stack">' + D.parts.map(pid => {
    const n = D.notes.find(x => x.profil_id === pid);
    return '<div class="offre">' + av(profil(pid)) + '<span class="n">' + esc(profil(pid).nom) + '</span>' +
      (n ? '<span style="color:var(--gold);font-size:18px">' + '★'.repeat(n.etoiles) + '<span style="color:var(--bg3)">' + '★'.repeat(5 - n.etoiles) + '</span></span>'
        : (A.includes(pid) ? '<button class="btn gold" data-act="noter" data-p="' + pid + '">Noter</button>' : '<span class="small muted">pas encore noté</span>')) + '</div>';
  }).join('') + '</div></div>';
  if (s.etat === 'terminee') html += classementHtml(D);
  if (s.etat === 'en_cours' && (D.parts.includes(S.me.id) || s.mode_vote === 'appareil'))
    html += '<button class="btn ghost block" style="margin-top:20px" data-act="clore">Clore la soirée</button>';
  return html;
}

/* Proposer un film */
async function modalProposer(pid) {
  const p = profil(pid);
  openModal('<h2>Proposition de ' + esc(p.nom) + '</h2>' +
    '<input type="search" id="pq" placeholder="Chercher un autre film…" style="margin-top:14px" autocomplete="off"><div id="pres"></div>' +
    (p.invite ? '' : '<div class="sec"><div class="row"><h3 class="spacer">Sa liste</h3><label class="small"><input type="checkbox" id="pdispo" checked> dispo seulement</label></div><div id="pliste" class="stack"><div class="loader">…</div></div></div>'));
  $('#pq').addEventListener('input', e => { clearTimeout(S.timers.pq); const v = e.target.value; S.timers.pq = setTimeout(() => chercherProp(v, pid), 400); });
  if (p.invite) return;
  const rows = await DB.sel('liste', 'profil_id=eq.' + pid + '&vu=eq.false&select=*,films(*)');
  rows.forEach(r => { if (r.films) S.films[r.tmdb_id] = r.films; });
  const draw = () => {
    const el = $('#pliste'); if (!el) return;
    const seul = $('#pdispo').checked;
    const liste = rows.filter(r => !seul || dispo(S.films[r.tmdb_id])).sort((a, b) => statut(S.films[a.tmdb_id]).rang - statut(S.films[b.tmdb_id]).rang);
    el.innerHTML = liste.length ? liste.map(r => { const f = S.films[r.tmdb_id]; return '<button class="hist" data-act="choisir-prop" data-id="' + f.tmdb_id + '" data-p="' + pid + '">' + poster(f.affiche, 'w92') +
      '<span><b>' + esc(f.titre) + '</b><span class="badges">' + badgeStatut(f) + badgeProp(f.tmdb_id) + '</span></span></button>'; }).join('')
      : '<p class="muted">Rien ici. Décoche « dispo seulement » ou cherche un film.</p>';
  };
  $('#pdispo').addEventListener('change', draw);
  draw();
}
async function chercherProp(q, pid) {
  const el = $('#pres'); if (!el) return;
  if (q.trim().length < 2) { el.innerHTML = ''; return; }
  try {
    const r = await TMDB('/search/movie', { query: q, include_adult: 'false' });
    el.innerHTML = '<div class="stack" style="margin-top:10px">' + (r.results || []).slice(0, 10).map(m => '<button class="hist" data-act="choisir-prop" data-id="' + m.id + '" data-p="' + pid + '">' +
      poster(m.poster_path, 'w92') + '<span><b>' + esc(m.title) + '</b><br><span class="small muted">' + esc(String(m.release_date || '').slice(0, 4)) + '</span></span></button>').join('') + '</div>';
  } catch (e) { erreur(e); }
}
async function choisirProp(tmdbId, pid) {
  const D = S.D, s = D.s;
  tmdbId = +tmdbId;
  if (D.props.some(p => p.tmdb_id === tmdbId && p.profil_id !== pid)) { toast('Ce film est déjà proposé'); return; }
  try {
    await getFilm(tmdbId);
    if (s.formule === 'un_chacun') await DB.del('propositions', 'soiree_id=eq.' + s.id + '&profil_id=eq.' + pid);
    else if (D.props.filter(p => p.profil_id === pid).length >= 3) { toast('Déjà trois films'); return; }
    await DB.ins('propositions', [{ soiree_id: s.id, profil_id: pid, tmdb_id: tmdbId }]);
    closeModal(); toast('Proposition enregistrée');
    majSoiree(true);
  } catch (e) { erreur(e); }
}

/* Bulletin de vote */
function modalVote(pid) {
  const D = S.D, s = D.s;
  const elig = Logic.eligibles(candidatsDe(D), pid);
  const bar = Logic.bareme(elig.length);
  S.bulletin = { pid, ordre: [], elig, bar };
  const intro = s.mode_vote === 'appareil'
    ? '<p class="muted">Passe l\'appareil à <b>' + esc(profil(pid).nom) + '</b>. Les votes restent secrets.</p>' : '';
  openModal('<h2>Bulletin de ' + esc(profil(pid).nom) + '</h2>' + intro +
    '<p class="small muted">Touche les films dans ton ordre de préférence : ' + bar.join(', ') + ' points. Retouche pour annuler.</p><div id="bul" class="stack"></div>' +
    '<button class="btn red block" id="valider-vote" data-act="valider-vote" style="margin-top:16px;min-height:52px" disabled>Valider mon vote</button>');
  drawBulletin();
}
function drawBulletin() {
  const b = S.bulletin, el = $('#bul'); if (!el) return;
  el.innerHTML = b.elig.map(p => {
    const i = b.ordre.indexOf(p.id), pts = i >= 0 ? b.bar[i] : null;
    return candCard(p, '<span class="pts ' + (pts ? 'p' + pts : '') + '">' + (pts || '') + '</span>', 'bul', '').replace('class="cand"', 'class="cand' + (pts ? ' pick' : '') + '"');
  }).join('');
  $('#valider-vote').disabled = b.ordre.length !== b.bar.length;
}
async function validerVote() {
  const b = S.bulletin, s = S.D.s;
  try {
    await DB.ins('votes', b.ordre.map((id, i) => ({ soiree_id: s.id, tour: s.tour, votant_id: b.pid, proposition_id: id, points: b.bar[i] })));
    closeModal(); toast(s.mode_vote === 'appareil' ? 'Vote enregistré, passe l\'appareil' : 'Vote enregistré');
    majSoiree(true);
  } catch (e) { erreur(e); }
}

async function depouiller() {
  const D = await chargerSoiree(S.soireeId), s = D.s;
  if (s.etat !== 'vote') return majSoiree(true);
  const cands = s.candidats;
  const res = Logic.depouiller(cands, D.votes.filter(v => v.tour === s.tour));
  const next = Logic.suite(s.tour, cands, res);
  const tours = ((s.resultat && s.resultat.tours) || []).concat([{ tour: s.tour, candidats: cands, totaux: Object.fromEntries(res.classement.map(c => [c.id, c.points])) }]);
  const filtre = 'id=eq.' + s.id + '&etat=eq.vote&tour=eq.' + s.tour;
  try {
    if (next.type === 'revote') {
      await DB.upd('soirees', filtre, { tour: s.tour + 1, candidats: next.candidats, resultat: { tours } });
      toast('Égalité ! On revote entre les ex-aequo');
    } else {
      const final = Logic.classementFinal(next.id, tours).map(c => { const p = D.props.find(x => x.id === c.id); return { ...c, tmdb_id: p.tmdb_id, profil_id: p.profil_id }; });
      const g = D.props.find(x => x.id === next.id);
      await DB.upd('soirees', filtre, { etat: 'resultat', resultat: { tours, final, tirage: next.tirage }, gagnant_tmdb: g.tmdb_id, gagnant_profil: g.profil_id });
      await getFilm(g.tmdb_id, true).catch(() => {});
    }
    majSoiree(true);
  } catch (e) { erreur(e); }
}

/* Note */
function modalNote(s, pid) {
  const f = S.films[s.gagnant_tmdb] || {};
  S.note = { soiree: s, pid, etoiles: 0 };
  openModal('<div style="text-align:center"><h2>Alors, ce film ?</h2><p class="muted">' + esc(profil(pid).nom) + ', ta note pour <b>' + esc(f.titre || 'le film') + '</b></p>' +
    '<div class="stars" id="stars">' + [1, 2, 3, 4, 5].map(i => '<button data-act="etoile" data-k="' + i + '" aria-label="' + i + ' étoiles">★</button>').join('') + '</div>' +
    '<button class="btn red block" id="valider-note" data-act="valider-note" disabled>Valider</button>' +
    '<button class="btn ghost block" style="margin-top:8px" data-act="fermer">Plus tard</button></div>');
}
async function validerNote() {
  const n = S.note;
  try {
    await DB.ups('notes', [{ soiree_id: n.soiree.id, profil_id: n.pid, tmdb_id: n.soiree.gagnant_tmdb, etoiles: n.etoiles }], 'soiree_id,profil_id');
    await DB.upd('liste', 'profil_id=eq.' + n.pid + '&tmdb_id=eq.' + n.soiree.gagnant_tmdb, { vu: true, vu_le: new Date().toISOString() });
    closeModal(); toast('Merci pour ta note !');
    if (S.tab === 'soiree') majSoiree(true);
  } catch (e) { erreur(e); }
}

/* ---------- Réglages ---------- */
async function renderReglages() {
  document.querySelectorAll('#tabs button').forEach(b => b.classList.remove('on'));
  const ps = S.profils.filter(p => p.actif && !p.invite);
  app.innerHTML = '<h1>Réglages</h1>' +
    '<div class="sec"><h3>Profils</h3><div class="stack">' + ps.map(p => '<div class="offre">' + av(p) + '<span class="n">' + esc(p.nom) + (p.id === S.me.id ? ' <span class="small muted">(toi)</span>' : '') + '</span>' +
      '<button class="btn ghost" data-act="editer-profil" data-id="' + p.id + '">Modifier</button></div>').join('') + '</div>' +
    '<div class="row" style="margin-top:10px"><button class="btn" data-act="nouveau-profil">+ Nouveau profil</button><button class="btn ghost" data-act="profils">Changer de profil</button></div></div>' +
    '<div class="sec"><h3>Nos abonnements</h3><p class="small muted">Les films disponibles sur ces plateformes sont marqués « Sur nos abonnements ».</p><div id="abos" class="stack"><div class="loader">…</div></div></div>' +
    '<p class="small muted" style="margin-top:30px">Données films et disponibilités : TMDB (via JustWatch). Cette appli utilise l\'API TMDB sans être approuvée ni certifiée par TMDB.</p>';
  try {
    const prov = await loadProviders();
    if (S.tab !== 'reglages') return;
    const tri = prov.slice().sort((a, b) => (S.abos.includes(b.provider_id) - S.abos.includes(a.provider_id)));
    $('#abos').innerHTML = tri.slice(0, 60).map(p => '<label class="opt"><input type="checkbox" data-act="abo" value="' + p.provider_id + '"' + (S.abos.includes(p.provider_id) ? ' checked' : '') + '>' +
      (p.logo_path ? '<img class="logo" src="' + IMG + 'w92' + esc(p.logo_path) + '" alt="">' : '') + esc(p.provider_name) + '</label>').join('');
  } catch (e) { $('#abos').innerHTML = '<div class="err">' + esc(e.message) + '</div>'; }
}
async function majAbo(el) {
  const id = +el.value;
  S.abos = el.checked ? [...new Set([...S.abos, id])] : S.abos.filter(x => x !== id);
  try { await DB.ups('reglages', [{ cle: 'abonnements', valeur: S.abos }], 'cle'); toast('Abonnements enregistrés'); } catch (e) { erreur(e); }
}

function modalProfil(id) {
  const p = id ? profil(id) : { nom: '', couleur: COULEURS[S.profils.length % COULEURS.length] };
  S.edition = { id, couleur: p.couleur };
  openModal('<h2>' + (id ? 'Modifier le profil' : 'Nouveau profil') + '</h2>' +
    '<input type="text" id="pnom" placeholder="Prénom" value="' + esc(p.nom) + '" style="margin-top:14px" maxlength="30">' +
    '<div class="sec"><h3>Couleur</h3><div class="colors">' + COULEURS.map(c => '<button data-act="couleur" data-k="' + c + '" class="' + (c === p.couleur ? 'on' : '') + '" style="background:' + c + '" aria-label="Couleur"></button>').join('') + '</div></div>' +
    '<button class="btn red block" data-act="sauver-profil" style="margin-top:20px">Enregistrer</button>' +
    (id && id !== S.me.id ? '<button class="btn ghost block" data-act="archiver-profil" style="margin-top:8px">Archiver ce profil</button>' : ''));
}
async function sauverProfil() {
  const nom = $('#pnom').value.trim();
  if (!nom) { toast('Indique un prénom'); return; }
  const e = S.edition;
  try {
    if (e.id) {
      const [p] = await DB.upd('profils', 'id=eq.' + e.id, { nom, couleur: e.couleur });
      Object.assign(profil(e.id), p);
    } else {
      const [p] = await DB.ins('profils', [{ nom, couleur: e.couleur }]);
      S.profils.push(p);
    }
    closeModal();
    if (!S.me) showProfils(); else { $('#me-chip').innerHTML = av(S.me) + '<span>' + esc(S.me.nom) + '</span>'; if (S.tab === 'reglages') renderReglages(); }
  } catch (err) { erreur(err); }
}
async function archiverProfil() {
  try { await DB.upd('profils', 'id=eq.' + S.edition.id, { actif: false }); profil(S.edition.id).actif = false; closeModal(); renderReglages(); } catch (e) { erreur(e); }
}

/* ---------- Actions ---------- */
async function majEtat(filtre, patch) {
  try { await DB.upd('soirees', filtre, patch); majSoiree(true); } catch (e) { erreur(e); }
}

const ACT = {
  fond: (el, ev) => { if (ev.target === el) closeModal(); },
  fermer: () => closeModal(),
  choisir: el => { S.me = profil(el.dataset.id); store.set('sf_me', S.me.id); startApp(); },
  'nouveau-profil': () => modalProfil(null),
  'editer-profil': el => modalProfil(el.dataset.id),
  couleur: el => { S.edition.couleur = el.dataset.k; document.querySelectorAll('.colors button').forEach(b => b.classList.toggle('on', b === el)); },
  'sauver-profil': sauverProfil,
  'archiver-profil': archiverProfil,
  profils: () => { S.me = null; store.set('sf_me', ''); showProfils(); },
  reglages: () => go('reglages'),
  tab: el => go(el.dataset.k),
  filtre: el => { S.filtre = el.dataset.k; drawListe(); },
  film: el => openFilm(el.dataset.id),
  liste: el => basculerListe(el.dataset.id),
  vu: el => marquerVu(el.dataset.id),
  video: el => { $('#video').innerHTML = '<div class="video"><iframe src="https://www.youtube-nocookie.com/embed/' + enc(el.dataset.k) + '?autoplay=1&rel=0" allow="autoplay; encrypted-media; fullscreen" allowfullscreen title="Bande-annonce"></iframe></div>'; el.remove(); },
  sorties: el => { S.sorties.type = el.dataset.k; renderSorties(); },
  plus: el => { el.disabled = true; S.sorties.page++; renderSorties(true); },
  'nouvelle-soiree': modalNouvelleSoiree,
  'ajout-invite': () => { const i = $('#inv'); const n = i.value.trim(); if (!n) return; S.nouvelle.invites.push(n); i.value = ''; majProposeur(); },
  'suppr-invite': el => { S.nouvelle.invites.splice(+el.dataset.k, 1); majProposeur(); },
  'creer-soiree': creerSoiree,
  'ouvrir-soiree': el => openSoiree(el.dataset.id),
  proposer: (el, ev) => { ev.stopPropagation(); modalProposer(el.dataset.p); },
  'choisir-prop': el => choisirProp(el.dataset.id, el.dataset.p),
  'retirer-prop': async (el, ev) => { ev.stopPropagation(); try { await DB.del('propositions', 'id=eq.' + el.dataset.id); majSoiree(true); } catch (e) { erreur(e); } },
  'lancer-vote': () => majEtat('id=eq.' + S.soireeId + '&etat=eq.propositions', { etat: 'vote', tour: 1, candidats: S.D.props.map(p => p.id) }),
  voter: el => modalVote(el.dataset.p),
  bul: el => { const b = S.bulletin, id = el.dataset.id, i = b.ordre.indexOf(id); if (i >= 0) b.ordre.splice(i, 1); else if (b.ordre.length < b.bar.length) b.ordre.push(id); drawBulletin(); },
  'valider-vote': validerVote,
  depouiller: el => { el.disabled = true; depouiller(); },
  'lancer-film': () => {
    const f = S.films[S.D.s.gagnant_tmdb] || {};
    const now = Date.now();
    majEtat('id=eq.' + S.soireeId + '&etat=eq.resultat', { etat: 'en_cours', lancee_le: new Date(now).toISOString(), fin_prevue: new Date(now + (f.duree || 120) * 60e3).toISOString() });
  },
  noter: el => modalNote(S.D.s, el.dataset.p),
  etoile: el => { S.note.etoiles = +el.dataset.k; document.querySelectorAll('#stars button').forEach((b, i) => b.classList.toggle('on', i < S.note.etoiles)); $('#valider-note').disabled = false; },
  'valider-note': validerNote,
  clore: async () => {
    const D = S.D;
    try {
      await DB.upd('soirees', 'id=eq.' + D.s.id + '&etat=eq.en_cours', { etat: 'terminee' });
      const invites = D.parts.filter(id => profil(id).invite);
      if (invites.length) await DB.upd('profils', 'id=in.(' + invites.join(',') + ')', { actif: false });
      await DB.upd('liste', 'tmdb_id=eq.' + D.s.gagnant_tmdb + '&profil_id=in.(' + D.parts.join(',') + ')', { vu: true, vu_le: new Date().toISOString() });
      await loadHist();
      toast('Soirée close'); majSoiree(true);
    } catch (e) { erreur(e); }
  },
  'annuler-soiree': () => majEtat('id=eq.' + S.soireeId, { etat: 'annulee' }),
  abo: () => {}
};

document.addEventListener('click', ev => {
  const tabBtn = ev.target.closest('#tabs button');
  if (tabBtn) { go(tabBtn.dataset.tab); return; }
  const el = ev.target.closest('[data-act]');
  if (!el || !ACT[el.dataset.act]) return;
  if (el.tagName === 'INPUT') return;
  ACT[el.dataset.act](el, ev);
});
document.addEventListener('change', ev => {
  if (ev.target.dataset && ev.target.dataset.act === 'abo') majAbo(ev.target);
  else if ($('#prop-zone')) majProposeur();
});
document.addEventListener('keydown', ev => { if (ev.key === 'Enter' && ev.target.id === 'inv') ACT['ajout-invite'](); });

init();
}
