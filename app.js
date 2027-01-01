// Soirée films — application (v2, version de test)
{
const CFG = {
  tmdbKey: '3cec9c1b5efd8809678b1f5f99a4329a',
  supaUrl: 'https://uulxfdsyxdkrjntndpql.supabase.co',
  supaKey: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InV1bHhmZHN5eGRrcmpudG5kcHFsIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTY2NjQ4MzQsImV4cCI6MjExMjI0MDgzNH0.bQaPva7OjIATJJOIIDeERVTkCxc9tXyvL-0v3aAtq6Q',
  vapid: 'BBivTcUduRN7GEk4OoJ6fRp1cePzxfZMropWcfZlhQmtjeRvAnIpJ0VZSfvRV974mVRFHAB6uk-YQmzXY4JaOBU'
};
const TEST = /\/test\//.test(location.pathname);
const TF = TEST ? '&test=is.true' : '&test=is.false';
const IMG = 'https://image.tmdb.org/t/p/';
const COULEURS = ['#e4572e', '#2e86ab', '#76b041', '#f2a541', '#a14ebf', '#e84a8a', '#17bebb', '#8d99ae'];
const ACTIFS = ['propositions', 'vote', 'resultat', 'en_cours', 'reserve'];
const STALE = 12 * 3600e3;

const $ = s => document.querySelector(s);
const app = $('#app'), modalEl = $('#modal'), bannerEl = $('#banner');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const enc = encodeURIComponent;
const store = {
  get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* rien */ } }
};
const PARAMS = new URLSearchParams(location.search);

const S = {
  me: null, profils: [], abos: [], providers: null, tab: 'accueil', filtre: 'dispo', vueListe: 'liste', series: {}, mesSeries: new Set(), etat: {}, etatS: {},
  liste: [], mesIds: new Set(), films: {}, hist: [], actives: [], selections: [],
  sorties: { type: 'now', page: 1, items: [], fin: false }, recherche: { q: '', items: [], mode: 'films' },
  soireeId: null, soireeSig: '', timers: {}, skipNotes: new Set(), modalOpen: false, autoVote: new Set()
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
  // la base renvoie au plus 1 000 lignes par requête : au-delà, on enchaîne les pages
  async sel(t, q = '') {
    if (/(^|&)limit=/.test(q)) return this.req('GET', t + '?' + q);
    let tout = [];
    for (let off = 0; off < 50000; off += 1000) {
      const r = await this.req('GET', t + '?' + q + (q ? '&' : '') + 'limit=1000&offset=' + off);
      tout = tout.concat(r || []);
      if (!r || r.length < 1000) break;
    }
    return tout;
  },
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

/* ---------- Notifications (file d'envoi, envoyée par le robot GitHub) ---------- */
function lienSoiree(id) { return '?s=' + id; }
async function notifier(ids, titre, corps, url, type = 'soirees', apres) {
  const dest = [...new Set(ids)].filter(id => id && id !== (S.me && S.me.id));
  if (!dest.length) return;
  try {
    await DB.ins('notifications', dest.map(id => ({ profil_id: id, type, titre, corps, url, envoyer_apres: apres || new Date().toISOString() })));
  } catch (e) { console.warn(e); }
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
function pickVideo(d) { const v = classerVideos(d); return v[0] ? v[0].key : null; }
// une autre bande-annonce pour un film déjà proposé à une soirée précédente (s'il en existe une autre) : la 2e meilleure, puis la 3e…
async function autresBA(liste, soireeId) {
  const ids = liste.map(f => f && f.tmdb_id).filter(Boolean); if (!ids.length) return liste;
  try {
    const props = await DB.sel('propositions', 'tmdb_id=in.(' + ids.join(',') + ')&soiree_id=neq.' + soireeId + '&select=tmdb_id,soiree_id');
    const fois = {}; props.forEach(p => { (fois[p.tmdb_id] = fois[p.tmdb_id] || new Set()).add(p.soiree_id); });
    return await Promise.all(liste.map(async f => {
      const n = fois[f.tmdb_id] ? fois[f.tmdb_id].size : 0; if (!n) return f;
      const d = await TMDB('/movie/' + f.tmdb_id, { append_to_response: 'videos', include_video_language: 'fr,en,null' }).catch(() => null);
      const bandes = d ? classerVideos(d).filter(v => ['Trailer', 'Teaser'].includes(v.type)) : [];
      return bandes.length > 1 ? Object.assign({}, f, { video: bandes[n % bandes.length].key }) : f;
    }));
  } catch (e) { return liste; }
}
function classerVideos(d) {
  const v = ((d.videos && d.videos.results) || []).filter(x => x.site === 'YouTube');
  // de préférence la VOST (version originale sous-titrée en français), sinon la VF, sinon la VO ;
  // à langue égale, la meilleure image (la résolution compte moins que la langue)
  const an = +String(d.release_date || d.first_air_date || '').slice(0, 4), ancien = an && an < 2000;
  const sc = x => (x.type === 'Trailer' ? 4 : x.type === 'Teaser' ? 2 : 0) + (/vost/i.test(x.name || '') ? 6 : x.iso_639_1 === 'fr' ? 3 : 0) + (x.official ? 1 : 0) +
    ((x.size || 0) >= 1080 ? 1.5 : (x.size || 0) >= 720 ? 0.75 : x.size && x.size < 480 ? -2 : 0) +
    // films anciens : les bandes-annonces de ressortie ou de restauration ont une bien meilleure image ; à défaut, la plus récente
    (ancien ? (/4k|restaur|remaster|ressortie|re-?release|anniversa/i.test(x.name || '') ? 1.5 : 0) + Math.max(0, (+String(x.published_at || '').slice(0, 4) || 2000) - 2000) * 0.02 : 0);
  v.sort((a, b) => sc(b) - sc(a));
  return v;
}
function certifFR(d) {
  const fr = ((d.release_dates && d.release_dates.results) || []).find(r => r.iso_3166_1 === 'FR');
  const c = fr && fr.release_dates.map(x => x.certification).find(Boolean);
  return c || null;
}
function rowFromTmdb(d) {
  const wp = d['watch/providers'];
  return {
    tmdb_id: d.id, titre: d.title, titre_original: d.original_title,
    sortie: d.release_date || null, affiche: d.poster_path, duree: d.runtime || null,
    resume: d.overview, genres: (d.genres || []).map(g => g.name).join(', '),
    video: pickVideo(d), offres: compactOffres(wp && wp.results && wp.results.FR),
    certif: certifFR(d), offres_maj: new Date().toISOString()
  };
}
async function getFilm(id, refresh = false) {
  id = +id;
  let f = S.films[id];
  if (!f) { const r = await DB.sel('films', 'tmdb_id=eq.' + id); f = r[0]; if (f) S.films[id] = f; }
  const stale = !f || !f.offres_maj || Date.now() - new Date(f.offres_maj) > STALE;
  if (f && !stale && !refresh) return f;
  const d = await TMDB('/movie/' + id, { append_to_response: 'watch/providers,videos,release_dates', include_video_language: 'fr,en,null' });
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
  const manquants = [...new Set(ids.filter(Boolean))].filter(id => !S.films[id]);
  if (manquants.length) (await DB.sel('films', 'tmdb_id=in.(' + manquants.join(',') + ')')).forEach(f => { S.films[f.tmdb_id] = f; });
}

const dedupe = a => a.filter((p, i) => a.findIndex(q => q.id === p.id) === i);
function fmtDate(s) { if (!s) return ''; const [y, m, d] = String(s).slice(0, 10).split('-'); return d + '/' + m + '/' + y; }
function fmtJour(ts) { return new Date(ts).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' }); }
function fmtJourDate(s) { return dateLocale(s).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' }); }
function fmtHeure(ts) { return new Date(ts).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }); }
function fmtQuand(ts) { return fmtJour(ts) + ' à ' + fmtHeure(ts); }
function dateLocale(s) { if (!s) return null; const [y, m, d] = String(s).slice(0, 10).split('-'); return new Date(+y, m - 1, +d); }
function isoJour(d) { return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
const duree = m => m ? Math.floor(m / 60) + ' h ' + String(m % 60).padStart(2, '0') : '';

// offres payantes que ce profil accepte (Réglages) : location oui, achat non par défaut
const payants = () => { const p = Object.assign({ location: true, achat: false }, (S.me && S.me.prefs) || {}); return p; };
// plateformes de location / achat choisies dans Réglages (aucune cochée = toutes)
const locPlats = () => ((S.me && S.me.prefs) || {}).loc_plats || [];
const okLoc = p => !locPlats().length || locPlats().includes(p.id);
// prix par plateforme (table prix, remplie chaque nuit par le robot depuis JustWatch : TMDB ne donne pas les prix)
const normP = n => String(n || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]/g, '');
function prixOffre(f, p) {
  const o = (S.prix || {})[f && f.tmdb_id]; if (!o) return null;
  const k = normP(p.n);
  return o[k] || Object.entries(o).find(([c]) => c.length > 3 && (c.includes(k) || k.includes(c)))?.[1] || null;
}
const prixDe = (f, p, k) => (prixOffre(f, p) || {})[k] || null;
const euros = v => v.toFixed(2).replace('.', ',') + ' €';
// mes plateformes préférées d'abord, puis la moins chère
const parPrix = (f, l, k) => l.map(p => ({ p, v: prixDe(f, p, k), m: okLoc(p) ? 0 : 1 })).sort((a, b) => (a.m - b.m) || ((a.v || 999) - (b.v || 999))).map(x => x.p);
function statut(f) {
  const o = (f && f.offres) || {};
  const inAbo = (o.flatrate || []).filter(p => S.abos.includes(p.id));
  if (inAbo.length) return { code: 'abo', label: 'Sur nos abonnements', provs: inAbo, rang: 0 };
  const free = dedupe([...(o.free || []), ...(o.ads || [])]);
  if (free.length) return { code: 'gratuit', label: 'Gratuit', provs: free, rang: 1 };
  // pas sur nos abonnements : le plus utile est où le louer (le moins cher d'abord), avant un abonnement qu'on n'a pas
  const loc = payants().location ? parPrix(f, o.rent || [], 'rent') : [], ach = payants().achat ? parPrix(f, o.buy || [], 'buy') : [];
  if (loc.length || ach.length) {
    const k = loc.length ? 'rent' : 'buy', l = loc.length ? loc : ach, min = prixDe(f, l[0], k);
    return { code: 'payant', label: (k === 'rent' ? 'À louer' : 'À acheter') + (min ? ' dès ' + euros(min) : ''), provs: dedupe(loc.concat(ach)), rang: 2 };
  }
  if ((o.flatrate || []).length) return { code: 'autre', label: 'Autre plateforme', provs: o.flatrate, rang: 3 };
  const s = dateLocale(f && f.sortie), now = new Date();
  if (s && s > now) return { code: 'salle', label: 'Sortie le ' + fmtDate(f.sortie), provs: [], rang: 4 };
  if (s && now - s < 150 * 864e5) return { code: 'salle', label: 'Au cinéma', provs: [], rang: 4 };
  return { code: 'indispo', label: 'Pas dispo en streaming', provs: [], rang: 5 };
}
const dispo = f => ['abo', 'gratuit'].includes(statut(f).code);
// regardable à la maison : abonnement, gratuit, autre plateforme, location ou achat
const regardable = f => ['abo', 'gratuit', 'autre', 'payant'].includes(statut(f).code);

const RECHERCHE = [
  [/netflix/i, t => 'https://www.netflix.com/search?q=' + enc(t)],
  [/prime video/i, t => 'https://www.primevideo.com/search?phrase=' + enc(t)],
  [/^arte/i, t => 'https://www.arte.tv/fr/search/?q=' + enc(t)],
  [/disney/i, t => 'https://www.disneyplus.com/search?q=' + enc(t)],
  [/apple tv/i, t => 'https://tv.apple.com/fr/search?term=' + enc(t)],
  // adresses de recherche non garanties (ces sites changent souvent) : à vérifier à l'usage
  [/canal/i, t => 'https://www.canalplus.com/recherche/?query=' + enc(t)],
  [/hbo|max/i, t => 'https://play.hbomax.com/search/result?q=' + enc(t)],
  [/paramount/i, t => 'https://www.paramountplus.com/fr/search/?q=' + enc(t)]
];
// Grand écran (appli du projecteur) : applis Android TV possibles pour chaque plateforme
const PAQUETS_TV = [
  [/netflix/i, 'com.netflix.ninja,com.netflix.mediaclient'],
  [/prime video|amazon/i, 'com.amazon.amazonvideo.livingroom,com.amazon.avod.thirdpartyclient'],
  [/canal|ciné\+|cine\+/i, 'com.canal.android.canal'],
  [/hbo|max/i, 'com.wbd.stream,com.hbo.hbonow'],
  [/paramount/i, 'com.cbs.ott,com.cbs.app'],
  [/disney/i, 'com.disney.disneyplus'],
  [/^arte/i, 'tv.arte.plus7'],
  [/apple tv/i, 'com.apple.atve.androidtv.appletv']
];
const paquetsTV = n => (PAQUETS_TV.find(([re]) => re.test(n)) || [])[1] || '';
function lienPlateforme(p, f) {
  for (const [re, fn] of RECHERCHE) if (re.test(p.n)) return fn(f.titre);
  return lienOffres(f);
}
const lienOffres = f => (f.offres && f.offres.link) || 'https://www.themoviedb.org/movie/' + f.tmdb_id + '/watch?locale=FR';

/* ---------- Petits morceaux d'interface ---------- */
const poster = (path, size = 'w185') => '<span class="aff' + (size === 'w92' ? ' mini-aff' : '') + '">' + (path ? '<img src="' + IMG + size + esc(path) + '" alt="" loading="lazy">' : '<span class="ph"></span>') + (size === 'w92' ? '' : '<i class="disc"></i>') + '</span>';
// affiche avec étiquette-titre posée dessus, et un éventuel élément en coin
const affiche = (path, size, lab, coin) => { const p = poster(path, size); return p.slice(0, -7) + (lab ? '<span class="lab">' + esc(lab) + '</span>' : '') + (coin || '') + '</span>'; };
const logo = p => p.l ? '<img class="logo" src="' + IMG + 'w92' + esc(p.l) + '" alt="' + esc(p.n) + '" title="' + esc(p.n) + '">' : '';
const profil = id => S.profils.find(p => p.id === id) || { nom: '?', couleur: '#555' };
const imgUrl = v => !v ? '' : /^(https?:|data:)/.test(v) ? v : 'https://image.tmdb.org/t/p/w185' + v;
function cadrage(v) {
  const [u, frag] = String(v || '').split('#c=');
  const [x, y, z] = (frag || '50,50,1').split(',').map(Number);
  return { u, x, y, z };
}
const avFond = v => { const c = cadrage(v); return '<span class="avc"><i style="background-image:url(\'' + esc(imgUrl(c.u)) + '\');transform-origin:' + c.x + '% ' + c.y + '%;transform:scale(' + c.z + ')"></i></span>'; };
const initiale = p => esc((p.nom || '?').replace(/_test$/, '')[0].toUpperCase());
const av = (p, cls = '') => p.image ? '<span class="av img ' + cls + '" title="' + esc(p.nom) + '">' + avFond(p.image) + '<b style="background:' + esc(p.couleur) + '">' + initiale(p) + '</b></span>'
  : '<span class="av ' + cls + '" style="background:' + esc(p.couleur) + '" title="' + esc(p.nom) + '">' + initiale(p) + '</span>';
const BCLS = { abo: 'b-abo', gratuit: 'b-gratuit', autre: 'b-autre', payant: 'b-payant', salle: 'b-salle', indispo: 'b-payant' };
function badgeStatut(f) {
  const st = statut(f);
  return '<span class="badge ' + BCLS[st.code] + '">' + esc(st.label) + '</span>' + st.provs.slice(0, 4).map(logo).join('');
}
function annee(f) { return f && f.sortie ? String(f.sortie).slice(0, 4) : ''; }
const rangTxt = r => r === 1 ? '1er' : r + 'e';
const noms = ids => ids.map(id => profil(id).nom).join(', ');
const famille = () => S.profils.filter(p => p.actif && !p.invite && (TEST ? p.test : !p.test));
const CERTIF = { U: 'Tous publics', '10': '-10 ans', '12': '-12 ans', '16': '-16 ans', '18': '-18 ans' };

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
function toastAction(msg, label, fn) {
  document.querySelectorAll('.toast').forEach(t => t.remove());
  const t = document.createElement('div');
  t.className = 'toast'; t.textContent = msg;
  const b = document.createElement('button'); b.textContent = label;
  b.addEventListener('click', ev => { ev.stopPropagation(); t.remove(); fn(); });
  t.appendChild(b); document.body.appendChild(t);
  setTimeout(() => t.remove(), 6000);
}
function erreur(e) { console.error(e); toast(e.message || 'Erreur'); }

function openModal(html) {
  if (!S.modalOpen) S.focusAvant = document.activeElement;
  // si un retour arrière (fermeture précédente) est encore en route, on ajoute l'entrée d'historique après lui
  if (!S.modalOpen) { if (S.popAttendu) S.pushApres = true; else try { history.pushState({ m: 1 }, ''); } catch (e) { /* rien */ } }
  S.modalOpen = true;
  modalEl.innerHTML = '<div class="sheet-bg" data-act="fond"><div class="sheet" role="dialog">' +
    '<button class="icon-btn close" data-act="fermer" aria-label="Fermer">✕</button>' + html + '</div></div>';
}
function setSheet(html) { const s = $('#modal .sheet'); if (s) s.innerHTML = '<button class="icon-btn close" data-act="fermer" aria-label="Fermer">✕</button>' + html; }
function closeModal(fromPop) {
  modalEl.innerHTML = ''; S.ficheOuverte = null;
  const fa = S.focusAvant; S.focusAvant = null;
  if (fa && fa.isConnected && document.documentElement.classList.contains('apptv')) setTimeout(() => { try { fa.focus({ preventScroll: true }); } catch (e) { /* rien */ } }, 50);
  const f = S.apresFermeture; S.apresFermeture = null; S.retourFilm = null;
  if (PARAMS.get('tv') && S.carTile && S.carTile.isConnected) { const t = S.carTile; setTimeout(() => { t.focus({ preventScroll: true }); t.scrollIntoView({ block: 'nearest', inline: 'nearest' }); }, 60); }
  if (S.modalOpen && !fromPop) { S.modalOpen = false; if (f) S.apresPop = f; S.popAttendu = (S.popAttendu || 0) + 1; S.pushApres = false; setTimeout(() => { if (!S.popAttendu) return; S.popAttendu = 0; if (S.pushApres && S.modalOpen) { S.pushApres = false; try { history.pushState({ m: 1 }, ''); } catch (e) { /* rien */ } } }, 1000); try { history.back(); } catch (e) { /* rien */ } if (f) setTimeout(() => { if (S.apresPop === f) { S.apresPop = null; f(); } }, 400); return; }
  S.modalOpen = false;
  if (f) setTimeout(f, 0);
}
window.addEventListener('popstate', () => {
  // retour arrière déclenché par nous-mêmes en fermant une fenêtre : il ne doit pas fermer celle qui vient de s'ouvrir
  if (S.popAttendu) {
    S.popAttendu--;
    if (S.pushApres && S.modalOpen && !S.popAttendu) { S.pushApres = false; try { history.pushState({ m: 1 }, ''); } catch (e) { /* rien */ } }
    if (S.apresPop) { const g = S.apresPop; S.apresPop = null; setTimeout(g, 0); }
    return;
  }
  if (S.choixProfil && !S.modalOpen) { S.choixProfil = false; if (S.meAvant) { S.me = S.meAvant; S.meAvant = null; startApp(); } return; }
  if (S.modalOpen) closeModal(true); if (S.apresPop) { const g = S.apresPop; S.apresPop = null; setTimeout(g, 0); } });

/* ---------- Démarrage ---------- */
async function loadProviders() {
  if (S.providers) return S.providers;
  const r = await TMDB('/watch/providers/movie', { watch_region: 'FR' });
  S.providers = (r.results || []).sort((a, b) => ((a.display_priorities || {}).FR ?? 999) - ((b.display_priorities || {}).FR ?? 999));
  return S.providers;
}
async function loadBase() {
  S.profils = await DB.sel('profils', 'order=cree_le' + TF);
  const r = await DB.sel('reglages', 'cle=eq.abonnements');
  S.prix = {}; DB.sel('prix', 'select=tmdb_id,offres').then(l => l.forEach(x => { S.prix[x.tmdb_id] = x.offres; })).catch(() => {});
  if (r.length) S.abos = r[0].valeur || [];
  else {
    await loadProviders();
    S.abos = S.providers.filter(p => /^(netflix|canal\+|amazon prime video|arte)$/i.test(p.provider_name)).map(p => p.provider_id);
    await DB.ups('reglages', [{ cle: 'abonnements', valeur: S.abos }], 'cle');
  }
  majAbosV2();
  await loadHist();
}
async function majAbosV2() {
  try {
    const [f] = await DB.sel('reglages', 'cle=eq.abos_v2');
    if (f) return;
    await loadProviders();
    const re = /^(netflix|netflix (basic|standard) with ads|canal\+|canal\+ s[ée]ries|amazon prime video|amazon prime video with ads|apple tv\+?|paramount\+|paramount plus|hbo max|max|ocs|ocs go|cin[ée]\+ ocs|arte)$/i;
    const ajout = S.providers.filter(p => re.test(p.provider_name)).map(p => p.provider_id);
    S.abos = [...new Set([...S.abos, ...ajout])];
    await DB.ups('reglages', [{ cle: 'abonnements', valeur: S.abos }, { cle: 'abos_v2', valeur: true }], 'cle');
  } catch (e) { console.warn(e); }
}
async function loadHist() {
  S.hist = await DB.sel('soirees', 'etat=in.(en_cours,terminee)&formule=in.(un_chacun,trois_films)&select=id,resultat,gagnant_tmdb,gagnant_profil,cree_le,lancee_le&order=cree_le.desc' + TF);
}

async function init() {
  if (TEST) { document.querySelector('header h1').innerHTML = 'Soirée <span>TEST</span>'; document.title = 'TEST Soirée films'; }
  try { await loadBase(); }
  catch (e) { app.innerHTML = '<div class="err">Impossible de charger les données. ' + esc(e.message) + '</div>'; return; }
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).catch(() => {});
  const id = store.get('sf_me');
  S.me = S.profils.find(p => p.id === id && p.actif) || null;
  // dans l'appli du vidéoprojecteur, seulement le grand écran : la version téléphone n'y est pas adaptée
  if (!PARAMS.get('tv') && /SoireeFilmsTV/.test(navigator.userAgent)) { location.replace(location.pathname + '?tv=1'); return; }
  if (PARAMS.get('tv')) return modeTele();
  if (!S.me) showProfils(); else startApp();
}

function showProfils() {
  clearInterval(S.timers.soiree); clearInterval(S.timers.veille);
  $('#top').hidden = true; $('#tabs').hidden = true; bannerEl.innerHTML = '';
  const ps = S.profils.filter(p => p.actif && (TEST ? p.test || p.invite : !p.test));
  const invitation = PARAMS.get('s');
  app.innerHTML = '<div style="padding-top:6vh;text-align:center"><h1>Qui regarde ?</h1>' +
    '<p class="muted">' + (invitation ? 'Tu as été invité·e à une soirée films. Choisis ton profil, ou entre ton prénom si tu es nouveau.' : 'Choisis ton profil sur cet appareil.') + '</p></div>' +
    '<div class="profils">' + ps.map(p => '<button data-act="choisir" data-id="' + p.id + '">' + av(p, 'lg') + esc(p.nom) +
      (p.invite ? '<span class="small muted">invité</span>' : p.test ? '<span class="small muted">test</span>' : '') + '</button>').join('') +
    '<button data-act="nouveau-profil"><span class="av lg" style="background:var(--bg3);color:var(--ink)">+</span>' + (invitation ? 'Je suis nouveau' : 'Nouveau profil') + '</button></div>';
}

async function startApp() {
  $('#top').hidden = false; $('#tabs').hidden = false;
  $('#me-chip').innerHTML = av(S.me) + '<span>' + esc(S.me.nom) + '</span>';
  stripTest(); imagesParDefaut();
  await chargerMesIds();
  const s = PARAMS.get('s');
  const f = PARAMS.get('f'), t = PARAMS.get('t'), c = PARAMS.get('c'), iid = PARAMS.get('i'), cl = PARAMS.get('cloche');
  if (s || f || t || c || iid || cl) { history.replaceState(null, '', location.pathname); ['s', 'f', 't', 'c', 'i', 'cloche'].forEach(k => PARAMS.delete(k)); }
  if (s) { S.proposerDirect = s; openSoiree(s); }
  else { go(S.tab === 'soiree' ? 'accueil' : S.tab); if (!(f || t || c || iid || cl) && !PARAMS.get('tv') && store.get('sf_egg_jour') !== new Date().toDateString()) { setTimeout(() => lancerEgg(5000, true), 1200); } if (f) openFilm(f); if (t) openSerie(t); if (c) openSortie(c); if (iid) openIdee(iid); if (cl) chargerNotifs().then(modalNotifs).catch(() => {}); }
  veille(); verifierAbonnementPush(); rattraperVus().catch(e => console.warn(e)); chargerListes().catch(() => {});
  clearInterval(S.timers.veille);
  S.timers.veille = setInterval(veille, 20000);
}
async function chargerMesIds() {
  const [r, rs] = await Promise.all([DB.sel('liste', 'profil_id=eq.' + S.me.id + '&select=tmdb_id,vu,avis,revoir'), DB.sel('liste_series', 'profil_id=eq.' + S.me.id + '&select=tmdb_id,statut,avis')]);
  S.mesIds = new Set(r.map(x => x.tmdb_id));
  S.mesSeries = new Set(rs.map(x => x.tmdb_id));
  S.etat = Object.fromEntries(r.map(x => [x.tmdb_id, { vu: x.vu, avis: x.avis, revoir: x.revoir }]));
  S.etatS = Object.fromEntries(rs.map(x => [x.tmdb_id, { statut: x.statut, avis: x.avis }]));
}

function placerBosse() {
  const nav = $('#tabs'), b = nav && nav.querySelector('button.on'), el = $('#bosse');
  if (!el) return;
  if (!b) { el.style.opacity = 0; return; }
  el.style.opacity = 1;
  el.style.left = (b.offsetLeft + b.offsetWidth / 2) + 'px';
}
window.addEventListener('resize', placerBosse);
function go(tab) {
  S.tab = tab;
  clearInterval(S.timers.soiree);
  document.querySelectorAll('#tabs button').forEach(b => b.classList.toggle('on', b.dataset.tab === tab || (tab === 'stats' && b.dataset.tab === 'accueil')));
  placerBosse();
  window.scrollTo(0, 0);
  drawBanner();
  if (tab === 'accueil' && S.me) veille();
  ({ accueil: renderAccueil, liste: renderListe, chercher: renderChercher, soirees: renderSoirees, reglages: renderReglages, stats: renderStats }[tab] || renderAccueil)();
}

async function chargerMesActions(ids) {
  if (!ids.length) { S.dejaProp = new Set(); S.dejaVote = new Set(); return; }
  const [p, v] = await Promise.all([
    DB.sel('propositions', 'profil_id=eq.' + S.me.id + '&soiree_id=in.(' + ids.join(',') + ')&select=soiree_id'),
    DB.sel('votes', 'votant_id=eq.' + S.me.id + '&soiree_id=in.(' + ids.join(',') + ')&select=soiree_id,tour')
  ]);
  S.dejaProp = new Set(p.map(x => x.soiree_id)); S.dejaVote = new Set(v.map(x => x.soiree_id + ':' + x.tour));
}
/* ---------- Veille : soirées, confirmations et notes ---------- */
// Cloche : les notifications envoyées ces 30 derniers jours restent consultables, pastille pour les non lues
const cleNotifVu = () => 'sf_notif_vu_' + S.me.id;
async function chargerNotifs() {
  const depuis = new Date(Date.now() - 30 * 86400000).toISOString();
  const l = await DB.sel('notifications', 'profil_id=eq.' + S.me.id + '&envoye_le=not.is.null&envoyer_apres=gte.' + depuis + '&order=envoyer_apres.desc&limit=100');
  S.notifs = l;
  const vu = store.get(cleNotifVu()) || '';
  const n = l.filter(x => x.envoyer_apres > vu).length, el = $('#notif-n');
  if (el) { el.hidden = !n; el.textContent = n > 9 ? '9+' : n; }
  return l;
}
function quandNotif(d) {
  const m = Math.round((Date.now() - new Date(d)) / 60000);
  return m < 60 ? 'il y a ' + Math.max(1, m) + ' min' : m < 1440 ? 'il y a ' + Math.round(m / 60) + ' h' : m < 2880 ? 'hier' : 'il y a ' + Math.round(m / 1440) + ' j';
}
async function modalNotifs() {
  openModal('<h2>Notifications</h2><div id="notif-l"><div class="loader">…</div></div>');
  try {
    const l = await chargerNotifs(), vu = store.get(cleNotifVu()) || '';
    if (l.length) store.set(cleNotifVu(), l[0].envoyer_apres);
    const el = $('#notif-n'); if (el) el.hidden = true;
    const z = $('#notif-l'); if (!z) return;
    // les nouvelles en haut ; les déjà lues restent consultables, repliées
    const ligne = x => '<button class="notif' + (x.envoyer_apres > vu ? ' nv' : '') + '" data-act="notif-ouvrir" data-u="' + esc(x.url || '') + '"><b>' + esc(x.titre) + '</b><span class="q">' + quandNotif(x.envoyer_apres) + '</span>' + (x.corps ? '<p>' + esc(x.corps) + '</p>' : '') + '</button>';
    const nv = l.filter(x => x.envoyer_apres > vu), lues = l.filter(x => !(x.envoyer_apres > vu));
    z.innerHTML = (nv.length ? '<div class="notif-l">' + nv.map(ligne).join('') + '</div>' : '<p class="muted">Rien de nouveau.</p>') +
      (lues.length ? '<details class="notif-lues"><summary>Déjà lues (' + lues.length + ')</summary><div class="notif-l">' + lues.map(ligne).join('') + '</div></details>' : '');
  } catch (e) { erreur(e); }
}
function ouvrirLienNotif(u) {
  const q = new URLSearchParams(String(u || '').replace(/^[^?]*\?/, ''));
  const s = q.get('s'), f = q.get('f'), t = q.get('t'), c = q.get('c'), i = q.get('i');
  const faire = () => s ? openSoiree(s) : f ? openFilm(+f) : t ? openSerie(+t) : c ? openSortie(c) : i ? openIdee(i) : null;
  if (S.modalOpen) { S.apresFermeture = faire; closeModal(); } else faire();
}
async function veille() {
  if (!S.me) return;
  chargerNotifs().catch(() => {});
  try {
    const [r, idees] = await Promise.all([DB.sel('participants', 'profil_id=eq.' + S.me.id + '&select=soiree_id,statut,soirees(*)'), chargerIdees()]);
    const mes = r.filter(x => x.soirees && (TEST || !x.soirees.test));
    S.actives = mes.map(x => x.soirees).filter(s => ACTIFS.includes(s.etat));
    S.aConfirmer = mes.filter(x => x.statut === 'en_attente').map(x => x.soirees);
    S.sortiesInv = [];
    await chargerMesActions(S.actives.map(x => x.id));
    S.ideesPour = idees.filter(i => (i.pour || []).includes(S.me.id) && !(i.reponses || {})[S.me.id]);
    drawBanner();
    if (S.modalOpen) return;
    // sortie ciné passée où j'avais dit oui, pas encore confirmée : on demande une fois si elle a eu lieu
    try {
      const so0 = (await DB.sel('sorties_participants', 'profil_id=eq.' + S.me.id + '&reponse=eq.oui&select=sorties(*)')).map(x => x.sorties)
        .filter(so => so && !!so.test === !!TEST && !so.annulee && so.seance && Date.now() - new Date(so.seance) < 7 * 864e5);
      if (so0.length) {
        await filmsEnCache(so0.map(so => so.tmdb_id));
        const dem = new Set(JSON.parse(store.get('sf_sorties_demandees_' + S.me.id) || '[]'));
        const ps = await DB.sel('sorties_participants', 'sortie_id=in.(' + so0.map(so => so.id).join(',') + ')&reponse=eq.present&select=sortie_id');
        const aDem = so0.find(so => finSortie(so) < Date.now() && !dem.has(so.id) && !ps.some(p => p.sortie_id === so.id));
        if (aDem) { dem.add(aDem.id); store.set('sf_sorties_demandees_' + S.me.id, JSON.stringify([...dem].slice(-100))); return openSortie(aDem.id); }
      }
    } catch (e) {}
    const nouvelles = S.aConfirmer.filter(s => !S.skipNotes.has('c' + s.id));
    if (nouvelles.length) { S.aConfirmer.forEach(s => S.skipNotes.add('c' + s.id)); return modalConfirmerTout(); }
    const now = Date.now(), dues = [];
    mes.forEach(x => {
      const s = x.soirees;
      if (x.statut !== 'confirme') return;
      if (['en_cours', 'terminee'].includes(s.etat) && s.formule !== 'vue' && s.fin_prevue && s.mode_vote === 'telephones' &&
        now > new Date(s.fin_prevue).getTime() + 30 * 60e3 && now - new Date(s.lancee_le).getTime() < 7 * 864e5) dues.push({ s, tmdb: s.gagnant_tmdb });
    });
    const tir = mes.filter(x => x.soirees.formule === 'tirage' && x.statut === 'confirme').map(x => x.soirees.id);
    if (tir.length) {
      const t = await DB.sel('tirages', 'soiree_id=in.(' + tir.join(',') + ')&fin_prevue=not.is.null');
      t.forEach(x => { if (now > new Date(x.fin_prevue).getTime() + 30 * 60e3 && now - new Date(x.lancee_le).getTime() < 7 * 864e5) dues.push({ s: mes.find(m => m.soirees.id === x.soiree_id).soirees, tmdb: x.tmdb_id }); });
    }
    // un film déjà proposé à la note (noté ou annulé) n'est plus jamais redemandé sur ce téléphone ; le bouton « Noter » de la soirée reste là
    const dejaDemande = new Set(JSON.parse(store.get('sf_notes_demandees_' + S.me.id) || '[]'));
    const todo = dues.filter(d => !S.skipNotes.has(d.s.id + ':' + d.tmdb) && !dejaDemande.has(d.s.id + ':' + d.tmdb));
    if (!todo.length) return;
    const notes = await DB.sel('notes', 'profil_id=eq.' + S.me.id + '&soiree_id=in.(' + [...new Set(todo.map(d => d.s.id))].join(',') + ')');
    const d = todo.find(x => !notes.some(n => n.soiree_id === x.s.id && n.tmdb_id === x.tmdb));
    if (d) { S.skipNotes.add(d.s.id + ':' + d.tmdb); dejaDemande.add(d.s.id + ':' + d.tmdb); store.set('sf_notes_demandees_' + S.me.id, JSON.stringify([...dejaDemande].slice(-200))); await filmsEnCache([d.tmdb]); modalNote(d.s, S.me.id, d.tmdb); }
  } catch (e) { console.warn(e); }
}

const masques = () => { try { return JSON.parse(store.get('sf_masques') || '[]'); } catch (e) { return []; } };
function masquer(k) {
  const l = masques(); if (!l.includes(k)) l.push(k);
  store.set('sf_masques', JSON.stringify(l.slice(-200)));
  const el = bannerEl.querySelector('[data-mask="' + k + '"]');
  if (el && el.classList.contains('banner')) { el.style.transition = 'transform .2s, opacity .2s, height .2s, margin .2s, padding .2s'; el.style.opacity = 0; setTimeout(drawBanner, 200); } else drawBanner();
}
// balayer un bandeau pour le masquer
(() => {
  let d = null, avale = false;
  document.addEventListener('pointerdown', ev => { const b = ev.target.closest('#banner .banner, .encours .banner'); if (!b || ev.target.closest('.bx')) return; d = { b, x: ev.clientX, y: ev.clientY, dx: 0 }; });
  document.addEventListener('pointermove', ev => { if (!d) return; d.dx = ev.clientX - d.x; if (Math.abs(d.dx) > 8 && Math.abs(d.dx) > Math.abs(ev.clientY - d.y)) { d.b.style.transition = 'none'; d.b.style.transform = 'translateX(' + d.dx + 'px)'; d.b.style.opacity = String(1 - Math.min(.8, Math.abs(d.dx) / 300)); } });
  const fin = () => { if (!d) return; const { b, dx } = d; d = null;
    if (Math.abs(dx) > 90 && b.closest('.encours')) { avale = true; balayerSoiree(b, dx); }
    else if (Math.abs(dx) > 90) { avale = true; b.style.transition = 'transform .2s, opacity .2s'; b.style.transform = 'translateX(' + (dx > 0 ? 120 : -120) + '%)'; b.style.opacity = 0; setTimeout(() => masquer(b.dataset.mask), 180); }
    else { if (Math.abs(dx) > 8) avale = true; b.style.transition = 'transform .2s, opacity .2s'; b.style.transform = ''; b.style.opacity = ''; } };
  document.addEventListener('pointerup', fin); document.addEventListener('pointercancel', fin);
  document.addEventListener('click', ev => { if (avale) { avale = false; if (ev.target.closest('#banner, .encours')) { ev.stopPropagation(); ev.preventDefault(); } } }, true);
})();
// Page Soirées : balayer une soirée « En cours » = l'annuler (si je l'ai créée), sinon masquer son bandeau
function balayerSoiree(b, dx) {
  const s = (S.enCours || []).concat(S.actives || []).find(x => String(x.id) === b.dataset.id);
  const revenir = () => { b.style.transition = 'transform .2s, opacity .2s'; b.style.transform = ''; b.style.opacity = ''; };
  const partir = fn => { b.style.transition = 'transform .2s, opacity .2s'; b.style.transform = 'translateX(' + (dx > 0 ? 120 : -120) + '%)'; b.style.opacity = 0; setTimeout(fn, 180); };
  if (!s) return revenir();
  if (s.cree_par !== S.me.id) return partir(() => { masquer(b.dataset.mask); toast('Bandeau masqué'); renderSoirees(); });
  revenir();
  openModal('<h2>Annuler cette soirée ?</h2><p class="muted">' + esc((s.titre || 'Soirée films') + (s.date_prevue ? ' · ' + fmtJourDate(s.date_prevue) : '')) + '</p>' +
    '<div class="stack" style="margin-top:16px"><button class="btn red block" data-act="annuler-balaye" data-id="' + s.id + '">Annuler la soirée</button>' +
    '<button class="btn ghost block" data-act="fermer">Garder</button></div>');
}
// État d'une soirée vu par moi : à moi d'agir (rouge), résultat (noir), en attente (crème)
function etatSoiree(s) {
  const moiProp = (S.dejaProp || new Set()).has(s.id), moiVote = (S.dejaVote || new Set()).has(s.id + ':' + s.tour);
  const passee = s.etat === 'resultat' && s.date_prevue && new Date(s.date_prevue) < new Date(new Date().setHours(0, 0, 0, 0));
  if (s.etat === 'propositions' && s.films_secrets && (s.prets || s.devoile)) {
    if (s.cree_par === S.me.id) return ['action', s.devoile ? 'Ouvre le vote' : 'Dévoile les films'];
    return ['attente', s.devoile ? 'Films dévoilés' : 'Soirée incognito'];
  }
  if (s.etat === 'propositions') {
    if (s.formule === 'trois_films' && s.proposeur_id !== S.me.id) return ['attente', profil(s.proposeur_id).nom + ' choisit les films'];
    return moiProp ? ['attente', 'En attente des autres'] : ['action', s.formule === 'tirage' ? 'Mets ton film dans la réserve' : 'Propose ton film'];
  }
  if (s.etat === 'vote' && s.formule === 'trois_films' && s.proposeur_id === S.me.id) return ['attente', 'Les autres votent'];
  if (s.etat === 'vote') return moiVote ? ['attente', 'Tu as voté'] : ['action', 'À toi de voter'];
  if (s.etat === 'resultat') return passee ? ['action', 'Elle a eu lieu ?'] : ['resultat', 'Le film est choisi'];
  if (s.etat === 'reserve') return ['attente', 'Cycle en cours'];
  return ['attente', 'Film en cours'];
}
function dateAffiche(iso) {
  if (!iso) return '<span class="bdate aprog"><b>À programmer</b></span>';
  const d = new Date(iso), j = d.toLocaleDateString('fr-FR', { weekday: 'short' }).replace('.', '');
  return '<span class="bdate"><b>' + esc(j) + ' ' + d.getDate() + '</b><small>' + (d.getHours() || d.getMinutes() ? String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0') : '') + '</small></span>';
}
function bandeauSoiree(s, fin) {
  const [cls, lab] = etatSoiree(s);
  return '<button class="banner b-' + cls + '" data-mask="' + cleSoiree(s) + '" data-act="ouvrir-soiree" data-id="' + s.id + '"' + (s.etat === 'vote' ? ' data-k="vote"' : '') + '>' +
    '<span style="flex:1;min-width:0"><b>' + esc(lab) + '</b><span class="small">' + esc((s.titre || 'Soirée films') + (s.theme ? ' · ' + s.theme : '')) + '</span></span>' + dateAffiche(s.date_prevue) + (fin || '') + '</button>';
}
const cleSoiree = s => 's:' + s.id + ':' + s.etat + ':' + etatSoiree(s)[0];
function drawBanner() {
  if (S.tab === 'soiree' || S.tab === 'soirees' || S.tab === 'tv' || !S.me) { bannerEl.innerHTML = ''; return; }
  const M = masques(), X = k => '<span class="bx" data-act="masquer" data-mask="' + k + '" aria-label="Masquer">' + ico('croix') + '</span>';
  const rang = s => ({ action: 0, resultat: 1, attente: 2 })[etatSoiree(s)[0]];
  bannerEl.innerHTML = S.actives.filter(s => !M.includes(cleSoiree(s))).sort((a, b) => rang(a) - rang(b)).map(s => bandeauSoiree(s, X(cleSoiree(s)))).join('') +
    (() => { const l = (S.aConfirmer || []).filter(s => !M.includes('c:' + s.id)); if (!l.length) return '';
      const cle = 'c:' + l.map(s => s.id).join(',');
      return '<button class="banner b-action" data-mask="' + cle + '" data-act="confirmer"><span style="flex:1"><b>' + (l.length > 1 ? l.length + ' soirées à confirmer' : 'Soirée à confirmer') + '</b><span class="small">' +
        (l.length > 1 ? 'Valide-les d\'un coup, avec ta note' : esc(profil((l[0].resultat && l[0].resultat.vu_par) || l[0].cree_par).nom) + ' dit que vous avez regardé un film ensemble') + '</span></span>' + X(cle) + '</button>'; })() +
    (S.ideesPour || []).filter(i => !M.includes('i:' + i.id)).map(i => '<button class="banner b-attente" data-mask="i:' + i.id + '" data-act="ouvrir-idee" data-id="' + i.id + '"><span style="flex:1"><b>' + esc(profil(i.de).nom) + ' te propose ' + esc(titreIdee(i)) + '</b><span class="small">On le regarde ensemble ?</span></span>' + X('i:' + i.id) + '</button>').join('');
}

/* ---------- Ma liste et sélections ---------- */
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
const FILTRES_L = [['tout', 'Tout'], ['envie', 'Envie'], ['encours', 'En cours'], ['episodes', 'Nouveaux épisodes'], ['vus', 'Vus'], ['aimes', 'Aimés'], ['dispo', 'Dispo']];
const cinematheque = () => '<div class="cinema-plaque"><span class="cp-haut">La cinémathèque de</span><span class="cp-nom">' + esc(S.me.nom.replace(/_test$/, '')) + '</span><span class="cp-bas">' + (S.liste ? S.liste.length + (S.listeS || []).length + ' titres' : '') + '</span></div>';
// d'abord Films / Séries (ou les deux), puis le filtre d'état, qui se combine avec
const switchListe = () => cinematheque() + '<div class="crit-type type-l">' + [['tout', 'Tout'], ['films', 'Films'], ['series', 'Séries']].map(([k, l]) => '<button class="' + ((S.typeL || 'tout') === k ? 'on' : '') + '" data-act="type-l" data-k="' + k + '">' + l + '</button>').join('') + '</div>' +
  '<div class="filters chips">' + FILTRES_L.filter(([k]) => !(S.typeL === 'films' && (k === 'encours' || k === 'episodes'))).map(([k, l]) => '<button class="' + (S.vueListe === 'liste' && S.filtreL === k ? 'on' : '') + '" data-act="filtre-l" data-k="' + k + '">' + l + '</button>').join('') +
  '<button class="' + (S.vueListe === 'recos' ? 'on' : '') + '" data-act="vue-liste" data-k="recos">' + ico('pouce') + ' Pour toi</button>' +
  '<button class="' + (S.vueListe === 'selections' ? 'on' : '') + '" data-act="vue-liste" data-k="selections">Sélections</button>' +
  '<button class="' + (S.vueListe === 'artistes' ? 'on' : '') + '" data-act="vue-liste" data-k="artistes">Artistes</button></div>' +
  // durée : seulement pour les films (les séries n'ont pas de durée fiable)
  (S.typeL === 'films' && S.vueListe === 'liste' ? '<div class="filters chips-f duree-l">' + [[90, '≤ 1 h 30'], [105, '≤ 1 h 45'], [120, '≤ 2 h']].map(([k, l]) => '<button class="' + (S.dureeL === k ? 'on' : '') + '" data-act="duree-l" data-k="' + k + '">' + l + '</button>').join('') + '</div>' : '');

async function renderListe() {
  if (S.vueListe === 'selections') return renderSelections();
  if (S.vueListe === 'artistes') return renderArtistes();
  if (S.vueListe === 'recos') { app.innerHTML = switchListe() + '<div id="reco"><div class="loader">…</div></div>'; return chargerRecos(); }
  S.vueListe = 'liste'; S.filtreL = S.filtreL || 'tout';
  app.innerHTML = switchListe() + '<div class="loader">…</div>';
  try {
    const [rows, rs] = await Promise.all([
      DB.sel('liste', 'profil_id=eq.' + S.me.id + '&select=*,films(*)&order=ajoute_le.desc'),
      DB.sel('liste_series', 'profil_id=eq.' + S.me.id + '&select=*,series(*)&order=ajoute_le.desc')
    ]);
    rows.forEach(r => { if (r.films) S.films[r.tmdb_id] = r.films; });
    rs.forEach(r => { if (r.series) S.series[r.tmdb_id] = r.series; });
    S.liste = rows; S.listeS = rs; S.mesIds = new Set(rows.map(r => r.tmdb_id)); S.mesSeries = new Set(rs.map(r => r.tmdb_id));
    // films de mes envies qui viennent d'arriver (pas dispo, ni à louer → maintenant sur un abonnement, gratuit ou à louer) : ils remontent en tête
    S.arrivees = {};
    const env = rows.filter(r => !r.vu).map(r => r.tmdb_id);
    if (env.length) {
      const h = await DB.sel('historique_offres', 'tmdb_id=in.(' + env.join(',') + ')&date=gte.' + new Date(Date.now() - 21 * 864e5).toISOString() + '&select=tmdb_id,date,avant,apres&order=date.desc').catch(() => []);
      // arrivée = maintenant sur nos abonnements (ou gratuit) alors qu'il n'y était pas, ou à louer alors qu'il n'était visible nulle part
      const code = o => statut({ offres: o || {} }).code, chez = c => ['abo', 'gratuit'].includes(c);
      h.forEach(x => { const a = code(x.avant), b = code(x.apres);
        if (!S.arrivees[x.tmdb_id] && ((chez(b) && !chez(a)) || (b === 'payant' && !chez(a) && a !== 'payant'))) S.arrivees[x.tmdb_id] = x.date; });
    }
    if (S.tab !== 'liste') return;
    drawListe();
    rafraichir(rows.map(r => r.tmdb_id));
  } catch (e) { app.innerHTML = '<div class="err">' + esc(e.message) + '</div>'; }
}
function drawListe() {
  if (S.vueListe !== 'liste' || !S.liste) return;
  // les envies qui viennent d'arriver passent devant tout le reste (la plus récente arrivée d'abord)
  const arr = S.arrivees || {};
  const items = S.liste.filter(r => r.films).map(r => ({ type: 'film', r, f: r.films, date: !r.vu && arr[r.tmdb_id] ? '9' + arr[r.tmdb_id] : r.ajoute_le, vu: r.vu, avis: r.avis }))
    .concat((S.listeS || []).filter(r => r.series).map(r => ({ type: 'serie', r, f: r.series, date: r.ajoute_le, vu: r.statut === 'vu', avis: r.avis, statut: r.statut })))
    .sort((a, b) => String(b.date).localeCompare(String(a.date)));
  const F = {
    tout: () => true, films: x => x.type === 'film', series: x => x.type === 'serie',
    envie: x => x.type === 'film' ? (!x.vu || x.r.revoir) : x.statut === 'envie', encours: x => x.statut === 'en_cours', episodes: x => x.type === 'serie' && x.statut !== 'abandon' && !!etiquetteEp(x.f, x.r), vus: x => x.vu, aimes: x => x.avis === 'aime',
    dispo: x => (!x.vu || (x.r && x.r.revoir)) && (x.type === 'film' ? dispo(S.films[x.r.tmdb_id]) : ['abo', 'gratuit'].includes(statut({ offres: x.f.offres }).code))
  };
  const q = norm(S.lq || '');
  const typ = S.typeL === 'films' ? F.films : S.typeL === 'series' ? F.series : F.tout;
  const dMax = S.typeL === 'films' && S.dureeL ? S.dureeL : 0;
  const l = items.filter(typ).filter(F[S.filtreL] || F.tout).filter(x => !q || norm(x.f.titre).includes(q)).filter(x => !dMax || (x.f.duree && x.f.duree <= dMax));
  if ($('#lgrid') && $('#lq')) { $('#lgrid').innerHTML = grilleListe(l, items.length); return; }
  app.innerHTML = switchListe() + '<input type="search" id="lq" class="lq" placeholder="Chercher dans ma cinémathèque" value="' + esc(S.lq || '') + '" autocomplete="off"><div id="lgrid">' + grilleListe(l, items.length) + '</div>';
  $('#lq').addEventListener('input', e => { S.lq = e.target.value; drawListe(); });
}
// Séries : nouvel épisode (moins de 7 jours), prochain épisode dans le mois, nouvelle saison annoncée
function etiquetteEp(s, r) {
  if (r && r.statut === 'abandon') return { txt: 'Abandonnée' };
  if (r && r.statut === 'vu' && r.vu_saisons && s && s.nb_saisons > r.vu_saisons && s.dernier_ep && s.dernier_ep.s > r.vu_saisons) return { txt: 'Saison ' + s.dernier_ep.s + ' disponible', neuf: true };
  if (r && r.statut === 'vu' && s && s.prochain_ep && s.prochain_ep.e === 1) { const p = s.prochain_ep; return p.date ? { txt: 'Saison ' + p.s + ' le ' + new Date(p.date + 'T12:00:00').toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' }) } : { txt: 'Saison ' + p.s + ' annoncée' }; }
  if (r && r.statut === 'vu') return null;
  const d = s && s.dernier_ep, p = s && s.prochain_ep, auj = isoJour(new Date()), court = iso => new Date(iso + 'T12:00:00').toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' });
  if (d && d.date && d.date <= auj && new Date(d.date) > Date.now() - 7 * 864e5) return { txt: 'Nouvel épisode S' + d.s + '·É' + d.e, neuf: true };
  if (p && p.date && p.e === 1 && new Date(p.date) < Date.now() + 180 * 864e5) return { txt: 'Saison ' + p.s + ' le ' + court(p.date) };
  if (p && p.date && new Date(p.date) < Date.now() + 31 * 864e5) return { txt: 'Prochain épisode le ' + court(p.date) };
  return null;
}
function grilleListe(l, n) {
  return (l.length ? '<div class="grid">' + l.map(x => tuile(x.type === 'film' ? { id: x.f.tmdb_id, title: x.f.titre, poster_path: x.f.affiche, nodate: true, ep: x.r.vu && x.r.revoir ? { txt: 'À revoir' } : null }
      : { id: x.f.tmdb_id, name: x.f.titre, poster_path: x.f.affiche, media_type: 'tv', nodate: true, ep: etiquetteEp(x.f, x.r) })).join('') + '</div>'
      : '<div class="empty">' + (n ? 'Rien ici.' : 'Ta liste est vide : cherche un film et touche le signet.') + '</div>');
}
function carte(f, r) {
  if (!f) return '';
  const extra = r && r.vu ? (r.avis === 'aime' ? '<span class="badge b-gratuit">Aimé</span>' : r.avis === 'pas_aime' ? '<span class="badge b-payant">Pas aimé</span>' : '') + '<span class="badge b-autre">Vu' + (r.vu_le ? ' le ' + esc(new Date(r.vu_le).toLocaleDateString('fr-FR')) : '') +
      ((r.vu_avec || []).length ? ' avec ' + esc(noms(r.vu_avec)) : '') + '</span>'
    : (r && (r.avec || []).length ? '<span class="badge b-prop">À voir avec ' + esc(noms(r.avec)) + '</span>' : '');
  return '<button class="card" data-act="film" data-id="' + f.tmdb_id + '">' + poster(f.affiche, 'w154') +
    '<span><span class="t">' + esc(f.titre) + '</span><span class="m">' + [annee(f), duree(f.duree), f.genres].filter(Boolean).map(esc).join(' · ') +
    '</span><span class="badges">' + (r && r.vu ? '' : badgeStatut(f)) + extra + badgeProp(f.tmdb_id) + '</span></span></button>';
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
    if (S.modalOpen && $('#avec-zone')) openFilm(id);
  } catch (e) { erreur(e); }
}

async function chargerSelections() {
  S.selections = await DB.sel('selections', 'order=cree_le.desc' + TF);
  S.selections = S.selections.filter(s => s.partagee || s.profil_id === S.me.id);
  return S.selections;
}
async function renderSelections() {
  app.innerHTML = switchListe() + '<div class="loader">Chargement…</div>';
  try {
    await chargerSelections();
    const comptes = S.selections.length ? await DB.sel('selection_films', 'selection_id=in.(' + S.selections.map(s => s.id).join(',') + ')&select=selection_id') : [];
    if (S.tab !== 'liste' || S.vueListe !== 'selections') return;
    app.innerHTML = switchListe() + '<button class="btn red block" data-act="nouvelle-selection" style="margin-bottom:14px">+ Nouvelle sélection</button>' +
      (S.selections.length ? '<div class="stack">' + S.selections.map(s => '<button class="hist" style="grid-template-columns:1fr auto" data-act="selection" data-id="' + s.id + '"><span><b>' + esc(s.nom) + '</b><br>' +
        '<span class="small muted">par ' + esc(profil(s.profil_id).nom) + (s.partagee ? ' · partagée' : ' · perso') + '</span></span><span class="badge b-autre">' +
        comptes.filter(c => c.selection_id === s.id).length + ' films</span></button>').join('') + '</div>'
        : '<div class="empty">Aucune sélection.<br>Crée-en une, puis ajoute des films depuis leur fiche.</div>');
  } catch (e) { app.innerHTML = switchListe() + '<div class="err">' + esc(e.message) + '</div>'; }
}
function modalNouvelleSelection(tmdbId) {
  openModal('<h2>Nouvelle sélection</h2><input type="text" id="sel-nom" placeholder="Ex. : Cycle Hitchcock" style="margin-top:14px" maxlength="60">' +
    '<label class="opt" style="margin-top:10px"><input type="checkbox" id="sel-part" checked> Partagée avec la famille</label>' +
    '<button class="btn red block" data-act="creer-selection" data-id="' + (tmdbId || '') + '" style="margin-top:16px">Créer</button>');
}
async function creerSelection(tmdbId) {
  const nom = $('#sel-nom').value.trim();
  if (!nom) { toast('Donne un nom à la sélection'); return; }
  try {
    const [s] = await DB.ins('selections', [{ nom, profil_id: S.me.id, partagee: $('#sel-part').checked, test: TEST }]);
    if (tmdbId) await DB.ins('selection_films', [{ selection_id: s.id, tmdb_id: +tmdbId, ajoute_par: S.me.id }]);
    closeModal(); toast('Sélection créée');
    if (S.tab === 'liste') { S.vueListe = 'selections'; renderListe(); }
  } catch (e) { erreur(e); }
}
async function openSelection(id) {
  openModal('<div class="loader">Chargement…</div>');
  try {
    const [s] = await DB.sel('selections', 'id=eq.' + id);
    const rows = await DB.sel('selection_films', 'selection_id=eq.' + id + '&select=*,films(*)&order=ajoute_le.desc');
    rows.forEach(r => { if (r.films) S.films[r.tmdb_id] = r.films; });
    const tri = rows.sort((a, b) => statut(S.films[a.tmdb_id]).rang - statut(S.films[b.tmdb_id]).rang);
    setSheet('<h2>' + esc(s.nom) + '</h2><p class="small muted">par ' + esc(profil(s.profil_id).nom) + ' · ' + rows.length + ' films</p>' +
      '<input type="search" id="selq" placeholder="Ajouter un film…" autocomplete="off" style="margin-top:8px"><div id="selres"></div>' +
      '<div class="cards" style="margin-top:14px">' + (tri.map(r => carte(S.films[r.tmdb_id])).join('') || '<p class="muted">Aucun film pour l\'instant.</p>') + '</div>' +
      (s.profil_id === S.me.id ? '<button class="btn ghost block" style="margin-top:16px" data-act="suppr-selection" data-id="' + id + '">Supprimer la sélection</button>' : ''));
    $('#selq').addEventListener('input', e => { clearTimeout(S.timers.sq); const v = e.target.value; S.timers.sq = setTimeout(() => rechercheMini(v, '#selres', 'ajout-sel', id), 400); });
  } catch (e) { erreur(e); }
}
const nonLatin = t => /[\u0400-\u04ff\u0590-\u06ff\u0e00-\u0e7f\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/.test(t || '');
// Titres en alphabet non latin : on prend le titre anglais s'il existe
async function titresLatins(res, path, q) {
  const l = (res || []).filter(m => nonLatin(m.title || m.name));
  if (!l.length) return res;
  try {
    const en = await TMDB(path, { query: q, include_adult: 'false', language: 'en-US' });
    const t = Object.fromEntries((en.results || []).map(m => [m.id, m.title || m.name]));
    l.forEach(m => { const e = t[m.id]; if (e && !nonLatin(e)) { if (m.title) m.title = e; else m.name = e; } });
  } catch (e) { /* rien */ }
  return res;
}
async function rechercheMini(q, cible, act, extra) {
  const el = $(cible); if (!el) return;
  if (q.trim().length < 2) { el.innerHTML = ''; return; }
  try {
    const r = await TMDB('/search/movie', { query: q, include_adult: 'false' });
    await titresLatins(r.results, '/search/movie', q);
    el.innerHTML = '<div class="stack" style="margin-top:10px">' + (r.results || []).slice(0, 8).map(m => '<button class="hist" data-act="' + act + '" data-id="' + m.id + '" data-p="' + esc(extra || '') + '">' +
      poster(m.poster_path, 'w92') + '<span><b>' + esc(m.title) + '</b><br><span class="small muted">' + esc(String(m.release_date || '').slice(0, 4)) + '</span></span></button>').join('') + '</div>';
  } catch (e) { erreur(e); }
}
async function ajoutSelection(tmdbId, selId) {
  try {
    await getFilm(tmdbId);
    await DB.ups('selection_films', [{ selection_id: selId, tmdb_id: +tmdbId, ajoute_par: S.me.id }], 'selection_id,tmdb_id');
    toast('Ajouté à la sélection');
    if ($('#selq')) openSelection(selId); else closeModal();
  } catch (e) { erreur(e); }
}
async function modalChoixSelection(tmdbId) {
  await chargerSelections();
  openModal('<h2>Ajouter à une sélection</h2><div class="stack" style="margin-top:14px">' +
    S.selections.map(s => '<button class="hist" style="grid-template-columns:1fr" data-act="ajout-sel" data-id="' + tmdbId + '" data-p="' + s.id + '"><b>' + esc(s.nom) + '</b></button>').join('') +
    '<button class="btn" data-act="nouvelle-selection" data-id="' + tmdbId + '">+ Nouvelle sélection</button></div>');
}

/* ---------- Sorties et recherche ---------- */
function tuile(m) {
  const tv = m.media_type === 'tv';
  const coin = (m.coin ? '<span class="coin">' + m.coin + '</span>' : '') + (m.avs ? '<span class="avs">' + m.avs.map(id => av(profil(id))).join('') + '</span>' : '');
  const sous = m.nodate ? '' : m.badge || (tv ? '' : m.release_date && new Date(m.release_date) > Date.now() - 60 * 864e5 ? fmtDate(m.release_date) : '');
  return '<div class="poster"><button style="width:100%;text-align:left" data-act="' + (tv ? 'serie' : 'film') + '" data-id="' + m.id + '" aria-label="' + esc(tv ? m.name || m.title : m.title) + '">' + affiche(m.poster_path, 'w342', tv ? m.name || m.title : m.title, coin) +
    (tv ? '<span class="badge b-abo tag-serie">Série</span>' : '') + (m.ep ? '<div class="ep-tag' + (m.ep.neuf ? ' neuf' : '') + '">' + esc(m.ep.txt) + '</div>' : '') + (sous ? '<div class="m">' + esc(sous) + '</div>' : '') + '</button>' +
    qaBloc(tv ? 'serie' : 'film', m.id) + '</div>';
}
// Au cinéma : les 400 films les plus populaires (à l'affiche ou bientôt), puis triés par date
const CINE_LOT = 24;
async function cineTous(type) {
  S.cineCache = S.cineCache || {};
  const c = S.cineCache[type];
  if (c && Date.now() - c.t < 30 * 6e4) return c.l;
  const ep = type === 'now' ? '/movie/now_playing' : '/movie/upcoming';
  const r1 = await TMDB(ep, { region: 'FR', page: 1 });
  const n = Math.min(r1.total_pages || 1, 20), pages = [];
  for (let i = 2; i <= n; i++) pages.push(i);
  let l = r1.results || [];
  for (let i = 0; i < pages.length; i += 5) {
    const rs = await Promise.all(pages.slice(i, i + 5).map(pg => TMDB(ep, { region: 'FR', page: pg }).catch(() => ({}))));
    rs.forEach(r => { l = l.concat(r.results || []); });
  }
  l = dedupe(l);
  S.cineCache[type] = { t: Date.now(), l };
  return l;
}
async function renderSorties(plus) {
  const so = S.sorties;
  const box = $('#decouvrir'); if (!box) return;
  const tete = '<h3 style="margin:4px 0 8px">Au cinéma</h3><div class="filters"><button class="' + (so.type === 'now' ? 'on' : '') + '" data-act="sorties" data-k="now">À l\'affiche</button>' +
    '<button class="' + (so.type === 'up' ? 'on' : '') + '" data-act="sorties" data-k="up">Bientôt</button></div>';
  if (!plus) { so.vus = CINE_LOT; box.innerHTML = tete + '<div class="loader">Chargement…</div>'; }
  else so.vus += CINE_LOT;
  try {
    const type = so.type, tous = await cineTous(type);
    if (S.tab !== 'chercher' || !$('#decouvrir') || so.type !== type) return;
    // ressorties : films anciens de nouveau en salle (la source ne fait pas la différence)
    const limite = isoJour(new Date(Date.now() - 90 * 864e5));
    const neufs = tous.filter(m => !m.release_date || m.release_date >= limite || type === 'up'), anciens = type === 'up' ? [] : tous.filter(m => m.release_date && m.release_date < limite);
    neufs.sort((a, b) => type === 'up' ? String(a.release_date).localeCompare(String(b.release_date)) : String(b.release_date).localeCompare(String(a.release_date)));
    const vis = neufs.slice(0, so.vus);
    box.innerHTML = tete + (vis.length ? '<div class="grid">' + vis.map(m => tuile(Object.assign({}, m, { badge: m.release_date ? fmtDateCourte(m.release_date) : '' }))).join('') + '</div>' : '<p class="muted">Rien pour l\'instant.</p>') +
      (neufs.length > so.vus ? '<div style="text-align:center;margin:14px 0 4px"><button class="btn ghost" data-act="plus">Voir plus</button></div>' : '') +
      (anciens.length && neufs.length <= so.vus ? '<h3 style="margin:22px 0 8px">Ressorties au cinéma</h3><div class="grid">' + anciens.map(m => tuile(Object.assign({}, m, { badge: String(m.release_date).slice(0, 4) }))).join('') + '</div>' : '');
  } catch (e) { box.innerHTML += '<div class="err">' + esc(e.message) + '</div>'; }
}
const fmtDateCourte = iso => { const d = new Date(iso + 'T12:00:00'); return isNaN(d) ? '' : d.toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' }) + (d.getFullYear() !== new Date().getFullYear() ? ' ' + d.getFullYear() : ''); };
const ICONE_PERS = '<svg class="ico-pers" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="12" cy="8" r="4"/><path d="M4 21c0-4 4-6 8-6s8 2 8 6"/></svg>';
function renderChercher() {
  app.innerHTML = '<div class="qrow"><input type="search" id="q" placeholder="Un film, une série, un réalisateur, un acteur…" value="' + esc(S.recherche.q) + '" autocomplete="off"><button class="q-x" data-act="q-effacer" aria-label="Effacer"' + (S.recherche.q ? '' : ' hidden') + '>✕</button>' +
    '<button class="crit-b" data-act="crit-ouvrir" data-pf="c" title="Chercher par critères" aria-label="Chercher par critères">' + ico('criteres') + '</button></div><div id="crit-c" hidden></div>' +
    '<div id="res" style="margin-top:14px"></div><div id="decouvrir"' + (S.recherche.q ? ' hidden' : '') + '></div><div id="plats-ch" class="sec"' + (S.recherche.q ? ' hidden' : '') + '></div>';
  drawPlats();
  const q = $('#q');
  q.addEventListener('input', () => { const x = $('.q-x'); if (x) x.hidden = !q.value; if ($('#crit-c') && !$('#crit-c').hidden && q.value.trim()) { S.critAvantTexte = true; critOuvrir('c'); } clearTimeout(S.timers.q); S.timers.q = setTimeout(() => chercher(q.value), 350); });
  if (S.recherche.items.length) drawRecherche();
  else if (S.recherche.q) chercher(S.recherche.q);
  else renderSorties();
}
async function drawPlats() {
  await loadProviders().catch(() => {});
  const el = $('#plats-ch'); if (!el) return;
  el.innerHTML = '<h3>Sur nos abonnements</h3>' + plateformesHtml(false) +
    '<h3 style="margin-top:22px">Année par année</h3><button class="btn ghost block" data-act="annee">Les meilleurs films d\'une année</button>';
}
async function drawSuivis() {
  const s = await DB.sel('suivis', 'profil_id=eq.' + S.me.id + '&order=cree_le.desc');
  const el = $('#res'); if (!el || !s.length || S.recherche.q) return;
  el.innerHTML = '<h3>Artistes que je suis</h3><div class="persons">' + s.map(p => '<button class="pers" data-act="personne" data-id="' + p.personne_id + '">' +
    (p.photo ? poster(p.photo, 'w92') : '<span class="pers-ph">' + ICONE_PERS + '</span>') + '<span>' + esc(p.nom) + '</span></button>').join('') + '</div>';
}
async function chercher(q) {
  S.recherche.q = q;
  const dec = $('#decouvrir');
  // texte effacé alors qu'on cherchait par critères : on y revient
  if (!q.trim() && S.critAvantTexte) { S.critAvantTexte = false; S.recherche.items = []; const el = $('#res'); if (el) el.innerHTML = ''; if ($('#crit-c') && $('#crit-c').hidden) critOuvrir('c'); return; }
  if (q.trim().length < 2) { S.recherche.items = []; const el = $('#res'); if (el) el.innerHTML = ''; if (dec && !dec.innerHTML) renderSorties(); else if (dec) dec.hidden = false; if ($('#plats-ch')) $('#plats-ch').hidden = false; return; }
  if (dec) dec.hidden = true;
  if ($('#plats-ch')) $('#plats-ch').hidden = true;
  try {
    const r = await TMDB('/search/multi', { query: q, include_adult: 'false' });
    await titresLatins(r.results, '/search/multi', q);
    if (S.recherche.q !== q) return;
    S.recherche.items = (r.results || []).filter(x => ['movie', 'tv', 'person'].includes(x.media_type));
    drawRecherche();
  } catch (e) { erreur(e); }
}
function drawRecherche() {
  const el = $('#res'); if (!el) return;
  const it = S.recherche.items;
  const pers = it.filter(x => x.media_type === 'person').slice(0, 4);
  const oeuvres = it.filter(x => x.media_type !== 'person');
  if (!it.length) { el.innerHTML = S.recherche.q.trim().length >= 2 ? '<div class="empty">Rien trouvé.</div>' : ''; return; }
  el.innerHTML = (pers.length ? '<div class="persons">' + pers.map(p => '<button class="pers" data-act="personne" data-id="' + p.id + '">' +
      (p.profile_path ? poster(p.profile_path, 'w92') : '<span class="pers-ph">' + ICONE_PERS + '</span>') +
      '<span><span class="pers-ico">' + ICONE_PERS + '</span>' + esc(p.name) + '<span class="small muted">' + esc(p.known_for_department === 'Directing' ? 'Réalisation' : 'Interprétation') + '</span></span></button>').join('') + '</div>' : '') +
    (oeuvres.length ? '<div class="grid" style="margin-top:12px">' + oeuvres.map(tuile).join('') + '</div>' : '');
}

/* Personne : filmographie et suivi */
async function openPerson(id) {
  openModal('<div class="loader">Chargement…</div>');
  try {
    const [p, suivi] = await Promise.all([TMDB('/person/' + id, { append_to_response: 'movie_credits,tv_credits' }), DB.sel('suivis', 'profil_id=eq.' + S.me.id + '&personne_id=eq.' + id)]);
    const c = p.movie_credits || {};
    // ses vrais films : réalisations d'abord, puis rôles de fiction ; pas d'apparitions dans des documentaires
    const apparition = x => (x.genre_ids || []).includes(99) || /\b(self|himself|herself|themselves|archive|lui-même|elle-même|narrat)/i.test(x.character || '');
    const parPop = (a, b) => (b.popularity || 0) - (a.popularity || 0);
    const real = (c.crew || []).filter(x => x.job === 'Director' && !(x.genre_ids || []).includes(99)).map(x => ({ ...x, role: 'Réalisation' }));
    const roles = (c.cast || []).filter(x => !apparition(x)).map(x => ({ ...x, role: x.character || '' }));
    // ses séries : création ou rôle récurrent ; pas de talk-shows, d'infos, de téléréalité ni d'apparitions
    const ct = p.tv_credits || {}, horsFiction = x => (x.genre_ids || []).some(g => [10767, 10763, 10764, 99].includes(g));
    const series = dedupe((ct.crew || []).filter(x => x.job === 'Creator' || x.job === 'Director').map(x => ({ ...x, role: x.job === 'Creator' ? 'Création' : 'Réalisation' }))
      .concat((ct.cast || []).filter(x => !apparition(x) && (x.episode_count || 2) > 1).map(x => ({ ...x, role: x.character || '' }))))
      .filter(x => x.first_air_date && !horsFiction(x)).sort(parPop).slice(0, 20)
      .map(x => ({ ...x, media_type: 'tv', title: x.name, release_date: x.first_air_date }));
    const films = dedupe(real.concat(roles)).filter(m => m.release_date).sort(parPop).slice(0, 40).concat(series);
    const cle = m => (m.media_type === 'tv' ? 'tv' : '') + m.id;
    const sorte = m => m.media_type === 'tv' ? 's' : m.role === 'Réalisation' ? 'r' : 'a';
    const deuxRoles = new Set(films.map(sorte)).size > 1;
    S.personne = { id: p.id, nom: p.name, photo: p.profile_path, suivi: suivi.length > 0 };
    const rf = S.retourFilm && S.modalOpen ? S.retourFilm : null; if (!rf) S.retourFilm = null;
    setSheet((rf ? '<button class="lien retour-fiche" data-act="retour-film">‹ ' + esc(((rf.tv ? S.series : S.films)[rf.f] || {}).titre || 'Retour') + '</button>' : '') +
      '<div class="hero" style="grid-template-columns:90px 1fr">' + poster(p.profile_path, 'w185') + '<div><h2>' + esc(p.name) + '</h2>' +
      '<div class="small muted">' + esc(p.known_for_department === 'Directing' ? 'Réalisation' : 'Interprétation') + (p.birthday ? ' · né·e en ' + esc(p.birthday.slice(0, 4)) : '') + '</div>' +
      '<button class="btn ' + (S.personne.suivi ? '' : 'red') + '" style="margin-top:10px" data-act="suivre">' + ico('suivre') + ' ' + (S.personne.suivi ? 'Suivi' : 'Suivre') + '</button>' +
      '<div class="small" id="wiki" style="margin-top:8px"></div></div></div>' +
      '<div id="filmo">' + (films.length ? '<div class="loader">…</div>' : '') + '</div>');
    lienWiki($('#wiki'), 'personne', p.id, p.name);
    if (!films.length) return;
    // même présentation que partout : des affiches avec nos logos, d'abord ce qui est dispo chez nous
    const res = {}, tous = films;
    await loadProviders().catch(() => {});
    filmsPrimes(['prime']).catch(() => {});
    const prime = id => !!(S.primes && Object.values(S.primes.par).some(l => l.includes(id)));
    // les films marquants d'abord : note corrigée par le nombre de votes, bonus si primé
    const marquant = m => ((m.vote_count || 0) * (m.vote_average || 0) + 200 * 6.3) / ((m.vote_count || 0) + 200) + (prime(m.id) ? 0.8 : 0);
    const sousTitre = m => { const r = deuxRoles && m.role === 'Réalisation' && m.media_type !== 'tv' ? '' : m.role && m.role.length > 26 ? m.role.slice(0, 25) + '…' : m.role; return String(m.release_date).slice(0, 4) + (r ? ' · ' + r : ''); };
    const tuileP = (m, st) => tuile({ ...m, badge: sousTitre(m), coin: st.provs[0] && st.rang < 3 ? logo(st.provs[0]) : '' });
    const dessiner = fini => {
      const el = document.getElementById('filmo'); if (!el) return false;
      const grp = [[], [], []];
      tous.filter(m => res[cle(m)]).forEach(m => { const st = statut({ offres: res[cle(m)], sortie: m.media_type === 'tv' ? null : m.release_date }); grp[st.rang <= 1 ? 0 : st.rang <= 3 ? 1 : 2].push([m, st]); });
      grp.forEach(g => g.sort((a, b) => marquant(b[0]) - marquant(a[0])));
      // réalisateur et acteur : deux sous-parties dans chaque groupe, la réalisation d'abord
      const grille1 = (g, cls) => '<div class="grid' + (cls || '') + '">' + g.map(([m, st]) => tuileP(m, st)).join('') + '</div>';
      const grille = (g, cls) => {
        if (!deuxRoles) return grille1(g, cls);
        const r = g.filter(([m]) => sorte(m) === 'r'), a = g.filter(([m]) => sorte(m) === 'a'), t = g.filter(([m]) => sorte(m) === 's');
        return (r.length ? '<h4 class="role-h">Réalisateur</h4>' + grille1(r, cls) : '') + (a.length ? '<h4 class="role-h">Acteur</h4>' + grille1(a, cls) : '') + (t.length ? '<h4 class="role-h">Séries</h4>' + grille1(t, cls) : '');
      };
      el.innerHTML = '<div class="sec"><h3 class="titre-grp">Dispo chez nous <span class="cnt">' + grp[0].length + '</span></h3>' +
        (grp[0].length ? grille(grp[0]) : '<p class="small muted">Rien de cette personne sur nos abonnements en ce moment.</p>') + '</div>' +
        (grp[1].length ? '<div class="sec"><h3 class="titre-grp">Ailleurs <span class="cnt">' + grp[1].length + '</span></h3>' + grille(grp[1]) + '</div>' : '') +
        (grp[2].length ? '<details class="sec"><summary class="titre-grp">Voir les ' + grp[2].length + ' autres, pas dispo en ce moment</summary>' + grille(grp[2], ' gris') + '</details>' : '') +
        (fini ? '' : '<div class="loader">Vérification des autres films… (' + Object.keys(res).length + '/' + tous.length + ')</div>');
      return true;
    };
    for (let i = 0; i < tous.length; i += 8) {
      await Promise.all(tous.slice(i, i + 8).map(async m => { try { res[cle(m)] = await offresFilm(m.id, m.media_type === 'tv'); } catch (e) { res[cle(m)] = {}; } }));
      if (!dessiner(i + 8 >= tous.length)) return;
    }
  } catch (e) { erreur(e); }
}
async function suivre() {
  const p = S.personne;
  try {
    if (p.suivi) await DB.del('suivis', 'profil_id=eq.' + S.me.id + '&personne_id=eq.' + p.id);
    else await DB.ins('suivis', [{ profil_id: S.me.id, personne_id: p.id, nom: p.nom, photo: p.photo }]);
    p.suivi = !p.suivi;
    const b = document.querySelector('[data-act="suivre"]');
    if (b) { b.innerHTML = ico('suivre') + ' ' + (p.suivi ? 'Suivi' : 'Suivre'); b.classList.toggle('red', !p.suivi); }
    toast(p.suivi ? 'Tu suis ' + p.nom : 'Tu ne suis plus ' + p.nom);
  } catch (e) { erreur(e); }
}

/* ---------- Fiche film ---------- */
// prix pour la fiche ouverte : déjà connus (robot) ou demandés à Supabase, qui interroge JustWatch
async function prixFiche(f) {
  const o = f.offres || {};
  if (!(o.rent || []).length && !(o.buy || []).length) return;
  if (S.prix && S.prix[f.tmdb_id] && Object.keys(S.prix[f.tmdb_id]).length) return;
  try {
    const r = await DB.req('POST', 'rpc/prix_film', { p_tmdb: f.tmdb_id, p_titres: [f.titre, f.titre_original].filter(Boolean), p_annee: f.sortie ? +String(f.sortie).slice(0, 4) : null });
    if (!r || r.erreur || !Object.keys(r).length) return;
    (S.prix = S.prix || {})[f.tmdb_id] = r;
    const z = $('#offres-f'); if (z && S.ficheOuverte === 'f' + f.tmdb_id) z.innerHTML = offresHtml(f);
  } catch (e) {}
}
function offresHtml(f, compact) {
  const o = f.offres || {};
  const ligne = (p, lab, k, rouge) => {
    const e = k ? prixOffre(f, p) : null, v = e && e[k];
    return '<div class="offre">' + logo(p) + '<span class="n">' + esc(p.n) + '<br><span class="small muted">' + lab + '</span></span>' + (v ? '<b class="prix">' + euros(v) + '</b>' : '') +
      '<a class="btn ' + (rouge ? 'red' : 'ghost') + '" href="' + esc((e && e.url) || lienPlateforme(p, f)) + '" target="_blank" rel="noopener">Ouvrir</a></div>';
  };
  const nous = (o.flatrate || []).filter(p => S.abos.includes(p.id));
  let html = nous.map(p => ligne(p, 'abonnement · on est abonnés', null, true)).join('') +
    (o.free || []).map(p => ligne(p, 'gratuit', null, true)).join('') + (o.ads || []).filter(p => !(o.free || []).some(x => x.id === p.id)).map(p => ligne(p, 'gratuit avec pub', null, true)).join('');
  const loc = payants().location ? parPrix(f, o.rent || [], 'rent') : [], ach = payants().achat ? parPrix(f, o.buy || [], 'buy') : [];
  // dans une soirée : la location seulement si le film n'est ni sur nos abonnements ni gratuit
  // mes plateformes de location d'abord (ou toutes si aucune ne propose le film) ; les autres dans « Autres offres »
  const garde = l => { const m = l.filter(okLoc); return m.length ? m : l; };
  const locV = garde(loc), achV = garde(ach);
  if (!compact || !html) html += locV.slice(0, compact ? 3 : 99).map(p => ligne(p, 'location', 'rent')).join('') + achV.slice(0, compact ? 2 : 99).map(p => ligne(p, 'achat', 'buy')).join('');
  if (!compact) {
    const autres = (o.flatrate || []).filter(p => !S.abos.includes(p.id)).map(p => ligne(p, 'abonnement')).join('') +
      loc.filter(p => !locV.includes(p)).map(p => ligne(p, 'location', 'rent')).join('') + ach.filter(p => !achV.includes(p)).map(p => ligne(p, 'achat', 'buy')).join('');
    if (autres) html += html ? '<details class="autres-offres"><summary class="small">Autres offres</summary>' + autres + '</details>' : autres;
  }
  return html || '<p class="muted">Aucune offre en streaming en France pour l\'instant.</p>';
}
// Récompenses et notes de la critique, lues dans Wikidata (prix reçus P166, nominations P1411, scores P444)
// le libellé du prix est cherché dans chaque branche (sinon la requête explose et échoue)
const LBL = 'OPTIONAL { ?a rdfs:label ?lfr. FILTER(LANG(?lfr) = "fr") } OPTIONAL { ?a rdfs:label ?len. FILTER(LANG(?len) = "en") } BIND(COALESCE(?lfr, ?len) AS ?l)';
const PRESTIGE = [/oscar|academy award/i, /palme d'or/i, /césar|cesar/i, /lion d'or|golden lion/i, /ours d'or|golden bear/i, /golden globe/i, /bafta/i, /grand prix/i, /prix du jury|jury prize/i, /annie/i];
const rangPrix = l => { const i = PRESTIGE.findIndex(r => r.test(l)); return i < 0 ? 99 : i; };
async function recompenses(ids, tv) {
  S.recomp = S.recomp || lsGet('sf_recomp', {});
  const K = id => (tv ? 'tv' : '') + id;
  const tous = [...new Set(ids)].filter(Boolean), manque0 = tous.filter(id => !S.recomp[K(id)] || Date.now() - S.recomp[K(id)].t > 30 * 864e5);
  for (let i = 0; i < manque0.length; i += 40) {
    const manque = manque0.slice(i, i + 40);
    const q = 'SELECT ?tmdb ?l ?type ?score ?par WHERE { VALUES ?tmdb {' + manque.map(id => '"' + id + '"').join(' ') + '} ?film wdt:' + (tv ? 'P4983' : 'P4947') + ' ?tmdb. ' +
      '{ ?film wdt:P166 ?a. BIND("prix" AS ?type) ' + LBL + ' } UNION { ?film wdt:P1411 ?a. BIND("nomination" AS ?type) ' + LBL + ' } UNION { ?film p:P444 ?st. ?st ps:P444 ?score. OPTIONAL { ?st pq:P447 ?pa. ?pa rdfs:label ?par. FILTER(LANG(?par) = "en") } BIND("note" AS ?type) } }';
    const r = await fetch('https://query.wikidata.org/sparql?format=json&query=' + encodeURIComponent(q), { headers: { Accept: 'application/sparql-results+json' } }).then(x => x.json());
    const t = Date.now();
    manque.forEach(id => { S.recomp[K(id)] = { t, prix: [], nom: [], notes: {} }; });
    (r.results.bindings || []).forEach(b => {
      const x = S.recomp[K(b.tmdb.value)]; if (!x) return;
      if (b.type.value === 'note') { const par = b.par ? b.par.value : ''; if (/rotten|metacritic/i.test(par)) x.notes[/rotten/i.test(par) ? 'Rotten Tomatoes' : 'Metacritic'] = b.score.value; return; }
      if (!b.l) return; const l = b.l.value; const liste = b.type.value === 'prix' ? x.prix : x.nom; if (!liste.includes(l)) liste.push(l);
    });
    lsSet('sf_recomp', S.recomp);
  }
  const out = {}; ids.forEach(id => { out[id] = S.recomp[K(id)]; }); return out;
}
// Niveau 1 (couronne) : meilleur film des grandes cérémonies et festivals ; niveau 2 : réalisation, scénario,
// interprétation, Grand prix / Prix du jury de Cannes, Avoriaz-Gérardmer, Annecy, Sundance ; le reste ne compte pas.
const N1 = [/^oscar du meilleur film( international| en langue étrangère| d['’]animation)?$/i, /^academy award for best (picture|international feature film|foreign language film|animated feature)$/i,
  /palme d['’]or/i, /lion d['’]or|golden lion/i, /ours d['’]or|golden bear/i, /^césar du meilleur film$/i, /^c[ée]sar award for best film$/i,
  /^golden globe (du meilleur film|award for best motion picture)/i, /^(bafta|british academy film award)[^,]*(meilleur film|best film)$/i,
  /emmy.*(outstanding (drama|comedy|limited|limited or anthology|miniseries) series|meilleure (série|mini-série))/i,
  /golden globe.*(best (television|tv) (series|limited series|miniseries)|meilleure (série|mini-série))/i,
  /british academy television award for best (drama|comedy|limited|mini) ?series|bafta.*meilleure série/i];
const N2 = [/(oscar|academy award|césar|cesar|golden globe|bafta|british academy).*(réalisat|director|scénario|screenplay|acteur|actrice|actor|actress|interprétation)/i,
  /grand prix.*cannes|cannes.*grand prix|prix du jury.*cannes|cannes.*jury prize/i, /avoriaz|gérardmer|gerardmer/i, /annecy|cristal du long/i, /sundance.*grand jury/i,
  /emmy.*(lead|actor|actress|directing|writing|acteur|actrice|réalisation|scénario)/i, /séries mania|series mania/i, /peabody/i];
const niveauPrix = l => N1.some(r => r.test(l.trim().replace(/’/g, "'")) || r.test(l.trim())) ? 1 : N2.some(r => r.test(l)) ? 2 : 0;
const meilleurPrix = x => { if (!x) return null; const l = x.prix.filter(p => niveauPrix(p) === 1); return l[0] || null; };
const estPrime = x => !!meilleurPrix(x);
// poids d'un film dans les recommandations : couronne 1, niveau 2 0,5, nomination au meilleur film 0,2
const poidsPrix = x => { if (!x) return 0; if (x.prix.some(p => niveauPrix(p) === 1)) return 1; if (x.prix.some(p => niveauPrix(p) === 2)) return 0.5; return x.nom.some(p => niveauPrix(p) === 1) ? 0.2 : 0; };
function recompHtml(x) {
  const tri = (a, b) => ((niveauPrix(a) || 9) - (niveauPrix(b) || 9)) || (rangPrix(a) - rangPrix(b));
  const prix = x.prix.slice().sort(tri), nom = x.nom.filter(l => !x.prix.includes(l)).sort(tri);
  const notes = Object.entries(x.notes).map(([k, v]) => k + ' ' + v);
  let h = '';
  if (prix.length) h += '<div class="recomp' + (niveauPrix(prix[0]) === 1 ? '' : ' sans') + '">' + (niveauPrix(prix[0]) === 1 ? ico('couronne') : '') + '<span>' + prix.slice(0, 4).map(l => '<a href="#" class="lien-prix" data-act="prix-liste" data-k="' + esc(l) + '">' + esc(l) + '</a>').join(' · ') + (prix.length > 4 ? ' · et ' + (prix.length - 4) + ' autres prix' : '') + '</span></div>';
  if (nom.length) h += '<div class="small muted">' + (prix.length ? 'Aussi ' : '') + nom.length + ' nomination' + (nom.length > 1 ? 's' : '') + (niveauPrix(nom[0]) ? ', dont ' + esc(nom[0]) : '') + '</div>';
  if (notes.length) h += '<div class="small muted">Critique : ' + esc(notes.join(' · ')) + '</div>';
  return h;
}
// Tous les films qui ont reçu une récompense (Wikidata) : [{ id, titre, an }] du plus récent au plus ancien
async function filmsDuPrix(label) {
  S.prixCache = S.prixCache || {}; if (S.prixCache[label]) return S.prixCache[label];
  const lit = JSON.stringify(label);
  const q = 'SELECT ?tmdb ?titre (MAX(?y) AS ?an) WHERE { VALUES ?lab { ' + lit + '@fr ' + lit + '@en } ?a rdfs:label ?lab. ?film p:P166 ?st. ?st ps:P166 ?a. ' +
    'OPTIONAL { ?st pq:P585 ?d. BIND(YEAR(?d) AS ?y) } ?film wdt:P4947 ?tmdb. OPTIONAL { ?film rdfs:label ?tfr. FILTER(LANG(?tfr) = "fr") } ' +
    'OPTIONAL { ?film rdfs:label ?ten. FILTER(LANG(?ten) = "en") } BIND(COALESCE(?tfr, ?ten) AS ?titre) } GROUP BY ?tmdb ?titre';
  const r = await fetch('https://query.wikidata.org/sparql?format=json&query=' + encodeURIComponent(q), { headers: { Accept: 'application/sparql-results+json' } }).then(x => x.json());
  return (S.prixCache[label] = (r.results.bindings || []).map(b => ({ id: +b.tmdb.value, titre: b.titre ? b.titre.value : '?', an: b.an ? +b.an.value : 0 }))
    .filter((x, i, a) => a.findIndex(y => y.id === x.id) === i).sort((a, b) => b.an - a.an));
}
// clic sur une récompense : la page Chercher, filtrée sur les films primés (du plus récent au plus ancien), qu'on peut refiltrer
async function ouvrirPrixRecherche(label) {
  closeModal(); S.ficheOuverte = null;
  go('chercher');
  setTimeout(() => {
    S.crit = S.crit || {};
    S.crit.c = { genres: [], duree: [], age: [], dispo: [], epoque: [], note: [], recomp: [], prixL: label };
    const z = $('#crit-c'); if (!z) return;
    z.hidden = false; z.innerHTML = critPanel('c');
    ['#res', '#plats-ch', '#decouvrir'].forEach(sel => { const e = $(sel); if (e) e.hidden = true; });
    document.querySelectorAll('[data-act=crit-ouvrir][data-pf="c"]').forEach(b => b.classList.add('on'));
    rechercheCriteres('c');
  }, 300);
}
async function modalPrix(label) {
  openModal('<h2>' + esc(label) + '</h2><div id="prix-l"><div class="loader">…</div></div>');
  try {
    const lit = JSON.stringify(label);
    const q = 'SELECT ?tmdb ?titre (MAX(?y) AS ?an) WHERE { VALUES ?lab { ' + lit + '@fr ' + lit + '@en } ?a rdfs:label ?lab. ?film p:P166 ?st. ?st ps:P166 ?a. ' +
      'OPTIONAL { ?st pq:P585 ?d. BIND(YEAR(?d) AS ?y) } ?film wdt:P4947 ?tmdb. OPTIONAL { ?film rdfs:label ?tfr. FILTER(LANG(?tfr) = "fr") } ' +
      'OPTIONAL { ?film rdfs:label ?ten. FILTER(LANG(?ten) = "en") } BIND(COALESCE(?tfr, ?ten) AS ?titre) } GROUP BY ?tmdb ?titre';
    const r = await fetch('https://query.wikidata.org/sparql?format=json&query=' + encodeURIComponent(q), { headers: { Accept: 'application/sparql-results+json' } }).then(x => x.json());
    const vus = new Set((S.liste || []).filter(x => x.vu).map(x => x.tmdb_id));
    const vu = id => vus.has(id) || (S.etat && S.etat[id] && S.etat[id].vu);
    const l = (r.results.bindings || []).map(b => ({ id: +b.tmdb.value, titre: b.titre ? b.titre.value : '?', an: b.an ? +b.an.value : 0 }))
      .filter((x, i, a) => a.findIndex(y => y.id === x.id) === i).sort((a, b) => b.an - a.an);
    const z = $('#prix-l'); if (!z) return;
    if (!l.length) { z.innerHTML = '<p class="muted">Liste introuvable pour cette récompense.</p>'; return; }
    const nbVus = l.filter(x => vu(x.id)).length;
    z.innerHTML = '<p class="small muted">' + l.length + ' films' + (nbVus ? ' · tu en as vu ' + nbVus : '') + '</p><div class="stack">' +
      l.map(x => '<button class="hist" data-act="film" data-id="' + x.id + '"><span><b>' + esc(x.titre) + '</b>' + (vu(x.id) ? ' <span class="small" style="color:var(--red)">✓ vu</span>' : '') + '<br><span class="small muted">' + (x.an || '') + '</span></span></button>').join('') + '</div>';
  } catch (e) { const z = $('#prix-l'); if (z) z.innerHTML = '<div class="err">Wikidata ne répond pas pour l\'instant.</div>'; }
}
// Couronne sur les affiches de films primés (niveau 1), partout dans l'appli
function couronner() {
  const tous = [...document.querySelectorAll('.poster [data-act="film"][data-id], .poster [data-act="serie"][data-id], .affc[data-id], .tv-tile.poster[data-act="film"][data-id], .tv-tile.poster[data-act="serie"][data-id]')].filter(e => !e.dataset.cour);
  if (!tous.length) return;
  tous.forEach(e => { e.dataset.cour = '1'; });
  const NOM_CAT = { oscar: 'Oscar', cannes: "Palme d'or", cesar: 'César', venber: "Lion d'or · Ours d'or", autres: 'Golden Globe · BAFTA' };
  const viaListe = ids => filmsPrimes(['prime']).then(() => { const r = {}; ids.forEach(id => { const c = Object.keys(S.primes.par).find(k => S.primes.par[k].includes(id)); r[id] = c ? { prix: [NOM_CAT[c]], nom: [], notes: {}, n1: true } : null; }); return r; });
  [false, true].forEach(tv => { const els = tous.filter(e => (e.dataset.act === 'serie') === tv); if (els.length) (tv ? recompenses(els.map(e => +e.dataset.id), true) : viaListe(els.map(e => +e.dataset.id))).then(r => els.forEach(e => {
    const x = r[+e.dataset.id]; if (!x || !(x.n1 || estPrime(x))) return;
    const c = e.closest('.poster') || e; if (c.querySelector('.prime')) return;
    // la couronne se range à côté du logo de la plateforme, en haut à gauche (les avatars sont à droite)
    const a = c.querySelector('.aff'); if (!a) return;
    let coin = a.querySelector('.coin'); if (!coin) { a.insertAdjacentHTML('beforeend', '<span class="coin"></span>'); coin = a.querySelector('.coin'); }
    coin.insertAdjacentHTML('beforeend', '<span class="prime" title="' + esc(x.n1 ? x.prix[0] : meilleurPrix(x)) + '">' + ico('couronne') + '</span>');
  })).catch(() => {}); });
}
// Logo de notre plateforme (abonnement ou gratuit) sur les affiches qui n'en ont pas encore
async function offresFilm(id, tv) {
  S.provC = S.provC || lsGet('sf_prov', {});
  const k = (tv ? 'tv' : '') + id;
  const f = tv ? (S.series || {})[id] : S.films[id]; if (f && f.offres && f.offres_maj && Date.now() - new Date(f.offres_maj) < 864e5) return f.offres;
  const c = S.provC[k]; if (c && Date.now() - c.t < 864e5) return c.o;
  const w = await TMDB((tv ? '/tv/' : '/movie/') + id + '/watch/providers');
  const fr = (w.results && w.results.FR) || {}, m = a => (a || []).map(p => ({ id: p.provider_id, n: p.provider_name, l: p.logo_path }));
  const o = { flatrate: m(fr.flatrate), free: m(fr.free), ads: m(fr.ads), rent: m(fr.rent), buy: m(fr.buy) };
  S.provC[k] = { t: Date.now(), o }; lsSet('sf_prov', S.provC);
  return o;
}
async function logos() {
  const els = [...document.querySelectorAll('.poster [data-act="film"][data-id], .poster [data-act="serie"][data-id], .tv-tile.poster[data-act="film"][data-id], .tv-tile.poster[data-act="serie"][data-id]')].filter(e => !e.dataset.lg && !e.querySelector('.coin img'));
  els.forEach(e => { e.dataset.lg = '1'; });
  for (let i = 0; i < els.length; i += 6) await Promise.all(els.slice(i, i + 6).map(async e => {
    try {
      const o = await offresFilm(+e.dataset.id, e.dataset.act === 'serie'), st = statut({ offres: o });
      // sur la page d'une plateforme, on montre le logo de cette plateforme si le film y est
      const ici = S.plat && S.plat.ids && e.closest('#platv') ? [...(o.flatrate || []), ...(o.free || []), ...(o.ads || [])].find(p => S.plat.ids.includes(p.id)) : null;
      if (ici) st.provs = [ici];
      else if (!['abo', 'gratuit'].includes(st.code) || !st.provs[0]) return;
      const a = e.querySelector('.aff'); if (!a || a.querySelector('.coin img')) return;
      const c = a.querySelector('.coin');
      if (c) c.insertAdjacentHTML('afterbegin', logo(st.provs[0])); else a.insertAdjacentHTML('beforeend', '<span class="coin">' + logo(st.provs[0]) + '</span>');
    } catch (err) { /* rien */ }
  }));
}
let couronneT = null;
new MutationObserver(() => { clearTimeout(couronneT); couronneT = setTimeout(() => { couronner(); logos(); }, 400); }).observe(document.body, { childList: true, subtree: true });
// Lien Wikipédia : on cherche la page via Wikidata (identifiant TMDB) ; à défaut, une recherche Wikipédia
const WP_PROP = { film: 'P4947', serie: 'P4983', personne: 'P4985' };
async function lienWiki(el, type, id, titre) {
  if (!el) return;
  const rech = 'https://fr.wikipedia.org/w/index.php?search=' + enc(titre) + '&go=Go';
  const dessine = (url, lang) => { if (el.isConnected) el.innerHTML = '<a class="lien wiki" href="' + esc(url) + '" target="_blank" rel="noopener">Wikipédia' + (lang ? ' (' + lang + ')' : '') + ' ↗</a>'; };
  dessine(rech);
  S.wikiC = S.wikiC || lsGet('sf_wiki', {});
  const k = type + id;
  if (S.wikiC[k]) { if (S.wikiC[k].u) dessine(S.wikiC[k].u, S.wikiC[k].l); return; }
  try {
    const W = 'https://www.wikidata.org/w/api.php?format=json&origin=*&';
    const q = await (await fetch(W + 'action=query&list=search&srlimit=1&srsearch=' + enc('haswbstatement:' + WP_PROP[type] + '=' + id))).json();
    const qid = (((q.query || {}).search || [])[0] || {}).title;
    let u = null, l = null;
    if (qid) {
      const e = await (await fetch(W + 'action=wbgetentities&props=sitelinks&sitefilter=frwiki|enwiki&ids=' + qid)).json();
      const sl = ((e.entities || {})[qid] || {}).sitelinks || {};
      if (sl.frwiki) u = 'https://fr.wikipedia.org/wiki/' + enc(sl.frwiki.title.replace(/ /g, '_'));
      else if (sl.enwiki) { u = 'https://en.wikipedia.org/wiki/' + enc(sl.enwiki.title.replace(/ /g, '_')); l = 'en anglais'; }
    }
    S.wikiC[k] = { u, l, t: Date.now() }; lsSet('sf_wiki', S.wikiC);
    if (u) dessine(u, l);
  } catch (e) { /* on garde la recherche */ }
}
// Fiche film : les soirées où on l'a regardé, et celles où il a été proposé sans gagner
const TYPE_SOIREE = { un_chacun: 'Soirée avec vote', trois_films: 'Festival', tirage: 'Cycle familial', dictature: 'Dictature parentale', vue: 'Vu ensemble' };
async function soireesDuFilm(id) {
  const [vus, props] = await Promise.all([
    DB.sel('soirees', 'gagnant_tmdb=eq.' + id + '&etat=eq.terminee&select=*' + TF),
    DB.sel('propositions', 'tmdb_id=eq.' + id + '&select=soiree_id,profil_id,soirees(*)')]);
  const perdues = props.filter(x => x.soirees && x.soirees.gagnant_tmdb !== id && ['terminee', 'resultat'].includes(x.soirees.etat) && (TEST || !x.soirees.test) && (!TEST || x.soirees.test));
  const ids = vus.map(s => s.id);
  if (!ids.length && !perdues.length) return;
  const [parts, notes] = ids.length ? await Promise.all([
    DB.sel('participants', 'soiree_id=in.(' + ids.join(',') + ')&statut=neq.refuse&select=soiree_id,profil_id'),
    DB.sel('notes', 'soiree_id=in.(' + ids.join(',') + ')&tmdb_id=eq.' + id + '&select=soiree_id,etoiles')]) : [[], []];
  const el = $('#soirees-film'); if (!el) return;
  const quand = s => s.date_film || s.lancee_le || s.date_prevue;
  const lignes = vus.sort((a, b) => String(quand(b)).localeCompare(String(quand(a)))).map(s => {
    const ns = notes.filter(n => n.soiree_id === s.id), moy = ns.length ? Math.round(ns.reduce((t, n) => t + n.etoiles, 0) / ns.length) : 0;
    return '<button class="hist sf-l" data-act="fiche-soiree" data-id="' + s.id + '"><span><b>' + esc(quand(s) ? fmtJourDate(quand(s)) : 'Date inconnue') + '</b><br><span class="small muted">' + esc(TYPE_SOIREE[s.formule] || 'Soirée') + '</span></span>' +
      '<span class="avs">' + parts.filter(x => x.soiree_id === s.id).map(x => av(profil(x.profil_id))).join('') + '</span>' +
      (moy ? '<span class="sf-n">' + '★'.repeat(moy) + '<i>' + '★'.repeat(5 - moy) + '</i></span>' : '') + '</button>';
  }).concat(perdues.map(x => '<button class="hist sf-l" data-act="fiche-soiree" data-id="' + x.soiree_id + '"><span><b>' + esc(quand(x.soirees) ? fmtJourDate(quand(x.soirees)) : '') + '</b><br><span class="small muted">Proposé par ' + esc(profil(x.profil_id).nom.replace(/_test$/, '')) + ', pas retenu</span></span></button>'));
  el.innerHTML = '<h3>Nos soirées avec ce film</h3><div class="stack">' + lignes.join('') + '</div>';
  el.hidden = false;
}
// taille du titre de fiche selon le mot le plus long, pour ne jamais couper un mot
const titreTaille = t => { const m = Math.max(...String(t || '').split(/\s+/).map(w => w.length)), n = String(t || '').length; return m > 11 || n > 40 ? ' class="t-xs"' : m > 8 || n > 24 ? ' class="t-s"' : ''; };
// Grand écran : une fiche en largeur, sans défilement ni boutons d'avis ; la bande-annonce d'abord
async function ficheEcran(id, tv) {
  openModal('<div class="loader">Chargement…</div>');
  document.querySelector('#modal .sheet').classList.add('fiche-ecran');
  try {
    const f = tv ? await getSerie(id) : await getFilm(id);
    if (!S.modalOpen) return;
    const st = statut({ offres: f.offres, sortie: f.sortie });
    const an = String((tv ? f.debut : f.sortie) || '').slice(0, 4);
    const meta = [an, tv ? (f.nb_saisons ? f.nb_saisons + ' saison' + (f.nb_saisons > 1 ? 's' : '') : '') : f.duree ? Math.floor(f.duree / 60) + ' h ' + String(f.duree % 60).padStart(2, '0') : '', f.genres, f.certif && f.certif !== 'U' ? '-' + f.certif + ' ans' : ''].filter(Boolean).join(' · ');
    const vusP = new Set(); st.provs = st.provs.filter(p => { const n = canonPlat(p.n); if (vusP.has(n)) return false; vusP.add(n); return true; });
    // dans l'appli du projecteur, chaque plateforme devient un bouton qui lance son appli (sur la recherche du film quand c'est possible)
    const pont = window.SoireeTV && window.SoireeTV.lancer;
    const ou = st.provs.length && st.rang < 3 ? '<div class="fe-ou">' + st.provs.slice(0, 3).map(p => { const pk = pont ? paquetsTV(p.n) : '';
      return pk ? '<button class="tv-tile fe-plat" data-act="tv-lancer" data-p="' + esc(pk) + '" data-u="' + esc(lienPlateforme(p, f)) + '">' + logo(p) + '<span>Regarder sur ' + esc(canonPlat(p.n)) + '</span></button>'
        : logo(p) + '<span>' + esc(canonPlat(p.n)) + '</span>'; }).join('') + '</div>' : '<div class="fe-ou muted">' + esc(st.label) + '</div>';
    const resume = String(f.resume || '');
    const car = carrouselEtat();
    // grandes flèches cliquables de part et d'autre (la télécommande utilise gauche / droite)
    setSheet((car ? '<button class="fe-nav fe-g" data-act="fe-nav" data-k="-1" tabindex="-1" aria-label="Film précédent"' + (car.i > 0 ? '' : ' hidden') + '>‹</button>' +
      '<button class="fe-nav fe-d" data-act="fe-nav" data-k="1" tabindex="-1" aria-label="Film suivant"' + (car.i < car.n - 1 || car.plus ? '' : ' hidden') + '>›</button>' : '') +
      '<div class="fe"><div class="fe-col">' + poster(f.affiche, 'w500') +
      (f.video ? '<button class="btn red tv-tile fe-ba" data-act="fe-ba" data-id="' + f.tmdb_id + '" data-tv="' + (tv ? 1 : '') + '">▶ Bande-annonce</button>' : '<span class="fe-sansba">Pas de bande-annonce</span>') + '</div><div class="fe-info"><div class="fe-tt"><h2>' + esc(f.titre) + '</h2></div>' +
      '<p class="fe-resume">' + esc(resume.length > 420 ? resume.slice(0, 400).replace(/\s+\S*$/, '') + '…' : resume) + '</p>' +
      '<div class="fe-petit"><div class="fe-meta">' + esc(meta) + '</div>' +
      '<div class="fe-gens" id="fe-gens"></div><div class="fe-recomp" id="recomp"></div><div class="fe-recomp" id="classe-f"></div>' + ou + '</div>' +
      '<div class="fe-btns">' +
      '<span class="fe-aide">‹ › film voisin · Retour pour fermer</span></div></div></div>');
    const b = document.querySelector('#modal [data-act=fe-ba]') || document.querySelector('#modal [data-act=fermer]'); if (b) b.focus({ preventScroll: true });
    const sh = document.querySelector('#modal .sheet'); if (sh) sh.scrollTop = 0;
    recompenses([f.tmdb_id], !!tv).then(r => { const el = $('#recomp'), x = r[f.tmdb_id]; if (el && x) el.innerHTML = recompHtml(x); }).catch(() => {});
    afficherClassements(f.tmdb_id, !!tv);
    if (!tv) prixFiche(f);
    TMDB((tv ? '/tv/' : '/movie/') + f.tmdb_id + '/credits').then(c => {
      const r = dedupe((c.crew || []).filter(x => x.job === 'Director')).slice(0, 2).map(x => x.name), a = (c.cast || []).slice().sort((x, y) => (x.order || 0) - (y.order || 0)).slice(0, 3).map(x => x.name);
      const el = $('#fe-gens'); if (el) el.textContent = [r.length && !tv ? 'De ' + r.join(' et ') : '', a.length ? 'Avec ' + a.join(', ') : ''].filter(Boolean).join(' · ');
    }).catch(() => {});
  } catch (e) { erreur(e); }
}
// Carrousel : depuis une affiche de le grand écran, gauche / droite passent à la fiche du film voisin dans la même liste
function carrouselTuiles() {
  const t = S.carTile; if (!t || !t.isConnected) return null;
  return [...t.parentElement.querySelectorAll(':scope > .tv-tile.poster')];
}
function carrouselEtat() {
  const l = carrouselTuiles(); if (!l) return null;
  const res = S.carTile.closest('#crit-res-t');
  return { i: l.indexOf(S.carTile), n: l.length, plus: !!(res && res.querySelector('.crit-plus')) };
}
async function carrouselAller(d) {
  let l = carrouselTuiles(); if (!l) return;
  let j = l.indexOf(S.carTile) + d;
  if (j >= l.length) {   // au bout : on charge la suite si on est dans Explorer
    const res = S.carTile.closest('#crit-res-t'), plus = res && res.querySelector('.crit-plus');
    if (!plus || S.carCharge) return;
    S.carCharge = true; try { await critPlus(false); } finally { S.carCharge = false; }
    l = carrouselTuiles(); if (!l || j >= l.length) return;
  }
  if (j < 0) return;
  S.carTile = l[j];
  ficheEcran(+S.carTile.dataset.id, S.carTile.dataset.act === 'serie');
}
document.addEventListener('click', e => { const t = e.target.closest && e.target.closest('.tv-tile.poster[data-id]'); if (t && PARAMS.get('tv')) S.carTile = t; }, true);
document.addEventListener('keydown', ev => {
  if (!PARAMS.get('tv') || S.ba || !S.modalOpen || !document.querySelector('#modal .sheet.fiche-ecran')) return;
  if (ev.key === 'ArrowLeft' || ev.key === 'ArrowRight') { ev.preventDefault(); ev.stopImmediatePropagation(); carrouselAller(ev.key === 'ArrowRight' ? 1 : -1); }
  else if (ev.key === 'Escape' || ev.key === 'Backspace' || ev.key === 'GoBack') { ev.preventDefault(); ev.stopImmediatePropagation(); closeModal(); }
  else if (ev.key === 'ArrowUp' || ev.key === 'ArrowDown') { ev.preventDefault(); ev.stopImmediatePropagation(); const b = document.querySelector('#modal [data-act=fe-ba]'); if (b) b.focus(); }
}, true);
// Studios et chaînes (Pixar, A24, HBO…) : cliquables, avec leur fiche
function studiosHtml(l, fid, tv) {
  const el = $('#studios'); if (!el || !l || !l.length) return;
  const vus = new Set(), u = l.filter(x => !vus.has(x.id) && vus.add(x.id)).slice(0, 3);
  el.innerHTML = (tv ? 'Chez ' : 'Studio : ') + u.map(x => '<button class="lien" data-act="studio" data-id="' + x.id + '" data-r="' + (x.reseau ? 1 : '') + '" data-f="' + fid + '" data-tv="' + (tv ? 1 : '') + '">' + esc(x.name) + '</button>').join(' · ');
}
async function openStudio(id, reseau) {
  openModal('<div class="loader">Chargement…</div>');
  try {
    const c = await TMDB((reseau ? '/network/' : '/company/') + id);
    const rf = S.retourFilm && S.modalOpen ? S.retourFilm : null;
    setSheet((rf ? '<button class="lien retour-fiche" data-act="retour-film">‹ ' + esc(((rf.tv ? S.series : S.films)[rf.f] || {}).titre || 'Retour') + '</button>' : '') +
      '<div class="studio-t">' + (c.logo_path ? '<img src="' + IMG + 'w185' + esc(c.logo_path) + '" alt="">' : '') + '<h2>' + esc(c.name) + '</h2></div>' +
      '<div class="small muted">' + esc([c.origin_country, c.headquarters].filter(Boolean).join(' · ')) + '</div>' +
      '<div class="crit-type" style="margin-top:10px"><button class="on" data-act="studio-type" data-k="movie"' + (reseau ? ' hidden' : '') + '>Films</button><button class="' + (reseau ? 'on' : '') + '" data-act="studio-type" data-k="tv">Séries</button></div>' +
      '<div id="studio-l"><div class="loader">…</div></div>');
    S.studio = { id, reseau }; studioListe(reseau ? 'tv' : 'movie');
  } catch (e) { erreur(e); }
}
async function studioListe(type) {
  const { id, reseau } = S.studio, tv = type === 'tv', el = $('#studio-l'); if (!el) return;
  document.querySelectorAll('[data-act=studio-type]').forEach(b => b.classList.toggle('on', b.dataset.k === type));
  el.innerHTML = '<div class="loader">…</div>';
  const q = { sort_by: 'popularity.desc', 'vote_count.gte': 20, [reseau ? 'with_networks' : 'with_companies']: id };
  const pages = await Promise.all([1, 2, 3].map(pg => TMDB(tv ? '/discover/tv' : '/discover/movie', { ...q, page: pg }).catch(() => ({}))));
  if (!$('#studio-l')) return;
  await loadProviders().catch(() => {});
  let l = dedupe(pages.flatMap(r => r.results || [])).map(m => tv ? { ...m, media_type: 'tv', title: m.name, release_date: m.first_air_date } : m);
  const res = {};
  await Promise.all(l.map(async m => { try { res[m.id] = await offresFilm(m.id, tv); } catch (e) { res[m.id] = {}; } }));
  const grp = [[], [], []];
  l.forEach(m => { const st = statut({ offres: res[m.id], sortie: tv ? null : m.release_date }); grp[st.rang <= 1 ? 0 : st.rang <= 3 ? 1 : 2].push({ ...m, badge: String(m.release_date || '').slice(0, 4) }); });
  grp.forEach(g => g.sort((a, b) => marquant(b) - marquant(a)));
  const grille = (g, cls) => '<div class="grid' + (cls || '') + '">' + g.map(tuile).join('') + '</div>';
  el.innerHTML = '<div class="sec"><h3 class="titre-grp">Dispo chez nous <span class="cnt">' + grp[0].length + '</span></h3>' + (grp[0].length ? grille(grp[0]) : '<p class="small muted">Rien sur nos abonnements en ce moment.</p>') + '</div>' +
    (grp[1].length ? '<div class="sec"><h3 class="titre-grp">Ailleurs <span class="cnt">' + grp[1].length + '</span></h3>' + grille(grp[1]) + '</div>' : '') +
    (grp[2].length ? '<details class="sec"><summary class="titre-grp">Voir les ' + grp[2].length + ' autres, pas dispo en ce moment</summary>' + grille(grp[2], ' gris') + '</details>' : '');
}
// Notes de la critique (AlloCiné presse et spectateurs, SensCritique) via l'API libre « What's on? » ;
// gardées une semaine sur le téléphone pour rester sous la limite gratuite. Rien ne s'affiche si l'API ne répond pas.
async function critiques(id, cible = '#critiques') {
  const C = lsGet('sf_crit', {}), c = C[id], semaine = 7 * 864e5;
  let d = c && Date.now() - c.t < semaine ? c.d : null;
  if (!d) {
    try {
      const ctl = new AbortController(), to = setTimeout(() => ctl.abort(), 25000);
      const r = await fetch('https://whatson-api.onrender.com/movie/' + id, { signal: ctl.signal }); clearTimeout(to);
      if (!r.ok) throw 0;
      const j = await r.json(), a = j.allocine || {}, sc = j.senscritique || {};
      d = { p: a.critics_rating, pn: a.critics_rating_count, s: a.users_rating, sc: sc.users_rating, u: a.url || '' };
      C[id] = { t: Date.now(), d }; lsSet('sf_crit', C);
    } catch (e) { if (c) d = c.d; else return; }
  }
  const el = $(cible); if (!el || !d) return;
  const n = (x, sur) => x ? String(Math.round(x * 10) / 10).replace('.', ',') + '/' + sur : '';
  const m = String(d.u).match(/cfilm=(\d+)/);
  const bouts = [d.p ? 'Presse ' + n(d.p, 5) + (d.pn ? ' (' + d.pn + ')' : '') : '', d.s ? 'Spectateurs ' + n(d.s, 5) : ''].filter(Boolean);
  const txt = (bouts.length ? 'AlloCiné : ' + bouts.join(' · ') : '') + (d.sc ? (bouts.length ? ' · ' : '') + 'SensCritique ' + n(d.sc, 10) : '');
  if (!txt) return;
  el.innerHTML = esc(txt) + (m && d.p ? ' · <a href="https://www.allocine.fr/film/fichefilm-' + m[1] + '/critiques/presse/" target="_blank" rel="noopener">critiques presse</a>' : '');
}
async function openFilm(id) {
  S.ficheOuverte = 'f' + id;
  if (PARAMS.get('tv')) return ficheEcran(id, false);
  S.actionsOuvert = false;
  if (!S.modalOpen) openModal('<div class="loader">Chargement…</div>');
  try {
    const f = await getFilm(id);
    if (!S.modalOpen) return;
    const [mien] = await DB.sel('liste', 'profil_id=eq.' + S.me.id + '&tmdb_id=eq.' + f.tmdb_id);
    S.ficheFilm = mien || null;
    const on = !!mien;
    const props = propositionsDe(f.tmdb_id);
    const rc = S.retourCmp && S.modalOpen ? S.retourCmp : null; if (!rc) S.retourCmp = null;
    setSheet((rc ? '<button class="lien retour-fiche" data-act="retour-cmp">‹ Comparer les deux films</button>' : '') + '<div class="hero">' + poster(f.affiche, 'w342') + '<div><h2' + titreTaille(f.titre) + '>' + esc(f.titre) + '</h2>' +
      (f.titre_original && f.titre_original !== f.titre ? '<div class="small muted">' + esc(f.titre_original) + '</div>' : '') +
      '<div class="small muted" style="margin-top:6px">' + [annee(f), duree(f.duree), f.genres, CERTIF[f.certif]].filter(Boolean).map(esc).join(' · ') + '</div>' +
      '<div class="small" id="realis"></div><div class="small" id="avec"></div><div class="small" id="studios"></div><div class="small" id="recomp"></div><div class="small" id="classe-f"></div><div class="small" id="critiques"></div><div class="small" id="wiki"></div>' +
      '<div class="badges">' + badgeStatut(f) + '</div></div></div>' + '<div id="choix-soiree"></div>' +
      avisBoutons('film', f.tmdb_id, mien ? (mien.vu ? 'vu' : 'envie') : null, mien && mien.avis, mien && mien.revoir) +
      bandeAnnonce(f.video) +
      actionsBoutons([...(mien && mien.vu ? [] : [['pour-soiree', 'soiree', 'Soirée', f.tmdb_id]]), ['soiree-vue-film', 'groupe', 'Vu ensemble', f.tmdb_id], ['idee', 'proposer', 'Proposer à…', f.tmdb_id, ' data-type="film"'], ...(statut(f).code === 'salle' ? [['sortie-cine-film', 'cine', 'Ciné', f.tmdb_id]] : []), ['choix-selection', 'selection', 'Sélection', f.tmdb_id]]) +
      '<div id="avec-zone"></div>' +
      (f.resume ? '<p>' + esc(f.resume) + '</p>' : '') +
      '<div class="sec"><h3>Où le voir</h3><div id="offres-f">' + offresHtml(f) + '</div>' +
      '<p class="small"><a href="' + esc(lienOffres(f)) + '" target="_blank" rel="noopener">Toutes les offres (TMDB / JustWatch)</a></p></div>' +
      '<div class="sec" id="seances" hidden></div>' +
      '<div class="sec" id="envies"></div>' +
      (props.length ? '<div class="sec"><h3>En soirée films</h3>' + props.map(p => '<div class="offre">' + av(profil(p.profil_id)) +
        '<span class="n">' + esc(fmtJour(p.soiree.cree_le)) + '<br><span class="small muted">proposé par ' + esc(profil(p.profil_id).nom) + ' · ' + p.points + ' pts</span></span><b>' + rangTxt(p.rang) + '</b></div>').join('') + '</div>' : '') +
      '<div class="sec" id="nos-notes" hidden></div><div class="sec" id="soirees-film" hidden></div><div class="sec" id="histo"></div>');
    nosNotesHtml('f' + f.tmdb_id).catch(() => {});
    seancesHtml(f.tmdb_id).catch(() => {});
    critiques(f.tmdb_id);
    if (!rc) boutonChoisir(f.tmdb_id).catch(() => {});
    recompenses([f.tmdb_id]).then(r => { const el = $('#recomp'), x = r[f.tmdb_id]; if (el && x) el.innerHTML = recompHtml(x); }).catch(() => {});
    afficherClassements(f.tmdb_id);
    prixFiche(f);
    TMDB('/movie/' + f.tmdb_id).then(d => studiosHtml(d.production_companies, f.tmdb_id, false)).catch(() => {});
    TMDB('/movie/' + f.tmdb_id + '/credits').then(c => {
      const r = dedupe((c.crew || []).filter(x => x.job === 'Director'));
      if (r.length && $('#realis')) $('#realis').innerHTML = 'Réalisé par ' + r.slice(0, 2).map(x => '<button class="lien" data-act="personne-fiche" data-id="' + x.id + '" data-f="' + f.tmdb_id + '">' + esc(x.name) + '</button>').join(' et ');
      const act = (c.cast || []).slice().sort((x, y) => (x.order || 0) - (y.order || 0)).slice(0, 3);
      if (act.length && $('#avec')) $('#avec').innerHTML = 'Avec ' + act.map(x => '<button class="lien" data-act="personne-fiche" data-id="' + x.id + '" data-f="' + f.tmdb_id + '">' + esc(x.name) + '</button>').join(', ');
    }).catch(() => {});
    soireesDuFilm(f.tmdb_id).catch(() => {});
    lienWiki($('#wiki'), 'film', f.tmdb_id, f.titre + ' film ' + String(f.sortie || '').slice(0, 4));
    const [envies, histo, mine] = await Promise.all([
      DB.sel('liste', 'tmdb_id=eq.' + f.tmdb_id + '&or=(vu.eq.false,revoir.eq.true)&select=profil_id'),
      DB.sel('historique_offres', 'tmdb_id=eq.' + f.tmdb_id + '&order=date.desc&limit=10'),
      Promise.resolve(mien && !mien.vu ? [mien] : [])
    ]);
    const autres = envies.map(e => profil(e.profil_id)).filter(p => p.id && p.id !== S.me.id && !p.invite);
    if ($('#envies') && autres.length) $('#envies').innerHTML = '<h3>Aussi envie de le voir</h3><div class="who">' + autres.map(p => '<span>' + av(p) + esc(p.nom) + '</span>').join('') + '</div>';
    if ($('#histo') && histo.length) $('#histo').innerHTML = '<h3>Changements de disponibilité</h3>' + histo.map(h => '<div class="offre"><span class="small muted" style="width:76px;flex:none">' +
      esc(new Date(h.date).toLocaleDateString('fr-FR')) + '</span><span class="n small">' + esc(h.resume) + '</span></div>').join('');
    if (mine[0] && $('#avec-zone')) {
      S.avec = { tmdb: f.tmdb_id, ids: mine[0].avec || [] };
      $('#avec-zone').innerHTML = '<div class="sec"><h3>À voir avec</h3><div class="who">' + famille().filter(p => p.id !== S.me.id).map(p =>
        '<button class="chip ' + (S.avec.ids.includes(p.id) ? 'on' : '') + '" data-act="avec" data-id="' + p.id + '">' + av(p) + esc(p.nom) + '</button>').join('') + '</div></div>';
    }
  } catch (e) { if (S.modalOpen) setSheet('<div class="err">' + esc(e.message) + '</div>'); }
}
async function basculerAvec(pid) {
  const a = S.avec;
  a.ids = a.ids.includes(pid) ? a.ids.filter(x => x !== pid) : [...a.ids, pid];
  try {
    await DB.upd('liste', 'profil_id=eq.' + S.me.id + '&tmdb_id=eq.' + a.tmdb, { avec: a.ids });
    document.querySelectorAll('[data-act="avec"]').forEach(b => b.classList.toggle('on', a.ids.includes(b.dataset.id)));
  } catch (e) { erreur(e); }
}
// dès qu'une personne confirme qu'une soirée a eu lieu, le film passe en « vu » pour tous les participants (sauf ceux qui ont dit « pas moi »)
async function vuPourTous(tmdb, pids, quand) {
  pids = [...new Set(pids.filter(Boolean))]; if (!tmdb || !pids.length) return;
  await DB.ups('liste', pids.map(pid => ({ profil_id: pid, tmdb_id: tmdb, vu: true, revoir: false, vu_le: quand || null, vu_avec: pids.filter(x => x !== pid) })), 'profil_id,tmdb_id');
  if (pids.includes(S.me.id)) { S.etat[tmdb] = Object.assign({}, S.etat[tmdb], { vu: true, revoir: false }); S.mesIds.add(tmdb); }
}
// rattrapage, une fois par appareil : les soirées terminées dont des présents n'ont pas le film en « vu »
async function rattraperVus() {
  if (store.get('sf_vus_rattrapes' + (TEST ? '_t' : ''))) return;
  const ss = await DB.sel('soirees', 'etat=eq.terminee&gagnant_tmdb=not.is.null&select=id,gagnant_tmdb,lancee_le,date_film' + TF);
  if (!ss.length) return;
  const parts = await DB.sel('participants', 'soiree_id=in.(' + ss.map(x => x.id).join(',') + ')&statut=neq.refuse&select=soiree_id,profil_id');
  const vus = await DB.sel('liste', 'vu=eq.true&tmdb_id=in.(' + [...new Set(ss.map(x => x.gagnant_tmdb))].join(',') + ')&select=profil_id,tmdb_id');
  const deja = new Set(vus.map(v => v.profil_id + '|' + v.tmdb_id));
  for (const so of ss) {
    const p = parts.filter(x => x.soiree_id === so.id).map(x => x.profil_id);
    if (p.some(pid => !deja.has(pid + '|' + so.gagnant_tmdb))) { await vuPourTous(so.gagnant_tmdb, p, so.lancee_le || so.date_film); p.forEach(pid => deja.add(pid + '|' + so.gagnant_tmdb)); }
  }
  store.set('sf_vus_rattrapes' + (TEST ? '_t' : ''), 1);
}
async function marquerVu(id) {
  try {
    await DB.upd('liste', 'profil_id=eq.' + S.me.id + '&tmdb_id=eq.' + id, { vu: true, revoir: false, vu_le: new Date().toISOString() });
    toast('Marqué comme vu'); closeModal();
    if (S.tab === 'liste') renderListe();
  } catch (e) { erreur(e); }
}

/* ---------- Et si je m'abonnais ? ---------- */
async function modalSiAbo() {
  openModal('<div class="loader">Calcul en cours…</div>');
  try {
    const ids = famille().map(p => p.id);
    const rows = await DB.sel('liste', 'or=(vu.eq.false,revoir.eq.true)&profil_id=in.(' + ids.join(',') + ')&select=profil_id,tmdb_id,films(*)');
    const parProv = {};
    rows.forEach(r => {
      const f = r.films; if (!f) return; S.films[f.tmdb_id] = f;
      if (dispo(f)) return;
      ((f.offres || {}).flatrate || []).filter(p => !S.abos.includes(p.id)).forEach(p => {
        const e = parProv[p.id] || (parProv[p.id] = { p, films: {} });
        (e.films[f.tmdb_id] = e.films[f.tmdb_id] || []).push(r.profil_id);
      });
    });
    const tri = Object.values(parProv).sort((a, b) => Object.keys(b.films).length - Object.keys(a.films).length);
    setSheet('<h2>Et si je m\'abonnais ?</h2><p class="muted">Plateformes auxquelles on n\'est pas abonnés, classées par nombre de films de nos listes qu\'elles proposent (et qu\'on ne peut pas voir autrement).</p>' +
      (tri.length ? tri.map(e => '<details class="offre" style="display:block"><summary style="display:flex;align-items:center;gap:10px;cursor:pointer;min-height:44px">' + logo(e.p) +
        '<span class="n">' + esc(e.p.n) + '</span><b>' + Object.keys(e.films).length + ' films</b></summary><div class="stack" style="margin:8px 0">' +
        Object.entries(e.films).map(([id, ps]) => '<button class="hist" data-act="film" data-id="' + id + '">' + poster(S.films[id].affiche, 'w92') + '<span><b>' + esc(S.films[id].titre) +
          '</b><br><span class="small muted">voulu par ' + esc(noms([...new Set(ps)])) + '</span></span></button>').join('') + '</div></details>').join('')
        : '<p>Tous les films de vos listes sont déjà visibles avec vos abonnements, ou pas disponibles en streaming.</p>'));
  } catch (e) { erreur(e); }
}

/* ---------- Soirées : accueil et historique ---------- */
async function renderSoirees() {
  app.innerHTML = '<div class="loader">Chargement…</div>';
  try {
    const [toutes, passees, toutesIdees, mesP] = await Promise.all([
      DB.sel('soirees', 'etat=in.(' + ACTIFS.join(',') + ')&order=cree_le.desc' + TF),
      DB.sel('soirees', 'etat=eq.terminee&order=cree_le.desc&limit=300' + TF),
      chargerIdees(),
      DB.sel('participants', 'profil_id=eq.' + S.me.id + '&select=soiree_id,statut')
    ]);
    // soirées oubliées : closes toutes seules
    const j = 864e5, now = Date.now();
    const oubliee = x => x.date_prevue ? now - new Date(x.date_prevue) > 3 * j : now - new Date(x.cree_le) > (x.etat === 'resultat' ? 7 : 14) * j;
    const vieilles = toutes.filter(oubliee);
    if (vieilles.length) DB.upd('soirees', 'id=in.(' + vieilles.map(x => x.id).join(',') + ')', { etat: 'annulee' }).catch(() => {});
    const miennes = new Set(mesP.map(p => p.soiree_id));
    const vraiment = new Set(mesP.filter(p => p.statut !== 'refuse').map(p => p.soiree_id));
    const quandVu = x => x.date_film || x.lancee_le || x.cree_le;
    // historique : d'abord les soirées datées, de la plus récente à la plus ancienne, puis celles sans date (« vu ensemble » saisis sans date)
    const dateH = x => x.date_film || (x.formule !== 'vue' ? x.date_prevue || x.lancee_le : null) || '';
    const histo = (S.histoFamille ? passees : passees.filter(x => vraiment.has(x.id))).slice().sort((a, b) => {
      const da = dateH(a), db = dateH(b);
      if (!da !== !db) return da ? -1 : 1;
      return da ? String(db).localeCompare(String(da)) : String(b.cree_le).localeCompare(String(a.cree_le)); });
    const partsH = histo.length ? await DB.sel('participants', 'soiree_id=in.(' + histo.map(x => x.id).join(',') + ')&select=soiree_id,profil_id,statut') : [];
    const actives = toutes.filter(x => !oubliee(x) && miennes.has(x.id));
    S.enCours = actives;
    await chargerMesActions(actives.map(x => x.id)).catch(() => {});
    // sorties ciné où je suis invité : à venir, ou passées mais pas encore confirmées (7 jours)
    const mesSo = await DB.sel('sorties_participants', 'profil_id=eq.' + S.me.id + '&select=reponse,sorties(*)').catch(() => []);
    const lesSo = mesSo.map(x => x.sorties).filter(so => so && !!so.test === !!TEST && !so.annulee);
    const partsSo = lesSo.length ? await DB.sel('sorties_participants', 'sortie_id=in.(' + lesSo.map(x => x.id).join(',') + ')').catch(() => []) : [];
    const confirmee = so => partsSo.some(p => p.sortie_id === so.id && p.reponse === 'present');
    const sorties = lesSo.filter(so => !confirmee(so) && (so.seance ? new Date(so.seance) > now - 7 * j : new Date(so.cree_le) > now - 30 * j))
      .sort((a, b) => String(a.seance || '9').localeCompare(String(b.seance || '9')));
    const idees = toutesIdees.filter(i => i.de === S.me.id || (i.pour || []).includes(S.me.id));
    // une idée vue ensemble (le film a gagné une soirée terminée après l'idée) quitte l'écran ; elle reste dans « Tout voir »
    const vueLe = i => { if (i.type === 'serie') return null; const so = passees.find(x => x.gagnant_tmdb === i.tmdb_id && String(quandVu(x)).slice(0, 10) >= String(i.cree_le).slice(0, 10)); return so ? quandVu(so) : null; };
    await filmsEnCache(passees.map(s => s.gagnant_tmdb).concat(sorties.map(c => c.tmdb_id)));
    const notes = passees.length ? await DB.sel('notes', 'soiree_id=in.(' + passees.map(s => s.id).join(',') + ')') : [];
    if (S.tab !== 'soirees') return;
    const moy = s => { const n = notes.filter(x => x.soiree_id === s.id && (!s.gagnant_tmdb || x.tmdb_id === s.gagnant_tmdb)); return n.length ? (n.reduce((a, x) => a + x.etoiles, 0) / n.length).toFixed(1).replace('.', ',') : null; };
    const victoires = {};
    passees.forEach(s => { if (s.gagnant_profil && s.formule !== 'vue') victoires[s.gagnant_profil] = (victoires[s.gagnant_profil] || 0) + 1; });
    const podium = Object.entries(victoires).sort((a, b) => b[1] - a[1]);
    const ETAT = { propositions: 'Propositions', vote: 'Vote', resultat: 'Résultat', en_cours: 'Film en cours', reserve: 'Tirage au sort' };
    const ligneIdee = i => '<button class="hist" data-act="ouvrir-idee" data-id="' + i.id + '">' +
        poster(((i.type === 'serie' ? S.series : S.films)[i.tmdb_id] || {}).affiche, 'w92') + '<span><b>' + esc(titreIdee(i)) + '</b><br><span class="small muted">' + esc(profil(i.de).nom) + ' → ' + esc(noms(i.pour || [])) +
        (vueLe(i) ? ' · vu le ' + fmtDate(String(vueLe(i)).slice(0, 10)) : ' · ' + Object.values(i.reponses || {}).filter(v => v === 'oui').length + ' partant(s)') + '</span></span></button>';
    const ideesAVoir = idees.filter(i => !vueLe(i)), ideesVues = idees.filter(i => vueLe(i));
    const listeIdees = '<h2>Idées à voir ensemble</h2>' + (ideesAVoir.length ? '<div class="stack">' + ideesAVoir.map(ligneIdee).join('') + '</div>' : '<p class="muted">Aucune idée en attente.</p>') +
      (ideesVues.length ? '<div class="sec"><h3>Déjà vues ensemble</h3><div class="stack">' + ideesVues.map(ligneIdee).join('') + '</div></div>' : '');
    const tuile = (act, id, aff, titre, sous) => '<button class="car-t" data-act="' + act + '" data-id="' + id + '">' + poster(aff, 'w185') + '<span class="t">' + esc(titre) + '</span><span class="m">' + sous + '</span></button>';
    const toutVoir = (k, n) => '<button class="car-t car-tout" data-act="tout-' + k + '"><span>Tout voir<br><b>' + n + '</b></span></button>';
    setTimeout(bandeMaudits, 0);
    const bandeIdees = ideesAVoir.length || ideesVues.length ? '<div class="sec"><h3>Idées à voir ensemble</h3><div class="rangee car">' +
      ideesAVoir.slice(0, 5).map(i => tuile('ouvrir-idee', i.id, ((i.type === 'serie' ? S.series : S.films)[i.tmdb_id] || {}).affiche, titreIdee(i),
        esc(profil(i.de).nom) + ' · ' + Object.values(i.reponses || {}).filter(v => v === 'oui').length + ' partant(s)')).join('') +
      toutVoir('idees', idees.length) + '</div></div>' + '<div id="maudits-z"></div>' : '<div id="maudits-z"></div>';
    const sousHisto = x => { const m = moy(x); return (/^Au cinéma/.test(x.titre || '') ? 'Au cinéma · ' : '') + esc(x.date_film ? fmtJourDate(x.date_film) : x.formule === 'vue' && !x.lancee_le ? 'Date inconnue' : fmtJour(x.lancee_le || x.cree_le)) + (m ? ' · ★ ' + m : ''); };
    const bandeHisto = '<div class="sec"><h3>Historique</h3>' + (histo.length ? '<div class="rangee car">' +
      histo.slice(0, 5).map(x => tuile('ouvrir-soiree', x.id, (S.films[x.gagnant_tmdb] || {}).affiche, (S.films[x.gagnant_tmdb] || {}).titre || (x.formule === 'tirage' ? 'Réserve de films' : 'Film'), sousHisto(x))).join('') +
      toutVoir('histo', histo.length) + '</div>' : '<p class="muted">Aucune soirée pour l\'instant.</p>') + '</div>';
    const listeHisto = '<div class="row"><h2 class="spacer">Historique</h2><button class="lien" data-act="histo-famille">' + (S.histoFamille ? 'Seulement les miennes' : 'Toute la famille') + '</button></div>' +
      (histo.length ? '<div class="stack">' + histo.map(s => {
        const f = S.films[s.gagnant_tmdb] || {}; const m = moy(s);
        const quand = s.date_film ? fmtJourDate(s.date_film) : s.formule === 'vue' && !s.lancee_le ? 'Date inconnue' : fmtJour(s.lancee_le || s.cree_le);
        const avec = partsH.filter(p => p.soiree_id === s.id && p.statut !== 'refuse').map(p => p.profil_id);
        const qui = s.formule === 'vue' && /^Au cinéma/.test(s.titre || '') ? s.titre : s.formule === 'vue' ? 'vu sans vote' : s.formule === 'tirage' ? 'cycle familial' : s.formule === 'dictature' ? 'imposé par ' + profil(s.gagnant_profil).nom : (s.titre ? s.titre + ' · ' : '') + 'proposé par ' + profil(s.gagnant_profil).nom;
        const icoF = s.formule === 'vue' && /^Au cinéma/.test(s.titre || '') ? '<span class="h-ico" title="Au cinéma">' + ico('cine') + '</span>' : s.formule === 'vue' ? '' : '<span class="h-ico" title="Choisi avec l\'appli">' + ico(s.formule === 'tirage' ? 'cycle' : s.formule === 'dictature' ? 'couronne' : s.formule === 'trois_films' ? 'festival' : 'urne') + '</span>';
        return '<button class="hist" data-act="ouvrir-soiree" data-id="' + s.id + '">' + poster(f.affiche, 'w92') + '<span><b>' + icoF + esc(f.titre || (s.formule === 'tirage' ? 'Réserve de films' : 'Film')) + '</b><br>' +
          '<span class="small muted">' + esc(quand) + ' · ' + esc(qui) + (m ? ' · ★ ' + m : '') + '</span><span class="avec">' + avec.map(id => av(profil(id))).join('') + '</span></span></button>';
      }).join('') + '</div>' : '<p class="muted">Aucune soirée pour l\'instant.</p>');
    // les soirées en cours tout en haut : on les retrouve ici même si le bandeau de l'accueil a été masqué
    app.innerHTML = (actives.length ? '<div class="sec encours"><h3>En cours</h3><div class="stack">' + actives.map(s => bandeauSoiree(s)).join('') + '</div></div>' : '') +
      '<div class="stack"><button class="btn red block" data-act="nouvelle-soiree" style="min-height:54px">Nouvelle soirée films</button>' +
      '<button class="btn ghost block" data-act="sortie-cine">' + ico('cine') + ' Sortie au cinéma</button>' +
      '</div>' +
      bandeIdees +
      (sorties.length ? '<div class="sec"><h3>Sorties cinéma</h3><div class="stack">' + sorties.map(c => '<button class="hist" data-act="sortie" data-id="' + c.id + '">' + poster((S.films[c.tmdb_id] || {}).affiche, 'w92') +
        '<span><b>' + esc((S.films[c.tmdb_id] || {}).titre || 'Film') + '</b><br><span class="small muted">' + esc(c.cinema || '') + (c.seance ? ' · ' + esc(fmtQuand(c.seance)) : '') + '</span>' +
        (finSortie(c) && finSortie(c) < now ? '<br><span class="small" style="font-weight:600;color:var(--red)">La séance a eu lieu ?</span>' : '') + '</span></button>').join('') + '</div></div>' : '') +
      (podium.length ? '<div class="sec"><h3>Victoires</h3><div class="who">' + podium.map(([id, n]) => '<span>' + av(profil(id)) + esc(profil(id).nom) + ' · ' + n + '</span>').join('') + '</div></div>' : '') +
      bandeHisto;
    S.listes = { idees: listeIdees, histo: listeHisto };
    if (S.rouvrir) { const k = S.rouvrir; S.rouvrir = null; ACT['tout-' + k](); }
  } catch (e) { app.innerHTML = '<div class="err">' + esc(e.message) + '</div>'; }
}

/* ---------- Films maudits : proposés au moins deux fois à un vote, jamais choisis, jamais vus ensemble ---------- */
async function chargerMaudits(force) {
  if (!force && S.maudits && Date.now() - S.mauditsT < 300e3) return S.maudits;
  const so = await DB.sel('soirees', 'etat=in.(terminee,resultat)&select=id,formule,gagnant_tmdb' + TF);
  const votees = so.filter(x => ['un_chacun', 'trois_films'].includes(x.formule)), gagnes = new Set(so.map(x => x.gagnant_tmdb).filter(Boolean));
  const props = [];
  for (let i = 0; i < votees.length; i += 80) props.push(...await DB.sel('propositions', 'soiree_id=in.(' + votees.slice(i, i + 80).map(x => x.id).join(',') + ')&select=id,soiree_id,profil_id,tmdb_id'));
  const votes = [];
  for (let i = 0; i < props.length; i += 80) votes.push(...await DB.sel('votes', 'proposition_id=in.(' + props.slice(i, i + 80).map(x => x.id).join(',') + ')&select=proposition_id,points').catch(() => []));
  const pts = {}; votes.forEach(v => { pts[v.proposition_id] = (pts[v.proposition_id] || 0) + (v.points || 0); });
  const par = {};
  props.forEach(p => { const e = par[p.tmdb_id] = par[p.tmdb_id] || { tmdb: p.tmdb_id, soirees: new Set(), qui: {}, best: 0 }; e.soirees.add(p.soiree_id); e.qui[p.profil_id] = (e.qui[p.profil_id] || 0) + 1; e.best = Math.max(e.best, pts[p.id] || 0); });
  S.maudits = Object.values(par).filter(e => e.soirees.size >= 2 && !gagnes.has(e.tmdb)).map(e => Object.assign(e, { n: e.soirees.size })).sort((a, b) => b.n - a.n || a.best - b.best);
  S.mauditsT = Date.now();
  await filmsEnCache(S.maudits.map(e => e.tmdb)).catch(() => {});
  return S.maudits;
}
const sousMaudit = e => e.n + ' fois · jamais choisi' + (e.best ? ' · meilleur score ' + e.best + ' pt' + (e.best > 1 ? 's' : '') : '');
async function bandeMaudits() {
  const z = $('#maudits-z'); if (!z) return;
  const l = await chargerMaudits().catch(() => []); if (!l.length || !$('#maudits-z')) return;
  $('#maudits-z').innerHTML = '<div class="sec"><h3>Films maudits</h3><div class="rangee car">' + l.slice(0, 10).map(e => { const f = S.films[e.tmdb] || {};
    return '<button class="car-t" data-act="film" data-id="' + e.tmdb + '">' + poster(f.affiche, 'w185') + '<span class="t">' + esc(f.titre || 'Film') + '</span><span class="m">' + esc(sousMaudit(e)) + '</span></button>'; }).join('') + '</div>' +
    (l.length >= 3 ? '<button class="btn ghost block" style="margin-top:10px" data-act="revanche-maudits">' + ico('festival') + ' La revanche des maudits</button>' : '') + '</div>';
}
async function statsMaudits() {
  const z = $('#st-maudits'); if (!z) return;
  const l = await chargerMaudits().catch(() => []); if (!l.length || !$('#st-maudits')) return;
  const qui = {}; l.forEach(e => Object.keys(e.qui).forEach(pid => { qui[pid] = (qui[pid] || 0) + 1; }));
  const top = l[0], f = S.films[top.tmdb] || {};
  $('#st-maudits').innerHTML = '<p class="small">Le plus maudit : <b>' + esc(f.titre || '?') + '</b> (' + esc(sousMaudit(top)) + ')</p>' +
    '<p class="small">Films maudits proposés par : ' + Object.entries(qui).sort((a, b) => b[1] - a[1]).map(([pid, n]) => esc(profil(pid).nom.replace(/_test$/, '')) + ' (' + n + ')').join(' · ') + '</p>';
}

/* Nouvelle soirée */
async function modalNouvelleSoiree(filmInitial) {
  S.filmInitial = filmInitial ? +filmInitial : null;
  const ps = famille();
  await Promise.all([chargerSelections().catch(() => []), chargerMaudits().catch(() => [])]);
  S.nouvelle = { invites: [], ordre: [S.me.id] };
  const radio = (v, t, d, on) => '<label class="opt"><input type="radio" name="formule" value="' + v + '"' + (on ? ' checked' : '') + '><span><b>' + t + '</b><br><span class="small muted">' + d + '</span></span></label>';
  const tuileT = (v, icone, t, on, sous) => '<label class="tt-type"><input type="radio" name="formule" value="' + v + '"' + (on ? ' checked' : '') + '>' + ico(icone) + '<b>' + t + (sous ? '<small>' + sous + '</small>' : '') + '</b></label>';
  openModal('<h2>Nouvelle soirée</h2>' +
    '<div class="types">' + tuileT('un_chacun', 'urne', 'Un film chacun', true) + tuileT('trois_films', 'festival', 'Le festival de…', false) + tuileT('tirage', 'cycle', 'Cycle familial') +
    ((S.maudits || []).length >= 3 ? tuileT('maudits', 'festival', 'La revanche des maudits', false, (S.maudits || []).slice(0, 3).map(e => (S.films[e.tmdb] || {}).titre).filter(Boolean).join(', ')) : '') +
    (S.me.parent ? tuileT('dictature', 'couronne', 'On choisit le film') : '<label class="tt-type tt-interdit" data-act="dictature-non">' + ico('couronne') + '<b>On choisit le film<small>Réservé aux parents</small></b></label>') + '</div>' +
    '<div id="prop-zone" hidden><select id="proposeur"></select></div>' +
    '<div id="dict-zone" hidden style="margin-top:10px"><div id="dict-film"></div><input type="search" id="dq" placeholder="Le film" autocomplete="off"><div id="dres"></div></div>' +
    '<p id="festival-info" class="festival-info"></p>' +
    '<label class="quand">' + ico('calendrier') + '<input type="date" id="ns-jour" value="" aria-label="Jour"><input type="time" id="ns-heure" value="21:00" aria-label="Heure" class="heure"></label>' +
    '<div class="presents">' + ps.map(p => '<label class="pres" title="' + esc(p.nom) + '"><input type="checkbox" name="part" value="' + p.id + '"' + (p.id === S.me.id ? ' checked' : '') + '>' + av(p, 'big') + '</label>').join('') +
    '<button class="pres plus" data-act="toggle-inv" aria-label="Invité d\'un soir">' + ico('ajout') + '</button></div>' +
    '<div id="inv-zone" hidden class="row" style="margin-top:8px;flex-wrap:nowrap"><input type="text" id="inv" placeholder="Prénom de l\'invité"><button class="btn" data-act="ajout-invite">' + ico('ajout') + '</button></div>' +
    '<div id="invites" class="who" style="margin-top:8px"></div>' +
    '<details class="opts"><summary>Options</summary>' +
    '<input type="text" id="ns-theme" placeholder="Thème" maxlength="60" style="margin-top:10px">' +
    (S.selections.length ? '<select id="ns-sel" style="margin-top:8px"><option value="">Films à piocher : tous</option>' + S.selections.map(s => '<option value="' + s.id + '">Sélection : ' + esc(s.nom) + '</option>').join('') + '</select>' : '') +
    '<div class="bareme-ch" id="bareme-zone"><span class="small">Vote</span><label><input type="radio" name="bareme" value="2" checked> 2 · 1</label><label><input type="radio" name="bareme" value="3"> 3 · 2 · 1</label></div>' +
    '<label class="incog" id="secret-zone"><input type="checkbox" id="ns-secret"><b>Soirée incognito</b><span>On découvre les films au moment du vote</span></label>' +
    '<div class="bareme-ch" id="vote-zone"><span class="small">On vote</span><label><input type="radio" name="mode" value="telephones" checked> Chacun sur son téléphone</label><label><input type="radio" name="mode" value="appareil"> Sur ce téléphone</label><input type="radio" name="revel" value="organisateur" checked hidden></div></details>' +
    '<p class="small" id="film-initial" style="margin-top:12px"></p>' +
    '<button class="btn red block" data-act="creer-soiree" style="margin-top:14px;min-height:54px">C\'est parti</button>');
  $('#dq').addEventListener('input', e => { clearTimeout(S.timers.dq); const v = e.target.value; S.timers.dq = setTimeout(() => rechercheMini(v, '#dres', 'dict-choisir'), 400); });
  if (S.filmInitial) { await getFilm(S.filmInitial).catch(() => {}); if (S.me.parent) dictChoisir(S.filmInitial, true); }
  majProposeur();
}
async function dictChoisir(id, silencieux) {
  const f = await getFilm(id, true);
  if (!regardable(f)) { if (!silencieux) toast('Pas disponible en VOD'); return; }
  S.nouvelle.film = f.tmdb_id;
  $('#dict-film').innerHTML = '<div class="hist" style="margin-bottom:8px">' + poster(f.affiche, 'w92') + '<span><b>' + esc(f.titre) + '</b><br><span class="small muted">' + esc(annee(f)) + '</span></span></div>';
  if (!silencieux) { $('#dres').innerHTML = ''; $('#dq').value = ''; }
}
// date facultative, heure 21:00 par défaut
function lireQuand(pre) {
  const j = $('#' + pre + '-jour').value; if (!j) return null;
  return new Date(j + 'T' + ($('#' + pre + '-heure').value || '21:00')).toISOString();
}
function quandRapide(k) {
  const el = $('#ns-jour'); if (!k) { el.value = ''; return; }
  const d = new Date(); if (k === 'demain') d.setDate(d.getDate() + 1);
  el.value = isoJour(d); $('#ns-heure').value = '21:00';
}
function participantsChoisis() {
  const ids = [...document.querySelectorAll('input[name=part]:checked')].map(i => ({ key: i.value, nom: profil(i.value).nom }));
  return ids.concat(S.nouvelle.invites.map((n, i) => ({ key: 'inv' + i, nom: n })));
}
function majProposeur() {
  const zone = $('#prop-zone'); if (!zone) return;
  const f = (document.querySelector('input[name=formule]:checked') || {}).value;
  zone.hidden = true;
  const coches = [...document.querySelectorAll('input[name=part]')].filter(i => i.checked).map(i => i.value);
  S.nouvelle.ordre = S.nouvelle.ordre.filter(id => coches.includes(id)).concat(coches.filter(id => !S.nouvelle.ordre.includes(id)));
  const prog = f === 'trois_films' ? S.nouvelle.ordre[0] : null;
  document.querySelectorAll('label.pres').forEach(l => { const v = l.querySelector('input').value; l.classList.toggle('prog', v === prog); l.style.order = v === prog ? -1 : 0; });
  $('#festival-info').textContent = f === 'maudits' ? 'Les trois films les plus souvent proposés sans jamais gagner. Tu ouvres le vote quand tout le monde est là.' : f === 'trois_films' ? (prog ? 'Le festival de ' + profil(prog).nom : 'Touche d\'abord le programmateur') : '';
  $('#dict-zone').hidden = f !== 'dictature';
  if ($('#secret-zone')) $('#secret-zone').hidden = !['un_chacun', 'trois_films'].includes(f);
  if ($('#bareme-zone')) $('#bareme-zone').hidden = !['un_chacun', 'trois_films', 'maudits'].includes(f);
  $('#vote-zone').hidden = !['un_chacun', 'trois_films', 'maudits'].includes(f);
  const sel = $('#proposeur'), cur = sel.value;
  sel.innerHTML = participantsChoisis().map(p => '<option value="' + esc(p.key) + '">' + esc(p.nom) + ' choisit les films</option>').join('');
  if ([...sel.options].some(o => o.value === cur)) sel.value = cur;
  if (prog) sel.value = prog;
  const nomP = (participantsChoisis().find(p => p.key === sel.value) || {}).nom || '';
  [...sel.options].forEach(o => { o.textContent = 'Le festival de ' + o.textContent.replace(/ choisit les films$/, ''); });
  void nomP;
  $('#film-initial').innerHTML = S.filmInitial && f !== 'dictature' ? '<span class="mini">' + poster((S.films[S.filmInitial] || {}).affiche, 'w92') + '<b>' + esc((S.films[S.filmInitial] || {}).titre || '') + '</b></span>' : '';
  $('#invites').innerHTML = S.nouvelle.invites.map((n, i) => '<span>' + esc(n) + ' <button data-act="suppr-invite" data-k="' + i + '" aria-label="Retirer">✕</button></span>').join('');
}
// Le lendemain de la date prévue : « la soirée a eu lieu ? » (envoyé seulement si elle attend encore)
// Modifier une soirée : date, heure, présents, thème (organisateur ou parent)
function modalModifierSoiree() {
  const D = S.D, s = D.s, d = s.date_prevue ? new Date(s.date_prevue) : null;
  const hh = d ? String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0') : '21:00';
  const fixes = [s.cree_par, s.proposeur_id].filter(Boolean);
  const ps = famille().concat(D.parts.filter(id => !famille().some(p => p.id === id)).map(profil));
  openModal('<h2>Modifier la soirée</h2>' +
    '<label class="quand">' + ico('calendrier') + '<input type="date" id="ms-jour" value="' + (d ? isoJour(d) : '') + '" aria-label="Jour"><input type="time" id="ms-heure" value="' + hh + '" aria-label="Heure" class="heure"></label>' +
    '<div class="presents">' + ps.map(p => '<label class="pres" title="' + esc(p.nom) + '"><input type="checkbox" name="mpart" value="' + p.id + '"' + (D.parts.includes(p.id) ? ' checked' : '') + (fixes.includes(p.id) ? ' disabled' : '') + '>' + av(p, 'big') + '</label>').join('') + '</div>' +
    '<input type="text" id="ms-theme" placeholder="Thème" maxlength="60" value="' + esc(s.theme || '') + '" style="margin-top:12px">' +
    '<p class="small muted" style="margin-top:10px">Les personnes ajoutées reçoivent l\'invitation ; celles retirées sont prévenues et leur film est retiré.</p>' +
    '<button class="btn red block" data-act="modifier-ok" style="margin-top:12px;min-height:54px">Enregistrer</button>');
}
async function enregistrerModif() {
  const D = S.D, s = D.s;
  const quand = lireQuand('ms'), theme = $('#ms-theme').value.trim() || null;
  const fixes = [s.cree_par, s.proposeur_id].filter(Boolean);
  const coches = [...document.querySelectorAll('input[name=mpart]:checked')].map(i => i.value).concat(fixes);
  const ajout = [...new Set(coches)].filter(id => !D.parts.includes(id)), retrait = D.parts.filter(id => !coches.includes(id) && !fixes.includes(id));
  if (D.parts.length + ajout.length - retrait.length < 2) { toast('Il faut au moins deux présents'); return; }
  try {
    const dateChange = (quand || null) !== (s.date_prevue ? new Date(s.date_prevue).toISOString() : null);
    await DB.upd('soirees', 'id=eq.' + s.id, { date_prevue: quand, theme });
    if (retrait.length) {
      const enJeu = D.props.some(p => retrait.includes(p.profil_id));
      await DB.del('propositions', 'soiree_id=eq.' + s.id + '&profil_id=in.(' + retrait.join(',') + ')');
      await DB.del('participants', 'soiree_id=eq.' + s.id + '&profil_id=in.(' + retrait.join(',') + ')');
      if (enJeu && s.etat === 'vote') await DB.del('votes', 'soiree_id=eq.' + s.id + '&tour=eq.' + s.tour);
      await notifier(retrait, s.titre || 'Soirée films', S.me.nom + ' a modifié la soirée : tu n\'en fais plus partie.', '');
    }
    if (ajout.length) {
      await DB.ins('participants', ajout.map(id => ({ soiree_id: s.id, profil_id: id })));
      await notifier(ajout, (s.titre || 'Soirée films') + (quand ? ' ' + fmtQuand(quand) : ''), S.me.nom + ' t\'invite. Choisis ton film !', lienSoiree(s.id));
    }
    const restent = D.parts.filter(id => !retrait.includes(id) && id !== S.me.id && !ajout.includes(id));
    if (dateChange && restent.length) await notifier(restent, 'Soirée films déplacée', quand ? 'Nouvelle date : ' + fmtQuand(quand) + '.' : 'La date est à fixer.', lienSoiree(s.id));
    if (dateChange && quand) await planifierLendemain(s.id, quand, D.parts.filter(id => !retrait.includes(id)).concat(ajout).filter(id => !profil(id).invite));
    closeModal(); toast('Soirée modifiée');
    majSoiree(true);
  } catch (e) { erreur(e); }
}
async function planifierLendemain(sid, quand, ids) {
  if (!quand) return;
  const d = new Date(quand); d.setDate(d.getDate() + 1); d.setHours(10, 0, 0, 0);
  try {
    await DB.ins('notifications', [...new Set(ids)].map(id => ({ profil_id: id, type: 'soirees', titre: 'La soirée d\'hier a eu lieu ?', corps: 'Dis-nous si vous avez regardé le film (et note-le), ou si la soirée est reportée.',
      url: lienSoiree(sid), envoyer_apres: d.toISOString(), si_etat: 'resultat' })));
  } catch (e) { console.warn(e); }
}
async function creerSoiree() {
  const parts = participantsChoisis();
  if (parts.length < 2) { toast('Il faut au moins deux participants (ou ajoute-les ensuite par lien)'); }
  const revanche = document.querySelector('input[name=formule]:checked').value === 'maudits';
  const formule = revanche ? 'trois_films' : document.querySelector('input[name=formule]:checked').value;
  const dict = formule === 'dictature';
  if (dict && !S.nouvelle.film) { toast('Choisis le film imposé'); return; }
  const mode = formule === 'tirage' || dict ? 'telephones' : document.querySelector('input[name=mode]:checked').value;
  const revel = document.querySelector('input[name=revel]:checked').value;
  const propKey = revanche ? S.me.id : $('#proposeur').value;
  const quand = lireQuand('ns');
  if (!quand) {
    const [x] = await DB.sel('soirees', 'etat=in.(' + ACTIFS.join(',') + ')&date_prevue=is.null&formule=neq.tirage&select=id&limit=1' + TF).catch(() => []);
    if (x) { toast('Une soirée sans date est déjà en cours : donne une date à celle-ci, ou termine l\'autre'); return; }
  }
  const theme = $('#ns-theme').value.trim() || null;
  const secret = !!($('#ns-secret') && $('#ns-secret').checked) && ['un_chacun', 'trois_films'].includes(formule);
  const selection = $('#ns-sel') ? $('#ns-sel').value || null : null;
  try {
    const ids = {};
    parts.filter(p => !p.key.startsWith('inv')).forEach(p => { ids[p.key] = p.key; });
    const invites = parts.filter(p => p.key.startsWith('inv'));
    if (invites.length) {
      const crees = await DB.ins('profils', invites.map((p, i) => ({ nom: p.nom, invite: true, test: TEST, couleur: COULEURS[(i + 5) % COULEURS.length] })));
      crees.forEach((c, i) => { ids[invites[i].key] = c.id; S.profils.push(c); });
    }
    if (revanche) ids[S.me.id] = S.me.id;
    const titre = revanche ? 'La revanche des maudits' : formule === 'trois_films' ? 'Le festival de ' + profil(ids[propKey]).nom : dict ? 'Dictature parentale' : formule === 'tirage' ? 'Cycle familial' : null;
    const bareme = +((document.querySelector('input[name=bareme]:checked') || {}).value || 2);
    const ligne = { cree_par: S.me.id, formule, mode_vote: mode, revelation: revel, date_prevue: quand, theme, selection_id: selection, test: TEST, titre, ...(secret ? { films_secrets: true } : {}), bareme,
      proposeur_id: formule === 'trois_films' ? ids[propKey] : null };
    if (dict) Object.assign(ligne, { etat: 'resultat', gagnant_tmdb: S.nouvelle.film, gagnant_profil: S.me.id, resultat: { impose: true } });
    const [s] = await DB.ins('soirees', [ligne]);
    await DB.ins('participants', Object.values(ids).map(id => ({ soiree_id: s.id, profil_id: id })));
    if (dict) await DB.ins('propositions', [{ soiree_id: s.id, profil_id: S.me.id, tmdb_id: S.nouvelle.film }]);
    // la revanche : les trois films les plus maudits sont déjà proposés, il ne reste qu'à ouvrir le vote
    if (revanche) await DB.ins('propositions', (S.maudits || []).slice(0, 3).map(e => ({ soiree_id: s.id, profil_id: S.me.id, tmdb_id: e.tmdb })));
    const quandTxt = quand ? fmtQuand(quand) : '';
    const ft = dict ? S.films[S.nouvelle.film].titre : '';
    await notifier(Object.values(ids), (titre || 'Soirée films') + (quandTxt ? ' ' + quandTxt : ''), dict ? S.me.nom + ' a décidé : ce sera ' + ft + '. Pas de vote !' :
      S.me.nom + ' t\'invite' + (theme ? ' (thème : ' + theme + ')' : '') + '. ' + (revanche ? 'Trois films jamais choisis s\'affrontent : ' + (S.maudits || []).slice(0, 3).map(e => (S.films[e.tmdb] || {}).titre).join(', ') + '.' : formule === 'trois_films' ? 'Le vote ouvrira quand les films seront choisis.' : 'Choisis ton film !'), lienSoiree(s.id));
    await planifierLendemain(s.id, quand, Object.values(ids).filter(id => !profil(id).invite));
    if (!dict && !revanche && S.filmInitial && (formule !== 'trois_films' || ids[propKey] === S.me.id) && regardable(await getFilm(S.filmInitial, true))) {
      await DB.ins('propositions', [{ soiree_id: s.id, profil_id: S.me.id, tmdb_id: S.filmInitial }]);
    }
    S.filmInitial = null;
    apresCreation(s, Object.values(ids), dict ? ft : null);
  } catch (e) { erreur(e); }
}
// « On l'a vu » : la soirée est complétée avec ses éléments prévus, les autres confirment et notent
async function onLaVu(s, silencieux) {
  try {
    const f = await getFilm(s.gagnant_tmdb);
    const parts = await DB.sel('participants', 'soiree_id=eq.' + s.id);
    const quand = s.date_prevue && new Date(s.date_prevue) < new Date() ? new Date(s.date_prevue) : new Date(Date.now() - (f.duree || 120) * 60e3);
    const r = await DB.upd('soirees', 'id=eq.' + s.id + '&etat=eq.resultat', { etat: 'terminee', lancee_le: quand.toISOString(), fin_prevue: new Date(quand.getTime() + (f.duree || 120) * 60e3).toISOString(),
      date_film: isoJour(quand), resultat: Object.assign({}, s.resultat || {}, { vu_par: S.me.id }) });
    if (!r || !r.length) { if (!silencieux) majSoiree(true); return; }
    const autres = parts.filter(p => p.profil_id !== S.me.id && p.statut !== 'refuse').map(p => p.profil_id);
    const famille_ = autres.filter(id => !profil(id).invite);
    await DB.upd('participants', 'soiree_id=eq.' + s.id + '&profil_id=eq.' + S.me.id, { statut: 'confirme' });
    if (famille_.length) await DB.upd('participants', 'soiree_id=eq.' + s.id + '&profil_id=in.(' + famille_.join(',') + ')', { statut: 'en_attente' });
    const invites = autres.filter(id => profil(id).invite);
    if (invites.length) await DB.upd('profils', 'id=in.(' + invites.join(',') + ')', { actif: false });
    await vuPourTous(s.gagnant_tmdb, [S.me.id].concat(autres), quand.toISOString());
    await notifier(famille_, 'Soirée à confirmer', S.me.nom + ' dit que vous avez regardé ' + f.titre + ' ensemble. Tu confirmes et tu notes ?', lienSoiree(s.id));
    if (!silencieux) { await majSoiree(true); modalNote(Object.assign({}, s, { etat: 'terminee' }), S.me.id, s.gagnant_tmdb); }
  } catch (e) { erreur(e); }
}
function modalReporter() {
  const s = S.D.s;
  openModal('<h2>Soirée reportée</h2><p class="muted">Le film reste le même. Nouvelle date (facultative) :</p>' +
    '<label class="quand">' + ico('calendrier') + '<input type="date" id="rep-jour" value="" aria-label="Jour"><input type="time" id="rep-heure" value="21:00" aria-label="Heure" class="heure"></label><button class="btn red block" style="margin-top:16px" data-act="valider-report">Reporter</button>');
  void s;
}
async function validerReport() {
  const D = S.D, s = D.s;
  const quand = lireQuand('rep');
  try {
    await DB.upd('soirees', 'id=eq.' + s.id, { date_prevue: quand });
    await notifier(D.parts, 'Soirée reportée', S.me.nom + ' a reporté la soirée' + (quand ? ' au ' + fmtQuand(quand) : '') + '.', lienSoiree(s.id));
    await planifierLendemain(s.id, quand, D.parts.filter(id => !profil(id).invite));
    closeModal(); toast('Soirée reportée'); majSoiree(true);
  } catch (e) { erreur(e); }
}

/* Soirée déjà vue */
function modalSoireeVue(film) {
  if (film && typeof film === 'object') film = null;
  S.vue = { tmdb: null, etoiles: 0, jour: 'hier', edit: S.vueEdit || null }; S.vueEdit = null;
  const direct = S.vueDirecte; S.vueDirecte = false;
  openModal('<h2>' + (S.vue.edit ? 'Modifier la soirée' : direct ? 'Vu avec qui ?' : 'On a regardé un film') + '</h2>' + (direct ? '<p class="small muted">Vu seul ? Ferme simplement cette fenêtre.</p>' : '') +
    '<div class="sec"><h3>Quel film ?</h3><div id="vue-film"></div><input type="search" id="vq" placeholder="Chercher le film…" autocomplete="off"><div id="vres"></div>' +
    '<div id="vliste" class="stack" style="margin-top:10px"></div></div>' +
    '<div class="sec"><h3>Quand ?</h3><div class="filters"><button data-act="vue-jour" data-k="hier" class="on">Hier</button><button data-act="vue-jour" data-k="auj">Aujourd\'hui</button><button data-act="vue-jour" data-k="jsp">Je ne sais plus</button></div>' +
    '<input type="date" id="vue-date" value="' + isoJour(new Date(Date.now() - 864e5)) + '">' +
    (S.vue.edit ? '<input type="time" id="vue-heure" value="' + esc(S.vue.edit.heure || '21:00') + '" aria-label="Heure" style="margin-top:8px"></div><div class="sec"><h3>Thème</h3><input type="text" id="vue-theme" maxlength="60" placeholder="Thème" value="' + esc(S.vue.edit.theme || '') + '">' : '') + '</div>' +
    '<div class="sec"><h3>Avec qui ?</h3><div class="stack">' + famille().concat(S.vue.edit ? S.vue.edit.parts.filter(id => !famille().some(p => p.id === id)).map(profil) : []).filter(p => p && p.id !== S.me.id).map(p => '<label class="opt"><input type="checkbox" name="vue-part" value="' + p.id + '">' + av(p) + esc(p.nom) + '</label>').join('') + '</div></div>' +
    '<div class="sec"><h3>Ma note</h3><div class="stars" id="stars">' + [1, 2, 3, 4, 5].map(i => '<button data-act="vue-etoile" data-k="' + i + '" aria-label="' + i + ' étoiles">★</button>').join('') + '</div></div>' +
    '<button class="btn red block" data-act="creer-vue">' + (S.vue.edit ? 'Enregistrer les modifications' : 'Enregistrer la soirée') + '</button>');
  $('#vq').addEventListener('input', e => { clearTimeout(S.timers.vq); const v = e.target.value; S.timers.vq = setTimeout(() => rechercheMini(v, '#vres', 'vue-choisir'), 400); });
  DB.sel('liste', 'profil_id=eq.' + S.me.id + '&or=(vu.eq.false,revoir.eq.true)&select=tmdb_id,films(titre,affiche)&order=ajoute_le.desc&limit=6').then(r => {
    const el = $('#vliste'); if (!el || !r.length) return;
    if (S.vue.tmdb) return;
    el.innerHTML = '<span class="small muted">Dans ta liste :</span>' + r.map(x => '<button class="hist" data-act="vue-choisir" data-id="' + x.tmdb_id + '">' + poster(x.films && x.films.affiche, 'w92') + '<span><b>' + esc(x.films && x.films.titre) + '</b></span></button>').join('');
  }).catch(() => {});
  if (film) vueChoisir(film);
  const E = S.vue.edit;
  if (E) {
    // pré-remplissage depuis la soirée existante
    const jsp = !E.date, b = document.querySelector('[data-act="vue-jour"][data-k="' + (jsp ? 'jsp' : 'x') + '"]');
    document.querySelectorAll('[data-act="vue-jour"]').forEach(x => x.classList.toggle('on', x === b));
    const d = $('#vue-date'); d.hidden = jsp; d.value = E.date || ''; if ($('#vue-heure')) $('#vue-heure').hidden = jsp;
    E.parts.forEach(id => { const c = document.querySelector('input[name=vue-part][value="' + id + '"]'); if (c) c.checked = true; });
    if (E.etoiles) { S.vue.etoiles = E.etoiles; document.querySelectorAll('#stars button').forEach((x, i) => x.classList.toggle('on', i < E.etoiles)); }
  }
}
async function modifierVue() {
  const D = S.D, s = D && D.s; if (!s) return;
  const n = (D.notes || []).find(x => x.profil_id === S.me.id);
  const l = s.lancee_le ? new Date(s.lancee_le) : null;
  S.vueEdit = { id: s.id, film: s.gagnant_tmdb, date: s.date_film || (l ? isoJour(l) : null), heure: l ? String(l.getHours()).padStart(2, '0') + ':' + String(l.getMinutes()).padStart(2, '0') : '21:00',
    theme: s.theme || '', vote: s.formule !== 'vue', parts: D.parts.filter(id => id !== S.me.id), etoiles: n ? n.etoiles : 0 };
  modalSoireeVue(s.gagnant_tmdb);
}
async function enregistrerModifVue() {
  const v = S.vue, E = v.edit, D = S.D;
  const inconnue = $('#vue-date').hidden, date = inconnue ? null : ($('#vue-date').value || null);
  const autres = [...document.querySelectorAll('input[name=vue-part]:checked')].map(i => i.value);
  try {
    const f = S.films[v.tmdb] || await getFilm(v.tmdb);
    const [hh, mm] = (($('#vue-heure') || {}).value || '21:00').split(':').map(Number);
    const lance = date ? dateLocale(date) : null; if (lance) lance.setHours(hh || 0, mm || 0, 0, 0);
    const maj = { gagnant_tmdb: v.tmdb, date_film: date, lancee_le: lance ? lance.toISOString() : null, fin_prevue: lance ? new Date(lance.getTime() + (f.duree || 120) * 60e3).toISOString() : null };
    if ($('#vue-theme')) maj.theme = $('#vue-theme').value.trim() || null;
    await DB.upd('soirees', 'id=eq.' + E.id, maj);
    // présents : on ajoute les nouveaux (à confirmer), on retire ceux qu'on a décochés
    const avant = D.parts.filter(id => id !== S.me.id), plus = autres.filter(id => !avant.includes(id)), moins = avant.filter(id => !autres.includes(id));
    if (plus.length) await DB.ins('participants', plus.map(id => ({ soiree_id: E.id, profil_id: id, statut: 'en_attente' })));
    for (const id of moins) { await DB.del('participants', 'soiree_id=eq.' + E.id + '&profil_id=eq.' + id); await DB.del('notes', 'soiree_id=eq.' + E.id + '&profil_id=eq.' + id).catch(() => {}); }
    // film changé : les notes déjà données suivent la soirée
    if (v.tmdb !== E.film) await DB.upd('notes', 'soiree_id=eq.' + E.id, { tmdb_id: v.tmdb }).catch(() => {});
    if (v.etoiles) await DB.ups('notes', [{ soiree_id: E.id, profil_id: S.me.id, tmdb_id: v.tmdb, etoiles: v.etoiles }], 'soiree_id,profil_id,tmdb_id');
    await vuPourTous(v.tmdb, [S.me.id].concat(autres), lance ? lance.toISOString() : null);
    if (plus.length) await notifier(plus, 'Soirée à confirmer', S.me.nom + ' dit que vous avez regardé ' + f.titre + (date ? ' le ' + fmtDate(date) : '') + '. Tu confirmes et tu notes ?', lienSoiree(E.id));
    closeModal(); toast('Soirée modifiée'); majSoiree(true);
  } catch (e) { erreur(e); }
}
async function vueChoisir(id) {
  try {
    const f = await getFilm(id);
    S.vue.tmdb = f.tmdb_id;
    $('#vue-film').innerHTML = '<div class="hist" style="margin-bottom:10px">' + poster(f.affiche, 'w92') + '<span><b>' + esc(f.titre) + '</b><br><span class="small muted">' + esc(annee(f)) + '</span></span></div>';
    $('#vres').innerHTML = ''; $('#vliste').innerHTML = ''; $('#vq').value = '';
  } catch (e) { erreur(e); }
}
async function creerVue() {
  const v = S.vue;
  if (!v.tmdb) { toast('Choisis le film'); return; }
  if (v.edit) return enregistrerModifVue();
  const inconnue = $('#vue-date').hidden, date = inconnue ? null : ($('#vue-date').value || isoJour(new Date()));
  const autres = [...document.querySelectorAll('input[name=vue-part]:checked')].map(i => i.value);
  try {
    const f = S.films[v.tmdb];
    const lance = date ? dateLocale(date) : null; if (lance) lance.setHours(21);
    const [s] = await DB.ins('soirees', [{ cree_par: S.me.id, formule: 'vue', mode_vote: 'telephones', etat: 'terminee', test: TEST, date_film: date,
      gagnant_tmdb: v.tmdb, lancee_le: lance ? lance.toISOString() : null, fin_prevue: lance ? new Date(lance.getTime() + (f.duree || 120) * 60e3).toISOString() : null }]);
    await DB.ins('participants', [{ soiree_id: s.id, profil_id: S.me.id, statut: 'confirme' }].concat(autres.map(id => ({ soiree_id: s.id, profil_id: id, statut: 'en_attente' }))));
    if (v.etoiles) await DB.ins('notes', [{ soiree_id: s.id, profil_id: S.me.id, tmdb_id: v.tmdb, etoiles: v.etoiles }]);
    await vuPourTous(v.tmdb, [S.me.id].concat(autres), lance ? lance.toISOString() : null);
    await notifier(autres, 'Soirée à confirmer', S.me.nom + ' dit que vous avez regardé ' + f.titre + (date ? ' le ' + fmtDate(date) : '') + '. Tu confirmes et tu notes ?', lienSoiree(s.id));
    closeModal(); toast('Soirée enregistrée');
    S.mesIds.add(v.tmdb);
    if (S.tab === 'soirees') renderSoirees(); else if (S.tab === 'liste') renderListe(); else if (S.tab === 'accueil') renderAccueil();
  } catch (e) { erreur(e); }
}
// Toutes les soirées à confirmer dans une seule liste : pour chacune, une note en étoiles et ✓ / ✗ ; « Tout valider » d'un coup
async function modalConfirmerTout() {
  const l = (S.aConfirmer || []).slice(); if (!l.length) { if (S.modalOpen) closeModal(); return; }
  await filmsEnCache(l.map(s => s.gagnant_tmdb));
  await Promise.all(l.filter(s => s.gagnant_tmdb && !S.films[s.gagnant_tmdb]).map(s => getFilm(s.gagnant_tmdb).catch(() => {})));
  S.cfNotes = S.cfNotes || {};
  const ligne = s => { const f = S.films[s.gagnant_tmdb] || {}, n = S.cfNotes[s.id] || 0;
    return '<div class="cf-l" data-id="' + s.id + '">' + poster(f.affiche, 'w92') + '<div class="cf-t"><b>' + esc(f.titre || 'Film') + '</b><span class="small muted">' +
      esc(profil((s.resultat && s.resultat.vu_par) || s.cree_par).nom) + (s.date_film || s.lancee_le ? ' · ' + esc(fmtJourDate(s.date_film || s.lancee_le)) : '') + '</span>' +
      '<div class="stars cf-s">' + [1, 2, 3, 4, 5].map(i => '<button class="' + (n >= i ? 'on' : '') + '" data-act="cf-etoile" data-id="' + s.id + '" data-k="' + i + '">★</button>').join('') + '</div></div>' +
      '<div class="cf-b"><button class="btn red" data-act="cf-oui" data-id="' + s.id + '" aria-label="J\'y étais">✓</button><button class="btn ghost" data-act="cf-non" data-id="' + s.id + '" aria-label="Pas moi">✕</button></div></div>'; };
  const html = '<h2>' + (l.length > 1 ? l.length + ' soirées à confirmer' : 'Soirée à confirmer') + '</h2>' +
    '<div class="stack" style="margin-top:10px">' + l.map(ligne).join('') + '</div>' +
    (l.length > 1 ? '<button class="btn red block" style="margin-top:14px" data-act="cf-tout">Tout valider</button>' : '');
  if (S.modalOpen && document.querySelector('#modal .cf-l')) setSheet(html); else openModal(html);
}
async function confirmerUne(id, oui) {
  const s = (S.aConfirmer || []).find(x => String(x.id) === String(id)); if (!s) return;
  await DB.upd('participants', 'soiree_id=eq.' + s.id + '&profil_id=eq.' + S.me.id, { statut: oui ? 'confirme' : 'refuse' });
  if (oui) {
    const parts = await DB.sel('participants', 'soiree_id=eq.' + s.id);
    const avec = parts.filter(p => p.profil_id !== S.me.id && p.statut !== 'refuse').map(p => p.profil_id);
    await vuPourTous(s.gagnant_tmdb, [S.me.id].concat(avec), s.lancee_le || s.date_film);
    const n = (S.cfNotes || {})[s.id];
    if (n) await DB.ups('notes', [{ soiree_id: s.id, profil_id: S.me.id, tmdb_id: s.gagnant_tmdb, etoiles: n }], 'soiree_id,profil_id,tmdb_id');
  }
  S.aConfirmer = S.aConfirmer.filter(x => x.id !== s.id); drawBanner();
}
async function modalConfirmer(s) {
  if (s && typeof s === 'string') { const r = await DB.sel('soirees', 'id=eq.' + s); s = r[0]; await filmsEnCache([s.gagnant_tmdb]); }
  const f = S.films[s.gagnant_tmdb] || {};
  const parts = await DB.sel('participants', 'soiree_id=eq.' + s.id);
  S.confirm = { s, parts };
  openModal('<div style="text-align:center"><h2>Soirée à confirmer</h2>' + '<div style="width:120px;margin:12px auto">' + poster(f.affiche, 'w342') + '</div>' +
    '<p>' + esc(profil((s.resultat && s.resultat.vu_par) || s.cree_par).nom) + ' dit que vous avez regardé <b>' + esc(f.titre) + '</b>' + (s.date_film || s.lancee_le ? ' le ' + esc(fmtJourDate(s.date_film || s.lancee_le)) : '') + '.</p>' +
    '<button class="btn red block" data-act="confirmer-oui">Oui, j\'y étais</button>' +
    '<button class="btn ghost block" style="margin-top:8px" data-act="confirmer-non">Non, ce n\'était pas moi</button></div>');
}
async function confirmer(oui) {
  const { s, parts } = S.confirm;
  try {
    await DB.upd('participants', 'soiree_id=eq.' + s.id + '&profil_id=eq.' + S.me.id, { statut: oui ? 'confirme' : 'refuse' });
    S.aConfirmer = (S.aConfirmer || []).filter(x => x.id !== s.id); drawBanner();
    if (!oui) { closeModal(); toast('C\'est noté'); return; }
    const avec = parts.filter(p => p.profil_id !== S.me.id && p.statut !== 'refuse').map(p => p.profil_id);
    await vuPourTous(s.gagnant_tmdb, [S.me.id].concat(avec), s.lancee_le || s.date_film);
    closeModal();
    setTimeout(() => modalNote(s, S.me.id, s.gagnant_tmdb), 50);
  } catch (e) { erreur(e); }
}

/* ---------- Soirée : déroulé ---------- */
async function chargerSoiree(id) {
  const [ss, parts, props, votes, notes, tirages] = await Promise.all([
    DB.sel('soirees', 'id=eq.' + id),
    DB.sel('participants', 'soiree_id=eq.' + id + '&select=profil_id,statut,profils(*)'),
    DB.sel('propositions', 'soiree_id=eq.' + id + '&order=cree_le'),
    DB.sel('votes', 'soiree_id=eq.' + id),
    DB.sel('notes', 'soiree_id=eq.' + id),
    DB.sel('tirages', 'soiree_id=eq.' + id + '&order=tire_le')
  ]);
  parts.forEach(p => { if (p.profils && !S.profils.some(x => x.id === p.profil_id)) S.profils.push(p.profils); });
  await filmsEnCache(props.map(p => p.tmdb_id).concat(ss[0] ? [ss[0].gagnant_tmdb] : []));
  return { s: ss[0], parts: parts.filter(p => p.statut !== 'refuse').map(p => p.profil_id), statuts: Object.fromEntries(parts.map(p => [p.profil_id, p.statut])), props, votes, notes, tirages };
}
function openSoiree(id) {
  S.soireeId = id; S.soireeSig = '';
  S.tab = 'soiree';
  document.querySelectorAll('#tabs button').forEach(b => b.classList.toggle('on', b.dataset.tab === 'soirees'));
  placerBosse();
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
    const sig = JSON.stringify([D.s, D.parts, D.statuts, D.props.map(p => p.id + p.tmdb_id), D.votes.length, D.notes, D.tirages]);
    if (sig === S.soireeSig && !force) return;
    S.soireeSig = sig; S.D = D;
    renderSoiree(D);
    autoAvance(D);
    if (S.proposerDirect === D.s.id && !S.modalOpen) {
      S.proposerDirect = null;
      const s2 = D.s;
      if (['propositions', 'reserve'].includes(s2.etat) && s2.mode_vote !== 'appareil') {
        if (!D.parts.includes(S.me.id)) { await DB.ins('participants', [{ soiree_id: s2.id, profil_id: S.me.id }]).catch(() => {}); D.parts.push(S.me.id); }
        const peut = s2.formule === 'trois_films' ? s2.proposeur_id === S.me.id : true;
        if (peut && !D.props.some(p => p.profil_id === S.me.id)) { S.viaLien = true; modalProposer(S.me.id); }
      } else if (s2.etat === 'vote') S.voterDirect = s2.id;
    }
    if (S.voterDirect === D.s.id) {
      S.voterDirect = null;
      if (D.s.etat === 'vote' && D.s.mode_vote === 'telephones' && !S.modalOpen) {
        const att = Logic.votantsAttendus(D.s, D.parts, candidatsDe(D));
        if (att.includes(S.me.id) && !D.votes.some(v => v.tour === D.s.tour && v.votant_id === S.me.id)) { const z = $('#bul'); if (z) z.scrollIntoView({ block: 'start', behavior: 'smooth' }); }
      }
    }
  } catch (e) { console.warn(e); }
}
// Quand toutes les propositions sont là : ouverture du vote (ou de la réserve) et notification
async function autoAvance(D) {
  const s = D.s;
  if (s.etat !== 'propositions' || S.autoVote.has(s.id)) return;
  if (!(D.parts.includes(S.me.id) || s.mode_vote === 'appareil')) return;
  if (!Logic.propositionsCompletes(s, D.parts, D.props)) return;
  S.autoVote.add(s.id);
  if (s.films_secrets) {
    try {
      const r = await DB.upd('soirees', 'id=eq.' + s.id + '&prets=eq.false', { prets: true });
      if (r && r.length) await notifier([s.cree_par], 'Tout le monde a proposé', 'Les films restent incognito. Dévoile-les le jour de la soirée.', lienSoiree(s.id));
    } catch (e) { S.autoVote.delete(s.id); console.warn(e); }
    return;
  }
  try {
    const patch = s.formule === 'tirage' ? { etat: 'reserve' } : { etat: 'vote', tour: 1, candidats: propsUniques(D.props).map(p => p.id) };
    const r = await DB.upd('soirees', 'id=eq.' + s.id + '&etat=eq.propositions', patch);
    if (r && r.length) {
      if (s.formule === 'tirage') await notifier(D.parts, 'La réserve est complète', 'Tous les films sont dans la réserve. Place au premier tirage !', lienSoiree(s.id));
      else await notifier(Logic.votants(s, D.parts), 'À toi de voter !', 'Les films de la soirée sont choisis : regarde les bandes-annonces et vote.', lienSoiree(s.id));
    }
    majSoiree(true);
  } catch (e) { S.autoVote.delete(s.id); console.warn(e); }
}
// Films secrets : l'organisateur dévoile les films (affiches, bandes-annonces), puis ouvre le vote
const secretCache = s => s.films_secrets && !s.devoile;
async function devoiler(D) {
  if (D.props.length < 2) { toast('Il faut au moins deux films'); return; }
  try {
    await DB.upd('soirees', 'id=eq.' + D.s.id, { devoile: true }); S.ecranSig = null;
    if (!PARAMS.get('tv')) { majSoiree(true); return; }
    await ecranSoiree(D.s.id);
    const l = propsUniques(D.props).map(p => S.films[p.tmdb_id]).filter(Boolean);
    for (let i = l.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [l[i], l[j]] = [l[j], l[i]]; }
    lancerBA(await autresBA(l, D.s.id), true);
  } catch (e) { erreur(e); }
}
async function ouvrirVote(D) {
  const s = D.s;
  if (D.props.length < 2) { toast('Il faut au moins deux films'); return; }
  try {
    const r = await DB.upd('soirees', 'id=eq.' + s.id + '&etat=eq.propositions', { etat: 'vote', tour: 1, candidats: propsUniques(D.props).map(p => p.id), devoile: true });
    if (r && r.length) await notifier(Logic.votants(s, D.parts), 'À toi de voter !', 'Les films sont dévoilés : vote sur ton téléphone.', lienSoiree(s.id));
    S.ecranSig = null; PARAMS.get('tv') ? ecranSoiree(s.id) : majSoiree(true);
  } catch (e) { erreur(e); }
}
function blocSecret(D) {
  const s = D.s; if (!s.films_secrets) return '';
  const manquent = D.parts.filter(pid => s.formule === 'trois_films' ? pid === s.proposeur_id && D.props.length < 3 : !D.props.some(p => p.profil_id === pid));
  const orga = s.cree_par === S.me.id;
  const att = manquent.length ? 'Il manque ' + manquent.map(id => profil(id).nom.replace(/_test$/, '')).join(', ') + '.' : 'Tout le monde a proposé.';
  if (!s.devoile) return '<div class="secret-b"><p><b>Soirée incognito.</b> ' + (orga ? att + ' Le jour de la soirée, dévoile les films sur le grand écran ou ici.' : 'Tu ne vois que ton film : les autres seront dévoilés le jour de la soirée.') + '</p>' +
    (orga ? '<button class="btn red block" data-act="devoiler"' + (D.props.length < 2 ? ' disabled' : '') + '>Dévoiler les films' + (manquent.length ? ' quand même' : '') + '</button>' : '') + '</div>';
  return '<div class="secret-b"><p><b>Les films sont dévoilés.</b> ' + (orga ? 'Regardez les bandes-annonces, puis ouvre le vote.' : 'Le vote va bientôt s\'ouvrir.') + '</p>' +
    (orga ? '<button class="btn red block" data-act="ouvrir-vote">Ouvrir le vote</button>' : '') + '</div>';
}
const acteurs = D => D.s.mode_vote === 'appareil' ? D.parts : (D.parts.includes(S.me.id) ? [S.me.id] : []);

function affCand(p, act, data) {
  const f = S.films[p.tmdb_id] || {};
  return '<button class="affc" data-act="' + act + '" data-id="' + (act === 'film' ? p.tmdb_id : p.id) + '"' + (data || '') + ' aria-label="' + esc(f.titre || '') + '">' + affiche(f.affiche, 'w342', f.titre || '…') +
    '<span class="qui">' + av(profil(p.profil_id)) + '</span></button>';
}
function monFilm(pid, rid) {
  const p = (S.D.props || []).find(x => x.id === rid), f = S.films[p && p.tmdb_id] || {};
  openModal('<div class="mini">' + poster(f.affiche, 'w92') + '<div><b>' + esc(f.titre) + '</b></div></div>' +
    actionsBoutons([['film', 'fiche', 'Voir la fiche', f.tmdb_id], ['changer-prop', 'cycle', 'Changer de film', pid, ' data-r="' + rid + '"']]));
}
function candCard(p, extra = '', act = 'film', data = '') {
  const f = S.films[p.tmdb_id] || {};
  return '<button class="cand" data-act="' + act + '" data-id="' + (act === 'film' ? p.tmdb_id : p.id) + '"' + data + '>' + poster(f.affiche, 'w154') +
    '<span><b>' + esc(f.titre || '…') + '</b><br><span class="small muted">' + [annee(f), duree(f.duree)].filter(Boolean).join(' · ') +
    '</span><span class="badges">' + av(profil(p.profil_id)) + '<span class="small">' + esc(profil(p.profil_id).nom) + '</span>' + badgeStatut(f) + '</span></span>' + extra + '</button>';
}
function texteInvitation(s, filmImpose) {
  const url = location.origin + location.pathname + '?s=' + s.id;
  const debut = '🎬 Soirée films' + (s.date_prevue ? ' ' + fmtQuand(s.date_prevue) : '') + (s.theme ? ' (thème : ' + s.theme + ')' : '');
  return filmImpose ? debut + ' : ce sera ' + filmImpose + ' ! ' + url : debut + ' ! Viens proposer ton film et voter : ' + url;
}
function lienInvitation(s) { return 'https://wa.me/?text=' + enc(texteInvitation(s)); }
// Juste après la création : proposer de prévenir sur WhatsApp (le groupe, ou chacun si son numéro est associé sur ce téléphone)
function apresCreation(s, ids, filmImpose) {
  if (s.mode_vote === 'appareil') { S.apresFermeture = () => openSoiree(s.id); return closeModal(); } // tout se passe sur ce téléphone : pas d'invitation à envoyer
  const txt = enc(texteInvitation(s, filmImpose)), C = waContacts();
  const perso = ids.filter(id => id !== S.me.id && C[id] && !profil(id).invite);
  S.apresFermeture = () => openSoiree(s.id);
  setSheet('<h2>Soirée créée</h2><div class="stack" style="margin-top:12px">' +
    '<a class="btn red block" target="_blank" rel="noopener" href="https://wa.me/?text=' + txt + '">Partager sur WhatsApp</a>' +
    perso.map(id => '<a class="btn ghost block" target="_blank" rel="noopener" href="https://wa.me/' + C[id] + '?text=' + txt + '">WhatsApp à ' + esc(profil(id).nom) + '</a>').join('') +
    '<button class="btn ghost block" data-act="voir-soiree">Voir la soirée</button></div>');
}
function renderSoiree(D) {
  const s = D.s;
  if (!s) { app.innerHTML = '<div class="empty">Soirée introuvable.</div>'; return; }
  const vue = s.formule === 'vue', tir = s.formule === 'tirage', dict = s.formule === 'dictature';
  const etapes = tir ? ['propositions', 'reserve'] : dict ? ['resultat'] : ['propositions', 'vote', 'resultat'];
  const idx = s.etat === 'terminee' ? 9 : etapes.indexOf(s.etat);
  const titre = vue ? 'Soirée vue' : { propositions: tir ? 'La réserve' : 'Propositions', vote: s.tour > 1 ? 'Revote — tour ' + s.tour : 'Vote', resultat: dict ? 'Le film imposé' : 'Résultat', en_cours: 'Bon film !', reserve: 'Tirage au sort', terminee: 'Soirée terminée', annulee: 'Soirée annulée' }[s.etat];
  const formule = vue ? 'Sans vote' : tir ? 'Cycle familial' : dict ? 'Dictature parentale' : s.formule === 'un_chacun' ? 'Un film chacun et on vote' : esc(s.titre || 'Le festival de ' + profil(s.proposeur_id).nom);
  const orga = s.cree_par ? profil(s.cree_par).nom.replace(/_test$/, '') : '';
  let html = '<div class="row titre-ret"><h1>' + titre + '</h1><span class="spacer"></span>' +
    '<span class="regle" title="' + formule + '" aria-label="' + formule + '">' + ico(vue ? 'groupe' : tir ? 'cycle' : dict ? 'couronne' : s.formule === 'trois_films' ? 'festival' : 'urne') + '</span>' +
    (s.formule === 'trois_films' && s.titre ? '<span class="regle-t">' + esc(s.titre) + '</span>' : '') + '</div>' +
    '<div class="small muted">' + esc([orga && (vue ? 'Signalée par ' : 'Organisée par ') + orga, vue ? (s.date_film ? fmtJourDate(s.date_film) : 'date inconnue') : s.date_prevue ? fmtQuand(s.date_prevue) : ''].filter(Boolean).join(' · ')) +
    (s.theme ? ' · thème : ' + esc(s.theme) : '') + '</div>' +
    (vue || dict ? '' : '<div class="step">' + etapes.map((e, i) => '<i class="' + (i <= idx ? 'on' : '') + '"></i>').join('') + '</div>');
  html += invitation(s, orga, vue, tir, dict);
  if (!vue && ['propositions', 'vote', 'reserve'].includes(s.etat)) {
    html += '<div style="display:flex;justify-content:flex-end;margin:-6px 0 10px"><button class="hd-ic partage" data-act="partager" title="Partager le lien de la soirée" aria-label="Partager le lien de la soirée">' + ico('partage') + '</button></div>';
    if (!D.parts.includes(S.me.id) && ['propositions', 'reserve'].includes(s.etat) && s.mode_vote !== 'appareil')
      html += '<button class="btn red block" data-act="rejoindre" style="margin-bottom:14px">Rejoindre la soirée</button>';
  }
  const PH = { propositions: phasePropositions, vote: phaseVote, resultat: phaseResultat, en_cours: phaseFilm, terminee: tir ? phaseReserve : phaseFilm, reserve: phaseReserve, annulee: () => '<p class="muted">Cette soirée a été annulée.</p>' };
  html += PH[s.etat](D);
  if (s.cree_par === S.me.id || S.me.parent) html += '<div class="act-ic" style="margin-top:32px">' + (['propositions', 'vote', 'reserve', 'resultat'].includes(s.etat) && s.formule !== 'vue' ? '<button data-act="modifier-soiree" title="Modifier la soirée" aria-label="Modifier la soirée">' + ico('crayon') + '</button>' : vue ? '<button data-act="modifier-vue" title="Modifier la soirée" aria-label="Modifier la soirée">' + ico('crayon') + '</button>' : s.etat === 'terminee' ? '<button data-act="modifier-vue" title="Modifier la soirée" aria-label="Modifier la soirée">' + ico('crayon') + '</button>' : '') + '<button data-act="supprimer-soiree" title="Supprimer la soirée" aria-label="Supprimer la soirée">' + ico('corbeille') + '</button></div>';
  app.innerHTML = html;
  if ($('#bul') && S.bulletin && S.bulletin.inline) drawBulletin();
}

function phasePropositions(D) {
  const s = D.s, A = acteurs(D);
  const cache = p => secretCache(s) && p.profil_id !== S.me.id
    ? '<div class="affc vide attente"><span class="aff"><span class="ph">✓</span></span><span class="t">' + esc(profil(p.profil_id).nom.replace(/_test$/, '')) + ' a proposé</span><span class="qui">' + av(profil(p.profil_id)) + '</span></div>' : null;
  const carte = p => cache(p) || (A.includes(p.profil_id) ? affCand(p, 'mon-film', ' data-p="' + p.profil_id + '" data-r="' + p.id + '"') : affCand(p, 'film'));
  let html = blocSecret(D);
  if (s.formule !== 'trois_films') {
    const vides = D.parts.filter(pid => !D.props.some(x => x.profil_id === pid));
    // ma case d'abord, puis celles que je peux remplir pour d'autres, puis le reste
    const rang = pid => pid === S.me.id ? 0 : A.includes(pid) ? 1 : 2;
    const cases = D.props.map(p => ({ pid: p.profil_id, h: carte(p) })).concat(vides.map(pid => ({ pid, h: A.includes(pid)
      ? '<button class="affc vide" data-act="proposer" data-p="' + pid + '"><span class="aff"><span class="ph">' + ico('ajout') + '</span></span><span class="t">' + esc(profil(pid).nom) + '</span><span class="qui">' + av(profil(pid)) + '</span></button>'
      : '<div class="affc vide attente"><span class="aff"><span class="ph">…</span></span><span class="t">' + esc(profil(pid).nom) + '</span><span class="qui">' + av(profil(pid)) + '</span></div>' })));
    html += '<div class="affs">' + cases.map((c, i) => ({ c, i })).sort((a, b) => rang(a.c.pid) - rang(b.c.pid) || a.i - b.i).map(x => x.c.h).join('') + '</div>';
  } else {
    const mine = D.props.filter(p => p.profil_id === s.proposeur_id);
    const peut = A.includes(s.proposeur_id);
    html += '<div class="affs">' + mine.map(carte).join('') + (peut && mine.length < 3 ? '<button class="affc vide" data-act="proposer" data-p="' + s.proposeur_id + '"><span class="aff"><span class="ph">' + ico('ajout') + '</span></span><span class="t">' + (mine.length + 1) + ' / 3</span></button>' : '') + '</div>';
  }
  return html;
}
// Un même film proposé par plusieurs personnes ne compte qu'une fois au vote (la première proposition le représente) ;
// « co » liste les autres proposeurs : dans ce cas seulement, on peut voter pour un film qu'on a proposé
const propsUniques = props => props.filter((p, i) => props.findIndex(q => q.tmdb_id === p.tmdb_id) === i);
const coProposeurs = (D, p) => D.props.filter(q => q.tmdb_id === p.tmdb_id && q.id !== p.id).map(q => q.profil_id);
const nomsProposeurs = (D, tmdb, premier) => [premier].concat(D.props.filter(q => q.tmdb_id === tmdb && q.profil_id !== premier).map(q => q.profil_id)).filter(Boolean)
  .map(id => profil(id).nom.replace(/_test$/, '')).join(' et ');
function candidatsDe(D) { return D.s.candidats.map(id => D.props.find(p => p.id === id)).filter(Boolean).map(p => ({ ...p, co: coProposeurs(D, p) })); }
// Bloc d'invitation pour ceux qui n'ont pas créé la soirée : qui invite, quand, et le principe en une phrase
function invitation(s, orga, vue, tir, dict) {
  if (vue || !orga || s.cree_par === S.me.id || !['propositions', 'vote', 'reserve', 'resultat'].includes(s.etat)) return '';
  if (s.etat === 'resultat' && !dict) return '';
  const prog = s.formule === 'trois_films' ? profil(s.proposeur_id).nom.replace(/_test$/, '') : '';
  const film = dict && S.films[s.gagnant_tmdb] ? S.films[s.gagnant_tmdb].titre : '';
  const principe = dict ? 'Dictature parentale : ce soir, on a choisi : ' + film + '. Présence obligatoire !'
    : tir ? 'Chacun choisit un film. À chaque soirée, on en tire un au sort. Choisis ton film !'
    : s.formule === 'trois_films' ? (s.proposeur_id === S.me.id ? 'Tu es le programmateur : choisis trois films, les autres voteront.' : prog + ' est le programmateur : il choisit trois films. Tu votes !')
    : 'Chacun propose un film et on vote ! Commence par choisir ton film.';
  const principe2 = principe + (s.films_secrets && !s.devoile ? ' Soirée incognito : on découvre les films au moment du vote.' : '');
  return '<div class="invit"><h2>' + esc(orga) + ' vous invite à une soirée films</h2>' +
    '<div class="invit-q">' + esc(s.date_prevue ? fmtQuand(s.date_prevue) : 'Date à fixer') + '</div>' +
    (s.etat === 'vote' ? '' : '<p>' + esc(principe2) + '</p>') + '</div>';
}
function phaseVote(D) {
  const s = D.s, cands = candidatsDe(D);
  const attendus = Logic.votantsAttendus(s, D.parts, cands);
  const ontVote = new Set(D.votes.filter(v => v.tour === s.tour).map(v => v.votant_id));
  const A = acteurs(D).filter(id => attendus.includes(id) && !ontVote.has(id));
  const regle = '<p class="regle-vote">' + (s.bareme === 2 ? '2 points à ton film préféré, 1 au suivant.' : '3 points à ton film préféré, 2 au suivant, 1 au troisième.') + ' Touche une affiche pour voir sa fiche, le rond pour donner les points.</p>';
  const direct = s.mode_vote === 'telephones' && A.length === 1 && A[0] === S.me.id;
  if (direct) {
    const b = S.bulletin, cle = s.id + '|' + s.tour;
    if (!(b && b.inline && b.cle === cle)) {
      const elig = Logic.eligibles(cands, S.me.id);
      S.bulletin = { pid: S.me.id, ordre: [], elig, bar: Logic.bareme(elig.length, s.bareme), inline: true, cle };
    }
  }
  let html = (s.tour > 1 ? '<p class="muted">Égalité au tour précédent : on revote entre les ex-aequo.</p>' : '') +
    (A.length ? regle : '') +
    (direct ? '<div id="bul" class="affs vote"></div><button class="btn red block" id="valider-vote" data-act="valider-vote" style="margin-top:16px;min-height:52px" disabled>Valider mon vote</button>' : '<div class="affs">' + cands.map(p => acteurs(D).includes(p.profil_id) ? affCand(p, 'mon-film', ' data-p="' + p.profil_id + '" data-r="' + p.id + '"') : affCand(p, 'film')).join('') + '</div>') +
    '<div class="sec"><h3>' + [...ontVote].filter(id => attendus.includes(id)).length + ' / ' + attendus.length + ' ont voté</h3><div class="who">' +
    attendus.map(id => '<span class="' + (ontVote.has(id) ? 'done' : '') + '">' + av(profil(id)) + esc(profil(id).nom) + '</span>').join('') + '</div></div>';
  if (A.length && !direct) html += '<div class="stack" style="margin-top:16px">' + A.map(id => '<button class="btn red block" style="min-height:52px" data-act="voter" data-p="' + id + '">' +
    (s.mode_vote === 'appareil' ? 'Bulletin de ' + esc(profil(id).nom) : 'Voter') + '</button>').join('') + '</div>';
  const tous = attendus.every(id => ontVote.has(id));
  if (!A.length && !tous && attendus.includes(S.me.id) && ontVote.has(S.me.id)) html += '<p class="muted" style="text-align:center;margin-top:16px">A voté ✓ En attente des autres…</p>';
  // un absent qui ne votera pas (il a proposé un film à distance) : l'organisateur peut révéler sans lui
  const manquent = attendus.filter(id => !ontVote.has(id));
  if (!tous && ontVote.size && (s.cree_par === S.me.id || s.mode_vote === 'appareil'))
    html += '<button class="btn ghost block" style="margin-top:12px" data-act="depouiller">Révéler sans attendre ' + esc(manquent.map(id => profil(id).nom.replace(/_test$/, '')).join(', ')) + '</button>';
  if (tous) {
    const peutReveler = s.revelation !== 'organisateur' || s.cree_par === S.me.id || s.mode_vote === 'appareil';
    html += peutReveler ? '<button class="btn gold block" style="margin-top:16px;min-height:52px" data-act="depouiller">' + (s.revelation === 'organisateur' ? 'Révéler le résultat à tous' : 'Découvrir le résultat') + '</button>'
      : '<p class="muted" style="text-align:center;margin-top:16px">Tout le monde a voté. ' + esc(profil(s.cree_par).nom) + ' va révéler le résultat…</p>';
  }
  return html;
}
function phaseResultat(D) {
  const s = D.s, r = s.resultat || {};
  const f = S.films[s.gagnant_tmdb] || {};
  let html = '<div class="winner">' + poster(f.affiche, 'w342') + '<div><div class="small" style="font-weight:600;letter-spacing:2px;text-transform:uppercase">Le film du soir</div>' +
    '<h2 style="margin-top:6px">' + esc(f.titre) + '</h2><div class="small">' + (r.impose ? 'imposé par ' : 'proposé par ') + esc(nomsProposeurs(D, s.gagnant_tmdb, s.gagnant_profil)) + '</div>' +
    (departageTxt(r) ? '<div class="small">' + departageTxt(r) + '</div>' : '') +
    (f.video ? '<button class="btn" style="margin-top:10px;background:var(--bg)" data-act="film" data-id="' + f.tmdb_id + '">Fiche et bande-annonce</button>' : '') + '</div></div>';
  const moi = D.parts.includes(S.me.id) || s.mode_vote === 'appareil';
  const passee = s.date_prevue && new Date(s.date_prevue) < new Date();
  if (moi && passee) html += '<div class="sec" style="text-align:center"><h3>La soirée a eu lieu ?</h3><div class="row" style="flex-wrap:nowrap"><button class="btn red block" data-act="on-la-vu">Oui, on l\'a vu</button>' +
    '<button class="btn ghost block" data-act="reporter">Reportée</button></div></div>';
  if (!r.impose) html += classementHtml(D);
  html += '<div class="sec"><h3>Où le regarder</h3>' + offresHtml(f, true) + '<p class="small"><a href="' + esc(lienOffres(f)) + '" target="_blank" rel="noopener">Toutes les offres</a></p></div>';
  if (moi && !passee) html += '<div class="act-ic"><button data-act="on-la-vu" title="On l\'a regardé" aria-label="On l\'a regardé">' + ico('vu') + '</button><button data-act="reporter" title="' + (s.date_prevue ? 'Reporter' : 'Fixer une date') + '" aria-label="' + (s.date_prevue ? 'Reporter' : 'Fixer une date') + '">' + ico('calendrier') + '</button></div>';
  return html;
}
function classementHtml(D) {
  const r = D.s.resultat || {};
  const tours = r.tours || [];
  // recalculé à partir des tours : chaque film avec ses points au dernier tour qu'il a joué (les anciens résultats en profitent aussi)
  const g = (r.final && r.final[0] && r.final[0].id) || null;
  const fin = tours.length && g ? Logic.classementFinal(g, tours) : (r.final || []);
  const plusieurs = tours.length > 1;
  return '<div class="sec podium"><h3>Classement</h3><div class="stack">' + fin.map(c => {
    const p = D.props.find(x => x.id === c.id);
    if (!p) return '';
    const autres = plusieurs ? tours.filter(t => c.id in t.totaux && t.tour !== c.tour).map(t => 'tour ' + t.tour + ' : ' + t.totaux[c.id] + ' pts').join(' · ') : '';
    // qui a voté pour ce film (au dernier tour qu'il a joué), visible une fois la soirée terminée
    const tourC = c.tour || (tours.length ? tours[tours.length - 1].tour : 1);
    const vs = (D.votes || []).filter(v => v.proposition_id === c.id && (v.tour || 1) === tourC && v.points > 0).sort((a, b) => b.points - a.points);
    const qui = vs.length ? '<div class="votants"><span class="muted">Votes :</span>' + vs.map(v => '<span>' + av(profil(v.votant_id)) + esc(profil(v.votant_id).nom) + ' <b>' + v.points + '</b></span>').join('') + '</div>' : '';
    return candCard(p, '<span style="text-align:center"><span class="pts ' + (c.rang <= 3 ? 'p' + (4 - c.rang) : '') + '">' + c.points + '</span><span class="small muted">' + rangTxt(c.rang) + '</span></span>') +
      qui + (autres ? '<div class="small muted" style="margin:-6px 0 0 86px">' + autres + '</div>' : '');
  }).join('') + '</div>' + (plusieurs ? '<p class="small muted">Dans le rond, les points au dernier tour joué par chaque film.</p>' : '') + '</div>';
}
function notesHtml(D, tmdb) {
  const A = acteurs(D).filter(id => !D.notes.some(n => n.profil_id === id && n.tmdb_id === tmdb));
  const ns = D.notes.filter(n => n.tmdb_id === tmdb);
  return '<div class="sec"><h3>Notes</h3><div class="stack">' + Object.keys(D.statuts).filter(pid => D.statuts[pid] !== 'refuse').map(pid => {
    const n = ns.find(x => x.profil_id === pid);
    const attente = D.statuts[pid] === 'en_attente';
    return '<div class="offre">' + av(profil(pid)) + '<span class="n">' + esc(profil(pid).nom) + (attente ? '<br><span class="small muted">présence à confirmer</span>' : '') + '</span>' +
      (n ? '<span style="color:var(--red);font-size:18px">' + '★'.repeat(n.etoiles) + '<span style="color:var(--line)">' + '★'.repeat(5 - n.etoiles) + '</span></span>'
        : (attente && pid === S.me.id ? '<button class="btn gold" data-act="confirmer" data-id="' + D.s.id + '">Confirmer</button>'
          : A.includes(pid) && !attente ? '<button class="btn gold" data-act="noter" data-p="' + pid + '" data-id="' + tmdb + '">Noter</button>' : '<span class="small muted">pas encore noté</span>')) + '</div>';
  }).join('') + '</div></div>';
}
function phaseFilm(D) {
  const s = D.s, f = S.films[s.gagnant_tmdb] || {};
  const ns = D.notes.filter(n => n.tmdb_id === s.gagnant_tmdb);
  const moy = ns.length ? (ns.reduce((a, n) => a + n.etoiles, 0) / ns.length).toFixed(1).replace('.', ',') : null;
  const vue = s.formule === 'vue';
  let html = '<div class="hero" style="margin-top:8px">' + poster(f.affiche, 'w342') + '<div><h2>' + esc(f.titre) + '</h2>' +
    (vue ? '<div class="small muted">vu avec ' + esc(noms(Object.keys(D.statuts).filter(id => D.statuts[id] !== 'refuse'))) + '</div>'
      : '<div class="small muted">proposé par ' + esc(nomsProposeurs(D, s.gagnant_tmdb, s.gagnant_profil)) + '</div>' +
        (s.lancee_le ? '<p class="small">Lancé à ' + fmtHeure(s.lancee_le) + (s.fin_prevue ? ', fin prévue vers ' + fmtHeure(s.fin_prevue) : '') + '</p>' : '')) +
    (moy ? '<div style="font-size:22px;color:var(--red);font-weight:800">★ ' + moy + '<span class="small muted"> / 5</span></div>' : '') + '</div></div>';
  html += notesHtml(D, s.gagnant_tmdb);
  if (s.etat === 'terminee' && !vue) html += classementHtml(D);
  if (s.etat === 'en_cours' && (D.parts.includes(S.me.id) || s.mode_vote === 'appareil'))
    html += '<button class="btn ghost block" style="margin-top:20px" data-act="clore">Clore la soirée</button>';
  return html;
}
function phaseReserve(D) {
  const s = D.s;
  const tires = D.tirages.map(t => t.proposition_id);
  const restantes = D.props.filter(p => !tires.includes(p.id));
  const encours = D.tirages.find(t => !t.fin_prevue || Date.now() < new Date(t.fin_prevue).getTime() + 3 * 3600e3);
  let html = '';
  const dernier = D.tirages[D.tirages.length - 1];
  if (dernier && !dernier.lancee_le) {
    const f = S.films[dernier.tmdb_id] || {};
    html += '<div class="winner">' + poster(f.affiche, 'w342') + '<div><div class="small" style="font-weight:600;letter-spacing:2px;text-transform:uppercase">Tiré au sort ce soir</div>' +
      '<h2 style="margin-top:6px">' + esc(f.titre) + '</h2><div class="small">proposé par ' + esc(profil(dernier.profil_id).nom) + '</div></div></div>' +
      '<div class="sec"><h3>Où le regarder</h3>' + offresHtml(f, true) + '</div>' +
      '<button class="btn red block" style="min-height:54px" data-act="lancer-tirage" data-id="' + dernier.id + '">On l\'a regardé</button>';
  } else if (s.etat === 'reserve' && restantes.length) {
    html += '<div class="winner" style="grid-template-columns:1fr;text-align:center"><div><h2>' + restantes.length + ' film' + (restantes.length > 1 ? 's' : '') + ' dans la réserve</h2>' +
      '<p class="small">Les films restants sont cachés jusqu\'au tirage.</p>' +
      (D.parts.includes(S.me.id) ? '<button class="btn" style="background:var(--ink);color:var(--bg);margin-top:8px" data-act="tirer">Tirer le film de cette soirée</button>' : '') + '</div></div>';
    const mien = restantes.find(p => p.profil_id === S.me.id);
    if (mien) html += '<div class="sec"><h3>Mon film dans la réserve</h3>' + candCard(mien, '<span class="btn ghost" data-act="proposer" data-p="' + S.me.id + '">Changer</span>') + '</div>';
  }
  if (encours && encours.lancee_le) html += notesHtml(D, encours.tmdb_id).replace('<h3>Notes</h3>', '<h3>Notes · ' + esc((S.films[encours.tmdb_id] || {}).titre) + '</h3>');
  if (D.tirages.some(t => t.lancee_le)) html += '<div class="sec"><h3>Déjà vus</h3><div class="stack">' + D.tirages.filter(t => t.lancee_le).map(t => {
    const f = S.films[t.tmdb_id] || {}; const ns = D.notes.filter(n => n.tmdb_id === t.tmdb_id);
    const m = ns.length ? (ns.reduce((a, n) => a + n.etoiles, 0) / ns.length).toFixed(1).replace('.', ',') : null;
    return '<button class="hist" data-act="film" data-id="' + t.tmdb_id + '">' + poster(f.affiche, 'w92') + '<span><b>' + esc(f.titre) + '</b><br><span class="small muted">' +
      esc(fmtJour(t.lancee_le)) + ' · proposé par ' + esc(profil(t.profil_id).nom) + (m ? ' · ★ ' + m : '') + '</span></span></button>';
  }).join('') + '</div></div>';
  if (s.etat === 'terminee') html += '<p class="muted" style="text-align:center;margin-top:16px">Tous les films de la réserve ont été vus.</p>';
  return html;
}

/* Proposer un film (avec suggestions et filtres) */
async function modalProposer(pid, remplace) {
  const D = S.D, p = profil(pid), s = D.s;
  S.prop = { pid, duree: 0, age: false, abo: false, rows: [], fam: [], recos: [], remplace: remplace || null };
  const inv = S.viaLien ? invitation(s, s.cree_par ? profil(s.cree_par).nom.replace(/_test$/, '') : '', false, s.formule === 'tirage', false) : '';
  S.viaLien = false;
  openModal(inv + '<h2>' + (s.etat === 'vote' ? 'Changer le film de ' : 'Le film de ') + esc(p.nom.replace(/_test$/, '')) + '</h2>' +
    (s.etat === 'vote' ? '<p class="small muted">Les votes repartiront à zéro.</p>' : '') +
    '<div class="qrow" style="margin-top:12px"><input type="search" id="pq" placeholder="Chercher un film" autocomplete="off"><button class="crit-b" data-act="crit-ouvrir" data-pf="p" title="Chercher par critères" aria-label="Chercher par critères">' + ico('criteres') + '</button></div>' +
    '<div id="crit-p" hidden></div><div id="pres"></div>' +
    '<div id="pzone"><div class="filters chips-f" style="margin-top:12px"><button data-act="pf-duree" data-k="105">≤ 1 h 45</button><button data-act="pf-duree" data-k="120">≤ 2 h</button>' +
    '<button data-act="pf-age">Tout public</button><button data-act="pf-abo">Sur nos abonnements</button></div><div id="prangs"><div class="loader">…</div></div></div>');
  $('#pq').addEventListener('input', e => { if (!$('#crit-p').hidden) critOuvrir('p'); clearTimeout(S.timers.pq); const v = e.target.value; $('#pzone').hidden = v.trim().length >= 2; S.timers.pq = setTimeout(() => rechercheProp(v, pid), 350); });
  try {
    const [rows, selFilms, fam] = await Promise.all([
      p.invite ? Promise.resolve([]) : DB.sel('liste', 'profil_id=eq.' + pid + '&or=(vu.eq.false,revoir.eq.true)&select=*,films(*)'),
      s.selection_id ? DB.sel('selection_films', 'selection_id=eq.' + s.selection_id + '&select=*,films(*)') : Promise.resolve([]),
      DB.sel('liste', 'or=(vu.eq.false,revoir.eq.true)&select=profil_id,tmdb_id,films(*)')
    ]);
    S.prop.fam = fam.filter(r => r.films && famille().some(x => x.id === r.profil_id));
    S.prop.fam.forEach(r => { S.films[r.tmdb_id] = S.films[r.tmdb_id] || r.films; });
    rows.concat(selFilms).forEach(r => { if (r.films) S.films[r.tmdb_id] = r.films; });
    S.prop.rows = rows; S.prop.sel = selFilms;
    drawPropositions();
    chargerMaudits().then(() => drawPropositions()).catch(() => {});
    // films qui devraient plaire à tous les présents, d'après leurs notes
    if ((D.parts || []).length > 1) recosNotes(D.parts, 10).then(l => { if (S.prop) { S.prop.pourTous = l; l.forEach(f => { if (!S.films[f.id]) S.films[f.id] = { tmdb_id: f.id, titre: f.titre, affiche: f.affiche, offres: f.offres }; }); drawPropositions(); } }).catch(() => {});
    if (!p.invite) { S.prop.recos = await calcRecos(pid).catch(() => []); drawPropositions(); }
  } catch (e) { erreur(e); }
}
function ligneProp(f, pid, extra = '') {
  return '<button class="hist" data-act="choisir-prop" data-id="' + f.tmdb_id + '" data-p="' + pid + '">' + poster(f.affiche, 'w92') +
    '<span><b>' + esc(f.titre) + '</b><span class="small muted"> · ' + esc(duree(f.duree)) + '</span><span class="badges">' + badgeStatut(f) + extra + badgeProp(f.tmdb_id) + '</span></span></button>';
}
function filtreProp(f) {
  if (!f) return false;
  if (S.prop.duree && f.duree && f.duree > S.prop.duree) return false;
  if (S.prop.age && ['12', '16', '18'].includes(f.certif)) return false;
  const code = statut(f).code;
  if (!['abo', 'gratuit', 'autre', 'payant'].includes(code)) return false;
  if (S.prop.abo && !['abo', 'gratuit'].includes(code)) return false;
  return true;
}
function tuileProp(f, pid, avs, maudit) {
  const pr = statut(f).provs[0];
  return '<button class="affc" data-act="choisir-prop" data-id="' + f.tmdb_id + '" data-p="' + pid + '" aria-label="' + esc(f.titre) + '">' +
    affiche(f.affiche, 'w342', f.titre, (pr ? '<span class="coin">' + logo(pr) + '</span>' : '') + (avs && avs.length ? '<span class="avs">' + avs.map(id => av(profil(id))).join('') + '</span>' : '') + (maudit ? '<span class="maudit-b">maudit ×' + maudit + '</span>' : '')) + '</button>';
}
function drawPropositions() {
  const P = S.prop, pid = P.pid, el = $('#prangs'); if (!el) return;
  const deja = new Set(((S.D && S.D.props) || []).filter(x => x.profil_id === pid).map(x => x.tmdb_id));
  const ok = f => f && !deja.has(f.tmdb_id) && filtreProp(f);
  const tri = (a, b) => statut(a).rang - statut(b).rang;
  const rang = (t, l) => l.length ? '<div class="sec"><h3>' + t + '</h3><div class="rangee">' + l.join('') + '</div></div>' : '';
  const sel = (P.sel || []).map(r => S.films[r.tmdb_id]).filter(ok).sort(tri).map(f => tuileProp(f, pid));
  const miens = P.rows.map(r => S.films[r.tmdb_id]).filter(ok).sort(tri).map(f => tuileProp(f, pid));
  const recos = (P.recos || []).map(c => S.films[c.id] || { tmdb_id: c.id, titre: c.base && c.base.title, affiche: c.base && c.base.poster_path, offres: c.offres, sortie: c.base && c.base.release_date })
    .filter(ok).map(f => tuileProp(f, pid));
  const autres = (S.D ? S.D.parts : []).filter(x => x !== pid), par = {};
  P.fam.filter(r => autres.includes(r.profil_id)).forEach(r => { (par[r.tmdb_id] = par[r.tmdb_id] || []).push(r.profil_id); });
  const leurs = Object.keys(par).map(Number).filter(id => !P.rows.some(r => r.tmdb_id === id)).map(id => S.films[id]).filter(ok)
    .sort((a, b) => par[b.tmdb_id].length - par[a.tmdb_id].length || tri(a, b)).map(f => tuileProp(f, pid, par[f.tmdb_id]));
  const maud = (S.maudits || []).filter(e => ok(S.films[e.tmdb])).map(e => tuileProp(S.films[e.tmdb], pid, null, e.n));
  const tous = ((S.prop && S.prop.pourTous) || []).filter(f => ok(S.films[f.id])).map(f => tuileProp(S.films[f.id], pid, null));
  el.innerHTML = rang('Sélection de la soirée', sel) + rang('Devrait plaire à tout le monde', tous) + rang('Films maudits : retente ta chance', maud) + rang(pid === S.me.id ? 'Mes envies' : 'Envies de ' + esc(profil(pid).nom.replace(/_test$/, '')), miens) +
    rang('Pour toi', recos) + rang('Envies des autres', leurs);
}
const norm = t => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
async function rechercheProp(q, pid) {
  const el = $('#pres'); if (!el) return;
  if (q.trim().length < 2) { el.innerHTML = ''; return; }
  const n = norm(q), par = {};
  (S.prop.fam || []).filter(r => norm(r.films.titre).includes(n)).forEach(r => { (par[r.tmdb_id] = par[r.tmdb_id] || []).push(r.profil_id); });
  const ids = Object.keys(par).map(Number).sort((a, b) => (par[b].includes(pid) - par[a].includes(pid)) || par[b].length - par[a].length);
  const html1 = ids.length ? '<div class="sec"><h3>Dans vos listes</h3><div class="stack">' + ids.slice(0, 8).map(id => ligneProp(S.films[id], pid, '<span class="badge b-gratuit">Liste de ' + esc(noms(par[id])) + '</span>')).join('') + '</div></div>' : '';
  el.innerHTML = html1 + '<div class="sec"><h3>Tous les films</h3><div class="loader">…</div></div>';
  try {
    const [r, rp, rc] = await Promise.all([TMDB('/search/movie', { query: q, include_adult: 'false' }), TMDB('/search/person', { query: q, include_adult: 'false' }).catch(() => ({})), TMDB('/search/company', { query: q }).catch(() => ({}))]);
    await titresLatins(r.results, '/search/movie', q);
    const sources = (rp.results || []).filter(x => ['Acting', 'Directing'].includes(x.known_for_department)).slice(0, 4).map(x => ['person', x.id, x.name, x.known_for_department === 'Directing' ? 'réalisation' : 'acteur·rice'])
      .concat((rc.results || []).filter(x => x.logo_path).slice(0, 3).map(x => ['company', x.id, x.name, 'studio']));
    const html2 = sources.length ? '<div class="sec"><h3>Artistes et studios</h3><div class="filters prop-src">' + sources.map(([k, id, nom, t]) => '<button data-act="prop-source" data-k="' + k + '" data-id="' + id + '" data-n="' + esc(nom) + '" data-p="' + esc(pid) + '">' + esc(nom) + ' <span class="small muted">· ' + t + '</span></button>').join('') + '</div></div>' : '';
    const deja = new Set(((S.D && S.D.props) || []).filter(p => p.profil_id === pid).map(p => p.tmdb_id));
    const cands = (r.results || []).filter(m => !par[m.id] && !deja.has(m.id)).slice(0, 10);
    await Promise.all(cands.map(async m => { try { const w = await TMDB('/movie/' + m.id + '/watch/providers'); m.st = statut({ offres: compactOffres(w.results && w.results.FR), sortie: m.release_date }); } catch (e) { m.st = { code: 'indispo' }; } }));
    if ($('#pq').value !== q) return;
    const ok = cands.slice().sort((a, b) => (['abo', 'gratuit', 'autre', 'payant'].includes(b.st.code) ? 1 : 0) - (['abo', 'gratuit', 'autre', 'payant'].includes(a.st.code) ? 1 : 0));
    el.innerHTML = html1 + html2 + '<div class="sec"><h3>Tous les films</h3>' + (ok.length ? '<div class="stack">' + ok.slice(0, 8).map(m => { const vod = ['abo', 'gratuit', 'autre', 'payant'].includes(m.st.code);
      return '<button class="hist' + (vod ? '' : ' grise') + '" data-act="' + (vod ? 'choisir-prop' : 'pas-vod') + '" data-id="' + m.id + '" data-p="' + esc(pid) + '">' +
      poster(m.poster_path, 'w92') + '<span><b>' + esc(m.title) + '</b><br><span class="small muted">' + esc(String(m.release_date || '').slice(0, 4)) + '</span><span class="badges"><span class="badge ' + BCLS[m.st.code] + '">' + esc(vod ? m.st.label : 'Pas dispo en VOD') + '</span></span></span></button>'; }).join('') + '</div>'
      : '<p class="muted">Rien qu\'on puisse regarder chez soi.</p>') + '</div>';
    S.propRes = { q, html: el.innerHTML };
  } catch (e) { erreur(e); }
}
const VOD_OK = ['abo', 'gratuit', 'autre', 'payant'];
function lignesVod(l, pid) {
  return l.map(m => { const vod = VOD_OK.includes(m.st.code);
    return '<button class="hist' + (vod ? '' : ' grise') + '" data-act="' + (vod ? 'choisir-prop' : 'pas-vod') + '" data-id="' + m.id + '" data-p="' + esc(pid) + '">' +
      poster(m.poster_path, 'w92') + '<span><b>' + esc(m.title) + '</b><br><span class="small muted">' + esc(String(m.release_date || '').slice(0, 4)) + '</span><span class="badges"><span class="badge ' + BCLS[m.st.code] + '">' + esc(vod ? m.st.label : 'Pas dispo en VOD') + '</span></span></span></button>'; }).join('');
}
// Proposer : les films d'un artiste ou d'un studio trouvé par la recherche, ceux qu'on peut regarder d'abord
async function propSource(k, id, nom, pid) {
  const el = $('#pres'); if (!el) return;
  el.innerHTML = '<button class="lien" data-act="prop-source-retour">‹ Retour aux résultats</button><div class="sec"><h3>' + esc(nom) + '</h3><div class="loader">…</div></div>';
  try {
    let l;
    if (k === 'person') {
      const p = await TMDB('/person/' + id, { append_to_response: 'movie_credits' }), mc = p.movie_credits || {};
      l = dedupe((mc.crew || []).filter(x => x.job === 'Director').concat(mc.cast || []));
    } else {
      const pages = await Promise.all([1, 2].map(pg => TMDB('/discover/movie', { sort_by: 'popularity.desc', 'vote_count.gte': 20, with_companies: id, page: pg }).catch(() => ({}))));
      l = dedupe(pages.flatMap(r => r.results || []));
    }
    const deja = new Set(((S.D && S.D.props) || []).filter(p => p.profil_id === pid).map(p => p.tmdb_id)), auj = new Date().toISOString().slice(0, 10);
    l = l.filter(m => !deja.has(m.id) && (m.release_date || '') <= auj).sort((a, b) => (b.vote_count || 0) - (a.vote_count || 0)).slice(0, 40);
    await Promise.all(l.map(async m => { try { m.st = statut({ offres: await offresFilm(m.id), sortie: m.release_date }); } catch (e) { m.st = { code: 'indispo' }; } }));
    if (!$('#pres') || S.propSrc !== k + id) return;
    const ok = l.filter(m => VOD_OK.includes(m.st.code)), non = l.filter(m => !VOD_OK.includes(m.st.code));
    el.innerHTML = '<button class="lien" data-act="prop-source-retour">‹ Retour aux résultats</button><div class="sec"><h3>' + esc(nom) + '</h3>' +
      (ok.length ? '<div class="stack">' + lignesVod(ok, pid) + '</div>' : '<p class="muted">Aucun de ses films n\'est disponible chez nous.</p>') +
      (non.length ? '<details style="margin-top:10px"><summary class="small muted">Pas dispo (' + non.length + ')</summary><div class="stack">' + lignesVod(non, pid) + '</div></details>' : '') + '</div>';
  } catch (e) { erreur(e); }
}
async function changerPendantVote(D, tmdbId, pid) {
  const s = D.s;
  const old = D.props.find(p => p.id === S.prop.remplace) || D.props.find(p => p.profil_id === pid && (s.candidats || []).includes(p.id));
  if (!old) { toast('Proposition introuvable'); return; }
  const f = await getFilm(tmdbId);
  await DB.upd('propositions', 'id=eq.' + old.id, { tmdb_id: tmdbId });
  await DB.del('votes', 'soiree_id=eq.' + s.id + '&tour=eq.' + s.tour);
  await notifier(D.parts, profil(pid).nom + ' a changé son film', 'Nouveau film : ' + f.titre + '. Les votes sont remis à zéro : il faut revoter.', lienSoiree(s.id));
  closeModal(); toast('Film changé, les votes repartent à zéro'); majSoiree(true);
}
async function choisirProp(tmdbId, pid, Dx) {
  const D = Dx || S.D, s = D.s;
  tmdbId = +tmdbId;
  if (s.formule === 'trois_films' && D.props.some(p => p.tmdb_id === tmdbId && p.profil_id === pid)) { toast('Tu as déjà choisi ce film'); return; }
  try {
    const fv = await getFilm(tmdbId, true);
    if (!regardable(fv)) { toast('Pas disponible en VOD'); return; }
    if (s.etat === 'vote') return await changerPendantVote(D, tmdbId, pid);
    if (s.formule !== 'trois_films') {
      const tires = D.tirages.map(t => t.proposition_id);
      const ancienne = D.props.find(p => p.profil_id === pid && !tires.includes(p.id));
      if (s.formule === 'tirage' && D.props.some(p => p.profil_id === pid && tires.includes(p.id))) { toast('Ton film a déjà été tiré'); return; }
      if (ancienne) await DB.del('propositions', 'id=eq.' + ancienne.id);
    } else if (S.prop && S.prop.remplace) await DB.del('propositions', 'id=eq.' + S.prop.remplace);
    else if (D.props.filter(p => p.profil_id === pid).length >= 3) { toast('Déjà trois films'); return; }
    await DB.ins('propositions', [{ soiree_id: s.id, profil_id: pid, tmdb_id: tmdbId }]);
    closeModal(); toast('Proposition enregistrée');
    if (Dx) openSoiree(s.id); else majSoiree(true);
  } catch (e) { erreur(e); }
}

/* Bulletin de vote */
function modalVote(pid, ordre) {
  const D = S.D, s = D.s;
  const elig = Logic.eligibles(candidatsDe(D), pid);
  const bar = Logic.bareme(elig.length, s.bareme);
  S.bulletin = { pid, ordre: ordre || [], elig, bar };
  openModal('<h2>' + (s.mode_vote === 'appareil' ? 'Au tour de ' + esc(profil(pid).nom) : 'À toi de voter') + '</h2><div id="bul" class="affs vote"></div>' +
    '<button class="btn red block" id="valider-vote" data-act="valider-vote" style="margin-top:16px;min-height:52px" disabled>Valider</button>');
  drawBulletin();
}
function drawBulletin() {
  const b = S.bulletin, el = $('#bul'); if (!el) return;
  el.innerHTML = b.elig.map(p => {
    const i = b.ordre.indexOf(p.id), pts = i >= 0 ? b.bar[i] : null;
    const f = S.films[p.tmdb_id] || {};
    return '<div class="affv"><button class="affc" data-act="fiche-vote" data-id="' + p.tmdb_id + '" aria-label="' + esc(f.titre) + '">' + affiche(f.affiche, 'w342', f.titre, f.video ? '<span class="lecture" data-act="ba-film" data-id="' + p.tmdb_id + '" role="button" aria-label="Bande-annonce">' + ico('lecture') + '</span>' : '') + '</button>' +
      '<button class="rond' + (pts ? ' p' + pts : '') + '" data-act="bul" data-id="' + p.id + '" aria-label="Points pour ' + esc(f.titre) + '">' + (pts || '') + '</button></div>';
  }).join('');
  $('#valider-vote').disabled = b.ordre.length !== b.bar.length;
}
async function validerVote() {
  const b = S.bulletin, s = S.D.s;
  try {
    await DB.ins('votes', b.ordre.map((id, i) => ({ soiree_id: s.id, tour: s.tour, votant_id: b.pid, proposition_id: id, points: b.bar[i] })));
    if (b.inline) S.bulletin = null; else closeModal();
    toast(s.mode_vote === 'appareil' ? 'Vote enregistré, passe l\'appareil' : 'Vote enregistré');
    majSoiree(true);
  } catch (e) { erreur(e); }
}
const departageTxt = r => r.critere === 'votants' ? 'départagé : plus de votants' : r.critere === 'premiers' ? 'départagé : plus de premiers choix' : r.critere === 'points1' ? 'départagé : plus de points au 1er tour' : r.tirage ? 'départagé par tirage au sort' : '';
async function depouiller(id, ecran) {
  const D = await chargerSoiree(id || S.soireeId), s = D.s;
  const maj = () => ecran ? (S.ecranSig = '', ecranMaj()) : majSoiree(true);
  if (s.etat !== 'vote') return maj();
  const cands = s.candidats;
  const res = Logic.depouiller(cands, D.votes.filter(v => v.tour === s.tour));
  const next = Logic.suite(s.tour, cands, res, Math.random, D.votes);
  const tours = ((s.resultat && s.resultat.tours) || []).concat([{ tour: s.tour, candidats: cands, totaux: Object.fromEntries(res.classement.map(c => [c.id, c.points])) }]);
  const filtre = 'id=eq.' + s.id + '&etat=eq.vote&tour=eq.' + s.tour;
  try {
    if (next.type === 'revote') {
      const r = await DB.upd('soirees', filtre, { tour: s.tour + 1, candidats: next.candidats, resultat: { tours } });
      toast('Égalité ! On revote entre les ex-aequo');
      if (r && r.length) await notifier(Logic.votants(s, D.parts), 'Égalité : on revote', 'Revote entre les films ex-aequo.', lienSoiree(s.id));
    } else {
      const final = Logic.classementFinal(next.id, tours).map(c => { const p = D.props.find(x => x.id === c.id); return { ...c, tmdb_id: p.tmdb_id, profil_id: p.profil_id }; });
      const g = D.props.find(x => x.id === next.id);
      const r = await DB.upd('soirees', filtre, { etat: 'resultat', resultat: { tours, final, tirage: next.tirage, critere: next.critere || null }, gagnant_tmdb: g.tmdb_id, gagnant_profil: g.profil_id });
      if (r && r.length && !PARAMS.get('tv') && s.mode_vote !== 'appareil') await notifier(D.parts, 'Le film du soir', (S.films[g.tmdb_id] || {}).titre + ', proposé par ' + profil(g.profil_id).nom + ' !', lienSoiree(s.id));
      await getFilm(g.tmdb_id, true).catch(() => {});
    }
    maj();
  } catch (e) { erreur(e); }
}
async function tirer() {
  const D = await chargerSoiree(S.soireeId);
  const tires = D.tirages.map(t => t.proposition_id);
  const restantes = D.props.filter(p => !tires.includes(p.id));
  if (!restantes.length) return;
  const p = restantes[Math.floor(Math.random() * restantes.length)];
  try {
    await DB.ins('tirages', [{ soiree_id: D.s.id, proposition_id: p.id, tmdb_id: p.tmdb_id, profil_id: p.profil_id }]);
    if (!PARAMS.get('tv') && D.s.mode_vote !== 'appareil') await notifier(D.parts, 'Film tiré au sort', 'Ce soir : ' + (S.films[p.tmdb_id] || {}).titre + ' (proposé par ' + profil(p.profil_id).nom + ').', lienSoiree(D.s.id));
    majSoiree(true);
  } catch (e) { erreur(e); }
}
async function lancerTirage(id) {
  const D = S.D, t = D.tirages.find(x => x.id === id), f = S.films[t.tmdb_id] || {};
  const fin = Date.now(), now = fin - (f.duree || 120) * 60e3;
  try {
    await DB.upd('tirages', 'id=eq.' + id, { lancee_le: new Date(now).toISOString(), fin_prevue: new Date(fin).toISOString() });
    await notifier(D.parts, 'Alors, ce film ?', S.me.nom + ' dit que vous avez regardé ' + f.titre + '. Note-le dans Soirée films.', lienSoiree(D.s.id));
    await vuPourTous(t.tmdb_id, D.parts, new Date(now).toISOString());
    if (D.tirages.length >= D.props.length) await DB.upd('soirees', 'id=eq.' + D.s.id, { etat: 'terminee' });
    await majSoiree(true);
    modalNote(D.s, S.me.id, t.tmdb_id);
  } catch (e) { erreur(e); }
}

/* Note */
function modalNote(s, pid, tmdb) {
  tmdb = +(tmdb || s.gagnant_tmdb);
  const f = S.films[tmdb] || {};
  S.note = { soiree: s, pid, etoiles: 0, tmdb };
  openModal('<div style="text-align:center"><h2>Alors, ce film ?</h2><p class="muted">' + esc(profil(pid).nom) + ', ta note pour <b>' + esc(f.titre || 'le film') + '</b></p>' +
    '<div class="stars" id="stars">' + [1, 2, 3, 4, 5].map(i => '<button data-act="etoile" data-k="' + i + '" aria-label="' + i + ' étoiles">★</button>').join('') + '</div>' +
    '<button class="btn red block" id="valider-note" data-act="valider-note" disabled>Valider</button>' +
    '<button class="btn ghost block" style="margin-top:8px" data-act="fermer">Annuler</button></div>');
}
async function validerNote() {
  const n = S.note;
  try {
    await DB.ups('notes', [{ soiree_id: n.soiree.id, profil_id: n.pid, tmdb_id: n.tmdb, etoiles: n.etoiles }], 'soiree_id,profil_id,tmdb_id');
    await DB.upd('liste', 'profil_id=eq.' + n.pid + '&tmdb_id=eq.' + n.tmdb, { vu: true, revoir: false, vu_le: n.soiree.lancee_le || new Date().toISOString() });
    closeModal(); toast('Merci pour ta note !');
    if (S.tab === 'soiree') majSoiree(true);
  } catch (e) { erreur(e); }
}

/* ---------- Statistiques ---------- */
/* ---------- Nos notes : comparer les goûts de la famille ---------- */
// valeur sur 5 : les étoiles si on en a, sinon Aimé = 4,5 et Pas aimé = 1,5
async function notesFamille(force) {
  if (S.notesFam && !force && Date.now() - S.notesFam.t < 120000) return S.notesFam;
  const ids = famille().map(p => p.id); const M = {};
  if (ids.length) {
    const dans = 'profil_id=in.(' + ids.join(',') + ')';
    const [n, l, ls] = await Promise.all([DB.sel('notes', dans + '&select=profil_id,tmdb_id,etoiles,soiree_id'), DB.sel('liste', dans + '&avis=not.is.null&select=profil_id,tmdb_id,avis'),
      DB.sel('liste_series', dans + '&or=(avis.not.is.null,etoiles.not.is.null)&select=profil_id,tmdb_id,avis,etoiles').catch(() => [])]);
    const put = (k, pid, o) => { const x = ((M[k] = M[k] || {})[pid] = M[k][pid] || {}); Object.assign(x, o); };
    l.forEach(r => put('f' + r.tmdb_id, r.profil_id, { a: r.avis }));
    n.forEach(r => { const x = (M['f' + r.tmdb_id] || {})[r.profil_id] || {}; put('f' + r.tmdb_id, r.profil_id, { e: x.e ? Math.max(x.e, r.etoiles) : r.etoiles }); });
    ls.forEach(r => put('tv' + r.tmdb_id, r.profil_id, { a: r.avis, e: r.etoiles || undefined }));
  }
  Object.values(M).forEach(o => Object.values(o).forEach(x => { x.v = x.e || (x.a === 'aime' ? 4.5 : x.a === 'pas_aime' ? 1.5 : null); }));
  return (S.notesFam = { t: Date.now(), M });
}
const noteTxt = x => !x ? '' : x.e ? '★'.repeat(x.e) + '<span class="n-vide">' + '★'.repeat(5 - x.e) + '</span>' : x.a === 'aime' ? '♥ aimé' : x.a === 'pas_aime' ? '✕ pas aimé' : '';
async function nosNotesHtml(k, tmdbNote) {
  const el = $('#nos-notes'); if (!el) return;
  const { M } = await notesFamille(); const o = M[k] || {};
  const l = Object.entries(o).filter(([pid, x]) => x.v && profil(pid).id).sort((a, b) => b[1].v - a[1].v);
  if (!l.length) return;
  if (tmdbNote == null) tmdbNote = await TMDB((k.startsWith('tv') ? '/tv/' : '/movie/') + k.replace(/^(tv|f)/, '')).then(d => d.vote_count > 20 ? d.vote_average : null).catch(() => null);
  if (!$('#nos-notes')) return;
  const vs = l.map(x => x[1].v), moy = vs.reduce((a, b) => a + b, 0) / vs.length, ecart = Math.max(...vs) - Math.min(...vs);
  const prenom = pid => esc(profil(pid).nom.replace(/_test$/, ''));
  const phrase = l.length >= 3 && ecart <= 1 ? 'Unanimité !' : l.length >= 2 && ecart >= 2.5 ? prenom(l[0][0]) + ' l\'a adoré, ' + prenom(l[l.length - 1][0]) + ' beaucoup moins.' : '';
  el.innerHTML = '<h3>Nos notes</h3>' + l.map(([pid, x]) => '<div class="offre">' + av(profil(pid)) + '<span class="n">' + prenom(pid) + '</span><span class="nn">' + noteTxt(x) + '</span></div>').join('') +
    '<p class="small muted" style="margin-top:6px">Moyenne de la famille : ' + moy.toFixed(1).replace('.', ',') + ' / 5' + (tmdbNote ? ' · grand public : ' + (tmdbNote / 2).toFixed(1).replace('.', ',') + ' / 5' : '') + (phrase ? ' · ' + phrase : '') + '</p>';
  el.hidden = false;
}
// Face à face : mes notes à gauche, l'affiche au milieu, les siennes à droite
async function modalFaceAFace(autre) {
  openModal('<div class="loader">…</div>');
  const { M } = await notesFamille(), moi = S.me.id;
  const autres = famille().filter(p => p.id !== moi);
  if (!autre) autre = (autres[0] || {}).id;
  const communs = Object.entries(M).filter(([k, o]) => o[moi] && o[moi].v && o[autre] && o[autre].v);
  await filmsEnCache(communs.filter(([k]) => k[0] === 'f').map(([k]) => +k.slice(1)));
  await Promise.all(communs.filter(([k]) => k.startsWith('tv') && !S.series[+k.slice(2)]).map(([k]) => getSerie(+k.slice(2)).catch(() => {})));
  const l = communs.map(([k, o]) => ({ k, tv: k.startsWith('tv'), id: +k.replace(/^(tv|f)/, ''), a: o[moi], b: o[autre], d: Math.abs(o[moi].v - o[autre].v) })).sort((x, y) => y.d - x.d);
  const accord = l.length ? Math.round(100 * l.filter(x => x.d <= 1).length / l.length) : 0;
  setSheet('<h2>Face à face</h2><div class="who" style="margin:8px 0">' + autres.map(p => '<button class="chip' + (p.id === autre ? ' on' : '') + '" data-act="face" data-id="' + p.id + '">' + av(p) + esc(p.nom.replace(/_test$/, '')) + '</button>').join('') + '</div>' +
    (l.length >= 3 ? '<p class="small muted">' + l.length + ' titres notés tous les deux · d\'accord sur ' + accord + ' % (écart d\'une étoile au plus). Les plus gros désaccords d\'abord.</p>' : '<p class="small muted">Pas encore assez de titres notés en commun' + (l.length ? ' (' + l.length + ')' : '') + '.</p>') +
    '<div class="faf-t"><span>' + av(profil(moi)) + ' Moi</span><span></span><span>' + av(profil(autre)) + ' ' + esc(profil(autre).nom.replace(/_test$/, '')) + '</span></div>' +
    '<div class="stack">' + l.map(x => { const f = (x.tv ? S.series : S.films)[x.id] || {};
      return '<div class="faf"><span class="faf-n">' + noteTxt(x.a) + '</span><button data-act="' + (x.tv ? 'serie' : 'film') + '" data-id="' + x.id + '" class="faf-m">' + poster(f.affiche, 'w154') + '<span class="small">' + esc(f.titre || '') + '</span></button><span class="faf-n">' + noteTxt(x.b) + '</span></div>'; }).join('') + '</div>');
}
async function renderStats() {
  app.innerHTML = '<div class="loader">Calcul des statistiques…</div>';
  try {
    // les soirées dont le résultat est connu comptent dès le vote dépouillé (pas seulement une fois « terminées »)
    const soirees = await DB.sel('soirees', 'etat=in.(resultat,en_cours,terminee)&order=cree_le.desc' + TF);
    const ids = soirees.map(s => s.id);
    const [props, votes, notes] = ids.length ? await Promise.all([
      DB.sel('propositions', 'soiree_id=in.(' + ids.join(',') + ')'), DB.sel('votes', 'soiree_id=in.(' + ids.join(',') + ')'), DB.sel('notes', 'soiree_id=in.(' + ids.join(',') + ')')]) : [[], [], []];
    if (S.tab !== 'stats') return;
    await filmsEnCache(notes.map(n => n.tmdb_id).concat(soirees.map(s => s.gagnant_tmdb).filter(Boolean), props.map(p => p.tmdb_id)));
    const votees = soirees.filter(s => ['un_chacun', 'trois_films'].includes(s.formule));
    const pers = {};
    const P = id => pers[id] || (pers[id] = { props: 0, wins: 0, notesDonnees: [], notesRecues: [] });
    votees.forEach(s => { if (s.gagnant_profil) P(s.gagnant_profil).wins++; });
    props.filter(p => votees.some(s => s.id === p.soiree_id)).forEach(p => P(p.profil_id).props++);
    notes.forEach(n => {
      P(n.profil_id).notesDonnees.push(n.etoiles);
      const s = soirees.find(x => x.id === n.soiree_id);
      const prop = s && s.formule === 'tirage' ? props.find(p => p.soiree_id === s.id && p.tmdb_id === n.tmdb_id) : null;
      const auteur = s && (s.formule === 'tirage' ? prop && prop.profil_id : s.gagnant_profil);
      if (auteur && auteur !== n.profil_id) P(auteur).notesRecues.push(n.etoiles);
    });
    const m = a => a.length ? (a.reduce((x, y) => x + y, 0) / a.length).toFixed(1).replace('.', ',') : '–';
    const lignes = Object.entries(pers).filter(([id]) => profil(id).id).sort((a, b) => b[1].wins - a[1].wins);
    // Qui vote pour qui (points donnés)
    const donne = {};
    votes.forEach(v => { const p = props.find(x => x.id === v.proposition_id); if (!p) return; const k = v.votant_id + '>' + p.profil_id; donne[k] = (donne[k] || 0) + v.points; });
    const affinites = Object.entries(donne).sort((a, b) => b[1] - a[1]).slice(0, 5);
    // Plus gros désaccords
    const parFilm = {};
    notes.forEach(n => { const k = n.soiree_id + ':' + n.tmdb_id; (parFilm[k] = parFilm[k] || []).push(n); });
    const desac = Object.values(parFilm).filter(ns => ns.length > 1).map(ns => {
      const hi = ns.reduce((a, b) => b.etoiles > a.etoiles ? b : a), lo = ns.reduce((a, b) => b.etoiles < a.etoiles ? b : a);
      return { tmdb: ns[0].tmdb_id, hi, lo, ecart: hi.etoiles - lo.etoiles };
    }).filter(d => d.ecart >= 2).sort((a, b) => b.ecart - a.ecart).slice(0, 5);
    // Plateformes regardées
    const plat = {};
    soirees.forEach(s => { const f = S.films[s.gagnant_tmdb]; const st = f && statut(f); if (st && st.provs[0]) plat[st.provs[0].n] = (plat[st.provs[0].n] || 0) + 1; });
    const maxPlat = Math.max(1, ...Object.values(plat));
    // Nos soirées : bilan d'ensemble et historique
    const avecRes = soirees.filter(s => s.gagnant_tmdb);
    const revotes = votees.filter(s => (s.resultat && s.resultat.tours || []).length > 1).length;
    const departages = votees.filter(s => s.resultat && (s.resultat.tirage || s.resultat.critere)).length;
    const nbProps = {}; props.filter(p => votees.some(s => s.id === p.soiree_id)).forEach(p => { nbProps[p.profil_id] = (nbProps[p.profil_id] || 0) + 1; });
    const perdus = {}; props.forEach(p => { const s = votees.find(x => x.id === p.soiree_id); if (s && s.gagnant_tmdb && s.gagnant_tmdb !== p.tmdb_id) perdus[p.tmdb_id] = (perdus[p.tmdb_id] || 0) + 1; });
    const perdants = Object.entries(perdus).filter(([, n]) => n > 1).sort((a, b) => b[1] - a[1]).slice(0, 5);
    const genres = {}; avecRes.forEach(s => String((S.films[s.gagnant_tmdb] || {}).genres || '').split(/,\s*/).filter(Boolean).forEach(g => { genres[g] = (genres[g] || 0) + 1; }));
    const topG = Object.entries(genres).sort((a, b) => b[1] - a[1]).slice(0, 3);
    const chiffre = (n, t) => '<div class="chiffre"><b>' + n + '</b><span>' + t + '</span></div>';
    const quand = s => fmtJour(s.date_prevue || s.cree_le);
    const nosSoirees = '<div class="sec"><h3>Nos soirées</h3><div class="chiffres">' + chiffre(avecRes.length, 'films choisis ensemble') + chiffre(votees.length, 'soirées avec vote') + chiffre(soirees.filter(s => /^Au cinéma/.test(s.titre || '')).length, 'séances au cinéma') + chiffre(revotes, 'revotes') + chiffre(departages, 'départages') + '</div>' +
      (Object.keys(nbProps).length ? '<p class="small" style="margin-top:10px">Propositions : ' + Object.entries(nbProps).sort((a, b) => b[1] - a[1]).map(([id, n]) => esc(profil(id).nom.replace(/_test$/, '')) + ' ' + n).join(' · ') + '</p>' : '') +
      (topG.length ? '<p class="small">Genres gagnants : ' + topG.map(([g, n]) => esc(g) + ' (' + n + ')').join(' · ') + '</p>' : '') +
      '<div id="st-maudits"></div>' +
      (perdants.length ? '<p class="small">Toujours placés, jamais gagnants : ' + perdants.map(([id, n]) => esc((S.films[id] || {}).titre || '?') + ' (' + n + ' fois)').join(' · ') + '</p>' : '') +
      '</div>';
    app.innerHTML = '<div class="row titre-ret"><h1>Statistiques</h1></div>' +
      '<p class="small muted">' + avecRes.length + (avecRes.length > 1 ? ' soirées' : ' soirée') + ' avec un film choisi, dont ' + votees.length + ' avec vote.</p>' + nosSoirees +
      '<div id="nos-gouts"><div class="loader">…</div></div><div id="st-classe"></div>' +
      '<div class="sec"><h3>Par personne</h3><div class="scroll"><table class="tab"><thead><tr><th>Qui</th><th>Victoires</th><th>Réussite</th><th>Note donnée</th><th>Ses films notés</th></tr></thead><tbody>' +
      lignes.map(([id, x]) => '<tr><td>' + av(profil(id)) + ' ' + esc(profil(id).nom) + '</td><td>' + x.wins + '</td><td>' + (x.props ? Math.round(100 * x.wins / x.props) + ' %' : '–') +
        '</td><td>' + m(x.notesDonnees) + '</td><td>' + m(x.notesRecues) + '</td></tr>').join('') + '</tbody></table></div>' +
      '<p class="small muted">Réussite : part de ses propositions qui ont gagné. « Ses films notés » : note moyenne donnée par les autres aux films qu\'il ou elle a proposés.</p></div>' +
      (affinites.length ? (() => {
        // tableau à double entrée : en ligne qui vote, en colonne qui a proposé, points donnés au total
        const ids = [...new Set(Object.keys(donne).flatMap(k => k.split('>')))].filter(id => profil(id).id).sort((a, b) => profil(a).nom.localeCompare(profil(b).nom));
        const mx = Math.max(1, ...Object.values(donne));
        return '<div class="sec"><h3>Qui vote pour qui</h3><div class="scroll"><table class="tab qvq"><thead><tr><th class="small">vote ↓ · pour →</th>' + ids.map(b => '<th title="' + esc(profil(b).nom) + '">' + av(profil(b)) + '</th>').join('') + '</tr></thead><tbody>' +
          ids.map(a => '<tr><th>' + av(profil(a)) + ' ' + esc(profil(a).nom.replace(/_test$/, '')) + '</th>' + ids.map(b => { const v = donne[a + '>' + b] || 0;
            return a === b ? '<td class="diag">–</td>' : '<td style="background:rgba(232,73,44,' + (v ? (0.12 + 0.6 * v / mx).toFixed(2) : 0) + ')">' + (v || '') + '</td>'; }).join('') + '</tr>').join('') +
          '</tbody></table></div><p class="small muted">Points donnés (tous tours) par chacun, en ligne, aux films proposés par chacun, en colonne.</p></div>'; })() : '') +
      (desac.length ? '<div class="sec"><h3>Plus gros désaccords</h3>' + desac.map(d => '<div class="offre"><span class="n">' + esc((S.films[d.tmdb] || {}).titre) + '<br><span class="small muted">' +
        esc(profil(d.hi.profil_id).nom) + ' ' + d.hi.etoiles + '★ · ' + esc(profil(d.lo.profil_id).nom) + ' ' + d.lo.etoiles + '★</span></span><b>' + d.ecart + ' ★ d\'écart</b></div>').join('') + '</div>' : '') +
      (Object.keys(plat).length ? '<div class="sec"><h3>Plateformes des films vus</h3>' + Object.entries(plat).sort((a, b) => b[1] - a[1]).map(([n, c]) =>
        '<div class="barre"><span>' + esc(n) + '</span><i style="width:' + Math.round(100 * c / maxPlat) + '%"></i><b>' + c + '</b></div>').join('') + '<p class="small muted">D\'après la disponibilité actuelle des films.</p></div>' : '') +
      (soirees.length ? '' : '<div class="empty">Pas encore de soirée terminée : les statistiques arriveront avec les premières soirées.</div>');
    nosGouts().catch(e => { const z = $('#nos-gouts'); if (z) z.innerHTML = ''; console.warn(e); });
    statsClassements().catch(e => console.warn(e));
    statsMaudits().catch(() => {});
  } catch (e) { app.innerHTML = '<div class="err">' + esc(e.message) + '</div>'; }
}
// Classements : combien de films de chaque liste chacun a vus
async function statsClassements() {
  await chargerListes();
  const tout = (S.listesF.listes || []).filter(l => l.films.length); if (!tout.length) return;
  const fam = famille(), ids = fam.map(p => p.id).join(',');
  const [vus, vusS] = await Promise.all([DB.sel('liste', 'vu=eq.true&profil_id=in.(' + ids + ')&select=profil_id,tmdb_id'),
    DB.sel('liste_series', 'statut=eq.vu&profil_id=in.(' + ids + ')&select=profil_id,tmdb_id').catch(() => [])]);
  const z = $('#st-classe'); if (!z) return;
  const tableau = (L, lignes, quoi) => {
    if (!L.length) return '';
    const par = {}; lignes.forEach(v => { (par[v.profil_id] = par[v.profil_id] || new Set()).add(v.tmdb_id); });
    const tous = new Set(lignes.map(v => v.tmdb_id));
    const cell = (set, l) => { const n = l.films.filter(([id]) => set && set.has(id)).length; return '<td' + (n ? '' : ' class="muted"') + '>' + n + '</td>'; };
    return '<div class="scroll"><table class="tab"><thead><tr><th>' + quoi + '</th>' + L.map(l => '<th>' + esc(l.court) + (l.id === 'scorsese85' ? ' 85' : l.id === 'scorsese39' ? ' 39' : l.id === 'tarantino21' ? ' XXIe' : '') + '<br><span class="small muted">' + l.films.length + '</span></th>').join('') + '</tr></thead><tbody>' +
      fam.map(p => '<tr><td>' + av(p) + ' ' + esc(p.nom.replace(/_test$/, '')) + '</td>' + L.map(l => cell(par[p.id], l)).join('') + '</tr>').join('') +
      '<tr><td><b>Ensemble</b></td>' + L.map(l => cell(tous, l)).join('') + '</tr></tbody></table></div>';
  };
  z.innerHTML = '<div class="sec"><h3>Classements</h3>' + tableau(tout.filter(l => !l.tv), vus, 'Films') + tableau(tout.filter(l => l.tv), vusS, 'Séries') +
    '<p class="small muted">Films et séries vus de chaque liste. Recherche › Classements pour piocher dedans.</p></div>';
}
async function nosGouts() {
  const { M } = await notesFamille(true), z = $('#nos-gouts'); if (!z) return;
  const fam = famille(), moi = S.me.id, nomP = pid => esc(profil(pid).nom.replace(/_test$/, ''));
  const E = Object.entries(M).map(([k, o]) => ({ k, o: Object.fromEntries(Object.entries(o).filter(([pid, x]) => x.v && fam.some(p => p.id === pid))) })).filter(x => Object.keys(x.o).length);
  const titreK = async l => { await filmsEnCache(l.filter(k => k[0] === 'f').map(k => +k.slice(1))); await Promise.all(l.filter(k => k.startsWith('tv') && !S.series[+k.slice(2)]).map(k => getSerie(+k.slice(2)).catch(() => {}))); };
  const tit = k => ((k.startsWith('tv') ? S.series : S.films)[+k.replace(/^(tv|f)/, '')] || {}).titre || '';
  const paire = (a, b) => { const c = E.filter(x => x.o[a] && x.o[b]); return { n: c.length, acc: c.length ? Math.round(100 * c.filter(x => Math.abs(x.o[a].v - x.o[b].v) <= 1).length / c.length) : 0 }; };
  const autres = fam.filter(p => p.id !== moi).map(p => ({ p, ...paire(moi, p.id) }));
  const jumeau = autres.filter(x => x.n >= 3).sort((a, b) => b.acc - a.acc || b.n - a.n)[0];
  const divisent = E.filter(x => Object.keys(x.o).length >= 2).map(x => { const v = Object.entries(x.o).sort((a, b) => b[1].v - a[1].v); return { k: x.k, hi: v[0], lo: v[v.length - 1], d: v[0][1].v - v[v.length - 1][1].v }; }).filter(x => x.d >= 2).sort((a, b) => b.d - a.d).slice(0, 5);
  const coeurs = E.filter(x => Object.keys(x.o).length >= 3 && Object.values(x.o).every(v => v.v >= 4)).map(x => x.k).slice(0, 8);
  const moyP = fam.map(p => { const v = E.filter(x => x.o[p.id]).map(x => x.o[p.id].v); return { p, n: v.length, m: v.length ? v.reduce((a, b) => a + b, 0) / v.length : 0 }; }).filter(x => x.n >= 3).sort((a, b) => a.m - b.m);
  const seul = E.filter(x => x.o[moi] && Object.keys(x.o).length >= 2).map(x => { const ot = Object.entries(x.o).filter(([pid]) => pid !== moi).map(e => e[1].v); return { k: x.k, d: x.o[moi].v - ot.reduce((a, b) => a + b, 0) / ot.length }; });
  const jAime = seul.filter(x => x.d >= 2).sort((a, b) => b.d - a.d).slice(0, 4), euxAiment = seul.filter(x => x.d <= -2).sort((a, b) => a.d - b.d).slice(0, 4);
  await titreK(divisent.map(x => x.k).concat(coeurs, jAime.map(x => x.k), euxAiment.map(x => x.k)));
  const ok = autres.some(x => x.n >= 3), v1 = x => x.toFixed(1).replace('.', ',');
  z.innerHTML = '<div class="sec"><div class="row"><h3 class="spacer">Nos goûts</h3><button class="btn ghost" data-act="face-ouvrir">Face à face</button></div>' +
    (jumeau ? '<p>Ton jumeau ciné : ' + av(jumeau.p) + ' <b>' + nomP(jumeau.p.id) + '</b>, d\'accord sur ' + jumeau.acc + ' % de ' + jumeau.n + ' titres.</p>' : '<p class="small muted">Pas encore assez de titres notés en commun pour trouver ton jumeau ciné (3 au moins).</p>') +
    (ok ? '<div class="stack">' + autres.filter(x => x.n >= 3).sort((a, b) => b.acc - a.acc).map(x => '<div class="barre"><span>' + nomP(x.p.id) + '</span><i style="width:' + x.acc + '%"></i><b>' + x.acc + ' %</b></div>').join('') + '</div><p class="small muted">Part des titres notés en commun où vous êtes à une étoile près.</p>' : '') +
    (moyP.length >= 2 ? '<p style="margin-top:10px">Le plus sévère : ' + av(moyP[0].p) + ' ' + nomP(moyP[0].p.id) + ' (' + v1(moyP[0].m) + ' / 5 en moyenne) · le plus généreux : ' + av(moyP[moyP.length - 1].p) + ' ' + nomP(moyP[moyP.length - 1].p.id) + ' (' + v1(moyP[moyP.length - 1].m) + ')</p>' : '') + '</div>' +
    (coeurs.length ? '<div class="sec"><h3>Nos coups de cœur communs</h3><p class="small">' + coeurs.map(k => esc(tit(k))).join(' · ') + '</p></div>' : '') +
    (divisent.length ? '<div class="sec"><h3>Les titres qui divisent</h3>' + divisent.map(d => '<div class="offre"><span class="n">' + esc(tit(d.k)) + '<br><span class="small muted">' + nomP(d.hi[0]) + ' ' + noteTxt(d.hi[1]) + ' · ' + nomP(d.lo[0]) + ' ' + noteTxt(d.lo[1]) + '</span></span></div>').join('') + '</div>' : '') +
    (jAime.length || euxAiment.length ? '<div class="sec"><h3>Toi contre le reste de la famille</h3>' +
      (jAime.length ? '<p class="small"><b>Tu as aimé, pas eux :</b> ' + jAime.map(x => esc(tit(x.k))).join(' · ') + '</p>' : '') +
      (euxAiment.length ? '<p class="small"><b>Ils ont aimé, pas toi :</b> ' + euxAiment.map(x => esc(tit(x.k))).join(' · ') + '</p>' : '') + '</div>' : '');
}


/* ---------- Mode télé ---------- */
/* ---------- Vue par abonnement (téléphone et Grand écran) ---------- */
const nomProv = id => ((S.providers || []).find(p => p.provider_id === id) || {}).provider_name || '';
const logoProv = id => ((S.providers || []).find(p => p.provider_id === id) || {}).logo_path;
// « Netflix Standard with Ads », « Prime Video with Ads »… = la même plateforme que sans pub
const canonPlat = n => String(n || '').replace(/\s+(standard |basic )?with ads$/i, '').trim();
function groupesAbos() {
  const g = {};
  S.abos.forEach(id => { const n = canonPlat(nomProv(id)) || String(id); (g[n] = g[n] || { nom: n, ids: [] }).ids.push(id); });
  return Object.values(g).map(x => ({ ...x, logo: logoProv(x.ids.find(id => canonPlat(nomProv(id)) === nomProv(id)) || x.ids[0]) }));
}
const selPlat = (ids, gratuit, loc) => ({ ids: ids.map(Number), gratuit: !!gratuit, loc: !!loc, cle: ids.join(',') + (gratuit ? '+g' : '') + (loc ? '+l' : '') });
function plateformesHtml(tv) {
  const G = groupesAbos(), E = S.ecranSel || { ids: [] }, on = x => tv && x ? ' on' : '';
  const tuileP = (act, id, logo, nom, sel, extra) => '<button class="' + (tv ? 'tv-tile ' : '') + 'plat-b' + on(sel) + '" data-act="' + act + '"' + (id ? ' data-id="' + id + '"' : '') + ' title="' + esc(nom) + '">' +
    (logo ? '<img src="' + IMG + 'w154' + esc(logo) + '" alt="">' : '<span class="plat-ico">' + (extra || '') + '</span>') + '<span>' + esc(nom) + '</span></button>';
  const tout = G.length && G.every(x => x.ids.every(id => E.ids.includes(id)));
  return '<div class="plats">' + (tv ? tuileP('plat-tout', '', null, 'Toutes nos plateformes', tout, '★') : '') +
    G.map(x => tuileP('plat', x.ids.join(','), x.logo, x.nom, x.ids.every(id => E.ids.includes(id)))).join('') +
    (tv ? tuileP('plat-gratuit', '', null, 'Gratuit', E.gratuit, '0 €') + tuileP('plat-loc', '', null, 'Location', E.loc, '€') : '') + '</div>';
}
function quiHtml(tv) {
  const qui = S.qui || new Set(famille().filter(p => !p.test || TEST).map(p => p.id));
  S.qui = qui;
  return '<div class="qui"><span class="small">Qui regarde ce soir ?</span>' + famille().map(p => '<button class="' + (tv ? 'tv-tile ' : '') + (qui.has(p.id) ? 'on' : '') + '" data-act="qui" data-id="' + p.id + '">' + av(p) + '<span>' + esc(p.nom) + '</span></button>').join('') + '</div>';
}
let GENRES = null;
async function genresFilm() {
  if (GENRES) return GENRES;
  const r = await TMDB('/genre/movie/list');
  GENRES = Object.fromEntries((r.genres || []).map(g => [g.name, g.id]));
  GENRES._nom = Object.fromEntries((r.genres || []).map(g => [g.id, g.name]));
  return GENRES;
}
async function donneesPlateforme(sel) {
  const surSel = o => ((o || {}).flatrate || []).concat((o || {}).free || [], (o || {}).ads || []).some(p => sel.ids.includes(p.id)) ||
    (sel.gratuit && (((o || {}).free || []).length + ((o || {}).ads || []).length > 0)) || (sel.loc && ((o || {}).rent || []).length > 0);
  const qui = [...(S.qui || [])];
  const ids = famille().map(p => p.id);
  const [rows, notes, G] = await Promise.all([
    DB.sel('liste', 'profil_id=in.(' + ids.join(',') + ')&select=profil_id,tmdb_id,vu,avis,films(*)'),
    DB.sel('notes', 'etoiles=gte.4&profil_id=in.(' + ids.join(',') + ')&select=profil_id,tmdb_id'),
    genresFilm().catch(() => ({ _nom: {} }))
  ]);
  rows.forEach(r => { if (r.films) S.films[r.tmdb_id] = r.films; });
  // 1. dans vos listes, dispo sur cette plateforme
  const par = {};
  rows.filter(r => (!r.vu || r.revoir) && r.films && surSel(r.films.offres)).forEach(r => { (par[r.tmdb_id] = par[r.tmdb_id] || []).push(r.profil_id); });
  const liste = Object.keys(par).map(Number).sort((a, b) => par[b].filter(x => qui.includes(x)).length - par[a].filter(x => qui.includes(x)).length)
    .map(id => ({ id, title: S.films[id].titre, poster_path: S.films[id].affiche, badge: noms(par[id]) }));
  // 2. goûts : genres des films aimés ou bien notés, par personne présente
  const aimes = {};
  rows.filter(r => r.avis === 'aime').concat(notes).forEach(r => { if (qui.includes(r.profil_id)) (aimes[r.profil_id] = aimes[r.profil_id] || new Set()).add(r.tmdb_id); });
  await filmsEnCache([...new Set(Object.values(aimes).flatMap(s => [...s]))]);
  const gouts = {};
  Object.entries(aimes).forEach(([p, set]) => {
    const c = {};
    set.forEach(id => String((S.films[id] || {}).genres || '').split(', ').filter(Boolean).forEach(g => { c[g] = (c[g] || 0) + 1; }));
    gouts[p] = Object.entries(c).sort((a, b) => b[1] - a[1]).slice(0, 3).map(x => G[x[0]]).filter(Boolean);
  });
  const vus = new Set(rows.filter(r => r.vu && qui.includes(r.profil_id)).map(r => r.tmdb_id));
  const tousGenres = [...new Set(Object.values(gouts).flat())];
  // une requête pour nos plateformes cochées, une pour le gratuit / la location partout ; résultats fusionnés
  const bases = [];
  if (sel.ids.length) bases.push({ watch_region: 'FR', with_watch_providers: sel.ids.join('|'), with_watch_monetization_types: 'flatrate|free|ads' });
  const mt = [sel.gratuit ? 'free|ads' : '', sel.loc ? 'rent' : ''].filter(Boolean).join('|');
  if (mt) bases.push({ watch_region: 'FR', with_watch_monetization_types: mt });
  const fusion = (l, cle) => ({ results: dedupe(l.flatMap(r => r.results || [])).sort((a, b) => (b[cle] || 0) - (a[cle] || 0)) });
  const [pop, pourV] = await Promise.all([
    // un vivier plus large (5 pages), reclassé comme dans Chercher : note pondérée, primés, rotation du jour
    Promise.all(bases.flatMap(b => [1, 2, 3, 4, 5].map(pg => TMDB('/discover/movie', Object.assign({ sort_by: 'popularity.desc', 'vote_count.gte': 30, page: pg }, b)).catch(() => ({}))))).then(l => fusion(l, 'popularity')),
    tousGenres.length ? Promise.all(bases.map(b => TMDB('/discover/movie', Object.assign({ sort_by: 'vote_average.desc', 'vote_count.gte': 300, with_genres: tousGenres.join('|') }, b)).catch(() => ({})))).then(l => fusion(l, 'vote_average')) : Promise.resolve({})
  ]);
  const pourVous = (pourV.results || []).filter(m => !vus.has(m.id) && !par[m.id]).map(m => {
    const pour = Object.keys(gouts).filter(p => gouts[p].some(g => (m.genre_ids || []).includes(g)));
    const gs = [...new Set(pour.flatMap(p => gouts[p]).filter(g => (m.genre_ids || []).includes(g)))].map(g => G._nom[g]).slice(0, 2);
    return Object.assign({}, m, { pour, badge: pour.length ? 'Pour ' + noms(pour) + (gs.length ? ' · ' + gs.join(', ').toLowerCase() : '') : '' });
  }).filter(m => m.pour.length).sort((a, b) => b.pour.length - a.pour.length).slice(0, 18);
  filmsPrimes(['prime']).catch(() => {});
  const recents = ordreTournant((pop.results || []).filter(m => !vus.has(m.id) && !par[m.id] && m.release_date && Date.parse(m.release_date) > Date.now() - 548 * 864e5)).slice(0, 18).map(m => ({ ...m, badge: String(m.release_date).slice(0, 4) }));
  const populaire = ordreTournant((pop.results || []).filter(m => !vus.has(m.id) && !par[m.id])).slice(0, 18).map(m => Object.assign({}, m, { badge: String(m.release_date || '').slice(0, 4) }));
  return { liste, pourVous: pourVous.length ? pourVous : populaire.filter(m => !recents.some(r => r.id === m.id)), populaire, recents, sansGouts: !tousGenres.length };
}
// Grand écran : affiche avec badges d'information (non cliquables) : qui en a envie, qui l'a déjà vu
function tuileEcran(m) {
  const tv = m.media_type === 'tv', F = (S.ecranFam || {})[(tv ? 'tv' : '') + m.id] || {}, qui = S.qui || new Set();
  const env = (F.envie || []).filter(id => qui.has(id)), vus = (F.vu || []).filter(id => qui.has(id));
  const avs = env.map(id => av(profil(id))).concat(vus.map(id => '<span class="av-vu">' + av(profil(id)) + '</span>')).join('');
  return '<button class="tv-tile poster" data-act="' + (tv ? 'serie' : 'film') + '" data-id="' + m.id + '">' + affiche(m.poster_path, 'w342', '', avs ? '<span class="avs">' + avs + '</span>' : '') +
    '<div class="t">' + esc(m.title || m.name) + '</div><div class="m">' + esc(m.badge || '') + '</div></button>';
}
async function chargerFam(force) {
  if (!S.qui) S.qui = new Set(famille().map(p => p.id));
  if (S.ecranFam && !force && Date.now() - S.ecranFamT < 120000) return S.ecranFam;
  const ids = famille().map(p => p.id); if (!ids.length) return (S.ecranFam = {});
  const [l, ls] = await Promise.all([DB.sel('liste', 'profil_id=in.(' + ids.join(',') + ')&select=profil_id,tmdb_id,vu,revoir'),
    DB.sel('liste_series', 'profil_id=in.(' + ids.join(',') + ')&select=profil_id,tmdb_id,statut').catch(() => [])]);
  const F = {}, add = (k, t, id) => { (F[k] = F[k] || { envie: [], vu: [] })[t].push(id); };
  l.forEach(r => { if (!r.vu || r.revoir) add(r.tmdb_id, 'envie', r.profil_id); if (r.vu) add(r.tmdb_id, 'vu', r.profil_id); });
  ls.forEach(r => add('tv' + r.tmdb_id, r.statut === 'envie' ? 'envie' : 'vu', r.profil_id));
  S.ecranFamT = Date.now(); return (S.ecranFam = F);
}
function rangee(titre, items, tv, vide) {
  if (!items.length) return '';   // rien à proposer : on n'affiche rien plutôt qu'un conseil
  return '<div class="sec"><h3>' + titre + '</h3>' + (items.length ? '<div class="rangee">' + items.map(m => tv
    ? tuileEcran(m)
    : tuile(m)).join('') + '</div>' : '<p class="muted">' + vide + '</p>') + '</div>';
}
function teteSel(sel) {
  const G = groupesAbos().filter(x => x.ids.some(id => sel.ids.includes(id)));
  const noms = G.map(x => x.nom).concat(sel.gratuit ? ['gratuit'] : [], sel.loc ? ['location'] : []);
  const logo = G.length === 1 && !sel.gratuit && !sel.loc ? G[0].logo : null;
  const titre = G.length && G.length === groupesAbos().length ? ['Toutes nos plateformes'].concat(sel.gratuit ? ['gratuit'] : [], sel.loc ? ['location'] : []).join(' + ') : noms.join(' + ');
  return '<div class="plat-tete">' + (logo ? '<img src="' + IMG + 'w154' + esc(logo) + '" alt="">' : '') + '<h2>' + esc(titre || 'Choisis une plateforme') + '</h2></div>';
}
async function vuePlateforme(sel, el, tv, sansFocus) {
  if (typeof sel !== 'object') sel = selPlat(String(sel).split(',').map(Number));
  S.plat = sel; const pid = sel.cle;
  if (!sel.ids.length && !sel.gratuit && !sel.loc) { el.innerHTML = ''; return; }
  el.innerHTML = teteSel(sel) + quiHtml(tv) + '<div class="loader">…</div>';
  try {
    const d = await donneesPlateforme(sel);
    if (!S.plat || S.plat.cle !== pid) return;
    S.crit = S.crit || {};
    if (!tv) S.crit.pl = { genres: [], duree: [], age: [], dispo: [], epoque: [], note: [], recomp: [] };
    el.innerHTML = teteSel(sel) + quiHtml(tv) +
      (tv ? '' : '<div id="crit-pl">' + critPanel('pl') + '</div>') + '<div id="plat-rangs">' +
      rangee('Dans vos listes', d.liste, tv, 'Aucun film de vos listes sur cette plateforme en ce moment.') +
      rangee('Pour vous', d.pourVous, tv, d.sansGouts ? 'Marquez des films « Aimé » ou notez-les : les suggestions apparaîtront ici.' : 'Rien qui corresponde aux goûts des présents.') +
      rangee('À voir en ce moment', d.populaire, tv, 'Rien trouvé.') + '</div>';
    if (tv && !sansFocus) { const t = el.querySelector('.tv-tile'); if (t) t.focus(); }
  } catch (e) { el.innerHTML += '<div class="err">' + esc(e.message) + '</div>'; }
}
async function pagePlateforme(pid) {
  S.tab = 'plateforme'; window.scrollTo(0, 0); drawBanner();
  app.innerHTML = '<div id="platv"></div>';
  await loadProviders().catch(() => {});
  vuePlateforme(selPlat(String(pid).split(',').map(Number)), $('#platv'), false);
}

/* ---------- Classements et listes de cinéastes (listes.json, construit par le robot) ---------- */
const GROUPES_L = { ss: ['ss'], tspdt: ['tspdt'], tspdt21: ['tspdt21'], tspdtpoll: ['tspdtpoll'], scorsese: ['scorsese39', 'scorsese85'], tarantino: ['tarantino', 'tarantino21'], bbc: ['bbc21'], rs: ['rs100'], wga: ['wga101'], deadline: ['deadline27'] };
async function chargerListes() {
  if (S.listesF) return S.listesF;
  try {
    const r = await fetch((TEST ? '../' : '') + 'listes.json?j=' + isoJour(new Date()));
    S.listesF = r.ok ? await r.json() : { listes: [] };
  } catch (e) { S.listesF = { listes: [] }; }
  S.parListe = {};
  (S.listesF.listes || []).forEach(l => l.films.forEach(([id, r]) => { const k = (l.tv ? 'tv' : '') + id; (S.parListe[k] = S.parListe[k] || []).push({ l, r }); }));
  return S.listesF;
}
const listeId = id => (S.listesF.listes || []).find(l => l.id === id);
// ids des films des groupes cochés, avec le meilleur rang quand la liste est classée
function filmsDesListes(groupes) {
  const ids = new Set(), rang = {};
  groupes.forEach(g => (GROUPES_L[g] || []).forEach(lid => { const l = listeId(lid); if (!l) return; l.films.forEach(([id, r]) => { ids.add(id); if (l.classe && r && (!rang[id] || r < rang[id])) rang[id] = r; }); }));
  return { ids, rang };
}
function classementsHtml(id, tv) {
  const e = (S.parListe || {})[(tv ? 'tv' : '') + id]; if (!e || !e.length) return '';
  const vus = new Set(), parts = [];
  e.slice().sort((a, b) => (a.l.type === 'classement' ? 0 : 1) - (b.l.type === 'classement' ? 0 : 1)).forEach(({ l, r }) => {
    const t = l.classe && r ? l.court + ' n°' + r : 'liste de ' + l.court;
    if (!vus.has(t) && !vus.has('liste de ' + l.court)) { vus.add(t); parts.push(t); }
  });
  return '<div class="recomp sans"><span>' + parts.map(esc).join(' · ') + '</span></div>';
}
// Année par année : les films d'une année les mieux classés par TSPDT (XXIe siècle à partir de 2000)
async function detailsFilms(ids) {
  const c = S.mini || (S.mini = lsGet('sf_mini', {})), manque = ids.filter(id => !c[id]);
  for (let i = 0; i < manque.length; i += 20) await Promise.all(manque.slice(i, i + 20).map(id => TMDB('/movie/' + id).then(m => { c[id] = { id: m.id, title: m.title, poster_path: m.poster_path, release_date: m.release_date }; }).catch(() => {})));
  if (manque.length) lsSet('sf_mini', c);
  return ids.map(id => c[id]).filter(Boolean);
}
async function modalAnnee(y) {
  await chargerListes();
  const L = id => listeId(id) || { films: [] };
  const ans = (L('tspdt').films.concat(L('tspdt21').films)).map(f => f[2]).filter(Boolean);
  if (!ans.length) { toast('Listes indisponibles pour le moment'); return; }
  const min = Math.min(...ans), max = Math.max(...ans);
  y = Math.min(max, Math.max(min, +y || S.annee || 1994)); S.annee = y;
  const prem = y >= 2000 ? ['tspdt21', 'tspdt'] : ['tspdt', 'tspdt21'], vu = new Set(), lignes = [];
  prem.forEach((lid, k) => L(lid).films.filter(f => f[2] === y).sort((a, b) => a[1] - b[1]).forEach(([id, r]) => { if (vu.has(id)) return; vu.add(id); lignes.push({ id, r, l: k }); }));
  const html = '<h2>Les meilleurs films de</h2><div class="an-nav"><button class="btn ghost" data-act="annee" data-y="' + (y - 1) + '"' + (y <= min ? ' disabled' : '') + '>‹</button>' +
    '<input type="number" id="an-y" min="' + min + '" max="' + max + '" value="' + y + '"><button class="btn ghost" data-act="annee" data-y="' + (y + 1) + '"' + (y >= max ? ' disabled' : '') + '>›</button></div>' +
    '<p class="small muted">' + (lignes.length ? lignes.length + ' film' + (lignes.length > 1 ? 's' : '') + ' de ' + y + ' dans les classements TSPDT' + (y >= 2000 ? ' (XXIe siècle, puis 1 000 plus grands films)' : ' (1 000 plus grands films)') + '.' : 'Aucun film de ' + y + ' dans les classements.') + '</p><div id="an-res"><div class="loader">…</div></div>';
  if (S.modalOpen && $('#an-res')) setSheet(html); else openModal(html);
  const inp = $('#an-y'); if (inp) inp.addEventListener('change', () => modalAnnee(inp.value));
  const ms = await detailsFilms(lignes.slice(0, 40).map(x => x.id));
  if (S.annee !== y) return;
  const el = $('#an-res'); if (!el) return;
  const rang = Object.fromEntries(lignes.map(x => [x.id, x]));
  el.innerHTML = '<div class="grid">' + ms.map(m => tuile(Object.assign({}, m, { badge: (rang[m.id].l ? 'TSPDT 1000 n°' : (y >= 2000 ? 'XXIe n°' : 'TSPDT n°')) + rang[m.id].r + ((S.etat[m.id] || {}).vu ? ' · vu' : '') }))).join('') + '</div>';
}
function afficherClassements(id, tv) { chargerListes().then(() => { const el = $('#classe-f'); if (el) el.innerHTML = classementsHtml(+id, tv); }).catch(() => {}); }

/* ---------- Recherche par critères ---------- */
const GENRES_FR = [[35, 'Comédie'], [18, 'Drame'], [28, 'Action'], [12, 'Aventure'], [16, 'Animation'], [10751, 'Familial'], [80, 'Policier'], [53, 'Thriller'], [878, 'SF'], [14, 'Fantastique'], [27, 'Horreur'], [10749, 'Romance'], [9648, 'Mystère'], [36, 'Histoire'], [10752, 'Guerre'], [37, 'Western'], [10402, 'Musique'], [99, 'Documentaire']];
const GENRES_TV = [[35, 'Comédie'], [18, 'Drame'], [10759, 'Action & aventure'], [80, 'Policier'], [9648, 'Mystère'], [10765, 'SF & fantastique'], [16, 'Animation'], [10751, 'Familial'], [10768, 'Guerre & politique'], [37, 'Western'], [99, 'Documentaire'], [10764, 'Téléréalité']];
const estSerieC = C => C && C.type === 'tv';
// note minimale du public (TMDB) d'après les cases cochées ; « Aimé par la famille » est un filtre à part
const noteSeuil = C => Math.max(0, ...(C.note || []).map(k => ({ bien: 7, tres: 8, top: 8.5 })[k] || 0));
async function aimesFamille(tv) {
  const ids = famille().map(p => p.id); if (!ids.length) return new Set();
  const [l, n] = await Promise.all([DB.sel(tv ? 'liste_series' : 'liste', 'avis=eq.aime&profil_id=in.(' + ids.join(',') + ')&select=tmdb_id'),
    tv ? Promise.resolve([]) : DB.sel('notes', 'etoiles=gte.4&profil_id=in.(' + ids.join(',') + ')&select=tmdb_id')]);
  return new Set(l.concat(n).map(x => x.tmdb_id));
}
const CRIT = {
  duree: [[90, '≤ 1 h 30'], [105, '≤ 1 h 45'], [120, '≤ 2 h']],
  age: [['U', 'Tout public'], ['10', '-10 ans'], ['12', '-12 ans']],
  dispo: [['abo', 'Nos abonnements'], ['gratuit', 'Gratuit'], ['vod', 'Toute la VOD'], ['cine', 'Au cinéma']],
  epoque: [['old', 'Avant 1970'], ['70', '1970-1990'], ['90', '1990-2010'], ['new', 'Depuis 2010']],
  note: [['bien', 'Bien noté (7+)'], ['tres', 'Très bien noté (8+)'], ['top', 'Exceptionnel (8,5+)'], ['famille', 'Aimé par la famille']],
  recomp: [['prime', 'Primé'], ['oscar', 'Oscar'], ['cannes', 'Palme d\'or'], ['cesar', 'César'], ['venber', 'Lion d\'or · Ours d\'or']],
  classeTv: [['bbc', 'BBC : XXIe siècle'], ['rs', 'Rolling Stone 100'], ['wga', 'Les mieux écrites (WGA)']],
  classe: [['ss', 'Sight and Sound 100'], ['tspdt', 'TSPDT 1000'], ['tspdt21', 'TSPDT XXIe siècle'], ['tspdtpoll', 'Sondage TSPDT 2026'], ['scorsese', 'Liste de Scorsese'], ['tarantino', 'Liste de Tarantino'], ['deadline', 'Les plus influents (Deadline)']]
};
// familles de critères : une ligne de familles, la famille ouverte montre ses pastilles en dessous
const FAMILLES = [['genre', 'Genre'], ['dispo', 'Disponibilité'], ['recomp', 'Récompenses'], ['classe', 'Classements'], ['duree', 'Durée'], ['age', 'Âge'], ['epoque', 'Époque'], ['note', 'Note']];
function critChips(pf) {
  const C = S.crit[pf], on = (g, k) => g === 'genre' ? C.genres.includes(+k) : (C[g] || []).includes(String(k));
  const nb = g => g === 'genre' ? C.genres.length : (C[g] || []).length;
  S.critOuv = S.critOuv || {};
  const ouv = S.critOuv[pf];
  const tv = estSerieC(C);
  const ecran = pf === 't', tt = ecran ? 'tv-tile ' : '';
  const fams = (ecran ? [['plats', 'Plateformes']] : []).concat(FAMILLES.filter(([g]) => !((pf === 'pl' || ecran) && g === 'dispo') && !(tv && ['duree', 'age'].includes(g)) && !(g === 'classe' && S.listesF && !(S.listesF.listes || []).some(l => !!l.tv === !!tv))));
  const liste = g => g === 'recomp' && tv ? [['prime', 'Primée'], ['emmy', 'Emmy'], ['globe', 'Golden Globe'], ['autres', 'BAFTA TV · Séries Mania · Emmy international…']] : g === 'plats' ? groupesAbos().map(x => [x.ids.join(','), x.nom]).concat([['gratuit', 'Gratuit'], ['loc', 'Location']]) : g === 'genre' ? (tv ? GENRES_TV : GENRES_FR) : g === 'dispo' && tv ? CRIT.dispo.filter(([k]) => k !== 'cine') : g === 'classe' && tv ? CRIT.classeTv : CRIT[g];
  const types = pf === 'p' ? '' : '<div class="crit-type"><button class="' + tt + (tv ? '' : 'on') + '" data-act="crit-type" data-pf="' + pf + '" data-k="movie">Films</button><button class="' + tt + (tv ? 'on' : '') + '" data-act="crit-type" data-pf="' + pf + '" data-k="tv">Séries</button></div>';
  return types + '<div class="filters crit-l crit-fams">' + fams.map(([g, t]) => '<button class="' + tt + (nb(g) ? 'on ' : '') + (ouv === g ? 'ouvert' : '') + '" data-act="crit-fam" data-pf="' + pf + '" data-g="' + g + '">' + t + (nb(g) ? ' · ' + nb(g) : '') + ' <span class="fl">' + (ouv === g ? '▴' : '▾') + '</span></button>').join('') +
    '<button class="' + tt + 'crit-jv' + (C.jv ? ' on' : '') + '" data-act="crit-jv" data-pf="' + pf + '">' + (C.jv ? '✓ ' : '') + 'Jamais vu' + (pf === 'pl' || ecran ? ' par les présents' : '') + '</button>' +
    (['c', 'p'].includes(pf) ? '<button class="crit-jv' + (C.env ? ' on' : '') + '" data-act="crit-env" data-pf="' + pf + '">' + (C.env ? '✓ ' : '') + 'Mes envies</button>' : '') + '</div>' +
    (ouv ? '<div class="filters crit-l crit-sous">' + (ouv === 'classe' ? liste(ouv).filter(([k]) => (GROUPES_L[k] || []).some(id => S.listesF && listeId(id))) : liste(ouv)).map(([k, t]) => '<button class="' + tt + (on(ouv, k) ? 'on' : '') + '" data-act="crit" data-pf="' + pf + '" data-g="' + ouv + '" data-k="' + k + '">' + t + '</button>').join('') + '</div>' : '');
}
function critPanel(pf) {
  const C = S.crit[pf], on = (g, k) => g === 'genre' ? C.genres.includes(+k) : (C[g] || []).includes(String(k));
  if (C.prixL) return '<div class="filters chips" style="margin-bottom:8px"><button class="on" data-act="prix-off">' + esc(C.prixL) + ' ✕</button></div>' + critPanel2(pf);
  return critPanel2(pf);
}
function critPanel2(pf) {
  const C = S.crit[pf], on = (g, k) => g === 'genre' ? C.genres.includes(+k) : (C[g] || []).includes(String(k));
  const tv = pf === 't';
  const pastilles = (g, l) => l.map(([k, t]) => '<button class="' + (tv ? 'tv-tile ' : '') + (on(g, k) ? 'on' : '') + '" data-act="crit" data-pf="' + pf + '" data-g="' + g + '" data-k="' + k + '">' + t + '</button>').join('');
  if (!tv) return '<div class="crit" id="crit-ch-' + pf + '">' + critChips(pf) + '</div><div id="crit-res-' + pf + '">' + (pf === 'pl' ? '' : '<div class="loader">…</div>') + '</div>';
  if (tv) return '<div class="tv-q"><button class="btn tv-tile tv-q-b" data-act="tv-q-ouvrir">⌕ Chercher un titre</button><input type="search" id="tv-q" placeholder="Titre d\'un film ou d\'une série…" hidden autocomplete="off"><button class="btn tv-tile tv-q-x" data-act="tv-q-effacer" hidden aria-label="Effacer la recherche">✕</button></div>' +
    '<div class="crit crit-tv" id="crit-ch-t">' + critChips('t') + '</div><div id="crit-res-t"><div class="loader">…</div></div>';
  if (tv) return '<div class="crit crit-tv">' +
    '<div class="filters crit-l"><span class="crit-n">Plateformes</span>' + pastilles('plats', S.abos.map(id => [id, esc(nomProv(id))])) + '</div>' +
    '<div class="filters crit-l"><span class="crit-n">Genre</span>' + pastilles('genre', GENRES_FR) + '</div>' +
    '<div class="filters crit-l"><span class="crit-n">Durée · âge</span>' + pastilles('duree', CRIT.duree) + pastilles('age', CRIT.age) + '</div>' +
    '<div class="filters crit-l"><span class="crit-n">Époque</span>' + pastilles('note', CRIT.note) + pastilles('epoque', CRIT.epoque) +
    '<button class="tv-tile' + (C.jv ? ' on' : '') + '" data-act="crit-jv" data-pf="t">Jamais vu par les présents</button></div></div><div id="crit-res-t"><div class="loader">…</div></div>';
  return '<div class="crit"><div class="filters crit-l">' + pastilles('genre', GENRES_FR) + '</div>' +
    '<div class="filters crit-l">' + pastilles('dispo', CRIT.dispo) + pastilles('duree', CRIT.duree) + pastilles('age', CRIT.age) + '</div>' +
    '<div class="filters crit-l">' + pastilles('note', CRIT.note) + pastilles('epoque', CRIT.epoque) + '</div></div><div id="crit-res-' + pf + '"><div class="loader">…</div></div>';
}
// chaque pastille s'allume / s'éteint ; plusieurs pastilles d'une même ligne se cumulent
function critToggle(pf, g, k) {
  const C = S.crit[pf];
  if (g === 'genre') C.genres = C.genres.includes(+k) ? C.genres.filter(x => x !== +k) : C.genres.concat(+k);
  else { const l = C[g] || []; C[g] = l.includes(String(k)) ? l.filter(x => x !== String(k)) : l.concat(String(k)); }
  const ch = $('#crit-ch-' + pf);
  if (ch) ch.innerHTML = critChips(pf); else $('#crit-' + pf).innerHTML = critPanel(pf);
  const b = $('#crit-' + pf + ' [data-g="' + g + '"][data-k="' + k + '"]'); if (b && pf === 't') b.focus();
  rechercheCriteres(pf);
}
const EPOQUES = { old: [null, '1969-12-31'], '70': ['1970-01-01', '1989-12-31'], '90': ['1990-01-01', '2009-12-31'], new: ['2010-01-01', null] };
async function rechercheCriteres(pf) {
  const C = S.crit[pf], el = $('#crit-res-' + pf); if (!el) return;
  noterIgnores();
  const tvS = estSerieC(C);
  const p = { sort_by: 'popularity.desc', watch_region: 'FR', include_adult: 'false', 'vote_count.gte': tvS ? 20 : 30 };
  if (C.genres.length) p.with_genres = C.genres.join('|');
  if (C.duree.length) p['with_runtime.lte'] = Math.max(...C.duree.map(Number));
  if (C.age.length) { p.certification_country = 'FR'; p['certification.lte'] = CRIT.age.map(x => x[0]).filter(x => C.age.includes(x)).pop(); }
  const sN = noteSeuil(C); if (sN) { p['vote_average.gte'] = sN; p['vote_count.gte'] = tvS ? 500 : 300; }
  if (tvS) { const hors = [10762, 10763, 10764, 10766, 10767].filter(g => !C.genres.includes(g)); if (hors.length) p.without_genres = hors.join(','); }
  // disponibilités et époques cochées ensemble : une requête par combinaison, résultats fusionnés
  if (pf === 'pl') {
    const actif = C.genres.length || C.duree.length || C.age.length || C.epoque.length || C.note.length || (C.recomp || []).length || (C.classe || []).length || estSerieC(C);
    const r = $('#plat-rangs'); if (r) r.hidden = !!actif;
    if (!actif) { el.innerHTML = ''; S.critRes = null; return; }
  }
  const platsT = (C.plats || []).filter(k => !['gratuit', 'loc'].includes(k)), extraT = (C.plats || []).filter(k => ['gratuit', 'loc'].includes(k));
  const dispos = pf === 'pl' ? ['plat1'] : pf === 't' ? (platsT.length || !extraT.length ? ['plats'] : []).concat(extraT) : C.dispo.length ? C.dispo : ['vod'];
  const tous = CRIT.epoque.map(x => x[0]), plages = [];
  tous.forEach((k, i) => { if (!C.epoque.includes(k)) return; const [d, f] = EPOQUES[k], der = plages[plages.length - 1]; if (der && der.i === i - 1) { der.f = f; der.i = i; } else plages.push({ d, f, i }); });
  const combis = [];
  dispos.forEach(di => (plages.length ? plages : [{}]).forEach(pl => {
    const q = Object.assign({}, p);
    if (di === 'plat1') { q.with_watch_providers = ((S.plat && S.plat.ids) || []).join('|'); q.with_watch_monetization_types = 'flatrate|free|ads' + (S.plat && S.plat.loc ? '|rent' : ''); if (S.plat && !S.plat.ids.length) delete q.with_watch_providers; }
    else if (di === 'cine') { q.region = 'FR'; q.with_release_type = '2|3'; q['release_date.gte'] = isoJour(new Date(Date.now() - 42 * 864e5)); q['release_date.lte'] = isoJour(new Date()); q['vote_count.gte'] = 0; }
    else if (di === 'loc') q.with_watch_monetization_types = 'rent';
    else if (di === 'plats') { q.with_watch_providers = (platsT.length ? platsT.join(',').split(',') : S.abos).join('|'); q.with_watch_monetization_types = 'flatrate|free|ads'; }
    else if (di === 'abo') { q.with_watch_providers = S.abos.join('|'); q.with_watch_monetization_types = 'flatrate|free|ads'; }
    else if (di === 'gratuit') q.with_watch_monetization_types = 'free|ads';
    else q.with_watch_monetization_types = 'flatrate|free|ads' + (payants().location ? '|rent' : '') + (payants().achat ? '|buy' : '');
    const dk = tvS ? 'first_air_date' : 'primary_release_date';
    if (pl.d) q[dk + '.gte'] = pl.d;
    if (pl.f) q[dk + '.lte'] = pl.f;
    combis.push(q);
  }));
  const rc = C.recomp || [], rl = (C.classe || []).filter(g => (tvS ? CRIT.classeTv : CRIT.classe).some(([k]) => k === g));
  const sig = (tvS ? 'tv' : '') + JSON.stringify(combis) + rc.join() + '|' + rl.join() + '|' + (C.prixL || '') + '|' + (C.note || []).join() + (C.env ? '|env' : '') + (C.jv ? 'jv' + [...(S.qui || [])].join() : ''); S.critSig = sig;
  // « Jamais vu » : par moi dans Chercher, par les présents sur la page d'une plateforme et le grand écran
  let exclus = null, vusS = null;
  if (tvS) {
    // séries vues ou en cours : par moi (et par les présents avec « Jamais vu » sur une plateforme)
    const qui = C.jv && (pf === 'pl' || pf === 't') && S.qui && S.qui.size ? [...S.qui] : [S.me && S.me.id].filter(Boolean);
    try { vusS = new Set((qui.length ? await DB.sel('liste_series', 'statut=in.(vu,en_cours)&profil_id=in.(' + qui.join(',') + ')&select=tmdb_id') : []).map(r => r.tmdb_id)); } catch (e) { vusS = new Set(); }
    if (S.critSig !== sig) return;
    if (C.jv) exclus = vusS;
  } else if (C.jv) {
    const qui = pf === 't' ? [...(S.qui && S.qui.size ? S.qui : famille().map(p => p.id))] : pf === 'pl' && S.qui && S.qui.size ? [...S.qui] : [S.me && S.me.id].filter(Boolean);
    // mes films vus sont connus localement, sauf sur le grand écran (pas de liste chargée) : là, on lit tout en base
    const local = pf !== 't' && S.me && S.etat && Object.keys(S.etat).length;
    exclus = new Set(local ? Object.keys(S.etat).filter(id => qui.includes(S.me.id) && (S.etat[id] || {}).vu).map(Number) : []);
    const autres = qui.filter(id => !local || id !== S.me.id);
    if (autres.length) try { (await DB.sel('liste', 'vu=eq.true&profil_id=in.(' + autres.join(',') + ')&select=tmdb_id')).forEach(r => exclus.add(r.tmdb_id)); } catch (e) { /* tant pis */ }
    if (S.critSig !== sig) return;
  }
  (tvS ? seriesPrimes(['prime']) : filmsPrimes(['prime'])).catch(() => {});
  // vos goûts comptent dans le classement : les miens dans Chercher, ceux des présents sur une plateforme et au Vidéoclub
  const quiG = ['pl', 't'].includes(pf) ? [...(S.qui && S.qui.size ? S.qui : famille().map(p => p.id))] : [S.me && S.me.id].filter(Boolean);
  await Promise.all([affinites(quiG, tvS).catch(() => {}), tvS ? seriesRecentes().catch(() => {}) : null]);
  if (S.critSig !== sig) return;
  S.critRes = { pf, sig, combis, page: 0, total: combis.map(() => 1), liste: [], vus: 0, parDate: dispos.length === 1 && dispos[0] === 'cine', C, dispos, plages, exclus, tv: tvS, vusS, ep: tvS ? '/discover/tv' : '/discover/movie' };
  el.innerHTML = '<div class="loader">…</div>';
  if (rc.length) {
    // récompenses : liste des films primés (Wikidata), puis tri parmi les 400 plus populaires des autres critères
    try { S.critRes.filtre = tvS ? await seriesPrimes(rc) : await filmsPrimes(rc); } catch (e) { el.innerHTML = '<div class="err">Liste des ' + (tvS ? 'séries primées' : 'films primés') + ' indisponible pour le moment.</div>'; return; }
    if (S.critSig !== sig) return;
  }
  if (rl.length) {
    // classements : les films des listes cochées (croisés avec les récompenses si besoin), rangés par leur rang
    await chargerListes(); if (S.critSig !== sig) return;
    const { ids, rang } = filmsDesListes(rl);
    S.critRes.filtre = S.critRes.filtre ? new Set([...ids].filter(id => S.critRes.filtre.has(id))) : ids;
    S.critRes.rang = rang; S.critRes.classes = true;
    // un mot sur l'origine de chaque liste cochée
    S.critRes.intro = '<div class="liste-intro">' + rl.flatMap(g => (GROUPES_L[g] || []).map(listeId).filter(Boolean)).filter(l => l.desc).map(l => '<p><b>' + esc(l.nom) + '</b> · ' + esc(l.desc) + '</p>').join('') + '</div>';
  }
  if (C.prixL && !tvS) {
    // une récompense précise (clic sur la fiche) : ses lauréats, rangés du plus récent au plus ancien
    let l; try { l = await filmsDuPrix(C.prixL); } catch (e) { el.innerHTML = '<div class="err">Wikidata ne répond pas pour l\'instant.</div>'; return; }
    if (S.critSig !== sig) return;
    const ids = new Set(l.map(x => x.id));
    S.critRes.filtre = S.critRes.filtre ? new Set([...ids].filter(id => S.critRes.filtre.has(id))) : ids;
    S.critRes.rang = Object.fromEntries(l.map((x, i) => [x.id, i + 1])); S.critRes.prixL = true;
    S.critRes.intro = '<div class="liste-intro"><p><b>' + esc(C.prixL) + '</b> · ' + l.length + ' films primés, du plus récent au plus ancien. Les autres critères affinent la liste.</p></div>';
  }
  if (C.env && ['c', 'p'].includes(pf)) {
    // mes envies : les films (ou séries) de ma liste pas encore vus, croisés avec les autres critères
    let ids;
    if (tvS) { try { ids = new Set((await DB.sel('liste_series', 'statut=eq.envie&profil_id=eq.' + S.me.id + '&select=tmdb_id')).map(r => r.tmdb_id)); } catch (e) { ids = new Set(); } if (S.critSig !== sig) return; }
    else ids = new Set([...(S.mesIds || [])].filter(id => !(S.etat[id] || {}).vu));
    S.critRes.filtre = S.critRes.filtre ? new Set([...ids].filter(id => S.critRes.filtre.has(id))) : ids; S.critRes.envies = true;
  }
  if ((C.note || []).includes('famille')) {
    // aimés par la famille : « aimé » dans une liste ou 4 étoiles et plus après une soirée
    const ids = await aimesFamille(tvS); if (S.critSig !== sig) return;
    S.critRes.filtre = S.critRes.filtre ? new Set([...ids].filter(id => S.critRes.filtre.has(id))) : ids; S.critRes.aimes = true;
  }
  critPlus(true);
}
// Films primés par catégorie, d'après Wikidata (recherche exacte des prix par leur nom, rapide), gardés 7 jours
const PRIX_CAT = {
  oscar: ['Oscar du meilleur film@fr', 'Oscar du meilleur film international@fr', "Oscar du meilleur film d'animation@fr", 'Academy Award for Best Picture@en', 'Academy Award for Best International Feature Film@en', 'Academy Award for Best Animated Feature@en'],
  cannes: ["Palme d'or@fr", "Palme d'Or@en"],
  cesar: ['César du meilleur film@fr', 'César Award for Best Film@en'],
  venber: ["Lion d'or@fr", 'Golden Lion@en', "Ours d'or@fr", 'Golden Bear@en'],
  autres: ['Golden Globe du meilleur film dramatique@fr', 'Golden Globe du meilleur film musical ou de comédie@fr', 'Golden Globe Award for Best Motion Picture – Drama@en', 'Golden Globe Award for Best Motion Picture – Musical or Comedy@en', 'British Academy Film Award for Best Film@en', 'BAFTA du meilleur film@fr']
};
// Séries primées : grands prix de la télévision (nom exact du prix dans Wikidata, identifiant TMDB série P4983)
const PRIX_SERIES = {
  emmy: ['Primetime Emmy Award for Outstanding Drama Series@en', 'Primetime Emmy Award for Outstanding Comedy Series@en', 'Primetime Emmy Award for Outstanding Limited or Anthology Series@en',
    'Primetime Emmy Award for Outstanding Limited Series@en', 'Primetime Emmy Award for Outstanding Miniseries@en', 'Primetime Emmy Award@en'],
  globe: ['Golden Globe Award for Best Television Series – Drama@en', 'Golden Globe Award for Best Television Series – Musical or Comedy@en', 'Golden Globe Award for Best Miniseries or Television Film@en',
    'Golden Globe Award for Best Limited or Anthology Series or Television Film@en', 'Golden Globe Award for Best Television Series - Drama@en', 'Golden Globe Award for Best Television Series - Musical or Comedy@en'],
  autres: ['International Emmy Award for Best Drama Series@en', 'International Emmy Award for Best Comedy@en', 'British Academy Television Award for Best Drama Series@en', 'Peabody Award@en']
};
async function seriesPrimes(cats) {
  S.primesS = S.primesS || lsGet('sf_primesS', null);
  if (S.primesS && !S.primesS.v2) S.primesS = null;
  if (!S.primesS || Date.now() - S.primesS.t > 7 * 864e5) {
    // liste large : prix reçus par la série elle-même OU par quelqu'un « pour » cette série (acteurs, réalisation, scénario)
    try {
      const q2 = 'SELECT DISTINCT ?tmdb ?l WHERE { { ?s wdt:P166 ?a. } UNION { ?st ps:P166 ?a; pq:P1686 ?s. } ?s wdt:P4983 ?tmdb. ?a rdfs:label ?l. FILTER(LANG(?l) = "en" || LANG(?l) = "fr") ' +
        'FILTER(CONTAINS(?l, "Emmy") || CONTAINS(?l, "Golden Globe") || CONTAINS(?l, "British Academy Television") || CONTAINS(?l, "Peabody") || CONTAINS(?l, "Séries Mania") || CONTAINS(?l, "Series Mania") || CONTAINS(?l, "Critics\' Choice Television")) }';
      const r2 = await fetch('https://query.wikidata.org/sparql?format=json&query=' + encodeURIComponent(q2), { headers: { Accept: 'application/sparql-results+json' } }).then(x => { if (!x.ok) throw new Error('wd ' + x.status); return x.json(); });
      const par = {}, ajoute = (c, id) => { (par[c] = par[c] || new Set()).add(id); };
      (r2.results.bindings || []).forEach(b => { const l = b.l.value, id = +b.tmdb.value;
        ajoute(/Primetime Emmy/.test(l) ? 'emmy' : /Golden Globe/.test(l) ? 'globe' : 'autres', id); });
      if (Object.keys(par).length) { S.primesS = { t: Date.now(), v2: 1, par: Object.fromEntries(Object.entries(par).map(([k, v]) => [k, [...v]])) }; lsSet('sf_primesS', S.primesS); }
    } catch (e) { console.warn('séries primées (liste large)', e); }
  }
  if (!S.primesS || Date.now() - S.primesS.t > 7 * 864e5) {
    const vals = Object.entries(PRIX_SERIES).flatMap(([c, l]) => l.map(x => { const i = x.lastIndexOf('@'); return '(' + JSON.stringify(x.slice(0, i)) + '@' + x.slice(i + 1) + ' "' + c + '")'; })).join(' ');
    const q = 'SELECT DISTINCT ?tmdb ?cat WHERE { VALUES (?l ?cat) { ' + vals + ' } ?a rdfs:label ?l. ?s wdt:P166 ?a; wdt:P4983 ?tmdb. }';
    const r = await fetch('https://query.wikidata.org/sparql?format=json&query=' + encodeURIComponent(q), { headers: { Accept: 'application/sparql-results+json' } }).then(x => x.json());
    const par = {};
    (r.results.bindings || []).forEach(b => { (par[b.cat.value] = par[b.cat.value] || []).push(+b.tmdb.value); });
    S.primesS = { t: Date.now(), v2: 1, par }; lsSet('sf_primesS', S.primesS);
  }
  const p = S.primesS.par, ids = new Set();
  cats.forEach(c => (c === 'prime' ? Object.values(p).flat() : p[c] || []).forEach(id => ids.add(id)));
  return ids;
}
async function filmsPrimes(cats) {
  S.primes = S.primes || lsGet('sf_primes', null);
  if (S.primes && !S.primes.v2) S.primes = null;   // ancienne liste (sans les apostrophes typographiques)
  if (!S.primes || Date.now() - S.primes.t > 7 * 864e5) {
    const vals = Object.entries(PRIX_CAT).flatMap(([c, l]) => [...new Set(l.concat(l.map(x => x.replace(/'/g, '\u2019'))))].map(x => { const i = x.lastIndexOf('@'); return '(' + JSON.stringify(x.slice(0, i)) + '@' + x.slice(i + 1) + ' "' + c + '")'; })).join(' ');
    // deux chemins : le nom exact du prix, et l'identifiant Wikidata des grands prix (si l'un rate, l'autre rattrape)
    const qids = '(wd:Q179808 "cannes") (wd:Q102427 "oscar") (wd:Q209459 "venber") (wd:Q154590 "venber")';
    const q = 'SELECT DISTINCT ?tmdb ?cat WHERE { { VALUES (?l ?cat) { ' + vals + ' } ?a rdfs:label ?l. } UNION { VALUES (?a ?cat) { ' + qids + ' } } ?film wdt:P166 ?a; wdt:P4947 ?tmdb. }';
    const r = await fetch('https://query.wikidata.org/sparql?format=json&query=' + encodeURIComponent(q), { headers: { Accept: 'application/sparql-results+json' } }).then(x => x.json());
    const par = {};
    (r.results.bindings || []).forEach(b => { (par[b.cat.value] = par[b.cat.value] || []).push(+b.tmdb.value); });
    S.primes = { t: Date.now(), par, v2: true };
    lsSet('sf_primes', S.primes);
  }
  const p = S.primes.par, ids = new Set();
  cats.forEach(c => (c === 'prime' ? Object.values(p).flat() : p[c] || []).forEach(id => ids.add(id)));
  return ids;
}
// Récompenses : on vérifie chaque film primé un par un (détails + disponibilités), puis on applique les autres critères
async function primesDirect(R, el, debut) {
  S.primD = S.primD || lsGet('sf_primd', {});
  const k = id => (R.tv ? 'tv' : '') + id;
  const ids = [...R.filtre], manque = ids.filter(id => !S.primD[k(id)] || Date.now() - S.primD[k(id)].t > 864e5);
  let fait = 0;
  const msg = () => { if (debut && S.critRes === R) el.innerHTML = '<div class="loader">Je vérifie ' + ids.length + (R.classes ? (R.tv ? ' séries classées… ' : ' films classés… ') : R.tv ? ' séries primées… ' : R.envies ? ' films de tes envies… ' : R.aimes ? ' films aimés… ' : ' films primés… ') + (ids.length - manque.length + fait) + ' / ' + ids.length + '</div>'; };
  msg();
  for (let i = 0; i < manque.length; i += 20) {
    await Promise.all(manque.slice(i, i + 20).map(id => TMDB((R.tv ? '/tv/' : '/movie/') + id, { append_to_response: R.tv ? 'watch/providers' : 'watch/providers,release_dates' }).then(m => {
      if (R.tv) m = { ...m, title: m.name, release_date: m.first_air_date, runtime: null, media_type: 'tv' };
      const fr = ((m['watch/providers'] || {}).results || {}).FR || {}, pid = a => (a || []).map(x => x.provider_id);
      const rdFR = ((m.release_dates || {}).results || []).find(x => x.iso_3166_1 === 'FR'), cert = rdFR ? ((rdFR.release_dates || []).find(x => x.certification) || {}).certification || '' : '';
      S.primD[(R.tv ? 'tv' : '') + id] = { t: Date.now(), m: { id: m.id, media_type: m.media_type, title: m.title, poster_path: m.poster_path, release_date: m.release_date, popularity: m.popularity, vote_average: m.vote_average, vote_count: m.vote_count, runtime: m.runtime, g: (m.genres || []).map(x => x.id), cert, ...(m.last_air_date ? { first_air_date: m.first_air_date, last_air_date: m.last_air_date } : {}) },
        o: { flatrate: pid(fr.flatrate), free: pid(fr.free), ads: pid(fr.ads), rent: pid(fr.rent), buy: pid(fr.buy) } };
    }).catch(() => {})));
    if (S.critRes !== R) return [];
    fait = Math.min(i + 20, manque.length); msg();
  }
  lsSet('sf_primd', S.primD);
  const { C, dispos, plages } = R, pay = payants(), ages = CRIT.age.map(x => x[0]);
  const ageMax = C.age.length ? ages.filter(x => C.age.includes(x)).pop() : null;
  const okDispo = (o, d, m) => {
    const abo = o.flatrate.concat(o.free, o.ads);
    if (d === 'abo') return abo.some(x => S.abos.includes(x));
    if (d === 'loc') return o.rent.length > 0;
    if (d === 'plats') { const pl = (C.plats || []).filter(k => !['gratuit', 'loc'].includes(k)); return abo.some(x => (pl.length ? pl.join(',').split(',').map(Number) : S.abos).includes(x)); }
    if (d === 'plat1') return abo.some(x => ((S.plat && S.plat.ids) || []).includes(x)) || !!(S.plat && S.plat.gratuit && o.free.length + o.ads.length) || !!(S.plat && S.plat.loc && o.rent.length);
    if (d === 'gratuit') return o.free.length + o.ads.length > 0;
    if (d === 'cine') { const t = Date.parse(m.release_date || ''); return t > Date.now() - 42 * 864e5 && t <= Date.now(); }
    return abo.length > 0 || (pay.location && o.rent.length > 0) || (pay.achat && o.buy.length > 0);
  };
  const vus = id => R.tv ? R.vusS && R.vusS.has(id) : (S.etat[id] || {}).vu;
  return ids.map(id => S.primD[k(id)]).filter(x => x && x.m.title && !(R.exclus && R.exclus.has(x.m.id))).filter(({ m, o }) =>
    (!C.genres.length || C.genres.some(g => m.g.includes(+g))) &&
    (!C.duree.length || (m.runtime && m.runtime <= Math.max(...C.duree.map(Number)))) &&
    (!ageMax || (m.cert && ages.indexOf(m.cert) > -1 && ages.indexOf(m.cert) <= ages.indexOf(ageMax))) &&
    (!noteSeuil(C) || (m.vote_average >= noteSeuil(C) && m.vote_count >= (R.tv ? 500 : 300))) &&
    (!plages.length || plages.some(pl => (!pl.d || (m.release_date || '') >= pl.d) && (!pl.f || (m.release_date || '9') <= pl.f))) &&
    dispos.some(d => okDispo(o, d, m))
  ).map(x => x.m).sort((a, b) => ((vus(a.id) ? 1 : 0) - (vus(b.id) ? 1 : 0)) || (R.rang ? (R.rang[a.id] || 1e5) - (R.rang[b.id] || 1e5) : 0) || ((b.popularity || 0) - (a.popularity || 0)));
}
// les plus populaires d'abord, par lots de 24 ; « Voir plus » en bas
const CRIT_LOT = 24;
// classement des résultats : note TMDB corrigée par le nombre de votes (un 8 avec 20 votes compte moins qu'un 7,8 avec 5 000), bonus si primé
const estPrimeL = (id, tv) => tv ? !!(S.primesS && Object.values(S.primesS.par).some(l => l.includes(id))) : !!(S.primes && Object.values(S.primes.par).some(l => l.includes(id)));
// séries : prime à la nouveauté (une série vieillit plus vite qu'un film, et on est attiré par celles qui viennent de sortir)
// on regarde le dernier épisode diffusé (une nouvelle saison d'une vieille série compte comme une nouveauté), sinon le lancement
const primeNeuve = m => {
  if (m.media_type !== 'tv') return 0;
  const an = iso => iso ? (Date.now() - Date.parse(iso)) / (365 * 864e5) : 99, rec = ((S.airRec || {}).r || {})[m.id];
  const ans = Math.min(an(m.last_air_date), rec === 6 ? 0.3 : rec === 12 ? 0.8 : 99, an(m.first_air_date));
  return ans < 0.5 ? 2 : ans < 1 ? 1.2 : ans < 3 ? 0.6 : 0;
};
// séries qui ont eu des épisodes ces 6 ou 12 derniers mois (TMDB, filtre air_date), gardées pour la journée
async function seriesRecentes() {
  const j = isoJour(new Date());
  if (S.airRec && S.airRec.j === j) return S.airRec;
  const c = lsGet('sf_airrec', null); if (c && c.j === j) return (S.airRec = c);
  const q = n => ({ watch_region: 'FR', 'air_date.gte': isoJour(new Date(Date.now() - n * 864e5)), 'air_date.lte': j, sort_by: 'popularity.desc', 'vote_count.gte': 10, without_genres: '10763,10764,10766,10767' });
  const [m12, m6] = await Promise.all([365, 182].map(n => Promise.all([1, 2, 3, 4, 5, 6, 7, 8].map(pg => TMDB('/discover/tv', Object.assign(q(n), { page: pg })).catch(() => ({}))))));
  const r = {};
  m12.forEach(x => (x.results || []).forEach(m => { r[m.id] = 12; }));
  m6.forEach(x => (x.results || []).forEach(m => { r[m.id] = 6; }));
  S.airRec = { j, r }; if (Object.keys(r).length) lsSet('sf_airrec', S.airRec);
  return S.airRec;
}
// goûts des présents : profil de genres par personne (étoiles relatives à chacun, avis, statuts des séries), combiné pour le groupe, et recommandations TMDB tirées des titres aimés de chacun
async function affinites(qui, tv) {
  const cle = (tv ? 'tv:' : 'f:') + [...qui].sort().join(',');
  if (S.aff && S.aff.cle === cle && Date.now() - S.aff.t < 600000) return S.aff;
  const A = { cle, t: Date.now(), g: {}, rec: new Set(), neg: new Set(), items: {}, max: 1 };
  S.aff = A;
  if (!qui.length) return A;
  try {
    let aimes = [], rejets = [];
    // chaque titre est rattaché à une personne (p) : on bâtit un profil de goûts par personne, puis celui du groupe
    if (tv) {
      // séries : aimée = signal fort, en cours = presque autant (c'est le signal que tout le monde donne), vue = faible, abandonnée / pas aimée = négatif
      const rows = await DB.sel('liste_series', 'profil_id=in.(' + qui.join(',') + ')&select=profil_id,tmdb_id,statut,avis,etoiles,series(genres)');
      rows.forEach(r => { const g = (r.series || {}).genres, p = r.profil_id;
        if (r.statut === 'abandon' || r.avis === 'pas_aime' || (r.etoiles && r.etoiles <= 2)) rejets.push({ id: r.tmdb_id, genres: g, p, w: 1 });
        else if (r.avis === 'aime' || r.etoiles >= 4) aimes.push({ id: r.tmdb_id, genres: g, p, w: 2 });
        else if (r.statut === 'en_cours') aimes.push({ id: r.tmdb_id, genres: g, p, w: 1.6 });
        else if (r.statut === 'vu') aimes.push({ id: r.tmdb_id, genres: g, p, w: 1 }); });
    }
    else {
      // films : les étoiles de chacun comparées à SA moyenne (un 5 de quelqu'un qui met toujours 5 compte moins),
      // plus les avis « aimé » / « pas pour moi » de la liste
      const [l, n] = await Promise.all([DB.sel('liste', 'avis=not.is.null&profil_id=in.(' + qui.join(',') + ')&select=profil_id,tmdb_id,avis'), DB.sel('notes', 'profil_id=in.(' + qui.join(',') + ')&select=profil_id,tmdb_id,etoiles').catch(() => [])]);
      await filmsEnCache([...new Set(l.concat(n).map(r => r.tmdb_id))]);
      const moy = {}; n.forEach(x => { const m = moy[x.profil_id] || (moy[x.profil_id] = { s: 0, c: 0 }); m.s += x.etoiles; m.c++; });
      const vus = new Set();
      n.forEach(x => { const m = moy[x.profil_id], mu = m.c >= 3 ? m.s / m.c : 3.5, d = x.etoiles - mu, g = (S.films[x.tmdb_id] || {}).genres; vus.add(x.profil_id + '|' + x.tmdb_id);
        if (x.etoiles <= 2 || d <= -1) rejets.push({ id: x.tmdb_id, genres: g, p: x.profil_id, w: Math.min(2, 1 - d) });
        else if (d >= 0.3 || x.etoiles === 5) aimes.push({ id: x.tmdb_id, genres: g, p: x.profil_id, w: Math.max(0.6, Math.min(2, 1 + d)) }); });
      l.forEach(x => { const g = (S.films[x.tmdb_id] || {}).genres;
        if (x.avis === 'aime') aimes.push({ id: x.tmdb_id, genres: g, p: x.profil_id, w: vus.has(x.profil_id + '|' + x.tmdb_id) ? 0.5 : 1.5 });
        else if (x.avis === 'pas_aime') rejets.push({ id: x.tmdb_id, genres: g, p: x.profil_id, w: 1.5 }); });
    }
    const noms = tv ? Object.fromEntries(((await TMDB('/genre/tv/list').catch(() => ({}))).genres || []).map(g => [g.name.toLowerCase(), g.id]).concat(GENRES_TV.map(([k, n]) => [n.toLowerCase(), k]))) : ((await genresFilm().catch(() => ({}))) || {});
    const gid = n => tv ? noms[n.toLowerCase()] || ({ 'action & adventure': 10759, 'science-fiction & fantastique': 10765, 'war & politics': 10768 })[n.toLowerCase()] : noms[n];
    // profil par personne (chacun pèse autant, même avec peu de données), puis somme pour le groupe ;
    // un genre qu'un des présents rejette nettement est freiné pour tout le groupe
    const parP = {};
    const ajoute = (a, signe) => String(a.genres || '').split(', ').filter(Boolean).forEach(nm => { const g = gid(nm); if (!g) return; const P = parP[a.p] || (parP[a.p] = {}); P[g] = (P[g] || 0) + signe * (a.w || 1); });
    aimes.forEach(a => ajoute(a, 1)); rejets.forEach(a => ajoute(a, -0.7));
    Object.values(parP).forEach(P => { const mx = Math.max(1, ...Object.values(P).map(Math.abs));
      Object.entries(P).forEach(([g, v]) => { const x = v / mx; A.g[g] = (A.g[g] || 0) + x; if (qui.length > 1 && x <= -0.35) A.g[g] -= 0.8; }); });
    A.max = Math.max(1, ...Object.values(A.g));
    // recommandations : 8 titres aimés pris au hasard
    const parPers = {}; aimes.slice().sort((a, b) => (b.w || 1) - (a.w || 1) || Math.random() - .5).forEach(a => { (parPers[a.p] = parPers[a.p] || []).push(a.id); });
    const lots = Object.values(parPers), pioche = [], quota = tv ? 10 : 9;
    for (let k = 0; pioche.length < quota && lots.some(l => l.length > k); k++) lots.forEach(l => { if (l[k] && pioche.length < quota && !pioche.includes(l[k])) pioche.push(l[k]); });
    const rs = await Promise.all(pioche.map(id => TMDB((tv ? '/tv/' : '/movie/') + id + '/recommendations').catch(() => ({}))));
    const deja = new Set(aimes.concat(rejets).map(a => a.id));
    rs.forEach(r => (r.results || []).slice(0, 15).forEach(m => { A.rec.add(m.id); if (!deja.has(m.id)) A.items[m.id] = { ...m, n: ((A.items[m.id] || {}).n || 0) + 1 }; }));
    // ce qui ressemble aux séries abandonnées recule
    if (rejets.length) {
      const rn = await Promise.all(rejets.slice().sort((a, b) => b.w - a.w).slice(0, 5).map(a => TMDB((tv ? '/tv/' : '/movie/') + a.id + '/recommendations').catch(() => ({}))));
      rn.forEach(r => (r.results || []).slice(0, 10).forEach(m => { if (!A.rec.has(m.id)) A.neg.add(m.id); }));
    }
  } catch (e) { console.warn(e); }
  return A;
}
const affinite = m => { const A = S.aff; if (!A || !A.cle.startsWith(m.media_type === 'tv' ? 'tv:' : 'f:')) return 0;
  const gs = (m.genre_ids || []).reduce((t, g) => t + (A.g[g] || 0), 0) / A.max; return 0.5 * Math.max(-1, Math.min(1, gs / 2)) + (A.rec.has(m.id) ? 1 : 0) - (A.neg.has(m.id) ? 0.6 : 0); };
const marquant = m => ((m.vote_count || 0) * (m.vote_average || 0) + 200 * 6.3) / ((m.vote_count || 0) + 200) + (estPrimeL(m.id, m.media_type === 'tv') ? 0.8 : 0) + affinite(m) + Math.min(m.popularity || 0, 200) / 400 + primeNeuve(m);
// Rotation : tirage du jour pondéré par la note ; les films laissés de côté plusieurs fois descendent ; « Mélanger » relance le tirage
function ignores() { S.ign = S.ign || lsGet('sf_ign', {}); const lim = Date.now() - 30 * 864e5; Object.keys(S.ign).forEach(k => { if (S.ign[k].t < lim) delete S.ign[k]; }); return S.ign; }
function noterIgnores() {
  const m = S.montres; S.montres = null; if (!m || !m.ids.size) return;
  const ig = ignores(), jour = isoJour(new Date());
  m.ids.forEach(id => { const x = ig[id] || { n: 0, j: '' }; if (x.j !== jour) { x.n++; x.j = jour; } x.t = Date.now(); ig[id] = x; });
  lsSet('sf_ign', ig);
}
function ordreTournant(l, vu) {
  vu = vu || (id => S.etat[id] && S.etat[id].vu);
  const rnd = graine(((S.me && S.me.id) || 'tv') + isoJour(new Date()) + 'm' + (S.melange || 0)), ig = ignores();
  const cle = m => marquant(m) + 1.4 * rnd() - 0.6 * Math.min((ig[(m.media_type === 'tv' ? 'tv' : '') + m.id] || {}).n || 0, 4) - (vu(m.id) ? 20 : 0);
  return l.map(m => [m, cle(m)]).sort((a, b) => b[1] - a[1]).map(x => x[0]);
}
document.addEventListener('click', e => { const b = e.target.closest('[id^="crit-res-"] [data-id]'); if (b && S.montres) S.montres.ids.delete((b.dataset.act === 'serie' ? 'tv' : '') + b.dataset.id); }, true);
async function critPlus(debut) {
  const R = S.critRes; if (!R) return;
  const el = $('#crit-res-' + R.pf); if (!el) return;
  const vus = id => R.tv ? R.vusS && R.vusS.has(id) : (S.etat[id] || {}).vu;
  try {
    // avec un critère de récompense : on passe en revue jusqu'à 2 000 films (100 pages), 5 pages à la fois
    if (R.filtre && !R.direct) { R.direct = true; R.total = R.total.map(() => 0); R.liste = (await primesDirect(R, el, debut)).filter(m => !(R.exclus && R.exclus.has(m.id))); if (S.critRes !== R) return; }
    const maxP = R.filtre ? 100 : 20, pas = R.filtre ? 5 : 4;
    // au premier affichage on prend 5 pages (100 films) pour pouvoir les reclasser
    while ((R.parDate || R.filtre || R.liste.length < R.vus + CRIT_LOT || (!R.vus && R.page < 9)) && R.total.some(t => t > R.page)) {
      const n = R.page === 0 || R.parDate ? 1 : pas, pages = []; for (let k = 1; k <= n; k++) pages.push(R.page + k);
      R.page += n;
      const rep = (await Promise.all(pages.map(pg => Promise.all(R.combis.map((q, i) => R.total[i] >= pg ? TMDB(R.ep || '/discover/movie', Object.assign({}, q, { page: pg })).catch(() => ({})) : Promise.resolve({})))))).flat();
      if (S.critRes !== R || S.critSig !== R.sig) return;
      rep.forEach((r, j) => { const i = j % R.combis.length; if (r.total_pages != null) R.total[i] = Math.min(r.total_pages, maxP); });
      if (rep.every(r => !(r.results || []).length)) R.total = R.total.map(() => 0);
      const brutVide = rep.every(r => !(r.results || []).length);
      if (R.filtre) rep.forEach(r => { r.results = (r.results || []).filter(m => R.filtre.has(m.id)); });
      if (R.filtre && debut) { const n = Math.min(Math.max(...R.total), maxP) * 20; el.innerHTML = '<div class="loader">Je passe en revue ' + Math.min(R.page * 20, n) + ' films sur ' + n + '… ' + (R.liste.length + rep.reduce((t, r) => t + (r.results || []).length, 0)) + ' primés trouvés</div>'; }
      const deja = new Set(R.liste.map(m => m.id));
      if (R.tv) rep.forEach(r => { r.results = (r.results || []).map(m => ({ ...m, media_type: 'tv', title: m.name, release_date: m.first_air_date })); });
      let neufs = dedupe(rep.flatMap(r => r.results || [])).filter(m => !deja.has(m.id) && !(R.exclus && R.exclus.has(m.id))).sort((a, b) => ((vus(a.id) ? 1 : 0) - (vus(b.id) ? 1 : 0)) || (marquant(b) - marquant(a)));
      // durée : TMDB laisse parfois passer des films trop longs ; on vérifie la vraie durée de chaque film (gardée en mémoire)
      if (!R.tv && R.C.duree && R.C.duree.length) {
        const mx = Math.max(...R.C.duree.map(Number)), rt = S.rt || (S.rt = lsGet('sf_rt', {}));
        const manque = neufs.filter(m => rt[m.id] == null && !(S.films[m.id] && S.films[m.id].duree)).map(m => m.id);
        for (let i = 0; i < manque.length; i += 20) await Promise.all(manque.slice(i, i + 20).map(id => TMDB('/movie/' + id).then(d => { rt[id] = d.runtime || 0; }).catch(() => {})));
        if (manque.length) lsSet('sf_rt', rt);
        if (S.critRes !== R) return;
        neufs = neufs.filter(m => { const d = (S.films[m.id] && S.films[m.id].duree) || rt[m.id]; return !d || d <= mx; });
      }
      R.liste = R.liste.concat(neufs);
      if (!neufs.length && brutVide) break;
    }
    if (!R.parDate && !R.direct) R.liste = R.liste.slice(0, R.vus).concat(ordreTournant(R.liste.slice(R.vus), vus));
    if (R.parDate && !R.trie) { R.liste.sort((a, b) => String(b.release_date || '').localeCompare(String(a.release_date || ''))); R.trie = true; }
    const lot = R.liste.slice(R.vus, R.vus + CRIT_LOT); R.vus += lot.length;
    const html = lot.map(m => R.pf === 't'
      ? tuileEcran({ ...m, badge: String(m.release_date || '').slice(0, 4) })
      : R.pf === 'p'
      ? '<div class="poster"><button class="affc" data-act="choisir-prop" data-id="' + m.id + '" data-p="' + esc(S.prop.pid) + '" aria-label="' + esc(m.title) + '">' + affiche(m.poster_path, 'w342', m.title) + '</button></div>'
      : tuile(Object.assign({}, m, { badge: R.rang && R.rang[m.id] && !R.prixL ? 'n°' + R.rang[m.id] : String(m.release_date || '').slice(0, 4) }))).join('');
    const encore = R.liste.length > R.vus || R.total.some(t => t > R.page);
    const diag = R.filtre && S.primes ? '<p class="small muted">Liste Wikidata : ' + Object.entries(S.primes.par).map(([k, l]) => k + ' ' + l.length).join(' · ') + ' — ' + R.filtre.size + ' films primés pour ces cases, ' + R.liste.length + ' disponibles avec tes autres critères. <button class="lien" data-act="primes-raz">Recharger la liste</button></p>' : '';
    if (debut && !R.parDate && !R.direct && ['c', 'pl'].includes(R.pf)) S.montres = { pf: R.pf, ids: new Set(lot.map(m => (R.tv ? 'tv' : '') + m.id)) };
    const melanger = !R.parDate && !R.direct && R.pf !== 'p' && R.liste.length > CRIT_LOT ? '<div class="melanger"><button class="lien' + (R.pf === 't' ? ' tv-tile' : '') + '" data-act="crit-melanger">⟳ Mélanger</button></div>' : '';
    if (debut && R.pf === 't' && S.focusPremier) setTimeout(() => { S.focusPremier = false; const f = document.querySelector('#crit-res-t .poster'); if (f) f.focus(); }, 50);
    if (debut) el.innerHTML = (R.intro || '') + (R.vus ? melanger + '<div class="grid' + (R.pf === 't' ? ' tv-ligne' : '') + '">' + html + '</div>' : '<p class="muted">Aucun film ne coche toutes ces cases.</p>' + diag);
    else { const g = el.querySelector('.grid'); if (g) g.insertAdjacentHTML('beforeend', html); }
    const old = el.querySelector('.crit-plus'); if (old) old.remove();
    if (encore && R.vus) el.insertAdjacentHTML('beforeend', '<button class="btn ghost block crit-plus' + (R.pf === 't' ? ' tv-tile' : '') + '" data-act="crit-plus" style="margin-top:14px">Voir plus</button>');
  } catch (e) { el.innerHTML = '<div class="err">' + esc(e.message) + '</div>'; }
}
function critOuvrir(pf) {
  S.crit = S.crit || {};
  if (!S.crit[pf] || !Array.isArray(S.crit[pf].dispo)) S.crit[pf] = { genres: [], duree: [], age: [], dispo: ['abo', 'gratuit'], epoque: [], note: [], recomp: [] };
  const z = $('#crit-' + pf), ouvert = !z.hidden && z.innerHTML;
  z.hidden = !!ouvert; z.innerHTML = ouvert ? '' : critPanel(pf);
  const autres = pf === 'c' ? ['#res', '#plats-ch', '#decouvrir'] : ['#pres', '#pzone'];
  autres.forEach(sel => { const e = $(sel); if (e) e.hidden = !ouvert ? true : false; });
  document.querySelectorAll('[data-act=crit-ouvrir][data-pf="' + pf + '"]').forEach(b => b.classList.toggle('on', !ouvert));
  if (!ouvert) rechercheCriteres(pf);
}

/* ---------- Grand écran (vidéoprojecteur) ---------- */
async function modeTele() {
  S.tab = 'tv';
  $('#top').hidden = true; $('#tabs').hidden = true; bannerEl.innerHTML = '';
  document.body.classList.add('tv', 'noir');
  await loadProviders().catch(() => {});
  ecranMaj(true);
  clearInterval(S.timers.ecran);
  S.timers.ecran = setInterval(() => { if (!S.modalOpen && !S.ba) ecranMaj(); }, 4000);
}
const ecranTop = actif => '<div class="tv-top"><h1>Grand <span style="color:var(--red)">écran</span></h1><div class="row">' +
  (S.ecranSoiree ? '<button class="btn tv-tile' + (actif === 'soiree' ? ' on' : '') + '" data-act="ecran-soiree">La séance</button>' : '') +
  '<button class="btn tv-tile' + (actif === 'plats' ? ' on' : '') + '" data-act="ecran-plats">À l\'affiche</button>' +
  '<button class="btn tv-tile' + (actif === 'chercher' ? ' on' : '') + '" data-act="ecran-chercher">Vidéoclub</button>' +
    (/SoireeFilmsTV/.test(navigator.userAgent) ? '' : '<button class="btn tv-tile" data-act="quitter-tv">Quitter</button>') + '</div></div>';
async function ecranMaj(premier) {
  try {
    const [s] = await DB.sel('soirees', 'etat=in.(propositions,vote,resultat,reserve)&order=cree_le.desc&limit=1' + TF);
    const avant = S.ecranSoiree && S.ecranSoiree.id;
    S.ecranSoiree = s || null;
    if (premier) S.ecranVue = s ? 'soiree' : 'plats';
    if (s && s.id !== avant && !premier && S.ecranVue !== 'chercher') S.ecranVue = 'soiree';
    if (S.ecranVue === 'chercher' && !premier) return;
    if (S.ecranVue === 'soiree' && s) return ecranSoiree(s.id);
    if (premier || !s && S.ecranVue === 'soiree') { S.ecranVue = 'plats'; ecranPlats(); }
  } catch (e) { console.warn(e); }
}
// Grand écran : plusieurs plateformes à la fois (et le gratuit, la location) ; résultats rafraîchis après un court délai
function ecranBasculer(el, f) {
  const E = S.ecranSel = S.ecranSel || { ids: [], gratuit: false, loc: false };
  f(E); S.ecranVue = 'plats';
  const z = document.querySelector('.plats'), act = el.dataset.act, id = el.dataset.id;
  if (z) { z.outerHTML = plateformesHtml(true); const b = document.querySelector('.plats [data-act="' + act + '"]' + (id ? '[data-id="' + id + '"]' : '')); if (b) b.focus(); }
  clearTimeout(S.platT); S.platT = setTimeout(() => vuePlateforme(selPlat(E.ids, E.gratuit, E.loc), $('#platv'), true, true), 700);
}
// Grand écran, « Pour nous » : qui regarde, films ou séries, puis trois rangées (envies dispo, ça pourrait vous plaire, récents chez nous)
function ecranPlats() {
  S.ecranSig = ''; S.plat = null; S.pnType = S.pnType || 'movie';
  const tt = S.pnType === 'tv';
  app.innerHTML = ecranTop('plats') + '<div id="pn-qui">' + quiHtml(true) + '</div>' +
    '<div class="crit-type"><button class="tv-tile' + (tt ? '' : ' on') + '" data-act="pn-type" data-k="movie">Films</button><button class="tv-tile' + (tt ? ' on' : '') + '" data-act="pn-type" data-k="tv">Séries</button></div>' +
    '<div id="platv"><div class="loader">…</div></div>';
  chargerPourNous(true);
}
async function chargerPourNous(focus) {
  const el = $('#platv'); if (!el) return;
  const jeton = S.pnJeton = (S.pnJeton || 0) + 1;
  try {
    await Promise.all([loadProviders().catch(() => {}), chargerFam()]);
    const sel = selPlat(S.abos, true, false);
    const d = S.pnType === 'tv' ? await donneesSeriesPN() : await donneesPlateforme(sel);
    if (jeton !== S.pnJeton || !$('#platv')) return;
    el.innerHTML = rangee('Vos envies dispo ce soir', d.liste, true, '') + rangee('Ça pourrait vous plaire', d.pourVous, true, '') + rangee(S.pnType === 'tv' ? 'Nouvelles séries chez nous' : 'Récents chez nous', d.recents, true, '') +
      (d.liste.length + d.pourVous.length + d.recents.length ? '' : '<p class="muted">Rien à proposer pour ces présents : essayez le Vidéoclub.</p>');
    if (focus) { const t = el.querySelector('.tv-tile.poster'); if (t) t.focus(); }
  } catch (e) { el.innerHTML = '<div class="err">' + esc(e.message) + '</div>'; }
}
async function donneesSeriesPN() {
  const qui = [...(S.qui || [])], abos = S.abos.join('|');
  const env = qui.length ? await DB.sel('liste_series', 'statut=eq.envie&profil_id=in.(' + qui.join(',') + ')&select=profil_id,tmdb_id,series(*)') : [];
  const par = {};
  env.filter(r => r.series && dispo({ offres: r.series.offres })).forEach(r => { (par[r.tmdb_id] = par[r.tmdb_id] || { s: r.series, p: [] }).p.push(r.profil_id); });
  const liste = Object.values(par).sort((a, b) => b.p.length - a.p.length).map(x => ({ id: x.s.tmdb_id, media_type: 'tv', title: x.s.titre, poster_path: x.s.affiche, badge: noms(x.p) }));
  const F = S.ecranFam || {}, vuPar = id => ((F['tv' + id] || {}).vu || []).some(p => qui.includes(p));
  const base = { watch_region: 'FR', with_watch_providers: abos, with_watch_monetization_types: 'flatrate|free|ads', 'vote_count.gte': 20, sort_by: 'popularity.desc' };
  const pages = await Promise.all([1, 2, 3, 4, 5].map(pg => TMDB('/discover/tv', { ...base, page: pg }).catch(() => ({}))));
  const vivier = dedupe(pages.flatMap(r => r.results || [])).map(m => ({ ...m, media_type: 'tv', title: m.name, release_date: m.first_air_date })).filter(m => !par[m.id] && !vuPar(m.id));
  const A = await affinites(qui, true).catch(() => null);
  // les séries recommandées à partir de vos séries, si elles sont sur nos plateformes
  const recos = A ? Object.values(A.items).sort((a, b) => b.n - a.n).slice(0, 40).map(m => ({ ...m, media_type: 'tv', title: m.name, release_date: m.first_air_date })).filter(m => !par[m.id] && !vuPar(m.id)) : [];
  const dispoRec = [];
  await Promise.all(recos.map(async m => { try { const o = await offresFilm(m.id, true); if (dispo({ offres: o })) dispoRec.push(m); } catch (e) { /* rien */ } }));
  const recent = m => m.first_air_date && Date.parse(m.first_air_date) > Date.now() - 548 * 864e5;
  const recents = ordreTournant(vivier.filter(recent)).slice(0, 18).map(m => ({ ...m, badge: String(m.first_air_date).slice(0, 4) }));
  const candidats = dedupe(dispoRec.concat(vivier.filter(m => A && (A.rec.has(m.id) || affinite(m) > 0.2)))).filter(m => !recents.some(r => r.id === m.id));
  const pourVous = ordreTournant(candidats.length >= 6 ? candidats : candidats.concat(vivier.filter(m => !recents.some(r => r.id === m.id)))).slice(0, 18).map(m => ({ ...m, badge: String(m.first_air_date || '').slice(0, 4) }));
  return { liste, pourVous, recents };
}
async function ecranSoiree(id) {
  const D = await chargerSoiree(id), s = D.s;
  if (!s) return;
  const sig = JSON.stringify([s.etat, s.tour, s.devoile, s.gagnant_tmdb, D.props.map(p => p.tmdb_id), D.votes.length, D.tirages.length, S.ecranVue]);
  if (sig === S.ecranSig) return;
  S.ecranSig = sig; S.ecranD = D;
  const titre = s.titre || 'Soirée films';
  let h = ecranTop('soiree') + '<div class="small" style="letter-spacing:3px;text-transform:uppercase;margin-top:18px">' + esc(titre) + (s.date_prevue ? ' · ' + esc(fmtQuand(s.date_prevue)) : '') + '</div>';
  const orgaTV = true;   // sur le grand écran, celui qui tient la télécommande peut dévoiler et ouvrir le vote
  if (s.etat === 'propositions' && s.films_secrets && !s.devoile) {
    const manquent = D.parts.filter(pid => s.formule === 'trois_films' ? pid === s.proposeur_id && D.props.length < 3 : !D.props.some(p => p.profil_id === pid));
    h += '<h2 class="ecran-h">' + D.props.length + ' films incognito</h2><div class="tv-grid">' + D.props.map(p => '<div class="poster tv-tile ecran-secret"><span>?</span><div class="t">' + av(profil(p.profil_id)) + '</div></div>').join('') + '</div>' +
      (manquent.length ? '<p class="ecran-att">On attend ' + manquent.map(id => av(profil(id)) + ' ' + esc(profil(id).nom)).join(', ') + '</p>' : '') +
      (orgaTV && D.props.length > 1 ? '<button class="btn red tv-tile ecran-ba" data-act="devoiler">Dévoiler les films</button>' : '');
  } else if (s.etat === 'propositions' && s.films_secrets) {
    h += '<h2 class="ecran-h">Place aux bandes-annonces</h2><div class="ecran-affs">' + D.props.map(p => { const f = S.films[p.tmdb_id] || {}; return '<div class="ecran-aff">' + poster(f.affiche, 'w342') + '<div class="t">' + esc(f.titre) + '</div>' + (f.duree ? '<div class="d">' + duree(f.duree) + '</div>' : '') + '</div>'; }).join('') + '</div>' +
      '<div class="row" style="gap:16px;margin-top:16px"><button class="btn red tv-tile ecran-ba" data-act="ba-lancer">▶ Voir les bandes-annonces</button>' +
      (orgaTV ? '<button class="btn tv-tile ecran-ba" data-act="ouvrir-vote">Ouvrir le vote</button>' : '') + '</div>';
  } else if (s.etat === 'propositions') {
    const manquent = D.parts.filter(pid => s.formule === 'trois_films' ? pid === s.proposeur_id && D.props.length < 3 : !D.props.some(p => p.profil_id === pid));
    h += '<h2 class="ecran-h">Les films arrivent…</h2><div class="tv-grid">' + D.props.map(p => { const f = S.films[p.tmdb_id] || {};
      return '<div class="poster tv-tile">' + poster(f.affiche, 'w342') + '<div class="t">' + esc(f.titre) + (f.duree ? ' · ' + duree(f.duree) : '') + '</div></div>'; }).join('') + '</div>' +
      (manquent.length ? '<p class="ecran-att">On attend ' + manquent.map(id => av(profil(id)) + ' ' + esc(profil(id).nom)).join(', ') + '</p>' : '');
  } else if (s.etat === 'vote') {
    const cands = candidatsDe(D), att = Logic.votantsAttendus(s, D.parts, cands);
    const ont = new Set(D.votes.filter(v => v.tour === s.tour).map(v => v.votant_id));
    const nom = id => esc(profil(id).nom.replace(/_test$/, ''));
    h += '<h2 class="ecran-h">' + (s.tour > 1 ? 'Égalité : on revote entre ' + cands.length + ' films' : 'Place aux bandes-annonces') + '</h2>' +
      '<div class="ecran-cols"><div><div class="ecran-affs">' + cands.map(p => { const f = S.films[p.tmdb_id] || {}; return '<div class="ecran-aff">' + poster(f.affiche, 'w342') + '<div class="t">' + esc(f.titre) + '</div>' + (f.duree ? '<div class="d">' + duree(f.duree) + '</div>' : '') + '</div>'; }).join('') + '</div>' +
      '<button class="btn red tv-tile ecran-ba" data-act="ba-lancer">▶ Voir les bandes-annonces</button></div>' +
      '<div class="ecran-votants"><h3>Qui vote</h3>' + att.map(id => '<div class="' + (ont.has(id) ? 'fait' : '') + '">' + av(profil(id)) + '<span>' + nom(id) + '</span><b>' + (ont.has(id) ? '✓ a voté' : 'attend') + '</b></div>').join('') +
      '<p class="small">Votez sur vos téléphones</p>' + ((S.revAttendu = s.id), '') +
      (att.every(id => ont.has(id)) ? '<button class="btn red tv-tile ecran-rev" data-act="tv-depouiller">Révéler le résultat</button>'
        : ont.size ? '<button class="btn tv-tile ecran-rev" data-act="tv-depouiller">Révéler sans attendre ' + att.filter(id => !ont.has(id)).map(nom).join(', ') + '</button>' : '') + '</div></div>';
  } else if (s.etat === 'resultat') {
    const f = S.films[s.gagnant_tmdb] || {}, r = s.resultat || {};
    // la révélation se joue une fois par soirée sur cet écran (bouton pour la rejouer)
    // l'animation ne se joue qu'au moment même de la révélation (l'écran affichait le vote juste avant), ou sur demande
    let deja = S.revAttendu !== s.id; S.revAttendu = null;
    if (S.revRejouer) { deja = false; S.revRejouer = false; }
    const fin = (r.final && r.final.length ? r.final : [{ id: null, points: null, rang: 1, tmdb_id: s.gagnant_tmdb, profil_id: s.gagnant_profil }]);
    // les votes de chaque film (dernier tour), affichés un par un sous l'affiche, une seconde d'écart
    const tourF = Math.max(0, ...D.votes.map(v => v.tour || 0));
    const votesDe = c => c.id ? D.votes.filter(v => v.proposition_id === c.id && (v.tour || 0) === tourF && v.points > 0).sort((a, b) => b.points - a.points) : [];
    const vts = fin.map(votesDe), maxV = Math.max(0, ...vts.map(v => v.length));
    const n = fin.length, depart = [];   // le dernier d'abord, le gagnant en dernier ; chaque film laisse le temps à ses votes
    for (let i = n - 1, t = .4; i >= 0; i--) { depart[i] = t; t += 1.4 + vts[i].length; }
    const dl = i => depart[i];
    const largeur = Math.min(19, (165 - 2.4 * (n - 1)) / (n + .47));   // tous les films tiennent sur la largeur
    h += '<div class="tv-podium' + (deja ? ' deja' : '') + '"><div class="pod-affs" style="--w:' + largeur.toFixed(2) + 'vh">' + fin.map((c, i) => { const g = S.films[c.tmdb_id] || {};
      return '<div class="pod' + (i === 0 ? ' p1' : '') + '" style="animation-delay:' + dl(i) + 's">' + poster(g.affiche, i === 0 ? 'w500' : 'w342') +
        '<div class="pod-t"><b>' + (i === 0 ? 'Le film du soir' : (c.rang || i + 1) + (c.rang === 1 ? 'er' : 'e')) + (c.points != null ? ' · ' + c.points + ' pts' : '') + '</b><span>' + esc(g.titre || '') + '</span><small>' + esc(profil(c.profil_id).nom.replace(/_test$/, '')) + '</small></div>' +
        (maxV ? '<div class="pod-v" style="min-height:' + (maxV * 2.7) + 'vh">' + vts[i].map((v, k) => '<div style="animation-delay:' + (dl(i) + 1.1 + k) + 's">' + av(profil(v.votant_id)) + '<span>' + esc(profil(v.votant_id).nom.replace(/_test$/, '')) + '</span><b>' + v.points + '</b></div>').join('') + '</div>' : '') +
        '</div>'; }).join('') + '</div>' +
      '<div class="pod-info" style="animation-delay:' + (dl(0) + 1.1 + vts[0].length) + 's"><h2>' + esc(f.titre) + '</h2><p>' + (r.impose ? 'imposé par ' : 'proposé par ') + esc(nomsProposeurs(D, s.gagnant_tmdb, s.gagnant_profil)) + (departageTxt(r) ? ' · ' + departageTxt(r) : '') + '</p>' +
      '<div class="pod-ou">' + badgeStatut(f) + (statut(f).provs || []).slice(0, 3).map(logo).join('') + '</div>' +
      '<div class="row">' + (f.video ? '<button class="btn red tv-tile" data-act="ba-gagnant">▶ Bande-annonce</button>' : '') +
      '<button class="btn tv-tile" data-act="rev-rejouer">↻ Rejouer la révélation</button></div></div></div>';
  } else if (s.etat === 'reserve') {
    const dernier = D.tirages[D.tirages.length - 1], f = dernier && !dernier.lancee_le ? S.films[dernier.tmdb_id] : null;
    h += f ? '<div class="winner tv-win" style="margin-top:20px">' + poster(f.affiche, 'w500') + '<div><div class="small" style="letter-spacing:3px;text-transform:uppercase">Tiré au sort</div><h2>' + esc(f.titre) + '</h2></div></div>'
      : '<h2 class="ecran-h">' + (D.props.length - D.tirages.length) + ' films dans la réserve</h2><p class="ecran-att">Le tirage se fait sur un téléphone.</p>';
  }
  app.innerHTML = h;
  if (!document.activeElement || document.activeElement === document.body) { const t = document.querySelector('[data-act=ba-lancer], button.tv-tile'); if (t) t.focus(); }
}
// Recherche par critères sur grand écran : sur nos plateformes, à la télécommande
// Vidéoclub : recherche par titre (où c'est dispo), discrète, au-dessus des critères
async function tvChercherTitre(q) {
  const el = $('#crit-res-t'); if (!el) return;
  if (q.trim().length < 2) { S.tvQ = ''; rechercheCriteres('t'); return; }
  S.tvQ = q; S.critRes = null; S.critSig = 'q:' + q;
  el.innerHTML = '<div class="loader">…</div>';
  try {
    const r = await TMDB('/search/multi', { query: q, include_adult: 'false' });
    if (S.tvQ !== q) return;
    const l = (r.results || []).filter(m => m.media_type === 'movie' || m.media_type === 'tv').map(m => ({ ...m, title: m.title || m.name, badge: String(m.release_date || m.first_air_date || '').slice(0, 4) }));
    const pers = (r.results || []).filter(m => m.media_type === 'person' && ['Acting', 'Directing'].includes(m.known_for_department)).slice(0, 8);
    el.innerHTML = (l.length ? '<div class="grid tv-ligne">' + l.map(tuileEcran).join('') + '</div>' : '') +
      (pers.length ? '<h3 class="tv-pers-t">Artistes</h3><div class="tv-pers">' + pers.map(x => '<button class="tv-tile tv-art" data-act="tv-artiste" data-id="' + x.id + '">' +
        (x.profile_path ? '<img src="' + IMG + 'w185' + esc(x.profile_path) + '" alt="">' : '<span class="tv-art-ph">' + esc((x.name || '?')[0]) + '</span>') + '<span>' + esc(x.name) + '</span></button>').join('') + '</div>' : '') ||
      '<p class="muted">Rien trouvé.</p>';
  } catch (e) { el.innerHTML = '<div class="err">' + esc(e.message) + '</div>'; }
}
// Grand écran : la filmographie d'un artiste, en une ligne (films et séries, les plus connus d'abord)
async function tvArtiste(id) {
  const el = $('#crit-res-t'); if (!el) return;
  el.innerHTML = '<div class="loader">…</div>';
  try {
    const p = await TMDB('/person/' + id, { append_to_response: 'movie_credits,tv_credits' });
    const vu = new Set(), l = [];
    const ajout = (x, tv) => { const k = (tv ? 'tv' : '') + x.id; if (vu.has(k) || (tv && (x.genre_ids || []).some(g => [10767, 10763, 10764].includes(g)))) return; vu.add(k);
      l.push({ ...x, media_type: tv ? 'tv' : 'movie', title: x.title || x.name, badge: String(x.release_date || x.first_air_date || '').slice(0, 4) }); };
    const mc = p.movie_credits || {}, tc = p.tv_credits || {};
    (mc.crew || []).filter(x => x.job === 'Director').forEach(x => ajout(x));
    (mc.cast || []).forEach(x => ajout(x)); (tc.cast || []).forEach(x => ajout(x, true));
    l.sort((a, b) => (b.vote_count || 0) * .02 + (b.popularity || 0) - ((a.vote_count || 0) * .02 + (a.popularity || 0)));
    el.innerHTML = '<h3 class="tv-pers-t">' + esc(p.name) + '</h3>' + (l.length ? '<div class="grid tv-ligne">' + l.slice(0, 60).map(tuileEcran).join('') + '</div>' : '<p class="muted">Rien trouvé.</p>');
    const t = el.querySelector('.tv-tile'); if (t) t.focus({ preventScroll: true });
  } catch (e) { el.innerHTML = '<div class="err">' + esc(e.message) + '</div>'; }
}
async function ecranChercher() {
  S.ecranVue = 'chercher'; S.ecranSig = ''; S.plat = null;
  await loadProviders().catch(() => {});
  S.crit = S.crit || {};
  // « Jamais vu par les présents » coché d'office (on peut le décocher pour revoir un film)
  if (!S.crit.t || !Array.isArray(S.crit.t.recomp)) S.crit.t = { genres: [], duree: [], age: [], dispo: [], plats: [], epoque: [], note: [], recomp: [], jv: true };
  app.innerHTML = ecranTop('chercher') + '<div id="pn-qui" class="vc-qui">' + quiHtml(true) + '</div><div id="crit-t"></div>';
  $('#crit-t').innerHTML = critPanel('t');
  S.focusPremier = true;   // on arrive sur la première affiche ; on remonte pour les critères
  await chargerFam().catch(() => {});
  rechercheCriteres('t');
}
// Lecteur de bandes-annonces : ordre au hasard, sans dire qui a proposé
// seq : dévoilement sur grand écran — pour chaque film, l'affiche seule puis la bande-annonce, enchaînées automatiquement
function lancerBA(liste, seq) {
  S.ba = { liste, i: 0, seq: !!seq, phase: seq ? 'intro' : 'video' };
  document.body.insertAdjacentHTML('beforeend', '<div id="ba-player"></div>');
  dessinerBA();
}
function dessinerBA() {
  const B = S.ba, el = $('#ba-player'); if (!B || !el) return;
  const f = B.liste[B.i];
  clearTimeout(B.minuteur);
  if (B.seq && B.phase === 'intro') {
    el.innerHTML = '<div class="ba-intro"><div class="ba-n">Film ' + (B.i + 1) + ' sur ' + B.liste.length + '</div>' + poster(f.affiche, 'w500') + '<h2>' + esc(f.titre) + '</h2>' + (f.duree ? '<div class="ba-n">' + duree(f.duree) + '</div>' : '') +
      (!f.video && f.resume ? '<p>' + esc(f.resume) + '</p>' : '') + '</div>';
    B.minuteur = setTimeout(() => { if (S.ba !== B) return; if (f.video) { B.phase = 'video'; dessinerBA(); } else baAller(1); }, f.video ? 4500 : 10000);
    return;
  }
  el.innerHTML = (f.video ? '<iframe src="https://www.youtube-nocookie.com/embed/' + enc(f.video) + '?autoplay=1&rel=0&hl=fr&cc_load_policy=0&enablejsapi=1&origin=' + enc(location.origin) + '" onload="baEcoute(this)" allow="autoplay; encrypted-media; fullscreen" allowfullscreen title="Bande-annonce"></iframe>'
    : '<div class="ba-vide">' + poster(f.affiche, 'w342') + '<p>Pas de bande-annonce pour ce film.</p></div>') +
    '<button class="tv-tile ba-x" data-act="ba-fermer" aria-label="Fermer">' + ico('croix') + '</button>' +
    '<div class="ba-bar">' + (B.liste.length > 1 ? '<button class="tv-tile btn" data-act="ba-prec" aria-label="Précédente"' + (B.i ? '' : ' disabled') + '>◀</button>' : '') +
    '<span>' + (B.liste.length > 1 ? '<b>' + (B.i + 1) + ' / ' + B.liste.length + '</b> · ' : '') + esc(f.titre) + '</span>' +
    (B.i < B.liste.length - 1 ? '<button class="tv-tile btn" data-act="ba-suiv" aria-label="Suivante">▶</button>' : '') + '</div>';
  const b = el.querySelector('[data-act=ba-suiv]') || el.querySelector('[data-act=ba-fermer]'); if (b) b.focus();
}
function baAller(d) {
  const B = S.ba; if (!B) return;
  const i = B.i + d;
  if (i >= B.liste.length) return fermerBA();
  if (i < 0) return;
  B.i = i; B.phase = B.seq ? 'intro' : 'video'; dessinerBA();
}
// lecteur YouTube : on suit son état pour passer au film suivant à la fin de la bande-annonce
window.baEcoute = fr => { try { fr.contentWindow.postMessage(JSON.stringify({ event: 'listening', id: 1 }), '*'); } catch (e) {} };
// sous-titres automatiques de YouTube : on les retire dès que la vidéo démarre (les VOST gardent leurs sous-titres incrustés)
const sansSousTitres = new WeakSet();
window.addEventListener('message', ev => {
  if (!/youtube/.test(ev.origin)) return;
  let d; try { d = typeof ev.data === 'string' ? JSON.parse(ev.data) : ev.data; } catch (e) { return; }
  const lecture = d && (d.event === 'onStateChange' ? d.info : d.info && d.info.playerState) === 1;
  if (lecture && ev.source && !sansSousTitres.has(ev.source)) {
    sansSousTitres.add(ev.source);
    ['captions', 'cc'].forEach(m => { try { ev.source.postMessage(JSON.stringify({ event: 'command', func: 'unloadModule', args: [m] }), '*'); } catch (e) {} });
  }
});
window.addEventListener('message', ev => {
  const B = S.ba; if (!B || !B.seq || !/youtube/.test(ev.origin)) return;
  let d; try { d = typeof ev.data === 'string' ? JSON.parse(ev.data) : ev.data; } catch (e) { return; }
  const etat = d && (d.event === 'onStateChange' ? d.info : d.info && d.info.playerState);
  if (typeof etat === 'number') B.etat = etat;
  if (etat === 0 && B.phase === 'video') baAller(1);
});
function baPause() {
  const B = S.ba, fr = $('#ba-player iframe'); if (!B || !fr) return;
  fr.contentWindow.postMessage(JSON.stringify({ event: 'command', func: B.etat === 1 ? 'pauseVideo' : 'playVideo', args: [] }), '*');
}
function fermerBA() { if (S.ba) clearTimeout(S.ba.minuteur); S.ba = null; const el = $('#ba-player'); if (el) el.remove(); S.ecranSig = ''; const fb = document.querySelector('#modal .fiche-ecran [data-act=fe-ba]'); if (fb) { fb.focus(); return; } if (S.tab === 'tv') ecranMaj(); }
document.addEventListener('keydown', ev => {
  if (!S.ba) return;
  if (ev.key === 'ArrowRight') { ev.preventDefault(); ev.stopImmediatePropagation(); baAller(1); }
  else if (ev.key === 'ArrowLeft') { ev.preventDefault(); ev.stopImmediatePropagation(); baAller(-1); }
  else if (ev.key === 'Escape' || ev.key === 'Backspace' || ev.key === 'GoBack') { ev.preventDefault(); ev.stopImmediatePropagation(); fermerBA(); }
  else if (S.ba.seq && ev.key === 'Enter' && S.ba.phase === 'video') { ev.preventDefault(); ev.stopImmediatePropagation(); baPause(); }
}, true);
// Appli Android TV (XGIMI) : navigation aux flèches de la télécommande partout, touche Retour gérée par la page
const APP_TV = /SoireeFilmsTV/.test(navigator.userAgent);
if (APP_TV) document.documentElement.classList.add('apptv');
const visible = el => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden'; };
window.retourTV = () => {
  if (S.ba) { fermerBA(); return true; }
  if (S.modalOpen) { closeModal(); return true; }
  if (S.tab !== 'tv') { location.href = location.pathname + '?tv=1'; return true; }
  return false;
};
const FOCUSABLES = 'button:not([disabled]), a[href], input, select, textarea, [data-act]:not(.sheet-bg)';
const estNatif = el => el.matches('button,a,input,select,textarea');
function plusProche(liste, cur, dir) {
  const r0 = cur.getBoundingClientRect(), c0 = { x: r0.left + r0.width / 2, y: r0.top + r0.height / 2 };
  let best = null, bd = Infinity;
  liste.forEach(t => {
    if (t === cur || t.contains(cur) || cur.contains(t)) return;
    const r = t.getBoundingClientRect(), c = { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    const dx = c.x - c0.x, dy = c.y - c0.y;
    if (dx * dir[0] + dy * dir[1] <= 5) return;
    const d = Math.abs(dir[0] ? dx : dy) + (dir[0] ? 3 : 2) * Math.abs(dir[0] ? dy : dx);
    if (d < bd) { bd = d; best = t; }
  });
  return best;
}
// Grand écran : le bandeau du haut reste fixe ; en montant ou descendant, la rangée choisie (avec son titre) se cale juste dessous,
// pour voir aussi la suivante ; à gauche / droite, on ne bouge que la rangée
// Grand écran : l'affiche choisie se place toujours au milieu de sa ligne
function centrerDansLigne(t) {
  const rg = t.closest('.rangee, .tv-ligne, .tv-pers'); if (!rg) return;
  const tr = t.getBoundingClientRect(), rr = rg.getBoundingClientRect();
  const x = rg.scrollLeft + (tr.left + tr.width / 2) - (rr.left + rg.clientLeft + rg.clientWidth / 2);
  rg.scrollTo({ left: Math.max(0, x), behavior: 'smooth' });
}
function defilerEcran(t, cur, dir) {
  const top = document.querySelector('.tv-top');
  if (top && top.contains(t)) return;
  const h = top ? top.getBoundingClientRect().bottom : 0;
  centrerDansLigne(t);
  if (dir[0]) return;
  const rg = t.closest('.rangee, .tv-ligne');
  if (cur && rg && cur.closest('.rangee, .tv-ligne') === rg) return;
  const cible = rg ? (rg.closest('.sec') || rg.closest('#crit-res-t') || rg) : t.closest('.tv-grid') ? t : null;
  if (!cible) { const r = t.getBoundingClientRect(); if (r.top < h + 10) scrollBy({ top: r.top - h - 10, behavior: 'smooth' }); else if (r.bottom > innerHeight - 10) scrollBy({ top: r.bottom - innerHeight + 10, behavior: 'smooth' }); return; }
  scrollTo({ top: Math.max(0, cible.getBoundingClientRect().top + scrollY - h - 10), behavior: 'smooth' });
}
// Grand écran : petites flèches de part et d'autre d'une ligne d'affiches, quand il reste des films à gauche ou à droite
function flechesEcran() {
  if (!PARAMS.get('tv')) return;
  document.querySelectorAll('.rangee, .tv-ligne').forEach(r => {
    const p = r.parentElement; if (!p) return;
    p.classList.add('fl-p');
    const fl = k => p.querySelector(':scope > .fl-' + k) || p.appendChild(Object.assign(document.createElement('span'), { className: 'fl fl-' + k, textContent: k === 'g' ? '‹' : '›' }));
    const g = fl('g'), dr = fl('d'), y = r.offsetTop + r.clientHeight * .42;
    g.style.top = dr.style.top = y + 'px';
    g.style.left = (r.offsetLeft - 6) + 'px'; dr.style.left = (r.offsetLeft + r.clientWidth - 40) + 'px';
    const suite = r.classList.contains('tv-ligne') && document.querySelector('#crit-res-t .crit-plus');
    g.classList.toggle('on', r.scrollLeft > 4);
    dr.classList.toggle('on', r.scrollLeft + r.clientWidth < r.scrollWidth - 4 || !!suite);
  });
}
if (PARAMS.get('tv')) {
  let flT = 0; const flPlus = () => { cancelAnimationFrame(flT); flT = requestAnimationFrame(flechesEcran); };
  document.addEventListener('scroll', flPlus, true); addEventListener('resize', flPlus);
  new MutationObserver(() => { clearTimeout(S.flM); S.flM = setTimeout(flechesEcran, 120); }).observe(document.body, { childList: true, subtree: true });
}
// Balayer une ligne (vers la gauche ou la droite) pour la masquer
(function () {
  let el = null, x0 = 0, y0 = 0, dx = 0, actif = false;
  document.addEventListener('touchstart', e => { const t = e.target.closest && e.target.closest('.swipe'); if (!t) return; el = t; x0 = e.touches[0].clientX; y0 = e.touches[0].clientY; dx = 0; actif = false; }, { passive: true });
  document.addEventListener('touchmove', e => { if (!el) return; const x = e.touches[0].clientX - x0, y = e.touches[0].clientY - y0;
    if (!actif && Math.abs(y) > Math.abs(x)) { el = null; return; }
    if (Math.abs(x) > 10) actif = true;
    if (actif) { dx = x; el.style.transition = 'none'; el.style.transform = 'translateX(' + dx + 'px)'; el.style.opacity = String(1 - Math.min(.7, Math.abs(dx) / el.offsetWidth)); } }, { passive: true });
  document.addEventListener('touchend', () => { if (!el) return; const t = el; el = null; if (!actif) return;
    t.dataset.glisse = '1'; setTimeout(() => { delete t.dataset.glisse; }, 350);
    t.style.transition = 'transform .25s, opacity .25s, max-height .3s .2s, margin .3s .2s, padding .3s .2s';
    if (Math.abs(dx) > t.offsetWidth * .35) { t.style.transform = 'translateX(' + (dx > 0 ? 110 : -110) + '%)'; t.style.opacity = '0'; masquerSwipe(t); setTimeout(() => { t.style.maxHeight = '0'; t.style.paddingTop = t.style.paddingBottom = '0'; t.style.marginTop = t.style.marginBottom = '0'; }, 220); setTimeout(() => t.remove(), 600); }
    else { t.style.transform = ''; t.style.opacity = ''; } });
  // un balayage ne doit pas ouvrir la fiche
  document.addEventListener('click', e => { const t = e.target.closest && e.target.closest('.swipe'); if (t && t.dataset.glisse) { e.stopPropagation(); e.preventDefault(); } }, true);
})();
function masquerSwipe(t) {
  if (t.dataset.sw === 'bouge') { const c = 'sf_bouge_' + S.me.id, l = JSON.parse(store.get(c) || '[]'); l.push(t.dataset.k); store.set(c, JSON.stringify(l.slice(-300)));
    document.querySelectorAll('#bouge [data-k]').forEach(x => { if (x.dataset.k === t.dataset.k) x.remove(); });
    setTimeout(() => { const z = $('#bouge'); if (z && !z.querySelector('[data-k]')) z.remove(); }, 650); }
}
// Chargements : une petite animation tirée au hasard parmi quatre (spirale, bobine, pop-corn, compte à rebours)
const ANIMS_CHARGEMENT = [
  '<svg class="ld ld-spi" viewBox="0 0 100 100" aria-hidden="true"><path d="%SPIRALE%" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round"/><circle cx="50" cy="50" r="4" fill="var(--red)"/></svg>',
  '<svg class="ld ld-bob" viewBox="4 16 96 74" aria-hidden="true"><g class="ld-roue"><circle cx="38" cy="50" r="30" fill="none" stroke="currentColor" stroke-width="4"/>' +
    [0, 72, 144, 216, 288].map(a => '<circle cx="' + (38 + 17 * Math.cos(a * Math.PI / 180)).toFixed(1) + '" cy="' + (50 + 17 * Math.sin(a * Math.PI / 180)).toFixed(1) + '" r="6.5" fill="currentColor"/>').join('') +
    '<circle cx="38" cy="50" r="4" fill="var(--red)"/></g><path d="M38 80 H98" stroke="currentColor" stroke-width="12"/><path class="ld-film" d="M38 80 H104" stroke="var(--bg,#fff)" stroke-width="4" stroke-dasharray="4 6"/></svg>',
  '<div class="ld ld-pop" aria-hidden="true"><i class="ld-grain"></i><i class="ld-flocon"><b></b><b></b><b></b><b></b></i></div>',
  '<div class="ld ld-cpt" aria-hidden="true"><i class="ld-bal"></i><i class="ld-croix"></i><span><b>5</b><b>4</b><b>3</b><b>2</b><b>1</b></span></div>'
].map(h => h.replace('%SPIRALE%', 'M52.0 50.0 L52.1 50.1 L52.2 50.2 L52.3 50.4 L52.4 50.5 L52.4 50.6 L52.5 50.8 L52.5 51.0 L52.6 51.1 L52.6 51.3 L52.6 51.5 L52.6 51.7 L52.6 51.9 L52.6 52.1 L52.5 52.3 L52.5 52.5 L52.4 52.7 L52.4 52.9 L52.3 53.1 L52.1 53.3 L52.0 53.5 L51.9 53.7 L51.7 53.9 L51.6 54.1 L51.4 54.2 L51.2 54.4 L51.0 54.6 L50.7 54.7 L50.5 54.8 L50.3 55.0 L50.0 55.1 L49.7 55.2 L49.4 55.2 L49.2 55.3 L48.9 55.4 L48.6 55.4 L48.2 55.4 L47.9 55.4 L47.6 55.4 L47.3 55.3 L47.0 55.3 L46.6 55.2 L46.3 55.1 L46.0 55.0 L45.7 54.8 L45.3 54.7 L45.0 54.5 L44.7 54.3 L44.4 54.1 L44.1 53.8 L43.8 53.6 L43.6 53.3 L43.3 53.0 L43.1 52.7 L42.9 52.3 L42.6 52.0 L42.5 51.6 L42.3 51.2 L42.1 50.8 L42.0 50.4 L41.9 50.0 L41.8 49.6 L41.7 49.1 L41.7 48.7 L41.7 48.2 L41.7 47.8 L41.7 47.3 L41.7 46.8 L41.8 46.4 L41.9 45.9 L42.1 45.4 L42.2 45.0 L42.4 44.5 L42.7 44.1 L42.9 43.6 L43.2 43.2 L43.5 42.7 L43.8 42.3 L44.1 41.9 L44.5 41.6 L44.9 41.2 L45.3 40.8 L45.8 40.5 L46.2 40.2 L46.7 39.9 L47.2 39.7 L47.8 39.5 L48.3 39.3 L48.9 39.1 L49.4 38.9 L50.0 38.8 L50.6 38.7 L51.2 38.7 L51.8 38.6 L52.4 38.7 L53.0 38.7 L53.6 38.8 L54.3 38.9 L54.9 39.0 L55.5 39.2 L56.1 39.4 L56.7 39.7 L57.3 40.0 L57.9 40.3 L58.4 40.6 L59.0 41.0 L59.5 41.4 L60.0 41.9 L60.5 42.3 L61.0 42.8 L61.5 43.4 L61.9 43.9 L62.3 44.5 L62.6 45.1 L63.0 45.8 L63.3 46.4 L63.5 47.1 L63.8 47.8 L64.0 48.5 L64.1 49.3 L64.3 50.0 L64.3 50.8 L64.4 51.5 L64.4 52.3 L64.3 53.0 L64.3 53.8 L64.1 54.6 L64.0 55.4 L63.8 56.1 L63.5 56.9 L63.2 57.6 L62.9 58.4 L62.5 59.1 L62.1 59.8 L61.7 60.5 L61.2 61.2 L60.6 61.8 L60.1 62.4 L59.5 63.0 L58.8 63.6 L58.1 64.1 L57.4 64.6 L56.7 65.1 L55.9 65.5 L55.2 65.9 L54.3 66.2 L53.5 66.5 L52.7 66.8 L51.8 67.0 L50.9 67.2 L50.0 67.3 L49.1 67.4 L48.2 67.4 L47.2 67.4 L46.3 67.3 L45.4 67.2 L44.5 67.1 L43.5 66.8 L42.6 66.6 L41.7 66.2 L40.8 65.9 L40.0 65.5 L39.1 65.0 L38.3 64.5 L37.5 63.9 L36.7 63.3 L35.9 62.7 L35.2 62.0 L34.5 61.3 L33.9 60.5 L33.2 59.7 L32.7 58.8 L32.1 58.0 L31.6 57.0 L31.2 56.1 L30.8 55.1 L30.5 54.2 L30.2 53.1 L29.9 52.1 L29.8 51.1 L29.6 50.0 L29.5 48.9 L29.5 47.8 L29.6 46.8 L29.7 45.7 L29.8 44.6 L30.0 43.5 L30.3 42.4 L30.6 41.4 L31.0 40.3 L31.5 39.3 L32.0 38.3 L32.5 37.3 L33.1 36.3 L33.8 35.4 L34.5 34.5 L35.3 33.6 L36.1 32.8 L36.9 32.0 L37.8 31.3 L38.8 30.6 L39.8 29.9 L40.8 29.3 L41.9 28.8 L42.9 28.3 L44.1 27.9 L45.2 27.5 L46.4 27.1 L47.6 26.9 L48.8 26.7 L50.0 26.6 L51.2 26.5 L52.5 26.5 L53.7 26.5 L55.0 26.7 L56.2 26.9 L57.4 27.1 L58.7 27.4 L59.9 27.8 L61.1 28.3 L62.2 28.8 L63.4 29.4 L64.5 30.0 L65.6 30.8 L66.6 31.5 L67.7 32.3 L68.6 33.2 L69.6 34.2 L70.5 35.1 L71.3 36.2 L72.1 37.3 L72.8 38.4 L73.5 39.6 L74.1 40.8 L74.6 42.0 L75.1 43.3 L75.5 44.6 L75.9 45.9 L76.2 47.3 L76.4 48.6 L76.5 50.0 L76.6 51.4 L76.6 52.8 L76.5 54.2 L76.3 55.6 L76.1 57.0 L75.8 58.4 L75.4 59.8 L75.0 61.1 L74.4 62.4 L73.8 63.8 L73.2 65.0 L72.4 66.3 L71.6 67.5 L70.8 68.7 L69.8 69.8 L68.8 70.9 L67.8 71.9 L66.7 72.9 L65.5 73.9 L64.3 74.7 L63.0 75.5 L61.7 76.3 L60.3 76.9 L58.9 77.5 L57.5 78.1 L56.1 78.5 L54.6 78.9 L53.1 79.2 L51.5 79.4 L50.0 79.6 L48.4 79.6 L46.9 79.6 L45.3 79.5 L43.8 79.3 L42.2 79.1 L40.7 78.7 L39.1 78.3 L37.6 77.8 L36.2 77.2 L34.7 76.5 L33.3 75.7 L31.9 74.9 L30.6 74.0 L29.3 73.0 L28.0 72.0 L26.8 70.9 L25.7 69.7 L24.6 68.5 L23.6 67.2 L22.6 65.8 L21.7 64.4 L20.9 62.9 L20.2 61.4 L19.5 59.9 L19.0 58.3 L18.5 56.7 L18.1 55.1 L17.8 53.4 L17.5 51.7 L17.4 50.0 L17.3 48.3 L17.3 46.6 L17.5 44.8 L17.7 43.1 L18.0 41.4 L18.4 39.7 L18.9 38.1 L19.4 36.4 L20.1 34.8 L20.9 33.2 L21.7 31.6 L22.6 30.1 L23.6 28.6 L24.7 27.2 L25.8 25.8 L27.1 24.5 L28.4 23.3 L29.7 22.1 L31.2 21.0 L32.7 20.0 L34.2 19.0 L35.8 18.1 L37.5 17.3 L39.2 16.6 L40.9 16.0 L42.7 15.5 L44.5 15.0 L46.3 14.7 L48.1 14.5 L50.0 14.3 L51.9 14.3 L53.8 14.3 L55.6 14.4 L57.5 14.7 L59.4 15.0 L61.2 15.5 L63.0 16.0 L64.9 16.6 L66.6 17.4 L68.4 18.2 L70.1 19.1 L71.7 20.1 L73.3 21.2 L74.8 22.4 L76.3 23.7 L77.7 25.0 L79.1 26.4 L80.4 27.9 L81.6 29.5 L82.7 31.1 L83.7 32.8 L84.7 34.6 L85.5 36.4 L86.3 38.2 L86.9 40.1 L87.5 42.0 L88.0 44.0 L88.3 46.0 L88.6 48.0 L88.8 50.0'));
// Chargements longs : un carton de cinéma muet avec une réplique culte ; un clic ouvre la fiche du film
const CITATIONS = [["J'aime l'odeur du napalm au petit matin.", "Apocalypse Now", 1979], ["Là où on va, on n'a pas besoin de route.", "Retour vers le futur", 1985], ["C'est à moi que tu parles ? C'est à moi que tu parles ?", "Taxi Driver", 1976], ["Je vais lui faire une offre qu'il ne pourra pas refuser.", "Le Parrain", 1972], ["Les cons, ça ose tout. C'est même à ça qu'on les reconnaît.", "Les Tontons flingueurs", 1963], ["Houston, on a un problème.", "Apollo 13", 1995], ["Maman disait toujours : la vie, c'est comme une boîte de chocolats, on ne sait jamais sur quoi on va tomber.", "Forrest Gump", 1994], ["The first rule of Fight Club is: you do not talk about Fight Club.", "Fight Club", 1999], ["Hasta la vista, baby.", "Terminator 2 : Le Jugement dernier", 1991], ["On va avoir besoin d'un plus gros bateau.", "Les Dents de la mer", 1975], ["Ah bon ? Il a pas de prénom ?", "Le Dîner de cons", 1998], ["Vous savez, moi je ne crois pas qu'il y ait de bonne ou de mauvaise situation. Moi, si je devais résumer ma vie aujourd'hui avec vous, je dirais que c'est d'abord des rencontres.", "Astérix & Obélix : Mission Cléopâtre", 2002], ["Tu vois, le monde se divise en deux catégories : ceux qui ont un pistolet chargé, et ceux qui creusent. Toi, tu creuses.", "Le Bon, la Brute et le Truand", 1966], ["Si tu veux un conseil, oublie que t'as aucune chance. On sait jamais, sur un malentendu ça peut marcher.", "Les Bronzés font du ski", 1979], ["Je crois que toi et moi on a un peu le même problème, c'est-à-dire qu'on peut pas vraiment tout miser sur notre physique… surtout toi.", "Les Bronzés font du ski", 1979], ["J'appelle pas ça voler, j'appelle ça tomber avec panache.", "Toy Story", 1995], ["La vie trouve toujours un chemin.", "Jurassic Park", 1993], ["Un grand pouvoir implique de grandes responsabilités.", "Spider-Man", 2002], ["Why so serious?", "The Dark Knight : Le Chevalier noir", 2008], ["A boy's best friend is his mother.", "Psychose", 1960], ["Tu es un sorcier, Harry.", "Harry Potter à l'école des sorciers", 2001], ["Dans l'espace, personne ne vous entend crier.", "Alien, le huitième passager", 1979], ["All work and no play makes Jack a dull boy.", "Shining", 1980], ["Le plus grand tour que le diable ait réussi, c'est de faire croire qu'il n'existait pas.", "Usual Suspects", 1995], ["What's in the box?!", "Seven", 1995], ["As far back as I can remember, I always wanted to be a gangster.", "Les Affranchis", 1990], ["I'm sorry, Dave. I'm afraid I can't do that.", "2001 : l'odyssée de l'espace", 1968], ["Here's Johnny!", "Shining", 1980], ["That rug really tied the room together.", "The Big Lebowski", 1998], ["On ne laisse pas Bébé dans un coin.", "Dirty Dancing", 1987], ["Je prendrai la même chose qu'elle.", "Quand Harry rencontre Sally", 1989], ["Au cas où je ne vous reverrais pas : bon après-midi, bonne soirée et bonne nuit !", "The Truman Show", 1998], ["Vous vous souviendrez de ce jour comme celui où vous avez failli capturer le capitaine Jack Sparrow.", "Pirates des Caraïbes : La Malédiction du Black Pearl", 2003], ["Quand les types de 130 kilos disent certaines choses, ceux de 60 kilos les écoutent.", "Un singe en hiver", 1962], ["J'ai pas de cours de prénom à recevoir de quelqu'un qui appelle ses enfants Apolin et Myrtille.", "Le Prénom", 2012], ["I'm not in danger, Skyler. I am the danger.", "Breaking Bad", 2008, "tv"], ["That's my spot.", "The Big Bang Theory", 2007, "tv"], ["Des molécules pour qu'on s'encule !", "120 battements par minute", 2017], ["Si tu vomis, vomis là-dedans.", "Wayne's World", 1992], ["This is the water, and this is the well. Drink full, and descend. The horse is the white of the eyes, and dark within.", "Twin Peaks", 1990, "tv"], ["Fire walk with me.", "Twin Peaks", 1990, "tv"], ["Bazinga!", "The Big Bang Theory", 2007, "tv"], ["Say my name.", "Breaking Bad", 2008, "tv"], ["Je s'appelle Groot.", "Les Gardiens de la Galaxie", 2014], ["On est pas bien là ? À la fraîche, décontractés du gland… Et on bandera quand on aura envie de bander.", "Les Valseuses", 1974], ["C'est une bonne situation, ça, scribe ?", "Astérix & Obélix : Mission Cléopâtre", 2002], ["Il faut que tout change pour que rien ne change.", "Le Guépard", 1963]];
// Shining : pas de carton, la phrase de Jack tapée à la machine jusqu'à remplir l'écran
function pageJack(el) { el.innerHTML = '<div class="jack" data-act="citation" data-t="Shining" data-a="1980"><pre></pre></div><span class="sr">Chargement…</span>';
  const pre = el.querySelector('pre'), ph = 'All work and no play makes Jack a dull boy.'; let txt = '', i = 0;
  const debut = () => { const r = Math.random(); return r < .3 ? '' : r < .6 ? '  ' : r < .85 ? '   ' : '    '; };
  let ligne = debut();
  const t = setInterval(() => { if (!pre.isConnected) return clearInterval(t);
    for (let k = 0, n = txt.length > 400 ? 6 : 2; k < n; k++) { ligne += ph[i++]; if (i >= ph.length) { i = 0; txt += ligne + (Math.random() < .3 ? '\n\n' : '\n'); ligne = debut(); } }
    pre.textContent = txt + ligne + '▌'; if (pre.getBoundingClientRect().bottom > innerHeight - 90) { clearInterval(t); pre.classList.add('plein'); } }, 30); }
// Les Oiseaux : des corbeaux se posent un à un sur le haut des cadres de l'appli
function oiseauxSurAppli(cadre) { const app = $('#app'); if (!app) return;
  const cands = [...app.querySelectorAll('*')].filter(e => { if (e.closest('.egg-in, .scene, .loader')) return false; const r = e.getBoundingClientRect(); return r.width > 70 && r.width < innerWidth - 20 && r.height > 36 && r.top > 70 && r.top < innerHeight - 110; });
  const bords = []; cands.forEach(e => { const r = e.getBoundingClientRect(); if (!bords.some(b => Math.abs(b.y - r.top) < 14 && Math.abs(b.x - r.left) < 40)) bords.push({ x: r.left, y: r.top, w: r.width }); });
  const posees = []; let n = 0;
  const un = () => { if (!cadre.isConnected) { posees.forEach(o => o.remove()); return; } if (n >= 28 || !bords.length) return;
    const b = bords[n % bords.length], x = b.x + 8 + Math.random() * Math.max(10, b.w - 40), y = b.y + scrollY - 21;
    const o = document.createElement('div'); o.className = 'corbeau vol'; o.innerHTML = '<svg viewBox="0 0 30 24" width="30" height="24"><ellipse cx="15" cy="14" rx="8" ry="5"/><circle cx="22" cy="9" r="3.6"/><path d="M25 8 L29 9.6 L25 10.6Z M8 14 L1 17 L3 12Z"/><path class="aile" d="M10 12 Q15 3 22 10 Q16 13 10 12Z"/><path d="M14 19 v5 M17 19 v5" stroke="#111" stroke-width="1.4"/></svg>';
    if (Math.random() < .5) o.style.setProperty('--sx', '-1');
    o.style.left = x + 'px'; o.style.top = y + 'px'; o.style.setProperty('--dx', (Math.random() < .5 ? -1 : 1) * (120 + Math.random() * 120) + 'px'); document.body.appendChild(o); posees.push(o);
    setTimeout(() => o.classList.remove('vol'), 900); n++; setTimeout(un, 220 + Math.random() * 260); };
  un(); const garde = setInterval(() => { if (!cadre.isConnected) { clearInterval(garde); posees.forEach(o => o.remove()); } }, 500); }
// Kill Bill : un coup de katana jaune tranche l'appli en deux, puis elle se recolle
function katana(cadre) { const app = $('#app'); if (!cadre.isConnected || !app || $('.kb-moitie')) return;
  const r = app.getBoundingClientRect(), W = innerWidth, H = innerHeight, x1 = W * .95, y1 = H * .12, x2 = W * .05, y2 = H * .88;
  const trait = document.createElement('div'); trait.className = 'kb-trait'; trait.innerHTML = '<svg width="' + W + '" height="' + H + '"><line x1="' + x1 + '" y1="' + y1 + '" x2="' + x2 + '" y2="' + y2 + '" stroke="#f5d000" stroke-width="9" stroke-linecap="round"/><line x1="' + x1 + '" y1="' + y1 + '" x2="' + x2 + '" y2="' + y2 + '" stroke="#fff" stroke-width="2.5" stroke-linecap="round"/></svg>'; document.body.appendChild(trait);
  const moities = [0, 1].map(n => { const m = document.createElement('div'); m.className = 'kb-moitie'; const c = app.cloneNode(true); c.removeAttribute('id'); c.style.cssText = 'position:absolute;left:' + r.left + 'px;top:' + r.top + 'px;width:' + r.width + 'px;margin:0';
    m.appendChild(c); const yA = x => y1 + (y2 - y1) / (x2 - x1) * (x - x1), a = yA(0), b = yA(W); m.style.clipPath = n ? 'polygon(0 ' + a + 'px,' + W + 'px ' + b + 'px,' + W + 'px ' + H + 'px,0 ' + H + 'px)' : 'polygon(0 0,' + W + 'px 0,' + W + 'px ' + b + 'px,0 ' + a + 'px)';
    m.style.setProperty('--tx', n ? '10px' : '-10px'); m.style.setProperty('--ty', n ? '7px' : '-7px'); return m; });
  setTimeout(() => { moities.forEach(m => document.body.appendChild(m)); app.style.visibility = 'hidden'; trait.classList.add('fin'); }, 260);
  setTimeout(() => { moities.forEach(m => m.remove()); trait.remove(); app.style.visibility = ''; }, 2300); }
// Jumanji : des lianes poussent depuis les bords de l'écran et s'enroulent vers les cadres de l'appli
function lianes(cadre) { if (!cadre.isConnected || $('.jungle')) return; const W = innerWidth, H = innerHeight, NS = 'http://www.w3.org/2000/svg';
  const cibles = [...$('#app').querySelectorAll('*')].map(e => e.getBoundingClientRect()).filter(r => r.width > 70 && r.height > 36 && r.top > 60 && r.top < H - 120);
  const sv = document.createElementNS(NS, 'svg'); sv.setAttribute('class', 'jungle'); sv.setAttribute('width', W); sv.setAttribute('height', H); document.body.appendChild(sv);
  const departs = [[0, H * .2], [0, H * .55], [0, H * .85], [W, H * .3], [W, H * .65], [W, H * .9], [W * .3, H], [W * .7, H], [W * .15, 60], [W * .85, 60]];
  departs.forEach(([x, y], i) => { const c = cibles.length ? cibles[(i * 7) % cibles.length] : { left: W / 2, top: H / 2, width: 0 }, tx = c.left + (x < W / 2 ? 0 : c.width), ty = c.top;
    const mx = (x + tx) / 2 + (Math.random() - .5) * 120, my = (y + ty) / 2 + (Math.random() - .5) * 120, d = 'M' + x + ' ' + y + ' Q' + mx + ' ' + my + ' ' + tx + ' ' + ty + ' q' + (x < W / 2 ? 18 : -18) + ' -16 ' + (x < W / 2 ? 30 : -30) + ' 4 q-8 14 -18 4';
    const p = document.createElementNS(NS, 'path'); p.setAttribute('d', d); p.setAttribute('class', 'liane'); p.style.animationDelay = (i * .12) + 's'; sv.appendChild(p);
    const L = p.getTotalLength(); for (let k = 40; k < L; k += 34 + Math.random() * 20) { const q = p.getPointAtLength(k), q2 = p.getPointAtLength(Math.min(L, k + 1)), a = Math.atan2(q2.y - q.y, q2.x - q.x) * 180 / Math.PI + (k % 2 ? 60 : -60);
      const f = document.createElementNS(NS, 'path'); f.setAttribute('d', 'M0 0 Q7 -6 16 0 Q7 6 0 0Z'); f.setAttribute('class', 'feuille'); f.setAttribute('transform', 'translate(' + q.x + ' ' + q.y + ') rotate(' + a + ')'); f.style.animationDelay = (i * .12 + k / L * 2.2) + 's'; sv.appendChild(f); } });
  const g = setInterval(() => { if (!cadre.isConnected) { clearInterval(g); sv.classList.add('fin'); setTimeout(() => sv.remove(), 800); } }, 400); }
// Scènes animées de films (comme Shining) : dessinées à la main, un clic ouvre la fiche du film
function sceneBtn(t, a, inner, cls) { return '<button class="scene ' + (cls || '') + '" data-act="citation" data-t="' + esc(t) + '" data-a="' + a + '" aria-label="' + esc(t) + '">' + inner + '</button><span class="sr">Chargement…</span>'; }
function boucle(el, ms, f) { const t = setInterval(() => { if (!el.isConnected) return clearInterval(t); f(); }, ms); }
const SCENES = [
  el => { const P = (u, v) => { const y = 118 + 82 * v * v * .35 + 82 * v * .65, l = 52 - 52 * v, r = 248 + 52 * v; return (l + (r - l) * u).toFixed(1) + ' ' + y.toFixed(1); };
    let sol = ''; const nz = 7, nb = 9;
    for (let b = 0; b < nb; b++) { if (b % 2) continue; const v0 = b / nb, v1 = (b + 1) / nb, amp = .5 / nb, pts = [], bas = [];
      for (let i = 0; i <= nz * 2; i++) { const u = i / (nz * 2), z = (i % 2) * amp; pts.push(P(u, Math.min(1, v0 + z))); bas.push(P(u, Math.min(1, v1 + z))); }
      sol += '<path d="M' + pts.join(' L') + ' L' + bas.reverse().join(' L') + 'Z" fill="#f2efe6"/>'; }
    const plis = Array.from({ length: 16 }, (_, i) => '<rect x="' + (i * 19 - 4) + '" y="0" width="12" height="122" fill="#5e0a10" opacity=".55" class="sc-pli" style="animation-delay:' + (-i * .37) + 's"/>').join('');
    el.innerHTML = sceneBtn('Twin Peaks', 1990, '<div class="sc-rouge"><svg viewBox="0 0 300 200"><defs><linearGradient id="scRideau" x1="0" x2="1"><stop offset="0" stop-color="#7d0c14"/><stop offset=".5" stop-color="#b5121b"/><stop offset="1" stop-color="#7d0c14"/></linearGradient></defs><rect width="300" height="122" fill="url(#scRideau)"/><g class="sc-plis">' + plis + '</g><path d="M0 118 H300 V200 H0Z" fill="#1a1414"/>' + sol + '<rect class="sc-vacille" width="300" height="200" fill="#000"/></svg><p></p></div>', 'scene-tp');
    const p = el.querySelector('.sc-rouge p'), ph = 'Fire walk with me.'; let i = 0, sens = 1, pause = 0;
    boucle(p, 110, () => { if (pause) { pause--; return; } if (sens === 1) { i++; p.textContent = ph.slice(0, i); if (i >= ph.length) { sens = -1; pause = 12; } } else { p.textContent = [...ph].reverse().join(''); p.classList.add('envers'); sens = 0; pause = 22; } if (sens === 0 && !pause) { p.classList.remove('envers'); i = 0; sens = 1; p.textContent = ''; } }); },
  el => { el.innerHTML = sceneBtn('Kill Bill : Volume 1', 2003, '<svg viewBox="0 0 300 90"><g class="sc-katana"><path d="M70 47 L262 40 Q276 41 284 46 Q272 47 262 48 L70 51Z" fill="#d9dde2" stroke="#8a9096" stroke-width=".8"/><path d="M70 49 L262 44" stroke="#fff" stroke-width=".8" opacity=".8"/><rect x="62" y="40" width="7" height="18" rx="2" fill="#1a1a1a"/><path d="M14 46 L62 45 L62 53 L14 54Z" fill="#111"/>' + [0, 1, 2, 3, 4, 5].map(k => '<path d="M' + (18 + k * 7.5) + ' 45 l5 9 M' + (23 + k * 7.5) + ' 45 l-5 9" stroke="#f5d000" stroke-width="2"/>').join('') + '</g></svg>', 'scene-kb');
    setTimeout(() => katana(el), 900); },
  el => { el.innerHTML = sceneBtn('Jumanji', 1995, '<svg viewBox="0 0 300 110"><g class="sc-boite"><rect x="80" y="30" width="140" height="60" rx="4" fill="#5b3a1e" stroke="#2e1c0c" stroke-width="3"/><rect x="88" y="38" width="124" height="44" rx="2" fill="none" stroke="#8a5f33" stroke-width="2"/><path d="M80 30 h14 v8 h-6 v-2 h-8z M220 30 h-14 v8 h6 v-2 h8z M80 90 h14 v-8 h-6 v2 h-8z M220 90 h-14 v-8 h6 v2 h8z" fill="#c9a04a"/><circle cx="150" cy="60" r="12" fill="#2f5a2a" stroke="#c9a04a" stroke-width="2"/><path d="M150 50 q4 10 0 20 q-4 -10 0 -20z" fill="#7fb35a"/></g></svg>', 'scene-kb');
    setTimeout(() => lianes(el), 500); },
  el => { el.innerHTML = sceneBtn('Les Oiseaux', 1963, '<svg viewBox="0 0 300 200"><rect width="300" height="200" fill="#c9ced2"/><rect y="160" width="300" height="40" fill="#8b8f7c"/><g stroke="#5d5048" stroke-width="5" fill="none"><path d="M70 160 L95 70 L120 160 M180 160 L205 70 L230 160 M95 70 H205 M82 115 H218"/></g><g class="sc-perch"></g></svg>');
    const pe = el.querySelector('.sc-perch'), places = [[110, 70], [130, 70], [150, 70], [170, 70], [190, 70], [100, 115], [125, 115], [160, 115], [185, 115], [205, 115], [120, 70], [140, 70], [180, 70]];
    let i = 0; const oiseau = (x, y) => '<g class="sc-ois" transform="translate(' + (x - 7) + ' ' + (y - 13) + ') scale(.5)"><ellipse cx="15" cy="14" rx="8" ry="5"/><circle cx="22" cy="9" r="3.6"/><path d="M25 8 L29 9.6 L25 10.6Z M8 14 L1 17 L3 12Z"/><path d="M14 19 v5 M17 19 v5" stroke="#111" stroke-width="1.4"/></g>';
    boucle(pe, 280, () => { if (i < places.length) pe.insertAdjacentHTML('beforeend', oiseau(...places[i])); i++; if (i === 6) oiseauxSurAppli(pe); }); },
  el => { el.innerHTML = sceneBtn('Mission : Impossible', 1996, '<svg viewBox="0 0 300 110"><path class="sc-corde" d="M8 60 C60 30 90 90 150 55 S240 20 292 50" fill="none" stroke="none"/><g class="sc-pts"></g><g class="sc-feu-m"><circle r="9" fill="#ffb02e" opacity=".35" class="sc-etinc"/><circle r="4" fill="#fff3b0"/>' + [0, 1, 2, 3, 4, 5].map(k => '<circle class="sc-escar" style="--a:' + (k * 60) + 'deg;animation-delay:' + (k * .07) + 's" r="1.3" fill="#ffb02e"/>').join('') + '</g></svg>', 'scene-mi');
    const c = el.querySelector('.sc-corde'), g = el.querySelector('.sc-feu-m'), L = c.getTotalLength(), pts = [], zp = el.querySelector('.sc-pts'), t0 = performance.now();
    for (let d = 0; d <= L; d += 6) { const q = c.getPointAtLength(d); zp.insertAdjacentHTML('beforeend', '<circle cx="' + q.x.toFixed(1) + '" cy="' + q.y.toFixed(1) + '" r="1.9"/>'); pts.push(d / L); }
    const ds = [...zp.children];
    const pas = () => { if (!c.isConnected) return; const k = (performance.now() - t0) % 5500 / 5000, kk = Math.min(1, k), pt = c.getPointAtLength(L * kk);
      g.setAttribute('transform', 'translate(' + pt.x + ' ' + pt.y + ')'); g.style.opacity = k > 1 ? 0 : 1; ds.forEach((d, n) => d.style.opacity = pts[n] < kk ? 0 : 1); requestAnimationFrame(pas); }; requestAnimationFrame(pas); },
  el => { el.innerHTML = sceneBtn('Seven', 1995, '<svg viewBox="0 0 300 200"><defs><linearGradient id="scCielS" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#c8c3a8"/><stop offset="1" stop-color="#e7dfbf"/></linearGradient></defs><rect width="300" height="200" fill="url(#scCielS)"/><g class="sc-zoom"><path d="M0 118 H300 V200 H0Z" fill="#c9a95c"/><path d="M0 118 H300" stroke="#a88a44"/>' + [[40, 1], [120, .55], [190, .35], [240, .22]].map(([x, k]) => '<g transform="translate(' + x + ' 118) scale(' + k + ')" stroke="#555" stroke-width="2.4" fill="none"><path d="M-14 0 L-4 -90 L4 -90 L14 0 M-10 -30 H10 M-7 -60 H7 M-11 -30 L7 -60 M11 -30 L-7 -60 M-26 -78 H26 M-20 -70 H20 M-26 -78 v8 M26 -78 v8"/></g>').join('') + '<path d="M40 40 Q80 60 120 68 Q155 74 190 80 Q215 84 240 98" stroke="#666" stroke-width=".8" fill="none"/><g transform="translate(150 150)"><path d="M-14 -10 L14 -10 L18 -4 L-10 -4Z" fill="#c79a5a"/><rect x="-14" y="-10" width="28" height="0" /><path d="M-10 -4 H18 V12 H-10Z" fill="#b5844a"/><path d="M-14 -10 L-10 -4 V12 L-14 6Z" fill="#9c6f3c"/><path d="M4 -4 V12" stroke="#d8b07a" stroke-width="3"/></g></g></svg>'); },
  el => { el.innerHTML = sceneBtn('2001 : l\'odyssée de l\'espace', 1968, '<svg viewBox="0 0 300 200"><defs><radialGradient id="scSoleil"><stop offset="0" stop-color="#fffbe6"/><stop offset=".25" stop-color="#ffe08a"/><stop offset="1" stop-color="#ffb347" stop-opacity="0"/></radialGradient><linearGradient id="scAube" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#05060c"/><stop offset=".7" stop-color="#1c2340"/><stop offset="1" stop-color="#6b4a3a"/></linearGradient></defs><rect width="300" height="200" fill="url(#scAube)"/><circle class="sc-soleil" cx="150" cy="70" r="40" fill="url(#scSoleil)"/><path class="sc-lune" d="M150 26 a16 16 0 1 0 0.1 0 a12 12 0 1 1 -0.1 0z" fill="#e8e8f0" opacity=".85"/><path d="M0 170 Q150 150 300 170 V200 H0Z" fill="#2a1f1a"/><rect x="136" y="92" width="28" height="70" fill="#050505" stroke="#222"/></svg>'); },
  el => { el.innerHTML = sceneBtn('La Haine', 1995, '<div class="sc-haine"><svg viewBox="0 0 300 200" preserveAspectRatio="none"><rect width="300" height="200" fill="#e9e6df"/>' + [0, 1, 2, 3, 4, 5, 6].map(i => '<rect x="' + (i * 46 - 8) + '" y="0" width="40" height="200" fill="#cfd3d6" stroke="#9aa1a6"/>').join('') + [30, 75, 120, 165].map(y => '<path d="M0 ' + y + ' H300" stroke="#9aa1a6" stroke-width="3"/>').join('') + '</svg><p></p></div>');
    const z = el.querySelector('.sc-haine'), p = z.querySelector('p');
    const chute = () => { if (!z.isConnected) return; p.innerHTML = ''; const b = z.getBoundingClientRect(), t0 = performance.now(), D = 7000, vol = [];
      for (let n = 0; n < 3; n++) { const h = document.createElement('div'); h.className = 'sc-phrase'; h.textContent = 'Jusqu\'ici tout va bien…'; h.style.opacity = 0; document.body.appendChild(h); vol.push(h); }
      const y0 = b.top + 20, y1 = innerHeight + 40, x0 = b.left + 14;
      const pas = now => { if (!z.isConnected) { vol.forEach(h => h.remove()); return; } let fini = true;
        vol.forEach((h, n) => { const k = Math.max(0, Math.min(1, (now - t0 - n * 1600) / D)); if (k < 1) fini = false;
          h.style.opacity = k > 0 && k < 1 ? 1 : 0;
          h.style.transform = 'translate(' + (x0 + n * 18 + Math.sin(k * 3 + n) * 14) + 'px,' + (y0 + (y1 - y0) * (k * k * .35 + k * .65)) + 'px) rotate(' + (Math.sin(k * 4 + n) * 6 + k * (n % 2 ? -14 : 12)) + 'deg)'; });
        if (!fini) requestAnimationFrame(pas); else { vol.forEach(h => h.remove()); p.innerHTML = '<b>Mais l\'important, c\'est pas la chute, c\'est l\'atterrissage.</b>'; setTimeout(chute, 4000); } };
      requestAnimationFrame(pas); };
    setTimeout(chute, 300); },
  el => { el.innerHTML = sceneBtn('Shining', 1980, '<svg viewBox="0 0 300 200"><defs><pattern id="scPapier" width="20" height="20" patternUnits="userSpaceOnUse"><rect width="20" height="20" fill="#c8b08a"/><path d="M10 2 L13 10 L10 18 L7 10 Z" fill="#b39468"/></pattern><linearGradient id="scSang" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#b3110f"/><stop offset="1" stop-color="#5e0505"/></linearGradient></defs><rect width="300" height="200" fill="url(#scPapier)"/><rect y="176" width="300" height="24" fill="#6b4a2e"/><rect x="88" y="28" width="124" height="150" fill="#3a2716"/><rect x="96" y="36" width="108" height="142" fill="#2a1c10"/><rect x="99" y="40" width="50" height="138" fill="#b5451f"/><rect x="151" y="40" width="50" height="138" fill="#b5451f"/><path d="M104 46 h40 v126 h-40z M156 46 h40 v126 h-40z" fill="none" stroke="#8e3316" stroke-width="2"/><path d="M118 14 h64 l-8 14 h-48z" fill="#3a2716"/><circle cx="150" cy="21" r="3" fill="#f2c94c"/>' +
    '<g fill="url(#scSang)"><rect class="sc-filet" x="147" y="40" width="6" height="138"/><rect class="sc-filet f2" x="96" y="60" width="4" height="118"/><rect class="sc-filet f3" x="200" y="70" width="4" height="108"/><ellipse class="sc-flaque" cx="150" cy="182" rx="80" ry="8"/><path class="sc-vague-s" d="M0 30 Q25 10 50 26 T100 22 T150 28 T200 18 T250 26 T300 20 V240 H0Z"/></g></svg>');
    const fr = el.querySelector('.scene'), v = document.createElement('div'); v.className = 'sang-ecran'; v.innerHTML = '<svg viewBox="0 0 300 600" preserveAspectRatio="none"><defs><linearGradient id="scSangE" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#b3110f"/><stop offset="1" stop-color="#5e0505"/></linearGradient></defs><path d="M0 30 Q25 6 50 24 T100 20 T150 28 T200 14 T250 26 T300 18 V600 H0Z" fill="url(#scSangE)"/></svg>'; document.body.appendChild(v);
    const g = setInterval(() => { if (!fr.isConnected) { clearInterval(g); v.remove(); } }, 400); },
  el => { el.innerHTML = sceneBtn('The Big Bang Theory', 2007, '<div class="sc-penny"><svg viewBox="0 0 300 200"><rect width="300" height="200" fill="#d9c9a8"/><rect y="182" width="300" height="18" fill="#8a6a48"/><g class="sc-porte"><rect x="105" y="22" width="90" height="160" fill="#7a4b2a" stroke="#4e2f19" stroke-width="3"/><rect x="117" y="36" width="66" height="58" fill="none" stroke="#5c3820" stroke-width="2"/><rect x="117" y="106" width="66" height="62" fill="none" stroke="#5c3820" stroke-width="2"/><text x="150" y="70" text-anchor="middle" font-family="Georgia,serif" font-size="16" font-weight="700" fill="#e8c873">4B</text><circle cx="182" cy="104" r="4" fill="#e8c873"/></g></svg><p></p></div>', 'scene-penny');
    const z = el.querySelector('.sc-penny'), p = z.querySelector('p'), seq = ['Knock', 'Knock knock', 'Knock knock knock,', 'Knock knock knock, Penny.']; let n = 0;
    boucle(z, 520, () => { const i = n % 15, tour = Math.floor(i / 5), pas = i % 5; if (pas < 4) { if (pas < 3) { z.classList.remove('toc'); void z.offsetWidth; z.classList.add('toc'); } p.innerHTML = (tour ? '<span>' + ('Knock knock knock, Penny.<br>').repeat(tour) + '</span>' : '') + seq[pas]; } n++; }); },
  el => { el.innerHTML = sceneBtn('Inception', 2010, '<svg viewBox="0 0 300 200"><defs><clipPath id="scCone"><path d="M150 168 L120 104 Q150 92 180 104 Z"/></clipPath><linearGradient id="scMet" x1="0" x2="1"><stop offset="0" stop-color="#5d636b"/><stop offset=".45" stop-color="#d4d8dd"/><stop offset="1" stop-color="#4a4f56"/></linearGradient></defs><rect width="300" height="200" fill="#2a2520"/><rect y="150" width="300" height="50" fill="#5a3d27"/><path d="M0 150 H300" stroke="#3b281a" stroke-width="2"/><ellipse cx="150" cy="170" rx="30" ry="5" fill="#000" opacity=".45"/><g class="sc-toupie"><path d="M150 168 L120 104 Q150 92 180 104 Z" fill="url(#scMet)"/><g clip-path="url(#scCone)"><rect class="sc-reflet" x="147" y="90" width="5" height="80" fill="#fff" opacity=".75"/></g><ellipse cx="150" cy="103" rx="30" ry="8" fill="#d8dce1" stroke="#7b8088"/><rect x="146" y="70" width="8" height="34" rx="3" fill="url(#scMet)"/></g></svg>'); },
  el => { el.innerHTML = sceneBtn('Jurassic Park', 1993, '<svg viewBox="0 0 300 200"><rect width="300" height="200" fill="#17201b"/><path d="M0 170 H300 V200 H0Z" fill="#2c2620"/><g class="sc-verre"><path d="M118 95 L182 95 L177 170 L123 170 Z" fill="#7fb0c8" opacity=".45"/><path d="M114 55 L186 55 L177 170 L123 170 Z" fill="#cfe6f2" fill-opacity=".12" stroke="#d6e8f1" stroke-width="2"/><ellipse cx="150" cy="95" rx="32" ry="6" fill="#a9d1e3" opacity=".7"/>' + [0, 1, 2].map(i => '<ellipse class="sc-rid" style="animation-delay:' + (i * .14) + 's" cx="150" cy="95" rx="4" ry="1" fill="none" stroke="#fff" stroke-width="1.2" vector-effect="non-scaling-stroke"/>').join('') + '</g></svg>'); },
  el => { el.innerHTML = '<div class="jack matrix" data-act="citation" data-t="Matrix" data-a="1999" role="button" aria-label="Matrix"><canvas></canvas></div><span class="sr">Chargement…</span>';
    const cv = el.querySelector('canvas'), cx = cv.getContext('2d'), W = cv.width = cv.offsetWidth || 300, H = cv.height = cv.offsetHeight || 200, n = Math.ceil(W / 14), y = Array.from({ length: n }, () => Math.random() * -40), ch = 'アイウエオカキクケコサシスセソタチツテトナニヌネノハヒフヘホ0123456789';
    cx.fillStyle = '#000'; cx.fillRect(0, 0, W, H);
    boucle(cv, 55, () => { cx.fillStyle = 'rgba(0,0,0,.09)'; cx.fillRect(0, 0, W, H); cx.font = '13px monospace';
      for (let i = 0; i < n; i++) { cx.fillStyle = Math.random() < .08 ? '#d8ffd8' : '#35e05a'; cx.fillText(ch[Math.floor(Math.random() * ch.length)], i * 14, y[i] * 14); if (y[i] * 14 > H && Math.random() > .97) y[i] = 0; y[i]++; } });
    setTimeout(() => { if (!cv.isConnected) return; const g = document.createElement('canvas'); g.className = 'matrix-ecran'; document.body.appendChild(g);
      const gx = g.getContext('2d'), GW = g.width = innerWidth, GH = g.height = innerHeight, gn = Math.ceil(GW / 14), gy = Array.from({ length: gn }, () => Math.random() * -30);
      const tg = setInterval(() => { if (!cv.isConnected) { clearInterval(tg); g.remove(); return; }
        gx.globalCompositeOperation = 'destination-out'; gx.fillStyle = 'rgba(0,0,0,.08)'; gx.fillRect(0, 0, GW, GH); gx.globalCompositeOperation = 'source-over'; gx.font = '13px monospace';
        for (let k = 0; k < gn; k++) { gx.fillStyle = Math.random() < .08 ? '#c8ffc8' : '#1fbf45'; gx.fillText(ch[Math.floor(Math.random() * ch.length)], k * 14, gy[k] * 14); if (gy[k] * 14 > GH && Math.random() > .975) gy[k] = 0; gy[k]++; } }, 55); }, 1300); },
  el => { el.innerHTML = sceneBtn('Retour vers le futur', 1985, '<div class="sc-bttf"><svg viewBox="0 0 300 200" preserveAspectRatio="none"><path d="M0 124 H300" stroke="#3a3a46"/><path d="M150 124 L150 200" stroke="#d8c26a" stroke-width="2" stroke-dasharray="6 8" opacity=".5"/><path d="M140 124 L20 200 M160 124 L280 200" stroke="#555" stroke-width="1.5"/><g class="sc-feu">' + ['M118 200 L146 124', 'M182 200 L154 124'].map(d => '<path d="' + d + '" pathLength="100" stroke="#ff6a00" stroke-width="14" stroke-opacity=".3" stroke-linecap="round" fill="none"/><path d="' + d + '" pathLength="100" stroke="#ffc23a" stroke-width="5" stroke-linecap="round" fill="none"/>').join('') + '</g></svg><div class="sc-cpt"><b>0</b><i>MPH</i></div><div class="sc-flash"></div></div>');
    const z = el.querySelector('.sc-bttf'), b = z.querySelector('b'); let v = 0, pause = 0;
    boucle(z, 45, () => { if (pause) { if (--pause === 0) { z.classList.remove('go'); v = 0; b.textContent = '0'; } return; }
      v = Math.min(88, v + 1 + v * .05); b.textContent = Math.floor(v); if (v >= 88) { z.classList.add('go'); pause = 40; } }); },
  el => { const o = $('.organise'), r = o && o.getBoundingClientRect(); if (!r || r.bottom < 60 || r.top > innerHeight - 60) return (el => { el.innerHTML = sceneBtn('Les Dents de la mer', 1975, '<svg viewBox="0 0 300 200"><defs><linearGradient id="scCiel" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#bcd9ea"/><stop offset="1" stop-color="#e9f2f6"/></linearGradient><linearGradient id="scMer" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#3f7896"/><stop offset="1" stop-color="#173e57"/></linearGradient></defs><rect width="300" height="80" fill="url(#scCiel)"/><rect y="80" width="300" height="120" fill="url(#scMer)"/>' + [100, 128, 160].map((yy, i) => '<path class="sc-vague" style="animation-delay:' + (-i) + 's" d="M-20 ' + yy + ' q15 -4 30 0 t30 0 t30 0 t30 0 t30 0 t30 0 t30 0 t30 0 t30 0 t30 0 t30 0" fill="none" stroke="#9cc6dc" stroke-opacity=".35" stroke-width="1.5"/>').join('') + '<g class="sc-proche"><g><animateMotion dur="5s" repeatCount="indefinite" path="M80,130 a70,18 0 1,0 140,0 a70,18 0 1,0 -140,0"/><path d="M-10 0 Q-1 -9 3 -26 Q7 -11 13 0 Z" fill="#33404c"/><path d="M-16 1 q14 4 32 0" stroke="#eaf4f8" stroke-width="1.6" fill="none" opacity=".8"/></g></g></svg>'); })(el);
    el.innerHTML = '<span class="sr">Chargement…</span>'; const zone = document.createElement('div'); zone.className = 'aileron-zone';
    zone.style.cssText = 'left:' + (r.left + scrollX) + 'px;top:' + (r.top + scrollY) + 'px;width:' + r.width + 'px;height:' + r.height + 'px';
    zone.innerHTML = '<button class="aileron" data-act="citation" data-t="Les Dents de la mer" data-a="1975" aria-label="Les Dents de la mer"><svg viewBox="-20 -30 40 34" width="72" height="61"><path d="M-10 0 Q-1 -9 3 -26 Q7 -11 13 0 Z" fill="#2c3640"/><path d="M-18 1 q18 5 36 0" stroke="#fff" stroke-width="1.8" fill="none" opacity=".85"/></svg></button>';
    document.body.appendChild(zone); const a = zone.firstChild, t0 = performance.now();
    const pas = now => { if (!el.isConnected) { zone.remove(); return; } const k = (now - t0) / 7000 % 1, W = r.width + 60, x = W * (1 - k) - 40, y = r.height * .72 + Math.sin(k * 12) * 4;
      a.style.transform = 'translate(' + x + 'px,' + (y - 55) + 'px)'; requestAnimationFrame(pas); }; requestAnimationFrame(pas); },
  el => { el.innerHTML = sceneBtn('2001 : l\'odyssée de l\'espace', 1968, '<svg viewBox="0 0 300 200"><defs><radialGradient id="scHal"><stop offset="0" stop-color="#fff3a0"/><stop offset=".12" stop-color="#ff3b1f"/><stop offset=".55" stop-color="#a00c06"/><stop offset="1" stop-color="#1a0000"/></radialGradient><linearGradient id="scBague" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#eee"/><stop offset=".5" stop-color="#777"/><stop offset="1" stop-color="#ccc"/></linearGradient></defs><rect width="300" height="200" fill="#000"/><circle cx="150" cy="82" r="50" fill="url(#scBague)"/><circle cx="150" cy="82" r="42" fill="#050505"/><circle class="sc-oeil" cx="150" cy="82" r="32" fill="url(#scHal)"/><text class="sc-dave" x="150" y="168" text-anchor="middle" font-family="Helvetica,Arial,sans-serif" font-size="16" fill="#e8e8e8">I\'m sorry, Dave.</text></svg>'); },
  el => { el.innerHTML = sceneBtn('Fight Club', 1999, ANIMS_CHARGEMENT[Math.floor(Math.random() * ANIMS_CHARGEMENT.length)] + '<span class="sc-sub">You do not talk about Fight Club</span>', 'scene-fc');
    const z = el.querySelector('.scene-fc'); const flash = () => { if (!z.isConnected) return; z.classList.add('on'); setTimeout(() => z.classList.remove('on'), 70); setTimeout(flash, 1200 + Math.random() * 1800); }; setTimeout(flash, 700 + Math.random() * 1200); },
  el => { el.innerHTML = sceneBtn('Apocalypse Now', 1979, '<svg viewBox="0 0 300 200"><defs><radialGradient id="scChambre" cx=".5" cy=".45"><stop offset="0" stop-color="#7a4e22"/><stop offset=".6" stop-color="#3a220e"/><stop offset="1" stop-color="#100803"/></radialGradient><filter id="scFlou"><feGaussianBlur stdDeviation="6"/></filter></defs><rect width="300" height="200" fill="url(#scChambre)"/>' + [0, 1, 2, 3, 4, 5].map(i => '<path d="M' + (20 + i * 50) + ' 0 L' + (-40 + i * 50) + ' 200" stroke="#000" stroke-opacity=".16" stroke-width="14"/>').join('') + '<g class="sc-pales" filter="url(#scFlou)" fill="#000" fill-opacity=".6">' + [0, 90, 180, 270].map(r => '<ellipse cx="150" cy="58" rx="16" ry="44" transform="rotate(' + r + ' 150 100)"/>').join('') + '<circle cx="150" cy="100" r="12"/></g></svg>'); },
  el => { const q = [[150, 63], [145, 58], [155, 58], [140, 53], [150, 53], [160, 53], [135, 48], [145, 48], [155, 48], [165, 48]];
    el.innerHTML = sceneBtn('The Big Lebowski', 1998, '<svg viewBox="0 0 300 200"><rect width="300" height="200" fill="#1c1410"/><path d="M128 36 L172 36 L232 200 L68 200 Z" fill="#d9a866"/>' + [-12, 0, 12].map(d => '<path d="M' + (150 + d * .35) + ' 36 L' + (150 + d * 2.7) + ' 200" stroke="#b8864a" stroke-width="1"/>').join('') + '<path d="M128 36 L68 200 M172 36 L232 200" stroke="#3a2a1c" stroke-width="4"/>' +
      q.map(([x, y], i) => '<g class="sc-quille" style="--dx:' + ((x - 150) * 1.6 + (i % 2 ? 6 : -6)) + 'px;--dr:' + ((x - 150) * 9 + (i % 3 - 1) * 40) + 'deg"><ellipse cx="' + x + '" cy="' + y + '" rx="2.6" ry="5" fill="#fbf7ee"/><rect x="' + (x - 2) + '" y="' + (y - 3) + '" width="4" height="1.2" fill="#c21e1e"/></g>').join('') +
      '<g class="sc-boule"><circle cx="150" cy="186" r="13" fill="#1d1d2b"/><circle cx="146" cy="181" r="1.8" fill="#000"/><circle cx="152" cy="180" r="1.8" fill="#000"/><circle cx="149" cy="186" r="1.8" fill="#000"/></g></svg>'); }
];
// Appui long et ouverture : on pioche dans un paquet mélangé, sans jamais revoir la même avant d'avoir tout vu
function prochaineEgg() { const N = CITATIONS.length + SCENES.length; let o = [], p = 0;
  try { o = JSON.parse(store.get('sf_egg_ordre') || '[]'); p = +store.get('sf_egg_pos') || 0; } catch (e) {}
  if (o.length !== N || p >= N) { const der = o[N - 1]; o = [...Array(N).keys()]; for (let i = N - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [o[i], o[j]] = [o[j], o[i]]; } if (o[0] === der) [o[0], o[N - 1]] = [o[N - 1], o[0]]; p = 0; store.set('sf_egg_ordre', JSON.stringify(o)); }
  store.set('sf_egg_pos', p + 1); return o[p]; }
function cartonCitation(el, choix) { const r = choix != null ? choix : Math.floor(Math.random() * (CITATIONS.length + SCENES.length)); if (r >= CITATIONS.length) return SCENES[r - CITATIONS.length](el);
  const [c, t, a, tv] = CITATIONS[r];
  if (c.startsWith('All work')) return pageJack(el);
  el.innerHTML = cartonHtml(c, t, a, tv) + '<span class="sr">Chargement…</span>'; }
function cartonHtml(c, t, a, tv) {
  return '<button class="carton" data-act="citation" data-t="' + esc(t) + '" data-a="' + a + '"' + (tv ? ' data-tv="1"' : '') + '><span class="carton-q">« ' + esc(c) + ' »</span><span class="carton-s">' + esc(t) + ' · ' + a + '</span></button>'; }
// Easter egg en plein écran : à la première ouverture du jour (3 s) et par appui long sur « La séance de … »
// Placé juste au-dessus de #app (et non dedans) : les rafraîchissements de l'accueil ne l'effacent plus
function lancerEgg(duree, jour) { const app = $('#app'); if (document.body.classList.contains('tv') || !app || S.tab !== 'accueil' || $('.egg-in')) return;
  if (jour) store.set('sf_egg_jour', new Date().toDateString());
  const z = document.createElement('div'); z.className = 'egg-in'; z.innerHTML = '<div class="loader egg-h" data-ld="2"></div>'; app.before(z);
  const onglet = setInterval(() => { if (!z.isConnected) return clearInterval(onglet); if (S.tab !== 'accueil') { clearInterval(onglet); z.remove(); } }, 300);
  cartonCitation(z.firstChild, prochaineEgg());
  const fermer = () => { if (!z.isConnected) return; z.style.height = z.offsetHeight + 'px'; requestAnimationFrame(() => z.classList.add('fin')); setTimeout(() => z.remove(), 450); document.removeEventListener('click', clic, true); };
  const clic = e => { if (!z.contains(e.target)) fermer(); }; setTimeout(() => document.addEventListener('click', clic, true), 50);
  if (duree) setTimeout(fermer, duree); }
document.addEventListener('pointerdown', e => {
  const h = e.target.closest && e.target.closest('h1.seance'); if (!h) return;
  clearTimeout(S.eggT); S.eggT = setTimeout(() => lancerEgg(0), 650);
});
['pointerup', 'pointercancel', 'pointerleave'].forEach(t => document.addEventListener(t, () => clearTimeout(S.eggT)));
async function ouvrirCitation(el) { try { if (el.dataset.tv) { const r = await TMDB('/search/tv', { query: el.dataset.t, first_air_date_year: el.dataset.a }); const f = (r.results || [])[0]; if (f) openSerie(f.id); return; }
  const r = await TMDB('/search/movie', { query: el.dataset.t, primary_release_year: el.dataset.a, include_adult: 'false' });
  let f = (r.results || [])[0]; if (!f) { const r2 = await TMDB('/search/movie', { query: el.dataset.t, include_adult: 'false' }); f = (r2.results || [])[0]; }
  if (f) openFilm(f.id); } catch (e) {} }
function animerChargements(racine) {
  (racine.querySelectorAll ? racine.querySelectorAll('.loader:not([data-ld])') : []).forEach(el => {
    el.dataset.ld = '1'; el.innerHTML = ANIMS_CHARGEMENT[Math.floor(Math.random() * ANIMS_CHARGEMENT.length)] + '<span class="sr">Chargement…</span>';
    if (!document.body.classList.contains('tv')) setTimeout(() => { if (el.isConnected && el.dataset.ld === '1') { el.dataset.ld = '2'; cartonCitation(el); } }, 900);
  });
}
new MutationObserver(ms => { for (const m of ms) for (const n of m.addedNodes) if (n.nodeType === 1) { if (n.classList.contains('loader')) animerChargements(n.parentNode || n); else if (n.querySelector('.loader')) animerChargements(n); } })
  .observe(document.documentElement, { childList: true, subtree: true });
function focaliser(el) { if (!estNatif(el)) el.tabIndex = 0; el.focus({ preventScroll: true }); el.scrollIntoView({ block: 'nearest', inline: 'nearest' }); }
document.addEventListener('keydown', ev => {
  if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(ev.key)) return;
  const enTv = S.tab === 'tv' && !S.modalOpen;
  if (!enTv && !APP_TV) return;
  const cur = document.activeElement;
  if (cur && /^(INPUT|TEXTAREA|SELECT)$/.test(cur.tagName) && (ev.key === 'ArrowLeft' || ev.key === 'ArrowRight')) return;
  const dir = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[ev.key];
  if (enTv) {
    // seules les tuiles où l'on peut agir comptent (une affiche « ? » incognito ne doit pas bloquer la descente vers les boutons)
    const tiles = [...document.querySelectorAll('.tv-tile')].filter(t => t.offsetParent && (estNatif(t) || t.hasAttribute('data-act') || t.hasAttribute('tabindex')));
    // Vidéoclub : au bout de la ligne, on charge la suite et on continue vers la droite
    const ligne = cur && cur.closest && cur.closest('.tv-ligne');
    if (ligne && ev.key === 'ArrowRight' && cur === ligne.lastElementChild) {
      ev.preventDefault();
      const plus = document.querySelector('#crit-res-t .crit-plus');
      if (plus && !S.carCharge) { S.carCharge = true; const n = ligne.children.length; critPlus(false).finally(() => { S.carCharge = false; const nv = ligne.children[n]; if (nv) { nv.focus({ preventScroll: true }); nv.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'smooth' }); } }); }
      return;
    }
    if (!tiles.includes(cur)) { if (tiles[0]) { ev.preventDefault(); tiles[0].focus(); } return; }
    const best = plusProche(tiles, cur, dir);
    if (best) { ev.preventDefault(); best.focus({ preventScroll: true }); defilerEcran(best, cur, dir); }
    return;
  }
  ev.preventDefault();
  const zone = S.modalOpen ? $('#modal .sheet') : document;
  const tous = [...zone.querySelectorAll(FOCUSABLES)].filter(visible);
  const barre = el => el.closest('#top, #tabs');
  const contenu = tous.filter(t => !barre(t));
  const ecran = t => { const r = t.getBoundingClientRect(); return r.bottom > 0 && r.top < innerHeight; };
  if (!cur || cur === document.body || !tous.includes(cur)) { const e = contenu.find(ecran) || tous[0]; if (e) focaliser(e); return; }
  // dans une barre fixe, gauche / droite restent dans la barre
  if (barre(cur) && dir[0]) { const b = plusProche(tous.filter(t => barre(t) === barre(cur)), cur, dir); if (b) focaliser(b); return; }
  let best = plusProche(contenu, cur, dir);
  const scroller = S.modalOpen ? $('#modal .sheet') : document.scrollingElement;
  // vers le bas / le haut : si rien n'est proche à l'écran, on fait défiler avant de sauter vers les barres
  if (dir[1] && (!best || !ecran(best))) {
    const peut = dir[1] > 0 ? scroller.scrollTop + scroller.clientHeight < scroller.scrollHeight - 2 : scroller.scrollTop > 0;
    if (peut) { scroller.scrollBy(0, dir[1] * innerHeight * .4); return; }
  }
  if (!best && !S.modalOpen) best = plusProche(tous.filter(barre), cur, dir);
  if (best) focaliser(best);
});
// OK de la télécommande sur un élément cliquable qui n'est pas un bouton
document.addEventListener('keydown', ev => { if (APP_TV && ev.key === 'Enter' && ev.target.matches('[data-act]:not(button):not(a):not(input)')) { ev.preventDefault(); ev.target.click(); } });

/* ---------- Réglages ---------- */
// Export : un fichier .zip avec des CSV prêts pour Excel (point-virgule, accents, dates JJ/MM/AAAA), toute la famille
function zipStocke(fichiers) {   // zip sans compression (format « stored »)
  const crcT = [...Array(256)].map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = b => { let c = 0xFFFFFFFF; for (let i = 0; i < b.length; i++) c = crcT[(c ^ b[i]) & 255] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; };
  const enc8 = new TextEncoder(), parts = [], centre = []; let off = 0;
  const u16 = v => [v & 255, (v >>> 8) & 255], u32 = v => [v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255];
  fichiers.forEach(({ nom, txt }) => {
    const n = enc8.encode(nom), d = enc8.encode(txt), c = crc(d);
    const tete = [0x50, 0x4b, 3, 4, ...u16(20), ...u16(0x0800), ...u16(0), ...u16(0), ...u16(0x21), ...u32(c), ...u32(d.length), ...u32(d.length), ...u16(n.length), ...u16(0)];
    parts.push(new Uint8Array(tete), n, d);
    centre.push(new Uint8Array([0x50, 0x4b, 1, 2, ...u16(20), ...u16(20), ...u16(0x0800), ...u16(0), ...u16(0), ...u16(0x21), ...u32(c), ...u32(d.length), ...u32(d.length), ...u16(n.length), ...u16(0), ...u16(0), ...u16(0), ...u16(0), ...u32(0), ...u32(off)]), n);
    off += tete.length + n.length + d.length;
  });
  const tailleC = centre.reduce((t, x) => t + x.length, 0);
  return new Blob([...parts, ...centre, new Uint8Array([0x50, 0x4b, 5, 6, 0, 0, 0, 0, ...u16(fichiers.length), ...u16(fichiers.length), ...u32(tailleC), ...u32(off), 0, 0])], { type: 'application/zip' });
}
async function exporterDonnees() {
  toast('Préparation de l\'export…');
  try {
    // toujours les vraies données de la famille (pas les profils ni les soirées de test), même depuis la version test
    const fam = S.profils.filter(p => p.actif && !p.invite && !p.test), ids = fam.map(p => p.id), nom = id => profil(id).nom.replace(/_test$/, ''), noms2 = l => (l || []).map(nom).join(', ');
    const dj = v => { if (!v) return ''; const d = new Date(v); return isNaN(d) ? '' : String(d.getDate()).padStart(2, '0') + '/' + String(d.getMonth() + 1).padStart(2, '0') + '/' + d.getFullYear(); };
    const cel = v => { const t = v == null ? '' : String(v); return /[;"\n\r]/.test(t) ? '"' + t.replace(/"/g, '""') + '"' : t; };
    const csv = (tete, lignes) => '\ufeff' + [tete].concat(lignes).map(l => l.map(cel).join(';')).join('\r\n');
    const dans = 'profil_id=in.(' + ids.join(',') + ')';
    const [liste, lseries, soirees] = await Promise.all([
      DB.sel('liste', dans + '&select=*,films(titre,sortie,genres,duree)'),
      DB.sel('liste_series', dans + '&select=*,series(titre,debut,genres,nb_saisons)'),
      DB.sel('soirees', 'order=cree_le.asc&test=is.false')]);
    const sids = soirees.map(x => x.id);
    const parPaquet = async (t, champ) => { let r = []; for (let i = 0; i < sids.length; i += 100) r = r.concat(await DB.sel(t, champ + '=in.(' + sids.slice(i, i + 100).join(',') + ')')); return r; };
    const [parts, props, votes, notes] = await Promise.all([parPaquet('participants', 'soiree_id'), parPaquet('propositions', 'soiree_id'), parPaquet('votes', 'soiree_id'), parPaquet('notes', 'soiree_id')]);
    await filmsEnCache([...new Set(props.map(p => p.tmdb_id).concat(soirees.map(x => x.gagnant_tmdb), notes.map(n => n.tmdb_id)).filter(Boolean))]);
    const titre = id => (S.films[id] || {}).titre || '';
    const quand = x => dj(x.date_film || x.lancee_le || x.date_prevue || x.cree_le);
    const fichiers = [
      { nom: 'films.csv', txt: csv(['Profil', 'Film', 'Année', 'Genres', 'Durée (min)', 'Statut', 'À revoir', 'Avis', 'Vu le', 'Vu avec', 'Ajouté le', 'TMDB'],
        liste.map(r => [nom(r.profil_id), (r.films || {}).titre, String((r.films || {}).sortie || '').slice(0, 4), (r.films || {}).genres, (r.films || {}).duree, r.vu ? 'vu' : 'envie', r.revoir ? 'oui' : '', r.avis === 'aime' ? 'aimé' : r.avis === 'pas_aime' ? 'pas aimé' : '', dj(r.vu_le), noms2(r.vu_avec), dj(r.ajoute_le), r.tmdb_id])) },
      { nom: 'series.csv', txt: csv(['Profil', 'Série', 'Début', 'Genres', 'Saisons', 'Statut', 'Avis', 'Note', 'TMDB'],
        lseries.map(r => [nom(r.profil_id), (r.series || {}).titre, String((r.series || {}).debut || '').slice(0, 4), (r.series || {}).genres, (r.series || {}).nb_saisons, ({ envie: 'envie', en_cours: 'en cours', vu: 'vue', abandon: 'abandonnée' })[r.statut] || r.statut, r.avis === 'aime' ? 'aimée' : r.avis === 'pas_aime' ? 'pas aimée' : '', r.etoiles || '', r.tmdb_id])) },
      { nom: 'soirees.csv', txt: csv(['Date', 'Formule', 'Titre', 'Thème', 'État', 'Film choisi', 'Proposé par', 'Présents', 'Note moyenne', 'Organisateur'],
        soirees.map(x => { const n = notes.filter(v => v.soiree_id === x.id && v.tmdb_id === x.gagnant_tmdb);
          return [quand(x), TYPE_SOIREE[x.formule] || x.formule, x.titre, x.theme, x.etat, titre(x.gagnant_tmdb), x.gagnant_profil ? nom(x.gagnant_profil) : '', noms2(parts.filter(p => p.soiree_id === x.id && p.statut !== 'refuse').map(p => p.profil_id)),
            n.length ? (n.reduce((t, v) => t + v.etoiles, 0) / n.length).toFixed(1).replace('.', ',') : '', nom(x.cree_par)]; })) },
      { nom: 'propositions.csv', txt: csv(['Date soirée', 'Soirée', 'Proposé par', 'Film', 'Points reçus', 'Gagnant'],
        props.map(p => { const x = soirees.find(y => y.id === p.soiree_id) || {}; return [quand(x), x.titre || TYPE_SOIREE[x.formule] || '', nom(p.profil_id), titre(p.tmdb_id),
          votes.filter(v => v.proposition_id === p.id).reduce((t, v) => t + (v.points || 0), 0), x.gagnant_tmdb === p.tmdb_id ? 'oui' : '']; })) },
      { nom: 'notes.csv', txt: csv(['Date soirée', 'Profil', 'Film', 'Étoiles'],
        notes.map(n => { const x = soirees.find(y => y.id === n.soiree_id) || {}; return [quand(x), nom(n.profil_id), titre(n.tmdb_id), n.etoiles]; })) }
    ];
    const a = document.createElement('a'), d = new Date();
    a.href = URL.createObjectURL(zipStocke(fichiers)); a.download = 'soiree-films-export-' + d.getFullYear() + String(d.getMonth() + 1).padStart(2, '0') + String(d.getDate()).padStart(2, '0') + '.zip';
    document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 2000);
    toast('Export prêt : ' + liste.length + ' films, ' + lseries.length + ' séries, ' + soirees.length + ' soirées');
  } catch (e) { erreur(e); }
}
// Export pour Letterboxd : films vus (date + ma note) et envies, au format d'import de Letterboxd (identifiant TMDB)
async function exporterLetterboxd() {
  toast('Préparation de l\'export Letterboxd…');
  try {
    const [l, notes] = await Promise.all([DB.sel('liste', 'profil_id=eq.' + S.me.id + '&select=tmdb_id,vu,revoir,vu_le,ajoute_le,films(titre,titre_original,sortie)'),
      DB.sel('notes', 'profil_id=eq.' + S.me.id + '&select=tmdb_id,etoiles')]);
    const moy = {}; notes.forEach(n => { (moy[n.tmdb_id] = moy[n.tmdb_id] || []).push(n.etoiles); });
    const cel = v => { const t = v == null ? '' : String(v); return /[,"\n\r]/.test(t) ? '"' + t.replace(/"/g, '""') + '"' : t; };
    const ligne = a => a.map(cel).join(',');
    const titre = r => (r.films || {}).titre_original || (r.films || {}).titre || '', an = r => String((r.films || {}).sortie || '').slice(0, 4);
    const vus = l.filter(r => r.vu), envies = l.filter(r => !r.vu || r.revoir);
    const note = id => { const x = moy[id]; return x ? Math.round(x.reduce((a, b) => a + b, 0) / x.length * 2) / 2 : ''; };
    const fichiers = [
      { nom: 'letterboxd-films-vus.csv', txt: [ligne(['tmdbID', 'Title', 'Year', 'WatchedDate', 'Rating'])].concat(vus.map(r => ligne([r.tmdb_id, titre(r), an(r), r.vu_le ? isoJour(new Date(r.vu_le)) : '', note(r.tmdb_id)]))).join('\n') },
      { nom: 'letterboxd-a-voir.csv', txt: [ligne(['tmdbID', 'Title', 'Year'])].concat(envies.map(r => ligne([r.tmdb_id, titre(r), an(r)]))).join('\n') }
    ];
    const a = document.createElement('a');
    a.href = URL.createObjectURL(zipStocke(fichiers)); a.download = 'letterboxd-' + S.me.nom.replace(/_test$/, '').toLowerCase().replace(/[^a-z0-9]+/g, '-') + '.zip';
    document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 2000);
    toast('Export prêt : ' + vus.length + ' films vus, ' + envies.length + ' à voir');
  } catch (e) { erreur(e); }
}

/* ---------- Suggestions tirées des notes : « parce que tu as adoré… » ---------- */
// chaque film noté pèse selon la note (5★ beaucoup, 4★ un peu, 1-2★ en négatif) ; on additionne les recommandations TMDB de ces films
async function recosNotes(pids, n) {
  pids = [...new Set(pids)].filter(Boolean); n = n || 12;
  const cle = 'sf_recon3_' + pids.slice().sort().join('_'), c = lsGet(cle, null);
  const inP = 'profil_id=in.(' + pids.join(',') + ')';
  const [notes, avis, vus] = await Promise.all([DB.sel('notes', inP + '&select=profil_id,tmdb_id,etoiles'),
    DB.sel('liste', inP + '&avis=not.is.null&select=profil_id,tmdb_id,avis'), DB.sel('liste', inP + '&vu=eq.true&select=profil_id,tmdb_id')]);
  // recalcul chaque jour, et tout de suite après une nouvelle note ou un nouvel avis
  const empreinte = notes.length + '/' + avis.length;
  if (c && c.jour === isoJour(new Date()) && c.e === empreinte && Array.isArray(c.l)) return c.l;
  const P = { 5: 3, 4: 1.5, 3: 0, 2: -1.5, 1: -3 }, poids = {}, par = {};
  notes.forEach(x => { const k = x.profil_id + ':' + x.tmdb_id; (par[k] = par[k] || []).push(x.etoiles); });
  Object.entries(par).forEach(([k, l]) => { const id = +k.split(':')[1]; poids[id] = (poids[id] || 0) + P[Math.round(l.reduce((a, b) => a + b, 0) / l.length)]; });
  avis.forEach(a => { if (!par[a.profil_id + ':' + a.tmdb_id]) poids[a.tmdb_id] = (poids[a.tmdb_id] || 0) + (a.avis === 'aime' ? 1.5 : a.avis === 'pas_aime' ? -1 : 0); });
  const sources = Object.entries(poids).filter(([, w]) => w).sort((a, b) => Math.abs(b[1]) - Math.abs(a[1])).slice(0, 25).map(([id, w]) => [+id, w]);
  if (!sources.length) return [];
  await filmsEnCache(sources.map(x => x[0])).catch(() => {});
  // une saga (Retour vers le futur I, II, III…) ne compte que comme un seul film
  const coll = lsGet('sf_coll', {}), manque = sources.map(x => x[0]).filter(id => coll[id] === undefined);
  (await Promise.all(manque.map(id => TMDB('/movie/' + id).catch(() => null)))).forEach((d, i) => { if (d) coll[manque[i]] = (d.belongs_to_collection || {}).id || 0; });
  lsSet('sf_coll', coll); const groupe = id => coll[id] ? 'c' + coll[id] : 'f' + id;
  const reps = await Promise.all(sources.map(([id]) => TMDB('/movie/' + id + '/recommendations').catch(() => ({}))));
  // déjà vu : par moi (seul), ou par plus de la moitié des présents (à plusieurs)
  const nbVu = {}; vus.forEach(v => { nbVu[v.tmdb_id] = (nbVu[v.tmdb_id] || 0) + 1; });
  const dejaVu = id => (nbVu[id] || 0) > (pids.length === 1 ? 0 : pids.length / 2);
  const sc = {};
  reps.forEach((r, i) => { const [id, w] = sources[i]; (r.results || []).slice(0, 20).forEach((m, rang) => {
    if (!m.poster_path || dejaVu(m.id) || poids[m.id] !== undefined) return;
    const x = sc[m.id] = sc[m.id] || { m, s: 0, parce: [], grp: {}, neg: false }, g = groupe(id), v = w * (1 - rang / 40);
    if (w <= 0) { x.neg = true; return; }
    if (x.grp[g] === undefined) { x.grp[g] = v; x.s += v; x.parce.push([id, w]); } else if (v > x.grp[g]) { x.s += v - x.grp[g]; x.grp[g] = v; } }); });
  // seulement les films recommandés par au moins deux films aimés (4-5★), et par aucun film détesté (1-2★)
  let l = Object.values(sc).filter(x => !x.neg && x.parce.length >= 2).sort((a, b) => (b.parce.length - a.parce.length) || (b.s - a.s)).slice(0, 24);
  // ce qui est sur nos abonnements passe devant
  const wp = await Promise.all(l.map(x => TMDB('/movie/' + x.m.id + '/watch/providers').catch(() => ({}))));
  l.forEach((x, i) => { x.offres = compactOffres(((wp[i] || {}).results || {}).FR); if ((x.offres.flatrate || []).some(p => S.abos.includes(p.id))) x.s += 2; });
  const graine = +isoJour(new Date()).replace(/-/g, ''), alea = k => { const x = Math.sin(graine * 9301 + k * 49297) * 233280; return x - Math.floor(x); };
  l.forEach(x => { x.t = (x.parce.length * 3 + x.s) * (.65 + .7 * alea(x.m.id)); });
  l = l.sort((a, b) => b.t - a.t).slice(0, n).map(x => ({ id: x.m.id, titre: x.m.title, affiche: x.m.poster_path, offres: x.offres,
    nb: x.parce.length, parce: x.parce.sort((a, b) => b[1] - a[1]).slice(0, 3).map(([id]) => (S.films[id] || {}).titre).filter(Boolean) }));
  lsSet(cle, { jour: isoJour(new Date()), e: empreinte, l });
  return l;
}
async function bandeRecosNotes() {
  const z = $('#recos-notes'); if (!z) return;
  const l = await recosNotes([S.me.id], 5).catch(() => []);
  if (!l.length || !$('#recos-notes') || S.tab !== 'accueil') return;
  $('#recos-notes').innerHTML = '<div class="sec"><h3>D\'après tes coups de cœur</h3><div class="rangee car">' + l.map(f => '<button class="car-t" data-act="film" data-id="' + f.id + '">' + poster(f.affiche, 'w185') +
    '<span class="t">' + esc(f.titre) + '</span><span class="m">' + esc(statut({ offres: f.offres }).label) + '</span><span class="m">' + 'Recommandé par ' + f.nb + ' films que tu as adorés : ' + esc(f.parce.join(', ')) + (f.nb > f.parce.length ? '…' : '') + '</span></button>').join('') + '</div></div>';
}
async function renderReglages() {
  const ps = S.profils.filter(p => p.actif && !p.invite && (TEST || !p.test));
  const prefs = Object.assign({ dispo: true, soirees: true, suivis: true, series: true }, S.me.prefs || {});
  const pushOk = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  app.innerHTML = '<h1>Réglages</h1>' +
    '<div class="sec"><h3>Notifications sur ce téléphone</h3>' +
    (pushOk ? '<div id="push-zone"><div class="loader">…</div></div>' : '<p class="muted">Ce navigateur ne gère pas les notifications. Installe l\'appli sur l\'écran d\'accueil depuis Chrome.</p>') +
    '<div class="stack" style="margin-top:10px">' +
    [['dispo', 'Un film de ma liste devient dispo (abonnement ou gratuit)'], ['soirees', 'Soirées : invitations, votes, notes'], ['series', 'Séries : nouveaux épisodes et saisons'], ['suivis', 'Nouveau film dispo d\'une personne que je suis']].map(([k, l]) =>
      '<label class="opt"><input type="checkbox" data-act="pref" value="' + k + '"' + (prefs[k] ? ' checked' : '') + '>' + l + '</label>').join('') + '</div>' +
    '<p class="small muted">Les notifications partent toutes les 10 minutes environ. Les disponibilités et les séries arrivent en une seule notification le matin.</p></div>' +
    '<div class="sec"><h3>Offres payantes à afficher</h3><div class="stack">' +
    [['location', 'Location'], ['achat', 'Achat']].map(([k, l]) => '<label class="opt"><input type="checkbox" data-act="pref" value="' + k + '"' + (payants()[k] ? ' checked' : '') + '>' + l + '</label>').join('') +
    '</div><p class="small muted">Ce qui n\'est pas coché n\'apparaît ni sur les fiches ni dans « Toute la VOD ».</p></div>' +
    '<div class="sec"><h3>Où louer ou acheter</h3><p class="small muted">Ces plateformes passent en premier, la moins chère en tête. Aucune cochée : toutes.</p><div id="loc-plats" class="stack"><div class="loader">…</div></div></div>' +
    '<div class="sec"><h3>Mes données</h3><p class="small muted">Toute la famille : films, séries, soirées, propositions et notes, en fichiers CSV pour Excel (dans un .zip).</p><button class="btn ghost block" data-act="exporter">Exporter les données</button>' +
      '<p class="small muted" style="margin-top:12px">Pour Letterboxd : tes films vus (avec date et note) et tes envies, à importer sur letterboxd.com/import.</p><button class="btn ghost block" data-act="export-letterboxd">Exporter pour Letterboxd</button></div>' +
    '<div class="sec"><h3>Profils</h3><div class="stack">' + ps.map(p => '<div class="offre">' + av(p) + '<span class="n">' + esc(p.nom) + (p.id === S.me.id ? ' <span class="small muted">(toi)</span>' : waContacts()[p.id] ? ' <span class="small muted">· WhatsApp ✓</span>' : '') + '</span>' +
      '<button class="btn ghost" data-act="editer-profil" data-id="' + p.id + '">Modifier</button></div>').join('') + '</div>' +
    '<p class="small muted">Dans « Modifier », tu peux aussi associer le numéro WhatsApp de chacun, pour le prévenir quand tu lui proposes un film (gardé sur ce téléphone).</p>' +
    '<div class="row" style="margin-top:10px"><button class="btn" data-act="nouveau-profil">+ Nouveau profil</button><button class="btn ghost" data-act="profils">Changer de profil</button></div></div>' +
    (S.profils.some(p => p.actif === false && !p.invite && (TEST ? p.test : !p.test)) ? '<div class="sec"><h3>Profils archivés</h3><p class="small muted">Leurs listes, notes et soirées sont gardées.</p><div class="stack">' +
      S.profils.filter(p => p.actif === false && !p.invite && (TEST ? p.test : !p.test)).map(p => '<div class="offre">' + av(p) + '<span class="n">' + esc(p.nom) + '</span><button class="btn ghost" data-act="restaurer-profil" data-id="' + p.id + '">Restaurer</button></div>').join('') + '</div></div>' : '') +
    '<div class="sec"><h3>Statistiques</h3><button class="btn" data-act="tab" data-k="stats">Voir toutes les statistiques</button></div>' +
    '<div class="sec"><h3>Grand écran</h3><p class="small muted">Pour le vidéoprojecteur : la soirée en cours (bandes-annonces, vote, résultat) et vos plateformes, à la télécommande.</p><a class="btn" href="?tv=1">Ouvrir le grand écran</a></div>' +
    '<div class="sec"><h3>Nos abonnements</h3><p class="small muted">Les films disponibles sur ces plateformes sont marqués « Sur nos abonnements ».</p>' +
    '<button class="btn ghost block" data-act="si-abo" style="margin-bottom:10px">Et si je m\'abonnais ?</button><div id="abos" class="stack"><div class="loader">…</div></div></div>' +
    '<p class="small muted" style="margin-top:30px">Données films et disponibilités : TMDB (via JustWatch). Cette appli utilise l\'API TMDB sans être approuvée ni certifiée par TMDB.</p>';
  if (pushOk) majPushZone();
  try {
    const prov = await loadProviders();
    if (S.tab !== 'reglages') return;
    const tri = prov.slice().sort((a, b) => (S.abos.includes(b.provider_id) - S.abos.includes(a.provider_id)));
    $('#abos').innerHTML = tri.slice(0, 60).map(p => '<label class="opt"><input type="checkbox" data-act="abo" value="' + p.provider_id + '"' + (S.abos.includes(p.provider_id) ? ' checked' : '') + '>' +
      (p.logo_path ? '<img class="logo" src="' + IMG + 'w92' + esc(p.logo_path) + '" alt="">' : '') + esc(p.provider_name) + '</label>').join('');
  } catch (e) { $('#abos').innerHTML = '<div class="err">' + esc(e.message) + '</div>'; }
  try {
    const LOC = /apple tv|google play|canal ?vod|orange vod|rakuten|amazon video|universcin|microsoft|youtube|filmo|cinetek|bouygues|sfr|pathe|mubi|chili|blockbuster/i;
    const pv = (await loadProviders()).filter(p => LOC.test(p.provider_name) && !/channel|kids|amazon channel|apple tv\+|plus$/i.test(p.provider_name)).slice(0, 20);
    const z = $('#loc-plats'); if (z) z.innerHTML = pv.map(p => '<label class="opt"><input type="checkbox" data-act="locplat" value="' + p.provider_id + '"' + (locPlats().includes(p.provider_id) ? ' checked' : '') + '>' +
      (p.logo_path ? '<img class="logo" src="' + IMG + 'w92' + esc(p.logo_path) + '" alt="">' : '') + esc(p.provider_name) + '</label>').join('');
  } catch (e) {}
}
// Clé de notification changée : on refait l'abonnement de ce téléphone avec la nouvelle clé, sans rien demander
async function verifierAbonnementPush() {
  try {
    if (!S.me || !('serviceWorker' in navigator) || typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
    const reg = await navigator.serviceWorker.ready, sub = await reg.pushManager.getSubscription();
    const cle = sub && sub.options && sub.options.applicationServerKey ? btoa(String.fromCharCode(...new Uint8Array(sub.options.applicationServerKey))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '') : null;
    if (sub && cle === CFG.vapid) { const j = sub.toJSON(); await DB.ups('push_abonnements', [{ endpoint: j.endpoint, profil_id: S.me.id, abonnement: j }], 'endpoint'); return; }
    if (sub) { await DB.del('push_abonnements', 'endpoint=eq.' + enc(sub.endpoint)).catch(() => {}); await sub.unsubscribe(); }
    const n = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToUint8(CFG.vapid) }), j = n.toJSON();
    await DB.ups('push_abonnements', [{ endpoint: j.endpoint, profil_id: S.me.id, abonnement: j }], 'endpoint');
  } catch (e) { console.warn('abonnement push', e); }
}
async function majPushZone() {
  const z = $('#push-zone'); if (!z) return;
  try {
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.getSubscription();
    z.innerHTML = sub && Notification.permission === 'granted'
      ? '<p>Notifications activées sur ce téléphone pour ' + esc(S.me.nom) + '.</p><div class="row"><button class="btn" data-act="push-test">M\'envoyer une notification d\'essai</button><button class="btn ghost" data-act="push-off">Désactiver</button></div>'
      : Notification.permission === 'denied' ? '<p class="muted">Les notifications sont bloquées pour ce site : autorise-les dans les paramètres de Chrome (cadenas à gauche de l\'adresse).</p>'
        : '<button class="btn red" data-act="push-on">Activer les notifications</button>';
  } catch (e) { z.innerHTML = '<p class="muted">Notifications indisponibles ici.</p>'; }
}
function b64ToUint8(b64) {
  const pad = '='.repeat((4 - b64.length % 4) % 4), raw = atob((b64 + pad).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from([...raw].map(c => c.charCodeAt(0)));
}
async function pushOn() {
  try {
    const perm = await Notification.requestPermission();
    if (perm !== 'granted') { toast('Notifications refusées'); return majPushZone(); }
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToUint8(CFG.vapid) });
    const j = sub.toJSON();
    await DB.ups('push_abonnements', [{ endpoint: j.endpoint, profil_id: S.me.id, abonnement: j }], 'endpoint');
    toast('Notifications activées'); majPushZone();
  } catch (e) { erreur(e); }
}
async function pushOff() {
  try {
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.getSubscription();
    if (sub) { await DB.del('push_abonnements', 'endpoint=eq.' + enc(sub.endpoint)); await sub.unsubscribe(); }
    toast('Notifications désactivées'); majPushZone();
  } catch (e) { erreur(e); }
}
async function majPref(el) {
  const prefs = Object.assign({ dispo: true, soirees: true, suivis: true, series: true }, S.me.prefs || {}, { [el.value]: el.checked });
  try { await DB.upd('profils', 'id=eq.' + S.me.id, { prefs }); S.me.prefs = prefs; toast('Préférence enregistrée'); } catch (e) { erreur(e); }
}
async function majLocPlat(el) {
  const id = +el.value, l = el.checked ? [...new Set([...locPlats(), id])] : locPlats().filter(x => x !== id);
  const prefs = Object.assign({}, S.me.prefs || {}, { loc_plats: l });
  try { await DB.upd('profils', 'id=eq.' + S.me.id, { prefs }); S.me.prefs = prefs; toast('Plateformes enregistrées'); } catch (e) { erreur(e); }
}
async function majAbo(el) {
  const id = +el.value;
  S.abos = el.checked ? [...new Set([...S.abos, id])] : S.abos.filter(x => x !== id);
  try { await DB.ups('reglages', [{ cle: 'abonnements', valeur: S.abos }], 'cle'); toast('Abonnements enregistrés'); } catch (e) { erreur(e); }
}
function modalProfil(id) {
  const invitation = !id && !S.me && PARAMS.get('s');
  const p = id ? profil(id) : { nom: '', couleur: COULEURS[S.profils.length % COULEURS.length] };
  S.edition = { id, couleur: p.couleur, invitation, image: undefined, base: p };
  openModal('<h2>' + (id ? 'Modifier le profil' : invitation ? 'Bienvenue !' : 'Nouveau profil') + '</h2>' +
    '<input type="text" id="pnom" placeholder="Prénom" value="' + esc(p.nom) + '" style="margin-top:14px" maxlength="30">' +
    '<div class="sec"><h3>Mon image</h3><div class="row" style="flex-wrap:nowrap;align-items:center"><span id="img-ap" data-act="img-cadre" title="Recadrer" style="cursor:pointer">' + av(p, 'big') + '</span>' +
    '<div class="filters" style="margin:0"><button data-act="img-film">Image de film</button><button data-act="img-photo">Photo</button>' + (p.image ? '<button data-act="img-cadre">Recadrer</button>' : '') + '<button data-act="img-init">Initiale</button></div></div>' +
    '<input type="file" id="img-file" accept="image/*" hidden><div id="img-zone"></div></div>' +
    (id && id !== S.me.id ? (() => { const n = waContacts()[id]; return '<div class="sec"><h3>WhatsApp</h3><p class="small muted">Pour prévenir ' + esc(p.nom) + ' quand tu lui proposes un film. Le numéro reste sur ce téléphone.</p><div class="row" style="align-items:center">' +
      (n ? '<span>+' + esc(n.slice(0, 4)) + '…' + esc(n.slice(-2)) + '</span>' : '') + '<button class="btn ghost" data-act="wa-associer" data-id="' + id + '">' + (n ? 'Changer' : 'Associer un numéro') + '</button>' + (n ? '<button class="lien" data-act="wa-retirer" data-id="' + id + '">Retirer</button>' : '') + '</div></div>'; })() : '') +
    '<div class="sec"><h3>Couleur</h3><div class="colors">' + COULEURS.map(c => '<button data-act="couleur" data-k="' + c + '" class="' + (c === p.couleur ? 'on' : '') + '" style="background:' + c + '" aria-label="Couleur"></button>').join('') + '</div></div>' +
    (invitation ? '<label class="opt" style="margin-top:12px"><input type="checkbox" id="pperm"> Je fais partie de la famille (profil permanent)</label>' : '') +
    '<button class="btn red block" data-act="sauver-profil" style="margin-top:20px">' + (invitation ? 'Rejoindre la soirée' : 'Enregistrer') + '</button>' +
    (id && id !== S.me.id ? '<button class="btn ghost block" data-act="archiver-profil" style="margin-top:8px">Archiver ce profil</button>' : ''));
}
async function sauverProfil() {
  const nom = $('#pnom').value.trim();
  if (!nom) { toast('Indique un prénom'); return; }
  const e = S.edition;
  try {
    if (e.id) {
      const patch = { nom, couleur: e.couleur };
      if (e.image !== undefined) { patch.image = e.image; patch.prefs = Object.assign({}, profil(e.id).prefs || {}, { imgInit: true }); }
      const [p] = await DB.upd('profils', 'id=eq.' + e.id, patch);
      Object.assign(profil(e.id), p);
    } else {
      const invite = e.invitation && !($('#pperm') && $('#pperm').checked);
      const [p] = await DB.ins('profils', [Object.assign({ nom, couleur: e.couleur, invite, test: TEST }, e.image ? { image: e.image } : {})]);
      S.profils.push(p);
      if (e.invitation) {
        await DB.ins('participants', [{ soiree_id: PARAMS.get('s'), profil_id: p.id }]).catch(() => {});
        closeModal(); S.me = p; store.set('sf_me', p.id); return startApp();
      }
    }
    closeModal();
    if (!S.me) showProfils(); else { $('#me-chip').innerHTML = av(S.me) + '<span>' + esc(S.me.nom) + '</span>'; if (S.tab === 'reglages') renderReglages(); }
  } catch (err) { erreur(err); }
}
function majApercu() {
  const e = S.edition;
  $('#img-ap').innerHTML = av(Object.assign({}, e.base, { couleur: e.couleur, nom: $('#pnom').value || e.base.nom, image: e.image !== undefined ? e.image : e.base.image }), 'big');
}
// Recadrer : on glisse pour centrer, le curseur zoome ; enregistré comme « url#c=x,y,zoom »
function recadrer() {
  const e = S.edition, c = cadrage(e.image);
  e.crop = { u: c.u, x: c.x, y: c.y, z: c.z };
  $('#img-zone').innerHTML = '<div class="crop"><div class="crop-v" id="crop-v">' + avFond(e.image) + '</div>' +
    '<input type="range" id="crop-z" min="1" max="3" step="0.05" value="' + c.z + '" aria-label="Zoom"></div>';
  const v = $('#crop-v'), maj = () => { const k = e.crop; e.image = k.u + '#c=' + Math.round(k.x) + ',' + Math.round(k.y) + ',' + k.z; v.innerHTML = avFond(e.image); majApercu(); };
  $('#crop-z').addEventListener('input', ev => { e.crop.z = +ev.target.value; maj(); });
  let d = null;
  v.addEventListener('pointerdown', ev => { d = { x: ev.clientX, y: ev.clientY, cx: e.crop.x, cy: e.crop.y }; v.setPointerCapture(ev.pointerId); });
  v.addEventListener('pointermove', ev => { if (!d) return; const w = v.offsetWidth;
    e.crop.x = Math.max(0, Math.min(100, d.cx - (ev.clientX - d.x) / w * 100 / Math.max(1, e.crop.z - .2)));
    e.crop.y = Math.max(0, Math.min(100, d.cy - (ev.clientY - d.y) / w * 100 / Math.max(1, e.crop.z - .2))); maj(); });
  v.addEventListener('pointerup', () => { d = null; });
}
function imgFilm() {
  $('#img-zone').innerHTML = '<input type="search" id="img-q" placeholder="Film ou série (ex. Retour vers le futur)" style="margin-top:10px" autocomplete="off"><div id="img-res"></div>';
  $('#img-q').focus();
  $('#img-q').addEventListener('input', ev => { clearTimeout(S.timers.iq2); const v = ev.target.value; S.timers.iq2 = setTimeout(async () => {
    const el = $('#img-res'); if (!el || v.trim().length < 2) return;
    const r = await TMDB('/search/multi', { query: v, include_adult: 'false' });
    el.innerHTML = '<div class="stack" style="margin-top:8px">' + (r.results || []).filter(m => m.media_type === 'movie' || m.media_type === 'tv').sort((x, y) => (y.popularity || 0) - (x.popularity || 0)).slice(0, 12).map(m =>
      '<button class="hist" data-act="img-titre" data-type="' + m.media_type + '" data-id="' + m.id + '">' + poster(m.poster_path, 'w92') + '<span><b>' + esc(m.title || m.name) + '</b><br><span class="small muted">' +
      esc(String(m.release_date || m.first_air_date || '').slice(0, 4)) + '</span></span></button>').join('') + '</div>';
  }, 350); });
}
async function imgTitre(type, id) {
  const el = $('#img-res'); el.innerHTML = '<div class="loader">…</div>';
  try {
    const r = await TMDB('/' + type + '/' + id + '/images', { include_image_language: 'fr,en,null' });
    const l = (r.posters || []).slice(0, 8).map(x => 'https://image.tmdb.org/t/p/w185' + x.file_path).concat((r.backdrops || []).slice(0, 16).map(x => 'https://image.tmdb.org/t/p/w300' + x.file_path));
    el.innerHTML = l.length ? '<p class="small muted" style="margin-top:8px">Touche l\'image qui te ressemble :</p><div class="imgs">' + l.map(u => '<button data-act="img-pick" data-v="' + esc(u) + '"><img src="' + esc(u) + '" alt="" loading="lazy"></button>').join('') + '</div>'
      : '<p class="muted">Pas d\'image trouvée.</p>';
  } catch (e) { erreur(e); }
}
function imgFichier(file) {
  if (!file) return;
  const rd = new FileReader();
  rd.onload = () => { const im = new Image(); im.onload = () => {
    const k = Math.min(1, 480 / Math.max(im.width, im.height)), c = document.createElement('canvas');
    c.width = Math.round(im.width * k); c.height = Math.round(im.height * k);
    c.getContext('2d').drawImage(im, 0, 0, c.width, c.height);
    S.edition.image = c.toDataURL('image/jpeg', 0.82); majApercu(); recadrer();
  }; im.src = rd.result; };
  rd.readAsDataURL(file);
}
const IMG_DEF = { David: ['movie', 'Retour vers le futur', '1985'], Paul: ['movie', 'Flow', '2024'], Marianne: ['movie', 'Dirty Dancing', '1987'], Anna: ['movie', 'Hunger Games', '2012'], Lucien: ['tv', 'Blue Eye Samurai'] };
async function imagesParDefaut() {
  for (const p of S.profils) {
    const def = IMG_DEF[String(p.nom).replace(/_test$/, '')];
    if (!def || p.image || (p.prefs || {}).imgInit) continue;
    try {
      const r = await TMDB('/search/' + def[0], Object.assign({ query: def[1] }, def[2] ? { year: def[2] } : {}));
      const path = ((r.results || [])[0] || {}).poster_path; if (!path) continue;
      const [n] = await DB.upd('profils', 'id=eq.' + p.id, { image: path, prefs: Object.assign({}, p.prefs || {}, { imgInit: true }) });
      Object.assign(p, n || { image: path });
    } catch (e) { console.warn(e); }
  }
  if (S.me) $('#me-chip').innerHTML = av(S.me) + '<span>' + esc(S.me.nom) + '</span>';
  stripTest();
}
// Version de test : passer d'un profil test à l'autre d'un toucher
function stripTest() {
  const el = $('#test-strip'); if (!el) return;
  if (!TEST || !S.me) { el.innerHTML = ''; return; }
  el.innerHTML = S.profils.filter(p => p.test && p.actif && !p.invite).map(p => '<button class="' + (p.id === S.me.id ? 'on' : '') + '" data-act="test-moi" data-id="' + p.id + '" title="' + esc(p.nom) + '">' + av(p) + '</button>').join('');
}
async function devenir(id) {
  const p = profil(id); if (!p.id || p.id === S.me.id) return;
  S.me = p; store.set('sf_me', p.id);
  $('#me-chip').innerHTML = av(S.me) + '<span>' + esc(S.me.nom) + '</span>';
  stripTest(); closeModal();
  await chargerMesIds();
  if (S.tab === 'soiree') majSoiree(true); else go(S.tab);
  veille(); verifierAbonnementPush(); toast('Tu es ' + p.nom);
}
// archiver / restaurer un profil : protégé par un mot de passe (seule son empreinte SHA-256 est gardée en base)
async function empreinte(t) { const b = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('soiree-films:' + t)); return [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join(''); }
async function avecMotDePasse(action) {
  const r = (await DB.sel('reglages', 'cle=eq.mdp_profils'))[0], h = r && r.valeur && r.valeur.h;
  S.mdpSuite = { action, h };
  openModal('<h2>' + (h ? 'Mot de passe' : 'Choisis un mot de passe') + '</h2><p class="small muted">' + (h ? 'Archiver ou restaurer un profil est réservé à qui connaît le mot de passe.' : 'Il sera demandé pour archiver ou restaurer un profil.') + '</p>' +
    '<input type="password" id="mdp1" placeholder="Mot de passe" style="margin-top:12px" autocomplete="off">' + (h ? '' : '<input type="password" id="mdp2" placeholder="Encore une fois" style="margin-top:8px" autocomplete="off">') +
    '<button class="btn red block" style="margin-top:14px" data-act="mdp-ok">Valider</button><button class="btn ghost block" style="margin-top:8px" data-act="fermer">Annuler</button>');
  setTimeout(() => { const i = $('#mdp1'); if (i) i.focus(); }, 50);
}
async function mdpValider() {
  const m = S.mdpSuite; if (!m) return;
  const v = ($('#mdp1') || {}).value || '';
  if (v.length < 4) { toast('Au moins 4 caractères'); return; }
  try {
    if (!m.h) {
      if (v !== ($('#mdp2') || {}).value) { toast('Les deux mots de passe diffèrent'); return; }
      await DB.ups('reglages', [{ cle: 'mdp_profils', valeur: { h: await empreinte(v) } }], 'cle');
    } else if (await empreinte(v) !== m.h) { toast('Mot de passe incorrect'); return; }
    closeModal(); S.mdpSuite = null; await m.action();
  } catch (e) { erreur(e); }
}
function archiverProfil() {
  const id = S.edition.id;
  avecMotDePasse(async () => { await DB.upd('profils', 'id=eq.' + id, { actif: false }); profil(id).actif = false; toast('Profil archivé'); renderReglages(); });
}
function restaurerProfil(id) {
  avecMotDePasse(async () => { await DB.upd('profils', 'id=eq.' + id, { actif: true }); profil(id).actif = true; toast('Profil restauré'); renderReglages(); });
}

/* ---------- Avis rapide et bande-annonce ---------- */
function bandeAnnonce(key) {
  return key ? '<button class="ba" data-act="video" data-k="' + esc(key) + '" aria-label="Lire la bande-annonce"><img src="https://img.youtube.com/vi/' + esc(key) + '/hqdefault.jpg" alt="" loading="lazy"><span>▶ Bande-annonce</span></button>'
    : '<p class="small muted" style="margin-top:12px">Pas de bande-annonce disponible.</p>';
}
function avisBoutons(type, id, etat, avis, revoir) {
  const B = type === 'film'
    ? [['envie', 'Envie'], ['vu', 'Déjà vu'], ['aime', 'Aimé'], ['pas_aime', 'Pas aimé']]
    : [['envie', 'Envie'], ['en_cours', 'En cours'], ['vu', 'Vue (à jour)'], ['abandon', 'Abandonnée'], ['aime', 'Aimée'], ['pas_aime', 'Pas aimée']];
  return '<div class="icos">' + B.map(([k, l]) => {
    const on = k === 'aime' || k === 'pas_aime' ? avis === k : etat === k || (k === 'envie' && !!revoir);
    return '<button class="' + (on ? 'on k-' + k : '') + '" data-act="avis-' + type + '" data-id="' + id + '" data-k="' + k + '" title="' + l + '" aria-label="' + l + '">' + ico(ICOK[k] || 'vu') + '</button>';
  }).join('') + '</div>';
}
function actionsBoutons(liste) {
  return '<div class="icos">' + liste.map(([act, icone, l, id, extra]) => '<button data-act="' + act + '" data-id="' + id + '"' + (extra || '') + ' title="' + l + '" aria-label="' + l + '">' + ico(icone) + '</button>').join('') + '</div>';
}
async function avisFilm(id, k) {
  id = +id;
  try {
    await appliquerAvisFilm(id, k);
    majQA('film', id);
    if (k === 'vu' && etatOn('film', id, 'vu') && !S.actionsOuvert) { apresVu(id); return; }
    if (k === 'vu' && etatOn('film', id, 'vu')) apresVu(id);
    if (S.actionsOuvert) { closeModal(); toast(etatOn('film', id, k) ? LIB[k] + ' ✓' : 'Retiré'); } else openFilm(id);
    if (S.tab === 'liste' && S.vueListe === 'liste') renderListe();
  } catch (e) { erreur(e); }
}

/* ---------- Page d'accueil ---------- */
// Partout : les icônes d'action posées sur le bas de l'affiche (calées sur l'image elle-même)
function placerQA() {
  document.querySelectorAll('.poster').forEach(p => {
    const a = p.querySelector('.aff'), q = p.querySelector(':scope > .qa'); if (!a || !q) return;
    const ra = a.getBoundingClientRect(), rp = p.getBoundingClientRect();
    Object.assign(q.style, { top: (ra.top - rp.top) + 'px', left: (ra.left - rp.left) + 'px', width: ra.width + 'px', height: ra.height + 'px' });
  });
}
window.addEventListener('resize', () => { clearTimeout(S.qaT); S.qaT = setTimeout(placerQA, 150); });
new MutationObserver(() => { clearTimeout(S.qaM); S.qaM = setTimeout(placerQA, 60); }).observe(document.body, { childList: true, subtree: true });
document.addEventListener('toggle', () => setTimeout(placerQA, 30), true);   // replis « Voir les … pas dispo » qui s'ouvrent
async function renderAccueil() {
  app.innerHTML = '<div class="loader">Chargement…</div>';
  try {
    const depuis = new Date(Date.now() - 14 * 864e5).toISOString();
    const [liste, groupes, enCours, envFam, mesS] = await Promise.all([
      DB.sel('liste', 'profil_id=eq.' + S.me.id + '&select=*,films(*)&order=ajoute_le.desc'),
      DB.sel('series_groupes', 'actif=eq.true&select=*,series(*)' + TF),
      DB.sel('participants', 'profil_id=eq.' + S.me.id + '&select=soirees(etat,test)'),
      DB.sel('liste', 'or=(vu.eq.false,revoir.eq.true)&profil_id=neq.' + S.me.id + '&select=tmdb_id').catch(() => []),
      DB.sel('liste_series', 'profil_id=eq.' + S.me.id + '&select=*,series(*)').catch(() => [])
    ]);
    liste.forEach(r => { if (r.films) S.films[r.tmdb_id] = r.films; });
    S.liste = liste; S.mesIds = new Set(liste.map(r => r.tmdb_id));
    const envies = liste.filter(r => !r.vu || r.revoir);
    const histo0 = envies.length ? await DB.sel('historique_offres', 'tmdb_id=in.(' + envies.map(r => r.tmdb_id).join(',') + ')&date=gte.' + depuis + '&order=date.desc&limit=12') : [];
    // les changements balayés sont masqués pour ce profil, sur cet appareil
    const masques = new Set(JSON.parse(store.get('sf_bouge_' + S.me.id) || '[]'));
    // séries : nouveautés notées par le robot (nouvel épisode, nouvelle saison, arrivée sur une plateforme), selon où j'en suis
    mesS.forEach(r => { if (r.series) S.series[r.tmdb_id] = r.series; });
    const stS = Object.fromEntries(mesS.map(r => [r.tmdb_id, r.statut]));
    groupes.filter(g => (g.membres || []).includes(S.me.id)).forEach(g => { if (stS[g.tmdb_id] !== 'abandon') stS[g.tmdb_id] = 'en_cours'; if (g.series) S.series[g.tmdb_id] = g.series; });
    const idsS = Object.keys(stS).filter(id => stS[id] !== 'abandon');
    const hS = idsS.length ? await DB.sel('historique_series', 'tmdb_id=in.(' + idsS.join(',') + ')&date=gte.' + depuis + '&order=date.desc&limit=30').catch(() => []) : [];
    const pourMoi = h => { const st = stS[h.tmdb_id]; return h.genre === 'episode' ? st === 'en_cours' : h.genre === 'dispo' ? st === 'envie' : ['en_cours', 'vu'].includes(st); };
    const histoV = histo0.map(h => ({ ...h, k: String(h.id) })).concat(hS.filter(pourMoi).map(h => ({ ...h, k: 's' + h.id, tv: true })))
      .filter(h => !masques.has(h.k)).sort((a, b) => String(b.date).localeCompare(String(a.date))).slice(0, 40);
    if (S.tab !== 'accueil') return;
    // Mes séries : celles qu'on regarde ensemble, mes séries en cours, et les « à jour » qui ont une nouvelle saison.
    // Ordre : commencées ces 7 derniers jours (la plus récente en tête), puis nouvel épisode (10 jours), puis les autres par dernière activité.
    // Mes séries, dans cet ordre : en cours (ensemble ou seul, et « à jour » avec une nouvelle saison), envies,
    // puis les terminées (série finie, ou vue par moi), puis les abandonnées. Deux lignes au plus, puis « Voir plus ».
    const mesGroupes = groupes.filter(g => (g.membres || []).includes(S.me.id) && g.series);
    const enG = new Set(mesGroupes.map(g => g.tmdb_id)), auj = isoJour(new Date());
    const nouvEp = s => { const d = (s || {}).dernier_ep; return d && d.date && d.date <= auj && new Date(d.date) > Date.now() - 10 * 864e5 ? d.date : ''; };
    const monR = id => mesS.find(r => r.tmdb_id === id);
    const itemsS = mesGroupes.map(g => ({ g, id: g.tmdb_id, s: g.series, r: monR(g.tmdb_id), st: ['vu', 'abandon'].includes((monR(g.tmdb_id) || {}).statut) ? monR(g.tmdb_id).statut : 'en_cours', debut: g.cree_le }))
      .concat(mesS.filter(r => r.series && !enG.has(r.tmdb_id))
        .map(r => ({ r, id: r.tmdb_id, s: r.series, st: r.statut, debut: r.statut === 'en_cours' ? r.maj_le || r.ajoute_le : null, act: r.maj_le || r.ajoute_le })));
    const recent = x => x.debut && new Date(x.debut) > Date.now() - 7 * 864e5 ? String(x.debut) : '';
    const finie = x => ['Ended', 'Canceled'].includes((x.s || {}).statut);
    const neuve = x => x.r && (etiquetteEp(x.s, x.r) || {}).neuf;
    const palier = x => x.st === 'abandon' ? 0 : x.st === 'vu' && !neuve(x) ? 1 : finie(x) && !neuve(x) ? 2 : x.st === 'envie' ? 3 : 4;
    const cleS = x => palier(x) + (palier(x) < 4 ? String(x.act || x.debut || '') : recent(x) ? '3' + recent(x) : nouvEp(x.s) || neuve(x) ? '2' + (nouvEp(x.s) || auj) : '1' + String(x.act || x.debut || ''));
    itemsS.sort((a, b) => cleS(b).localeCompare(cleS(a)));
    const ligneBouge = h => { const f = (h.tv ? S.series : S.films)[h.tmdb_id] || {};
      return '<button class="hist swipe" data-act="' + (h.tv ? 'serie' : 'film') + '" data-id="' + h.tmdb_id + '" data-sw="bouge" data-k="' + esc(h.k) + '">' + poster(f.affiche, 'w92') + '<span><b>' + esc(f.titre) + '</b>' + (h.tv ? ' <span class="small muted">série</span>' : '') + '<br><span class="small">' + esc(h.resume) +
        '</span><br><span class="small muted">' + esc(new Date(h.date).toLocaleDateString('fr-FR')) + '</span></span></button>'; };
    const carteBouge = h => { const f = (h.tv ? S.series : S.films)[h.tmdb_id] || {};
      return '<button class="car-t" data-act="' + (h.tv ? 'serie' : 'film') + '" data-id="' + h.tmdb_id + '" data-k="' + esc(h.k) + '">' + poster(f.affiche, 'w185') + '<span class="t">' + esc(f.titre) + '</span><span class="m">' + esc(h.resume) + ' · ' + esc(new Date(h.date).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' })) + '</span></button>'; };
    S.bougeTout = '<h2>Ça a bougé dans ma liste</h2><div class="stack" id="bouge-tout">' + histoV.map(ligneBouge).join('') + '</div>';
    const carteS = x => x.g ? '<div class="poster">' + carteGroupe(x.g) + (x.st === 'en_cours' && resteAVoir(x.s, x.g) !== 0 ? boutonPlus1(x.id) : '') + qaBloc('serie', x.id) + '</div>'
      : x.st === 'en_cours' ? tuile({ id: x.id, media_type: 'tv', title: x.s.titre, poster_path: x.s.affiche, ep: etiquetteEp(x.s, x.r) || (recent(x) ? { txt: 'Commencée' } : null), nodate: true }).replace(/<\/div>$/, boutonPlus1(x.id) + '</div>')
      : tuile({ id: x.id, media_type: 'tv', title: x.s.titre, poster_path: x.s.affiche, ep: etiquetteEp(x.s, x.r) || (recent(x) ? { txt: 'Commencée' } : null), nodate: true });
    // … et, dans mes envies dispo, les films devenus disponibles ces 7 derniers jours avant le tirage du jour
    const recents = {}; histo0.filter(h => new Date(h.date) > Date.now() - 7 * 864e5).forEach(h => { if (!recents[h.tmdb_id] || h.date > recents[h.tmdb_id]) recents[h.tmdb_id] = h.date; });
    const dispos = envies.filter(r => dispo(S.films[r.tmdb_id]));
    const dispoListe = dispos.filter(r => recents[r.tmdb_id]).sort((a, b) => recents[b.tmdb_id].localeCompare(recents[a.tmdb_id]))
      .concat(tourner(dispos.filter(r => !recents[r.tmdb_id]), new Set(envFam.map(x => x.tmdb_id)))).slice(0, 10);
    S.seriesTout = '<h2>Mes séries</h2><div class="grid">' + itemsS.map(carteS).join('') + '</div>';
    app.innerHTML = '<h1 class="seance">La séance de <span>' + esc(S.me.nom.replace(/_test$/, '')) + '</span></h1>' +
      (enCours.some(x => x.soirees && ACTIFS.includes(x.soirees.etat) && (TEST || !x.soirees.test)) ? '' :
        '<button class="organise" data-act="nouvelle-soiree"><i class="o1"></i><i class="o2">' + ico('popcorn') + '</i><i class="o3">' + ico('ajout') + '</i><b>Organise la prochaine soirée</b><i class="strip"></i></button>') +

      (itemsS.length ? '<div class="sec" id="mes-series"><h3>Mes séries</h3><div class="rangee">' + itemsS.slice(0, 10).map(carteS).join('') + (itemsS.length > 10 ? '<button class="car-t car-tout" data-act="tout-series"><span>Voir plus<br><b>' + itemsS.length + '</b></span></button>' : '') + '</div></div>' : '') +
      '<div class="sec" id="ce-soir"' + (dispoListe.length ? '' : ' hidden') + '><h3>Mes envies dispo ce soir</h3><div class="rangee">' + dispoListe.map(r => { const f = S.films[r.tmdb_id], p = statut(f).provs[0]; return tuile({ id: f.tmdb_id, title: f.titre, poster_path: f.affiche, badge: ' ', coin: p ? logo(p) : '', ep: r.vu && r.revoir ? { txt: 'À revoir' } : null }); }).join('') + '</div></div>' +
      '<div class="sec" id="series-dec" hidden><h3>Séries à découvrir</h3><div class="rangee"></div></div>' +
      (histoV.length ? '<div class="sec" id="bouge"><h3>Ça a bougé dans ma liste</h3><div class="rangee car">' + histoV.slice(0, 6).map(carteBouge).join('') + (histoV.length > 6 ? '<button class="car-t car-tout" data-act="tout-bouge"><span>Voir plus<br><b>' + histoV.length + '</b></span></button>' : '') + '</div></div>' : '') +
      '<div id="recos-notes"></div><div id="dispo-fam"></div>';
    dispoFamille(dispoListe.length);
    bandeRecosNotes().catch(() => {});
    const sansEps = mesGroupes.filter(g => g.saison && !epsDe(g.tmdb_id)).map(g => g.tmdb_id);
    if (sansEps.length && !S.epsCharges) { S.epsCharges = true; Promise.all([...new Set(sansEps)].map(id => chargerEps(id).catch(() => {}))).then(() => { if (S.tab === 'accueil' && !S.modalOpen) renderAccueil(); }); }
    seriesADecouvrir(new Set(mesS.map(r => r.tmdb_id).concat(mesGroupes.map(g => g.tmdb_id)))).catch(() => {});
    suggestionsDuJour(liste).then(sg => insererSuggestions(sg)).catch(() => {});
    // disponibilités périmées de mes envies : on les rafraîchit, puis on réaffiche si ça change
    const vieux = envies.filter(r => { const f = S.films[r.tmdb_id]; return !f || !f.offres_maj || Date.now() - new Date(f.offres_maj) > STALE; }).slice(0, 15);
    if (vieux.length && !S.accueilRafraichi) { S.accueilRafraichi = true; Promise.all(vieux.map(r => getFilm(r.tmdb_id, true).catch(() => {}))).then(() => { if (S.tab === 'accueil' && !S.modalOpen) renderAccueil(); }); }
  } catch (e) { app.innerHTML = '<div class="err">' + esc(e.message) + '</div>'; }
}
// Séries à découvrir sur nos abonnements : grosse prime aux nouveautés (saisons diffusées ces derniers mois), mes goûts, et un tirage qui change chaque jour
async function seriesADecouvrir(miennes) {
  if (!S.abos || !S.abos.length) return;
  const base = { watch_region: 'FR', with_watch_providers: S.abos.join('|'), with_watch_monetization_types: 'flatrate|free|ads', 'vote_count.gte': 20, sort_by: 'popularity.desc', without_genres: '10762,10763,10764,10766,10767' };
  const recents = Object.assign({}, base, { 'air_date.gte': isoJour(new Date(Date.now() - 182 * 864e5)), 'air_date.lte': isoJour(new Date()) });
  const [, , pages] = await Promise.all([seriesRecentes().catch(() => {}), affinites([S.me.id], true).catch(() => {}),
    Promise.all([[recents, 1], [recents, 2], [recents, 3], [base, 1], [base, 2]].map(([q, pg]) => TMDB('/discover/tv', Object.assign({}, q, { page: pg })).catch(() => ({}))))]);
  const l = dedupe(pages.flatMap(r => r.results || [])).filter(m => m.poster_path && !miennes.has(m.id))
    .map(m => ({ ...m, media_type: 'tv', title: m.name, release_date: m.first_air_date }));
  const choix = ordreTournant(l, id => miennes.has(id)).slice(0, 10);
  const z = $('#series-dec'); if (!z || S.tab !== 'accueil' || !choix.length) return;
  const rec = (S.airRec || {}).r || {};
  z.querySelector('.rangee').innerHTML = choix.map(m => tuile({ ...m, badge: rec[m.id] === 6 && String(m.first_air_date || '').slice(0, 4) < String(new Date().getFullYear() - 1) ? 'Nouvelle saison' : String(m.first_air_date || '').slice(0, 4) })).join('');
  z.hidden = false;
}
// « Ce soir » : mes envies dispo tournent chaque jour (tirage fixe pour la journée, pondéré),
// et deux suggestions « Ça pourrait te plaire » s'y glissent.
function graine(str) { let h = 2166136261; for (const c of str) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619); } return () => { h = Math.imul(h ^ (h >>> 15), 2246822507); h = Math.imul(h ^ (h >>> 13), 3266489909); h ^= h >>> 16; return (h >>> 0) / 4294967296; }; }
const lsGet = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) || d; } catch (e) { return d; } };
const lsSet = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* rien */ } };
function tourner(l, famille) {
  const jour = isoJour(new Date()), rnd = graine(S.me.id + jour);
  const poids = r => { const f = S.films[r.tmdb_id] || {}, age = r.ajoute_le ? (Date.now() - new Date(r.ajoute_le)) / 864e5 : 0;
    return 1 + Math.min(age / 30, 3) + (famille.has(r.tmdb_id) ? 1.5 : 0) + 1.5 * poidsPrix(S.recomp && S.recomp[r.tmdb_id]); };
  // tirage pondéré : clé = u^(1/poids), la plus grande d'abord
  const out = l.map(r => ({ r, k: Math.pow(rnd(), 1 / poids(r)) })).sort((a, b) => b.k - a.k).map(x => x.r);
  // celui qui était en tête un autre jour passe en fin de liste
  const cle = 'sf_tete_' + S.me.id, t = lsGet(cle, {});
  if (t.jour !== jour) {
    const i = out.findIndex(r => r.tmdb_id === t.id);
    if (i === 0 && out.length > 1) out.push(out.shift());
    lsSet(cle, { jour, id: out[0] && out[0].tmdb_id });
  }
  return out;
}
async function suggestionsDuJour(liste) {
  const jour = isoJour(new Date()), cle = 'sf_sugg_' + S.me.id, c = lsGet(cle, {});
  if (c.jour === jour && Array.isArray(c.l)) return c.l;
  const rnd = graine('sugg' + S.me.id + jour);
  const [ecartes, suivis] = await Promise.all([
    DB.sel('ecartes', 'profil_id=eq.' + S.me.id + '&type=eq.film&select=tmdb_id').catch(() => []),
    DB.sel('suivis', 'profil_id=eq.' + S.me.id + '&select=personne_id,nom').catch(() => [])]);
  const deja = lsGet('sf_sugg_vues_' + S.me.id, {});   // tmdb_id -> date de dernière présentation
  const exclus = new Set([...liste.map(r => r.tmdb_id), ...ecartes.map(e => e.tmdb_id)]);
  const cands = {};
  const ajoute = (m, pts, raison) => {
    if (!m || exclus.has(m.id) || !m.poster_path) return;
    const x = cands[m.id] = cands[m.id] || { m, score: (m.vote_average || 0) / 10, raisons: [] };
    x.score += pts; if (raison && !x.raisons.includes(raison)) x.raisons.push(raison);
  };
  // films aimés : quelques-uns au hasard, leurs recommandations
  const aimes = liste.filter(r => r.avis === 'aime' && r.films).map(r => ({ r, k: rnd() })).sort((a, b) => a.k - b.k).slice(0, 5).map(x => x.r);
  const recs = await Promise.all(aimes.map(r => TMDB('/movie/' + r.tmdb_id + '/recommendations', { page: 1 }).catch(() => ({}))));
  recs.forEach((rep, i) => (rep.results || []).slice(0, 12).forEach(m => ajoute(m, 2, 'Parce que tu as aimé ' + aimes[i].films.titre)));
  // artistes suivis : leurs films déjà sur nos abonnements
  const abos = (S.abos || []).join('|');
  const arts = suivis.map(x => ({ x, k: rnd() })).sort((a, b) => a.k - b.k).slice(0, 4).map(o => o.x);
  const fil = await Promise.all(arts.map(a => TMDB('/discover/movie', { with_people: a.personne_id, sort_by: 'popularity.desc', watch_region: 'FR', with_watch_providers: abos, with_watch_monetization_types: 'flatrate|free|ads' }).catch(() => ({}))));
  fil.forEach((rep, i) => (rep.results || []).slice(0, 8).forEach(m => { ajoute(m, 1, 'Avec ' + arts[i].nom + ', que tu suis'); if (cands[m.id]) cands[m.id].dispoSure = true; }));
  // les films primés passent devant (couronne ≈ une recommandation d'un film aimé)
  const pre = Object.values(cands).sort((a, b) => b.score - a.score).slice(0, 30);
  const rec = await recompenses(pre.map(x => x.m.id)).catch(() => ({}));
  pre.forEach(x => { const r = rec[x.m.id]; x.score += 1.8 * poidsPrix(r); const mp = meilleurPrix(r); if (mp) x.prime = mp; });
  // un film déjà proposé ces 5 derniers jours revient moins vite
  const l = Object.values(cands).map(x => { const d = deja[x.m.id]; if (d && Date.now() - new Date(d) < 5 * 864e5) x.score -= 3; x.score += rnd() * 0.8; return x; }).sort((a, b) => b.score - a.score);
  // on garde les deux premiers disponibles sur nos abonnements ou en gratuit
  const garde = [];
  for (const x of l.slice(0, 12)) {
    if (garde.length >= 2) break;
    let ok = x.dispoSure;
    if (!ok) { try { const w = await TMDB('/movie/' + x.m.id + '/watch/providers'); const fr = (w.results && w.results.FR) || {};
      ok = (fr.flatrate || []).some(p => (S.abos || []).includes(p.provider_id)) || (fr.free || []).length > 0 || (fr.ads || []).length > 0; } catch (e) { ok = false; } }
    if (ok) garde.push({ id: x.m.id, title: x.m.title, poster_path: x.m.poster_path, raison: (x.prime ? x.prime + ' · ' : '') + x.raisons[0] });
  }
  garde.forEach(g => { deja[g.id] = jour; });
  lsSet('sf_sugg_vues_' + S.me.id, deja);
  if (garde.length) lsSet(cle, { jour, l: garde });
  return garde;
}
function insererSuggestions(sg) {
  const sec = $('#ce-soir'); if (!sec || !sg.length || S.tab !== 'accueil' || sec.querySelector('.suggestion')) return;
  const r = sec.querySelector('.rangee');
  const html = m => tuile({ id: m.id, title: m.title, poster_path: m.poster_path, badge: m.raison || 'Ça pourrait te plaire', coin: '<span class="sugg">Ça pourrait te plaire</span>' });
  sg.forEach((m, i) => {
    const pos = i === 0 ? 2 : 6, d = document.createElement('div'); d.innerHTML = html(m);
    const el = d.firstElementChild; el.classList.add('suggestion');
    r.insertBefore(el, r.children[pos] || null);
  });
  sec.hidden = false;
}
// Rien de dispo dans ma liste : ce qui l'est dans les listes de la famille, et des pistes
async function dispoFamille(nbMiens) {
  const el = $('#dispo-fam'); if (!el) return;
  try {
    const ids = famille().filter(p => p.id !== S.me.id).map(p => p.id);
    const r = ids.length ? await DB.sel('liste', 'or=(vu.eq.false,revoir.eq.true)&profil_id=in.(' + ids.join(',') + ')&select=profil_id,tmdb_id,films(*)') : [];
    const par = {};
    r.forEach(x => { if (x.films && dispo(x.films) && !S.mesIds.has(x.tmdb_id)) { S.films[x.tmdb_id] = x.films; (par[x.tmdb_id] = par[x.tmdb_id] || []).push(x.profil_id); } });
    const l = Object.keys(par).sort((a, b) => par[b].length - par[a].length).slice(0, 12);
    if (!$('#dispo-fam')) return;
    $('#dispo-fam').innerHTML = (l.length ? '<div class="sec"><h3>Dans les envies de la famille</h3><div class="rangee">' +
      l.map(id => { const p = statut(S.films[id]).provs[0]; return tuile({ id: +id, title: S.films[id].titre, poster_path: S.films[id].affiche, badge: ' ', coin: p ? logo(p) : '', avs: par[id] }); }).join('') + '</div></div>' : '') +
      (l.length || nbMiens ? '' : '<div class="row" style="margin-top:16px"><button class="btn" data-act="tab" data-k="chercher">' + ico('chercher') + ' Chercher un film</button></div>');
  } catch (e) { el.innerHTML = ''; }
}
function infoEpisodes(s) {
  const d = s.dernier_ep, p = s.prochain_ep, auj = isoJour(new Date());
  if (d && d.date && new Date(d.date) > Date.now() - 10 * 864e5 && d.date <= auj) return 'Nouvel épisode S' + d.s + 'E' + d.e + ' sorti le ' + fmtDate(d.date);
  if (p && p.date) return (p.e === 1 ? 'Saison ' + p.s + ' le ' : 'Prochain épisode S' + p.s + 'E' + p.e + ' le ') + fmtDate(p.date);
  return s.statut === 'Ended' ? 'Série terminée' : s.statut === 'Canceled' ? 'Série annulée' : '';
}
/* ---------- Où j'en suis dans une série ---------- */
// progression = le « groupe » de la série dont je fais partie (seul ou à plusieurs) : saison + dernier épisode vu
// nombre d'épisodes de chaque saison (TMDB), gardé 3 jours sur le téléphone
S.eps = {};
function epsDe(id) { if (S.eps[id]) return S.eps[id]; const c = lsGet('sf_eps_' + id, null); if (c && Date.now() - c.t < 3 * 864e5) return (S.eps[id] = c.n); return null; }
async function chargerEps(id) {
  const c = epsDe(id); if (c) return c;
  const d = await TMDB('/tv/' + id);
  const n = {}; (d.seasons || []).filter(x => x.season_number > 0 && x.episode_count).forEach(x => { n[x.season_number] = x.episode_count; });
  S.eps[id] = n; lsSet('sf_eps_' + id, { t: Date.now(), n });
  return n;
}
// épisodes déjà sortis que je n'ai pas vus (null si on ne sait pas)
function resteAVoir(s, g) {
  const d = s && s.dernier_ep; if (!g || !g.saison || !d || !d.s) return null;
  if (g.saison > d.s || (g.saison === d.s && (g.episode || 0) >= d.e)) return 0;
  if (g.saison === d.s) return d.e - (g.episode || 0);
  const eps = epsDe(s.tmdb_id); if (!eps) return null;
  let n = (eps[g.saison] || 0) - (g.episode || 0); for (let k = g.saison + 1; k < d.s; k++) n += eps[k] || 0;
  return Math.max(0, n + d.e);
}
function texteProgres(s, g) {
  if (!g || !g.saison) return '';
  const r = resteAVoir(s, g);
  return r === 0 ? 'À jour' : r ? r + ' à voir' : '';
}
const monGroupe = (groupes, id) => groupes.filter(g => g.tmdb_id === id && (g.membres || []).includes(S.me.id)).sort((a, b) => ((b.saison || 0) * 1000 + (b.episode || 0)) - ((a.saison || 0) * 1000 + (a.episode || 0)))[0] || null;
const boutonPlus1 = id => '<button class="plus1" data-act="plus1" data-id="' + id + '" aria-label="Un épisode de plus vu" title="Un épisode de plus (appui long : choisir)">+1</button>';
// +1 épisode : passe à la saison suivante en fin de saison, ne dépasse pas le dernier épisode sorti
async function plusUn(id) {
  id = +id;
  try {
    const s = await getSerie(id), eps = await chargerEps(id).catch(() => ({}));
    const [g0] = (await DB.sel('series_groupes', 'tmdb_id=eq.' + id + '&actif=eq.true' + TF)).filter(g => (g.membres || []).includes(S.me.id)).sort((a, b) => ((b.saison || 0) * 1000 + (b.episode || 0)) - ((a.saison || 0) * 1000 + (a.episode || 0)));
    let sa = (g0 && g0.saison) || 1, ep = (g0 && g0.saison ? g0.episode || 0 : 0) + 1;
    if (eps[sa] && ep > eps[sa]) { sa++; ep = 1; }
    const d = s.dernier_ep;
    if (d && d.s && (sa > d.s || (sa === d.s && ep > d.e))) { toast('Tu es à jour : pas encore d\'autre épisode'); return; }
    if (g0) await DB.upd('series_groupes', 'id=eq.' + g0.id, { saison: sa, episode: ep });
    else await DB.ins('series_groupes', [{ tmdb_id: id, membres: [S.me.id], saison: sa, episode: ep, cree_par: S.me.id, test: TEST }]);
    const r = (await DB.sel('liste_series', 'profil_id=eq.' + S.me.id + '&tmdb_id=eq.' + id))[0];
    if (!r || r.statut !== 'en_cours') await DB.ups('liste_series', [{ profil_id: S.me.id, tmdb_id: id, statut: 'en_cours' }], 'profil_id,tmdb_id');
    toast('S' + sa + ' · É' + ep + ' vu ✓');
    // dernier épisode d'une série finie : on propose de la passer en vue, avec une note
    const derniere = Math.max(0, ...Object.keys(eps).map(Number));
    if (['Ended', 'Canceled'].includes(s.statut) && derniere && sa === derniere && ep >= (eps[derniere] || 0)) return modalFinSerie(s);
    if (S.modalOpen && S.ficheOuverte === 's' + id) openSerie(id); else if (S.tab === 'accueil') renderAccueil();
  } catch (e) { erreur(e); }
}
function modalFinSerie(s) {
  S.finSerie = s;
  openModal('<div style="text-align:center"><h2>Série terminée ?</h2><p class="muted">Tu as vu le dernier épisode de <b>' + esc(s.titre) + '</b>. Ta note :</p>' +
    '<div class="stars">' + [1, 2, 3, 4, 5].map(i => '<button data-act="fin-serie" data-k="' + i + '" aria-label="' + i + ' étoiles">★</button>').join('') + '</div>' +
    '<button class="btn ghost block" style="margin-top:8px" data-act="fin-serie" data-k="0">Vue, sans note</button>' +
    '<button class="btn ghost block" style="margin-top:8px" data-act="fermer">Annuler</button></div>');
}
async function finSerie(k) {
  const s = S.finSerie; if (!s) return;
  try {
    await DB.ups('liste_series', [{ profil_id: S.me.id, tmdb_id: s.tmdb_id, statut: 'vu', vu_saisons: s.nb_saisons || null, ...(k ? { etoiles: k } : {}) }], 'profil_id,tmdb_id');
    closeModal(); toast('Série vue ✓'); if (S.tab === 'accueil') renderAccueil();
  } catch (e) { erreur(e); }
}
// appui long sur +1 : ouvre la fiche sur « où on en est » pour avancer de plusieurs épisodes
document.addEventListener('pointerdown', e => {
  const b = e.target.closest && e.target.closest('[data-act=plus1]'); if (!b) return;
  clearTimeout(S.lpT); S.lp = false;
  S.lpT = setTimeout(() => { S.lp = true; openSerie(+b.dataset.id, true); }, 550);
});
['pointerup', 'pointercancel', 'pointerleave'].forEach(t => document.addEventListener(t, () => clearTimeout(S.lpT)));
document.addEventListener('contextmenu', e => { if (e.target.closest && e.target.closest('[data-act=plus1]')) e.preventDefault(); });
// liste des épisodes de la saison choisie (nombre connu par TMDB ; sinon 30 par défaut)
function optionsEpisodes(id, saison, choisi) {
  const n = (epsDe(id) || {})[saison] || Math.max(30, choisi || 0);
  return '<option value="">–</option>' + Array.from({ length: n }, (_, i) => '<option value="' + (i + 1) + '"' + (choisi === i + 1 ? ' selected' : '') + '>' + (i + 1) + '</option>').join('');
}
function carteGroupe(g) {
  const s = g.series || S.series[g.tmdb_id] || {}, info = texteProgres(s, g) || infoEpisodes(s);
  const ou = g.saison ? 'S' + g.saison + (g.episode ? ' · É' + g.episode : '') : '';
  return '<button class="affc serie-r" data-act="serie" data-id="' + g.tmdb_id + '" aria-label="' + esc(s.titre) + '">' +
    affiche(s.affiche, 'w342', s.titre, (ou ? '<span class="ou">' + ou + '</span>' : '') + '<span class="avs">' + (g.membres || []).map(id => av(profil(id))).join('') + '</span>') +
    (info ? '<span class="sg-info">' + esc(info) + '</span>' : '') + '</button>';
}

/* Recommandations : famille, films proches de ceux que j'ai aimés */
async function calcRecos(me) {
    const [mesListe, ecartes, notesAutres, aimesAutres, mesNotes] = await Promise.all([
      DB.sel('liste', 'profil_id=eq.' + me + '&select=tmdb_id,vu,avis,revoir'),
      DB.sel('ecartes', 'profil_id=eq.' + me + '&type=eq.film'),
      DB.sel('notes', 'etoiles=gte.4&profil_id=neq.' + me + '&select=profil_id,tmdb_id,etoiles'),
      DB.sel('liste', 'avis=eq.aime&profil_id=neq.' + me + '&select=profil_id,tmdb_id'),
      DB.sel('notes', 'profil_id=eq.' + me + '&etoiles=gte.4&select=tmdb_id,etoiles,cree_le&order=cree_le.desc')
    ]);
    const exclus = new Set([...mesListe.map(r => r.tmdb_id), ...ecartes.map(e => e.tmdb_id)]);
    const cand = {};
    const ajoute = (id, raison, score, base) => { if (exclus.has(+id)) return; const c = cand[id] || (cand[id] = { id: +id, raisons: [], score: 0, base }); if (!c.raisons.includes(raison)) c.raisons.push(raison); c.score += score; };
    const fam = {};
    notesAutres.concat(aimesAutres.map(a => ({ ...a, etoiles: 5 }))).forEach(n => {
      const p = profil(n.profil_id); if (!p.id || (!TEST && p.test) || p.invite) return;
      (fam[n.tmdb_id] = fam[n.tmdb_id] || {})[n.profil_id] = Math.max(n.etoiles, (fam[n.tmdb_id] || {})[n.profil_id] || 0);
    });
    Object.entries(fam).forEach(([id, qui]) => { const ps = Object.keys(qui); if (!exclus.has(+id)) { cand[id] = cand[id] || { id: +id, raisons: [], score: 0 }; cand[id].qui = ps; } ajoute(id, (ps.length > 1 ? noms(ps) + ' ont aimé' : noms(ps) + (qui[ps[0]] >= 5 ? ' a adoré' : ' a aimé')), 10 + 3 * ps.length); });
    const graines = [...new Set(mesListe.filter(r => r.avis === 'aime').map(r => r.tmdb_id).concat(mesNotes.map(n => n.tmdb_id)))].slice(0, 3);
    await filmsEnCache(graines.concat(Object.keys(fam).map(Number)));
    const recs = await Promise.all(graines.map(g => TMDB('/movie/' + g + '/recommendations').catch(() => ({}))));
    graines.forEach((g, k) => (recs[k].results || []).slice(0, 8).forEach((m, i) => ajoute(m.id, 'Comme ' + ((S.films[g] || {}).titre || 'un film'), 6 - i * 0.5, m)));
    const top = Object.values(cand).sort((a, b) => b.score - a.score).slice(0, 12);
    await Promise.all(top.map(async c => {
      try {
        if (!S.films[c.id]) { const w = await TMDB('/movie/' + c.id + '/watch/providers'); c.offres = compactOffres(w.results && w.results.FR); }
        else c.offres = S.films[c.id].offres;
      } catch (e) { c.offres = {}; }
      c.st = statut({ offres: c.offres, sortie: (c.base && c.base.release_date) || (S.films[c.id] || {}).sortie });
    }));
  return top.sort((a, b) => (a.st.rang - b.st.rang) || (b.score - a.score));
}
async function chargerRecos() {
  const el = $('#reco'); if (!el) return;
  try {
    const liste = (await calcRecos(S.me.id)).slice(0, 12);
    if (!$('#reco')) return;
    $('#reco').innerHTML = liste.length ? '<div class="grid">' + liste.map(c => {
      const f = S.films[c.id] || {}, titre = f.titre || (c.base && c.base.title), aff = f.affiche || (c.base && c.base.poster_path), pr = c.st.provs[0];
      return '<div class="poster reco"><button style="width:100%;text-align:left" data-act="film" data-id="' + c.id + '" aria-label="' + esc(titre) + '">' + affiche(aff, 'w342', titre, (pr ? '<span class="coin">' + logo(pr) + '</span>' : '') + (c.qui ? '<span class="avs">' + c.qui.map(id => av(profil(id))).join('') + '</span>' : '')) +
        (c.qui ? '' : '<div class="m raison">' + esc(c.raisons[0] || '') + '</div>') + '</button>' +
        '<div class="qa"><button data-act="reco-envie" data-id="' + c.id + '" title="Il me fait envie" aria-label="Il me fait envie">' + ico('pouce') + '</button>' +
        '<button data-act="reco-avis" data-k="vu" data-id="' + c.id + '" title="Déjà vu" aria-label="Déjà vu">' + ico('vu') + '</button>' +
        '<button data-act="reco-avis" data-k="aime" data-id="' + c.id + '" title="Vu et aimé" aria-label="Vu et aimé">' + ico('aime') + '</button>' +
        '<button data-act="ecarter" data-id="' + c.id + '" title="Pas pour moi" aria-label="Pas pour moi">' + ico('pouce_bas') + '</button></div></div>';
    }).join('') + '</div>' : '<p class="muted">Marque des films « Aimé » ou note-les après vos soirées : les recommandations apparaîtront ici, avec leur raison.</p>';
  } catch (e) { if ($('#reco')) $('#reco').innerHTML = '<p class="muted">Recommandations indisponibles pour l\'instant.</p>'; console.warn(e); }
}

/* ---------- Séries ---------- */
const epInfo = e => e ? { id: e.id, s: e.season_number, e: e.episode_number, nom: e.name, date: e.air_date } : null;
const STATUT_SERIE = { 'Returning Series': 'En cours de diffusion', Ended: 'Terminée', Canceled: 'Annulée', 'In Production': 'En production', Planned: 'Annoncée' };
function rowSerie(d) {
  const wp = d['watch/providers'];
  return { tmdb_id: d.id, titre: d.name, titre_original: d.original_name, affiche: d.poster_path, debut: d.first_air_date || null, statut: d.status,
    nb_saisons: d.number_of_seasons, nb_episodes: d.number_of_episodes, resume: d.overview, genres: (d.genres || []).map(g => g.name).join(', '),
    video: pickVideo(d), offres: compactOffres(wp && wp.results && wp.results.FR), dernier_ep: epInfo(d.last_episode_to_air), prochain_ep: epInfo(d.next_episode_to_air),
    maj: new Date().toISOString() };
}
async function getSerie(id, refresh = false) {
  id = +id;
  let s = S.series[id];
  if (!s) { const r = await DB.sel('series', 'tmdb_id=eq.' + id); s = r[0]; if (s) S.series[id] = s; }
  if (s && s.maj && Date.now() - new Date(s.maj) < STALE && !refresh) return s;
  const d = await TMDB('/tv/' + id, { append_to_response: 'watch/providers,videos', include_video_language: 'fr,en,null' });
  const row = rowSerie(d);
  const saved = await DB.ups('series', [row], 'tmdb_id');
  S.series[id] = (saved && saved[0]) || row;
  return S.series[id];
}
async function renderSeriesListe() {
  app.innerHTML = switchListe() + '<div class="loader">Chargement…</div>';
  try {
    const [mes, groupes] = await Promise.all([
      DB.sel('liste_series', 'profil_id=eq.' + S.me.id + '&select=*,series(*)&order=ajoute_le.desc'),
      DB.sel('series_groupes', 'actif=eq.true&select=*,series(*)' + TF)
    ]);
    if (S.tab !== 'liste' || S.vueListe !== 'series') return;
    mes.concat(groupes).forEach(r => { if (r.series) S.series[r.tmdb_id] = r.series; });
    S.mesSeries = new Set(mes.map(r => r.tmdb_id));
    const mesG = groupes.filter(g => (g.membres || []).includes(S.me.id));
    const enGroupe = new Set(mesG.map(g => g.tmdb_id));
    const carteS = r => { const s = S.series[r.tmdb_id] || {}; return '<button class="card" data-act="serie" data-id="' + r.tmdb_id + '">' + poster(s.affiche, 'w154') +
      '<span><span class="t">' + esc(s.titre) + '</span><span class="m">' + [String(s.debut || '').slice(0, 4), s.nb_saisons ? s.nb_saisons + ' saison' + (s.nb_saisons > 1 ? 's' : '') : '', STATUT_SERIE[s.statut]].filter(Boolean).map(esc).join(' · ') +
      '</span><span class="badges">' + badgeStatut({ offres: s.offres }) + (r.avis === 'aime' ? '<span class="badge b-gratuit">Aimée</span>' : r.avis === 'pas_aime' ? '<span class="badge b-payant">Pas aimée</span>' : '') + '</span></span></button>'; };
    const envie = mes.filter(r => r.statut === 'envie' && !enGroupe.has(r.tmdb_id));
    const encours = mes.filter(r => r.statut === 'en_cours' && !enGroupe.has(r.tmdb_id));
    const vues = mes.filter(r => r.statut === 'vu');
    app.innerHTML = switchListe() +
      (mesG.length ? '<div class="sec" style="margin-top:0"><h3>On regarde ensemble</h3><div class="cards">' + mesG.map(carteGroupe).join('') + '</div></div>' : '') +
      (encours.length ? '<div class="sec"><h3>En cours</h3><div class="cards">' + encours.map(carteS).join('') + '</div></div>' : '') +
      '<div class="sec"><h3>Envie de voir</h3>' + (envie.length ? '<div class="cards">' + envie.map(carteS).join('') + '</div>' : '<p class="muted">Cherche une série dans Chercher et touche « + ».</p>') + '</div>' +
      (vues.length ? '<div class="sec"><h3>Vues</h3><div class="cards">' + vues.map(carteS).join('') + '</div></div>' : '');
  } catch (e) { app.innerHTML = switchListe() + '<div class="err">' + esc(e.message) + '</div>'; }
}
async function openSerie(id, versGroupe) {
  S.ficheOuverte = 's' + id;
  if (PARAMS.get('tv')) return ficheEcran(id, true);
  S.actionsOuvert = false;
  if (!S.modalOpen) openModal('<div class="loader">Chargement…</div>');
  try {
    const s = await getSerie(id);
    if (!S.modalOpen) return;
    const [mien, groupes, autres] = await Promise.all([
      DB.sel('liste_series', 'profil_id=eq.' + S.me.id + '&tmdb_id=eq.' + s.tmdb_id),
      DB.sel('series_groupes', 'tmdb_id=eq.' + s.tmdb_id + '&actif=eq.true' + TF),
      DB.sel('liste_series', 'tmdb_id=eq.' + s.tmdb_id + '&statut=eq.envie&select=profil_id')
    ]);
    const r = mien[0];
    S.ficheSerie = r || null;
    const g = monGroupe(groupes, s.tmdb_id) || groupes[0] || null;
    S.groupe = { id: g && g.id, tmdb: s.tmdb_id, membres: g ? g.membres || [] : [S.me.id], saison: g && g.saison, episode: g && g.episode };
    const info = infoEpisodes(s);
    const fam = famille();
    chargerEps(s.tmdb_id).then(() => { const e = $('#grp-e'), sa = $('#grp-s'); if (e && sa) e.innerHTML = optionsEpisodes(s.tmdb_id, +sa.value, +e.value || S.groupe.episode); }).catch(() => {});
    setTimeout(() => recompenses([+id], true).then(r => { const el = $('#recomp'), x = r[+id]; if (el && x) el.innerHTML = recompHtml(x); }).catch(() => {}), 0);
    setTimeout(() => afficherClassements(+id, true), 0);
    setTimeout(() => lienWiki($('#wiki'), 'serie', +id, (s.titre || s.name || '') + ' série'), 0);
    setTimeout(() => { const z = $('#modal .sheet'); if (z && !$('#nos-notes')) z.insertAdjacentHTML('beforeend', '<div class="sec" id="nos-notes" hidden></div>'); nosNotesHtml('tv' + s.tmdb_id).catch(() => {}); }, 0);
    // comme pour les films : créateurs et acteurs principaux, cliquables
    TMDB('/tv/' + s.tmdb_id, { append_to_response: 'aggregate_credits' }).then(d => {
      const lien = x => '<button class="lien" data-act="personne-fiche" data-id="' + x.id + '" data-f="' + s.tmdb_id + '" data-tv="1">' + esc(x.name) + '</button>';
      const cre = (d.created_by || []).slice(0, 2), ac = ((d.aggregate_credits || {}).cast || []).slice().sort((a, b) => (b.total_episode_count || 0) - (a.total_episode_count || 0)).slice(0, 3);
      if (cre.length && $('#realis')) $('#realis').innerHTML = 'Créée par ' + cre.map(lien).join(' et ');
      if (ac.length && $('#avec')) $('#avec').innerHTML = 'Avec ' + ac.map(lien).join(', ');
      studiosHtml((d.networks || []).map(x => ({ ...x, reseau: 1 })).concat(d.production_companies || []), s.tmdb_id, true);
    }).catch(() => {});
    setSheet('<div class="hero">' + poster(s.affiche, 'w342') + '<div><h2><span class="badge b-abo hero-serie">Série</span>' + esc(s.titre) + '</h2>' +
      (s.titre_original && s.titre_original !== s.titre ? '<div class="small muted">' + esc(s.titre_original) + '</div>' : '') +
      '<div class="small muted" style="margin-top:6px">' + [String(s.debut || '').slice(0, 4), s.nb_saisons ? s.nb_saisons + ' saison' + (s.nb_saisons > 1 ? 's' : '') : '', s.nb_episodes ? s.nb_episodes + ' épisodes' : '', STATUT_SERIE[s.statut], s.genres].filter(Boolean).map(esc).join(' · ') + '</div>' +
      '<div class="small" id="realis"></div><div class="small" id="avec"></div><div class="small" id="studios"></div><div class="small" id="recomp"></div><div class="small" id="classe-f"></div><div class="small" id="wiki"></div><div class="badges">' + badgeStatut({ offres: s.offres }) + '</div>' + (info ? '<p class="small" style="font-weight:600">' + esc(info) + '</p>' : '') + '</div></div>' +
      avisBoutons('serie', s.tmdb_id, r && r.statut, r && r.avis) +
      (r && ['en_cours', 'vu', 'abandon'].includes(r.statut) ? '<div class="sec note-serie"><h3>' + (r.statut === 'en_cours' ? 'Ma note pour l\'instant' : 'Ma note') + '</h3><div class="stars">' + [1, 2, 3, 4, 5].map(i => '<button class="' + (r.etoiles >= i ? 'on' : '') + '" data-act="serie-etoile" data-id="' + s.tmdb_id + '" data-k="' + i + '" aria-label="' + i + ' étoiles">★</button>').join('') + '</div></div>' : '') +
      actionsBoutons([['idee', 'proposer', 'Proposer à…', s.tmdb_id, ' data-type="serie"']]) +
      bandeAnnonce(s.video) +
      '<div class="sec" id="grp"><h3>Qui la regarde ?</h3><p class="small muted">Ceux qui la regardent sont prévenus à chaque nouvel épisode ou nouvelle saison.</p><div class="who">' +
      fam.map(p => '<button class="chip ' + (S.groupe.membres.includes(p.id) ? 'on' : '') + '" data-act="grp-membre" data-id="' + p.id + '">' + av(p) + esc(p.nom) + '</button>').join('') + '</div>' +
      '<div class="row" style="margin-top:10px;flex-wrap:nowrap"><label class="small" style="flex:1">Saison<select id="grp-s">' + '<option value="">–</option>' +
      Array.from({ length: s.nb_saisons || 1 }, (_, i) => '<option' + (S.groupe.saison === i + 1 ? ' selected' : '') + '>' + (i + 1) + '</option>').join('') + '</select></label>' +
      '<label class="small" style="flex:1">Dernier épisode vu<select id="grp-e">' + optionsEpisodes(s.tmdb_id, S.groupe.saison, S.groupe.episode) + '</select></label></div>' +
      (g && g.saison ? '<div class="row" style="margin-top:10px;align-items:center"><span class="small" style="flex:1;font-weight:600">S' + g.saison + ' · É' + (g.episode || 0) + (texteProgres(s, g) ? ' · ' + texteProgres(s, g) : '') + '</span>' + (resteAVoir(s, g) === 0 ? '' : '<button class="btn" data-act="plus1" data-id="' + s.tmdb_id + '">+1 épisode</button>') + '</div>' : '') +
      '<button class="btn red block" style="margin-top:10px" data-act="grp-sauver">' + ico('ok') + ' ' + (g ? 'Enregistrer' : 'On la regarde') + '</button>' +
      (g ? '<button class="btn ghost block" style="margin-top:8px" data-act="grp-arreter">On a arrêté de la regarder</button>' : '') + '</div>' +
      (s.resume ? '<p>' + esc(s.resume) + '</p>' : '') +
      '<div class="sec"><h3>Où la voir</h3>' + offresHtml(s) + '</div>' +
      (autres.filter(a => a.profil_id !== S.me.id).length ? '<div class="sec"><h3>Aussi envie de la voir</h3><div class="who">' + autres.filter(a => a.profil_id !== S.me.id).map(a => '<span>' + av(profil(a.profil_id)) + esc(profil(a.profil_id).nom) + '</span>').join('') + '</div></div>' : ''));
    if (versGroupe && $('#grp')) $('#grp').scrollIntoView({ block: 'start' });
  } catch (e) { if (S.modalOpen) setSheet('<div class="err">' + esc(e.message) + '</div>'); }
}
async function avisSerie(id, k) {
  id = +id;
  try {
    await appliquerAvisSerie(id, k);
    majQA('serie', id);
    if (S.actionsOuvert) { closeModal(); toast(etatOn('serie', id, k) ? 'Enregistré ✓' : 'Retiré'); } else openSerie(id);
    if (S.tab === 'liste' && S.vueListe === 'liste') renderListe();
  } catch (e) { erreur(e); }
}
async function basculerSerie(id) {
  id = +id;
  try {
    if (S.mesSeries.has(id)) { await DB.del('liste_series', 'profil_id=eq.' + S.me.id + '&tmdb_id=eq.' + id); S.mesSeries.delete(id); toast('Retirée de tes séries'); }
    else { await getSerie(id); await DB.ups('liste_series', [{ profil_id: S.me.id, tmdb_id: id, statut: 'envie' }], 'profil_id,tmdb_id'); S.mesSeries.add(id); toast('Ajoutée à tes séries'); }
    document.querySelectorAll('[data-act="liste-serie"][data-id="' + id + '"]').forEach(b => { const on = S.mesSeries.has(id); b.classList.toggle('on', on); b.textContent = on ? '✓' : '+'; });
  } catch (e) { erreur(e); }
}
async function sauverGroupe() {
  const G = S.groupe;
  if (!G.membres.length) { toast('Choisis au moins une personne'); return; }
  const saison = +$('#grp-s').value || null, episode = +$('#grp-e').value || null;
  try {
    if (G.id) await DB.upd('series_groupes', 'id=eq.' + G.id, { membres: G.membres, saison, episode });
    else {
      await DB.ins('series_groupes', [{ tmdb_id: G.tmdb, membres: G.membres, saison, episode, cree_par: S.me.id, test: TEST }]);
      const s = S.series[G.tmdb];
      if (G.membres.some(id => id !== S.me.id)) await notifier(G.membres, 'Série à suivre ensemble', S.me.nom + ' ajoute ' + (s && s.titre) + ' à vos séries : vous serez prévenus des nouveaux épisodes.', '?t=' + G.tmdb, 'series');
    }
    await DB.ups('liste_series', G.membres.map(pid => ({ profil_id: pid, tmdb_id: G.tmdb, statut: 'en_cours' })), 'profil_id,tmdb_id');
    closeModal(); toast('Enregistré ✓');
    if (S.tab === 'liste' && S.vueListe === 'liste') renderListe(); else if (S.tab === 'accueil') renderAccueil();
  } catch (e) { erreur(e); }
}

/* ---------- Sorties cinéma ---------- */
// Séances près de chez nous, à la demande (relais Supabase vers API Cinéma, réponses gardées 6 h) :
// sur la fiche d'un film en salle, un bouton ; par cinéma, les 15 prochains jours ; toucher une séance prépare l'invitation
const heureLocale = d => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
async function seancesProches(tmdb, debut, fin) {
  const r = await DB.req('POST', 'rpc/seances_proches', { p_tmdb: tmdb || null, p_debut: debut, p_fin: fin });
  if (r && r.erreur) throw new Error(r.erreur === 'cle' ? 'Les séances ne sont pas encore branchées (clé API Cinéma à ranger).' : 'Service des séances indisponible (' + (r.statut || r.erreur) + ').');
  return (r || []).filter(x => !x.removedAt && x.startsAt);
}
async function seancesHtml(id) {
  const el = $('#seances'), f = S.films[id]; if (!el || !f) return;
  const st = statut(f), s = f.sortie ? new Date(f.sortie) : null;
  if (st.code !== 'salle' || (s && s - Date.now() > 15 * 864e5)) return;
  el.hidden = false;
  el.innerHTML = '<h3>Au cinéma près de chez nous</h3><button class="btn ghost block" data-act="voir-seances" data-id="' + id + '">Voir les séances (15 prochains jours)</button>';
}
async function afficherSeances(id) {
  const el = $('#seances'); if (!el) return;
  el.innerHTML = '<h3>Séances près de chez nous</h3><div class="loader">…</div>';
  try {
    // deux demandes d'une semaine chacune : le service renvoie au plus 50 séances par demande
    const t0 = Date.now(), j = n => heureLocale(new Date(t0 + n * 864e5));
    const [a, b] = await Promise.all([seancesProches(id, j(0), j(7)), seancesProches(id, j(7), j(15))]);
    const l = a.concat(b).filter((x, i, t) => t.findIndex(y => y.startsAt === x.startsAt && (y.cinema || {}).name === (x.cinema || {}).name) === i);
    if (!$('#seances')) return;
    if (!l.length) { el.innerHTML = '<h3>Séances près de chez nous</h3><p class="muted">Aucune séance dans les 15 prochains jours dans un rayon de 10 km.</p>'; return; }
    // par cinéma (avec sa ville quand le nom ne la donne pas), puis une ligne par jour avec les horaires
    const nomC = x => { const c = x.cinema || {}, n = c.name || 'Cinéma'; return c.city && !norm(n).includes(norm(c.city)) ? n + ' · ' + c.city : n; };
    const parC = {}; l.sort((a, b) => a.startsAt.localeCompare(b.startsAt)).forEach(x => { const c = nomC(x); (parC[c] = parC[c] || []).push(x); });
    const jourTxt = d => new Date(d + 'T12:00').toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric' });
    el.innerHTML = '<h3>Séances près de chez nous</h3>' + Object.entries(parC).map(([c, xs]) => { const res = (xs.find(x => x.bookingLink) || {}).bookingLink || (xs[0].cinema && xs[0].cinema.ticketingLink);
      const parJ = {}; xs.forEach(x => (parJ[x.startsAt.slice(0, 10)] = parJ[x.startsAt.slice(0, 10)] || []).push(x));
      return '<div class="seance-c"><div class="seance-t"><b>' + esc(c) + '</b>' + (res ? '<a class="small" href="' + esc(res) + '" target="_blank" rel="noopener">Réserver</a>' : '') + '</div>' +
        Object.entries(parJ).map(([j, ys]) => '<div class="seance-j"><span class="small muted">' + esc(jourTxt(j)) + '</span><div class="seance-h">' +
          ys.map(x => '<button data-act="seance-sortie" data-id="' + id + '" data-c="' + esc(c) + '" data-q="' + esc(x.startsAt.slice(0, 16)) + '">' + esc(x.startsAt.slice(11, 16)) + (x.version && x.version !== 'VF' ? ' <i>' + esc(x.version) + '</i>' : '') + '</button>').join('') + '</div></div>').join('') + '</div>'; }).join('') +
      '<p class="small muted">Horaires en VF sauf mention. Touche une séance pour inviter la famille.</p>';
  } catch (e) { el.innerHTML = '<h3>Séances près de chez nous</h3><p class="muted">' + esc(e.message) + '</p>'; }
}
// Séances d'un créneau, tous films : regroupées par film, les envies des invités d'abord (avec leur avatar)
async function chercherCreneau() {
  const z = $('#cr-res'), jour = $('#cr-jour').value, de = $('#cr-de').value, a = $('#cr-a').value, vost = $('#cr-vost').checked;
  if (!jour || !de || !a || a <= de) { toast('Choisis un jour et un créneau'); return; }
  z.innerHTML = '<div class="loader">…</div>';
  try {
    let l = await seancesProches(null, jour + 'T' + de, jour + 'T' + a);
    const trop = l.length >= 50;
    if (vost) l = l.filter(x => x.version === 'VOST' || x.version === 'VO');
    if (!l.length) { z.innerHTML = '<p class="muted">Aucune séance dans ce créneau' + (vost ? ' en VOST' : '') + '.</p>'; return; }
    const parF = {}; l.forEach(x => { const m = x.movie || {}, k = m.tmdbId || m.id || m.title; (parF[k] = parF[k] || { m, xs: [] }).xs.push(x); });
    const ids = Object.values(parF).map(f => f.m.tmdbId).filter(Boolean);
    const invites = [S.me.id].concat([...document.querySelectorAll('input[name=cine-part]:checked')].map(i => i.value));
    const env = ids.length ? await DB.sel('liste', 'vu=eq.false&tmdb_id=in.(' + ids.join(',') + ')&profil_id=in.(' + famille().map(p => p.id).join(',') + ')&select=profil_id,tmdb_id').catch(() => []) : [];
    const qui = id => env.filter(e => e.tmdb_id === id).map(e => e.profil_id);
    const score = f => qui(f.m.tmdbId).filter(p => invites.includes(p)).length * 10 + qui(f.m.tmdbId).length;
    const films = Object.values(parF).sort((x, y) => score(y) - score(x) || y.xs.length - x.xs.length).slice(0, 15);
    await Promise.all(films.map(async f => { if (f.m.tmdbId && !f.m.poster) { try { f.f = await getFilm(f.m.tmdbId); } catch (e) { /* sans affiche */ } } }));
    const nomC = x => { const c = x.cinema || {}, n = c.name || 'Cinéma'; return c.city && !norm(n).includes(norm(c.city)) ? n + ' · ' + c.city : n; };
    z.innerHTML = films.map(f => { const t = (f.f && f.f.titre) || f.m.title || 'Film', aff = f.f && f.f.affiche, envie = qui(f.m.tmdbId);
      const parC = {}; f.xs.sort((p, q) => p.startsAt.localeCompare(q.startsAt)).forEach(x => (parC[nomC(x)] = parC[nomC(x)] || []).push(x));
      return '<div class="cr-film"><div class="hist">' + poster(aff, 'w92') + '<span><b>' + esc(t) + '</b>' + (envie.length ? '<br><span class="small">' + envie.map(p => av(profil(p))).join('') + ' en a envie</span>' : '') + '</span></div>' +
        Object.entries(parC).map(([c, xs]) => '<div class="seance-j"><span class="small muted">' + esc(c) + '</span><div class="seance-h">' + xs.map(x => '<button data-act="creneau-choisir" data-id="' + (f.m.tmdbId || '') + '" data-c="' + esc(c) + '" data-q="' + esc(x.startsAt.slice(0, 16)) + '">' + esc(x.startsAt.slice(11, 16)) + (x.version && x.version !== 'VF' ? ' <i>' + esc(x.version) + '</i>' : '') + '</button>').join('') + '</div></div>').join('') + '</div>'; }).join('') +
      (trop ? '<p class="small muted">Beaucoup de séances : seules les 50 premières sont montrées. Resserre le créneau pour en voir d\'autres.</p>' : '');
  } catch (e) { z.innerHTML = '<p class="muted">' + esc(e.message) + '</p>'; }
}

async function modalSortieCine(tmdbId) {
  const reg = await DB.sel('reglages', 'cle=eq.cinemas').catch(() => []);
  const cines = (reg[0] && reg[0].valeur) || [];
  S.cine = { tmdb: tmdbId ? +tmdbId : null };
  const d = new Date(); d.setMinutes(0, 0, 0); d.setHours(d.getHours() < 19 ? 20 : d.getHours() + 2);
  // sans film choisi : on part d'un créneau et l'appli cherche toutes les séances près de chez nous
  const jSam = new Date(); const h0 = jSam.getHours() < 18 ? 19 : 14; if (h0 === 14) jSam.setDate(jSam.getDate() + 1);
  const creneau = tmdbId ? '' : '<div class="sec" id="creneau"><h3>Trouver une séance</h3><div class="row cr-l"><input type="date" id="cr-jour" value="' + isoJour(jSam) + '">' +
    '<label class="small">de <input type="time" id="cr-de" value="' + String(h0).padStart(2, '0') + ':00" step="900"></label><label class="small">à <input type="time" id="cr-a" value="' + String(h0 + 4).padStart(2, '0') + ':00" step="900"></label></div>' +
    '<label class="opt small"><input type="checkbox" id="cr-vost"> VOST seulement</label>' +
    '<button class="btn block" data-act="chercher-creneau">Chercher les séances près de chez nous</button><div id="cr-res"></div></div>';
  openModal('<h2>Sortie au cinéma</h2>' + creneau +
    '<div class="sec"><h3>Quel film ?</h3><div id="cine-film"></div><input type="search" id="cq" placeholder="Chercher un film à l\'affiche…" autocomplete="off"><div id="cres"></div><div id="caff" class="grid" style="margin-top:10px"></div></div>' +
    '<div class="sec"><h3>Où ?</h3><input type="text" id="cine-salle" list="cine-liste" placeholder="Nom du cinéma" maxlength="80"><datalist id="cine-liste">' + cines.map(c => '<option value="' + esc(c) + '">').join('') + '</datalist>' +
    (cines.length ? '<div class="filters" style="margin-top:8px">' + cines.map(c => '<button data-act="cine-salle" data-k="' + esc(c) + '">' + esc(c) + '</button>').join('') + '</div>' : '') + '</div>' +
    '<div class="sec"><h3>Quelle séance ?</h3><input type="datetime-local" id="cine-quand" value="' + isoJour(d) + 'T' + String(d.getHours()).padStart(2, '0') + ':00"><div id="cine-allo"></div></div>' +
    '<div class="sec"><h3>Qui inviter ?</h3><div class="stack">' + famille().filter(p => p.id !== S.me.id).map(p => '<label class="opt"><input type="checkbox" name="cine-part" value="' + p.id + '">' + av(p) + esc(p.nom) + '</label>').join('') + '</div>' +
    '<p class="small muted">Tu pourras aussi envoyer un lien par WhatsApp.</p></div>' +
    '<button class="btn red block" data-act="creer-sortie">Proposer la sortie</button>');
  $('#cq').addEventListener('input', e => { clearTimeout(S.timers.cq); const v = e.target.value; S.timers.cq = setTimeout(() => rechercheMini(v, '#cres', 'cine-film'), 350); });
  if (tmdbId) cineFilm(tmdbId);
  TMDB('/movie/now_playing', { region: 'FR' }).then(r => { const el = $('#caff'); if (el && !S.cine.tmdb) el.innerHTML = (r.results || []).slice(0, 6).map(m =>
    '<button class="poster" data-act="cine-film" data-id="' + m.id + '">' + poster(m.poster_path, 'w342') + '<div class="t">' + esc(m.title) + '</div></button>').join(''); }).catch(() => {});
}
async function cineFilm(id) {
  try {
    const f = await getFilm(id);
    S.cine.tmdb = f.tmdb_id;
    $('#cine-film').innerHTML = '<div class="hist" style="margin-bottom:10px">' + poster(f.affiche, 'w92') + '<span><b>' + esc(f.titre) + '</b><br><span class="small muted">' + esc(duree(f.duree)) + '</span></span></div>';
    $('#cres').innerHTML = ''; $('#caff').innerHTML = ''; $('#cq').value = '';
    $('#cine-allo').innerHTML = '<a class="btn ghost block" style="margin-top:8px" href="https://www.allocine.fr/rechercher/?q=' + enc(f.titre) + '" target="_blank" rel="noopener">Voir les séances sur AlloCiné</a>';
  } catch (e) { erreur(e); }
}
async function creerSortie() {
  const c = S.cine, salle = $('#cine-salle').value.trim(), quand = $('#cine-quand').value;
  if (!c.tmdb) { toast('Choisis le film'); return; }
  if (!salle) { toast('Indique le cinéma'); return; }
  const invites = [...document.querySelectorAll('input[name=cine-part]:checked')].map(i => i.value);
  try {
    const seance = quand ? new Date(quand).toISOString() : null;
    const [so] = await DB.ins('sorties', [{ tmdb_id: c.tmdb, cinema: salle, seance, cree_par: S.me.id, test: TEST }]);
    await DB.ins('sorties_participants', [{ sortie_id: so.id, profil_id: S.me.id, reponse: 'oui' }].concat(invites.map(id => ({ sortie_id: so.id, profil_id: id, reponse: 'invite' }))));
    const reg = await DB.sel('reglages', 'cle=eq.cinemas');
    const cines = [salle].concat(((reg[0] && reg[0].valeur) || []).filter(x => x !== salle)).slice(0, 8);
    await DB.ups('reglages', [{ cle: 'cinemas', valeur: cines }], 'cle');
    const f = S.films[c.tmdb] || {};
    await notifier(invites, 'Sortie ciné : ' + f.titre, S.me.nom + ' propose ' + f.titre + ' au ' + salle + (seance ? ', ' + fmtQuand(seance) : '') + '. Tu viens ?', '?c=' + so.id);
    closeModal();
    setTimeout(() => openSortie(so.id), 50);
  } catch (e) { erreur(e); }
}
// fin de séance estimée : début + durée du film + 30 min (pubs, bandes-annonces)
const finSortie = so => so && so.seance ? new Date(so.seance).getTime() + ((S.films[so.tmdb_id] || {}).duree || 120) * 60e3 + 30 * 60e3 : null;
async function sortieEuLieu(id) {
  try {
    const [[so], parts] = await Promise.all([DB.sel('sorties', 'id=eq.' + id), DB.sel('sorties_participants', 'sortie_id=eq.' + id)]);
    const la = [...document.querySelectorAll('input[name=so-present]:checked')].map(i => i.value);
    if (!la.length) { toast('Coche qui était là'); return; }
    await DB.ups('sorties_participants', parts.map(p => ({ sortie_id: id, profil_id: p.profil_id, reponse: la.includes(p.profil_id) ? 'present' : p.reponse === 'oui' ? 'absent' : p.reponse })), 'sortie_id,profil_id');
    // la séance devient une soirée « vu ensemble » : historique, notes et stats comme les autres
    const f = S.films[so.tmdb_id] || await getFilm(so.tmdb_id), d = new Date(so.seance || Date.now());
    const [s] = await DB.ins('soirees', [{ cree_par: S.me.id, formule: 'vue', mode_vote: 'telephones', etat: 'terminee', test: TEST, date_film: isoJour(d), titre: 'Au cinéma · ' + (so.cinema || ''),
      gagnant_tmdb: so.tmdb_id, lancee_le: d.toISOString(), fin_prevue: new Date(d.getTime() + (f.duree || 120) * 60e3).toISOString() }]);
    const autres = la.filter(x => x !== S.me.id), moiLa = la.includes(S.me.id);
    await DB.ins('participants', (moiLa ? [{ soiree_id: s.id, profil_id: S.me.id, statut: 'confirme' }] : []).concat(autres.map(pid => ({ soiree_id: s.id, profil_id: pid, statut: 'en_attente' }))));
    await vuPourTous(so.tmdb_id, la, d.toISOString());
    await notifier(autres, 'Séance au cinéma', S.me.nom + ' confirme que vous avez vu ' + f.titre + ' au cinéma. Tu confirmes et tu notes ?', lienSoiree(s.id));
    closeModal(); toast('Séance enregistrée ✓');
    if (moiLa) setTimeout(() => modalNote(Object.assign({}, s, { etat: 'terminee' }), S.me.id, so.tmdb_id), 50);
    if (S.tab === 'soirees') renderSoirees();
  } catch (e) { erreur(e); }
}
async function sortiePasLieu(id) {
  try { await DB.upd('sorties', 'id=eq.' + id, { annulee: true }); closeModal(); toast('Noté : pas eu lieu'); if (S.tab === 'soirees') renderSoirees(); } catch (e) { erreur(e); }
}
async function openSortie(id) {
  if (!S.modalOpen) openModal('<div class="loader">Chargement…</div>');
  try {
    const [[so], parts] = await Promise.all([DB.sel('sorties', 'id=eq.' + id), DB.sel('sorties_participants', 'sortie_id=eq.' + id + '&select=*,profils(*)')]);
    if (!so) { setSheet('<div class="empty">Sortie introuvable.</div>'); return; }
    parts.forEach(p => { if (p.profils && !S.profils.some(x => x.id === p.profil_id)) S.profils.push(p.profils); });
    await filmsEnCache([so.tmdb_id]);
    const f = S.films[so.tmdb_id] || {};
    const moi = parts.find(p => p.profil_id === S.me.id);
    const url = location.origin + location.pathname + '?c=' + so.id;
    const txt = '🎬 Ciné : ' + f.titre + ' au ' + so.cinema + (so.seance ? ', ' + fmtQuand(so.seance) : '') + '. Tu viens ? ' + url;
    const REP = { oui: 'vient', non: 'ne vient pas', invite: 'n\'a pas répondu' };
    setSheet('<div class="winner">' + poster(f.affiche, 'w342') + '<div><div class="small" style="letter-spacing:2px;text-transform:uppercase;font-weight:600">Sortie cinéma</div><h2 style="margin-top:6px">' + esc(f.titre) + '</h2>' +
      '<div class="small">' + esc(so.cinema) + '</div><div class="small" style="font-weight:600">' + esc(so.seance ? fmtQuand(so.seance) : 'séance à définir') + '</div></div></div>' +
      (so.annulee ? '<p class="err" style="margin-top:12px">' + (finSortie(so) && finSortie(so) < Date.now() ? 'La séance n\'a pas eu lieu.' : 'Sortie annulée.') + '</p>' : '') +
      (parts.some(p => p.reponse === 'present') ? '<p class="small" style="margin-top:12px;font-weight:600">' + ico('ok') + ' Vu au cinéma par ' + esc(noms(parts.filter(p => p.reponse === 'present').map(p => p.profil_id))) + '</p>'
        : !so.annulee && finSortie(so) && finSortie(so) < Date.now() ? '<div class="sec" style="border:3px solid var(--ink);padding:12px;margin-top:14px"><h3>La séance a eu lieu ?</h3><p class="small muted">Qui était là ?</p><div class="stack">' +
          parts.map(p => '<label class="opt"><input type="checkbox" name="so-present" value="' + p.profil_id + '"' + (p.reponse === 'oui' ? ' checked' : '') + '>' + av(profil(p.profil_id)) + esc(profil(p.profil_id).nom) + '</label>').join('') + '</div>' +
          '<button class="btn red block" style="margin-top:10px" data-act="sortie-eu" data-id="' + so.id + '">Oui, on l\'a vu</button>' +
          '<button class="btn ghost block" style="margin-top:8px" data-act="sortie-pas" data-id="' + so.id + '">Non, elle n\'a pas eu lieu</button></div>' : '') +
      (finSortie(so) && finSortie(so) < Date.now() ? '' : bandeAnnonce(f.video)) +
      (so.annulee ? '' : '<div class="avis avis2" style="margin-top:14px"><button class="' + (moi && moi.reponse === 'oui' ? 'on' : '') + '" data-act="sortie-rep" data-id="' + so.id + '" data-k="oui">Je viens</button>' +
        '<button class="' + (moi && moi.reponse === 'non' ? 'on' : '') + '" data-act="sortie-rep" data-id="' + so.id + '" data-k="non">Je ne viens pas</button></div>') +
      '<div class="sec"><h3>Qui vient ?</h3><div class="stack">' + parts.map(p => '<div class="offre">' + av(profil(p.profil_id)) + '<span class="n">' + esc(profil(p.profil_id).nom) + '</span><span class="small">' + REP[p.reponse] + '</span></div>').join('') + '</div></div>' +
      '<a class="btn ghost block" href="https://wa.me/?text=' + enc(txt) + '" target="_blank" rel="noopener" style="margin-top:14px">Inviter par WhatsApp</a>' +
      '<a class="btn ghost block" href="https://www.allocine.fr/rechercher/?q=' + enc(f.titre) + '" target="_blank" rel="noopener" style="margin-top:8px">Séances sur AlloCiné</a>' +
      (so.cree_par === S.me.id && !so.annulee ? '<button class="btn ghost block" style="margin-top:8px" data-act="sortie-annuler" data-id="' + so.id + '">Annuler la sortie</button>' : ''));
  } catch (e) { if (S.modalOpen) setSheet('<div class="err">' + esc(e.message) + '</div>'); }
}
async function repondreSortie(id, k) {
  try {
    await DB.ups('sorties_participants', [{ sortie_id: id, profil_id: S.me.id, reponse: k }], 'sortie_id,profil_id');
    const [so] = await DB.sel('sorties', 'id=eq.' + id);
    await notifier([so.cree_par], 'Sortie ciné', S.me.nom + (k === 'oui' ? ' vient' : ' ne vient pas') + ' au cinéma.', '?c=' + id);
    S.sortiesInv = (S.sortiesInv || []).filter(x => x.id !== id); drawBanner();
    openSortie(id);
  } catch (e) { erreur(e); }
}


/* ---------- Actions rapides (depuis n'importe quelle vignette) ---------- */
async function modalActions(type, id) {
  id = +id;
  if (!S.modalOpen) openModal('<div class="loader">…</div>');
  S.actionsOuvert = true;
  try {
    const o = type === 'film' ? await getFilm(id) : await getSerie(id);
    await rafraichirEtat(type, id);
    const e = (type === 'film' ? S.etat : S.etatS)[id];
    const tete = '<div class="mini">' + poster(o.affiche, 'w92') + '<div><b>' + esc(o.titre) + '</b><div class="small muted">' + (type === 'serie' ? 'Série' : [annee(o), duree(o.duree)].filter(Boolean).join(' · ')) + '</div></div></div>';
    setSheet(tete + avisBoutons(type, id, e ? (type === 'film' ? (e.vu ? 'vu' : 'envie') : e.statut) : null, e && e.avis, e && e.revoir) +
      (type === 'film'
        ? actionsBoutons([...(e && e.vu ? [] : [['pour-soiree', 'soiree', 'Soirée', id]]), ['soiree-vue-film', 'groupe', 'Vu ensemble', id], ['idee', 'proposer', 'Proposer à…', id, ' data-type="film"'], ...(statut(o).code === 'salle' ? [['sortie-cine-film', 'cine', 'Ciné', id]] : []), ['choix-selection', 'selection', 'Sélection', id], ['film', 'fiche', 'Fiche', id]])
        : actionsBoutons([['serie-groupe', 'groupe', 'Ensemble', id], ['idee', 'proposer', 'Proposer à…', id, ' data-type="serie"'], ['serie', 'fiche', 'Fiche', id]])));
  } catch (e) { erreur(e); }
}
async function pourSoiree(id) {
  id = +id;
  S.actionsOuvert = false;
  try {
    const f = await getFilm(id);
    const r = await DB.sel('participants', 'profil_id=eq.' + S.me.id + '&select=soiree_id,statut,soirees(*)');
    const ouvertes = r.map(x => x.soirees).filter(s => s && s.etat === 'propositions' && (TEST || !s.test) &&
      (s.formule !== 'trois_films' || s.proposeur_id === S.me.id));
    setSheet('<h2>Pour une soirée films</h2><p>' + esc(f.titre) + '</p><div class="stack">' +
      ouvertes.map(s => '<button class="btn block" data-act="proposer-direct" data-id="' + s.id + '" data-p="' + id + '">Le proposer pour la soirée ' +
        esc(s.date_prevue ? 'du ' + fmtQuand(s.date_prevue) : 'en cours') + (s.theme ? ' (' + esc(s.theme) + ')' : '') + '</button>').join('') +
      '<button class="btn red block" data-act="soiree-avec-film" data-id="' + id + '">Nouvelle soirée avec ce film</button>' +
      '<button class="btn ghost block" data-act="idee" data-type="film" data-id="' + id + '">Juste une idée, sans date ni vote</button></div>' +
      (ouvertes.length ? '' : '<p class="small muted">Aucune soirée en cours où tu peux proposer un film.</p>'));
  } catch (e) { erreur(e); }
}
// Fiche d'un film : choisir directement pour une soirée où l'on doit proposer
async function boutonChoisir(id) {
  if (!S.me || PARAMS.get('tv')) return;
  const r = await DB.sel('participants', 'profil_id=eq.' + S.me.id + '&select=soiree_id,soirees(*)');
  const ouvertes = r.map(x => x.soirees).filter(s => s && s.etat === 'propositions' && (TEST || !s.test) && (s.formule !== 'trois_films' || s.proposeur_id === S.me.id));
  const el = $('#choix-soiree'); if (!el || !ouvertes.length) return;
  el.innerHTML = '<div class="stack" style="margin:12px 0">' + ouvertes.map(s => '<button class="btn red block" data-act="choisir-fiche" data-s="' + s.id + '" data-id="' + id + '">Choisir pour la soirée ' +
    esc(s.date_prevue ? 'du ' + fmtQuand(s.date_prevue) : 'en cours') + '</button>').join('') + '</div>';
}
async function choisirFiche(sid, id) {
  id = +id;
  try {
    const D = await chargerSoiree(sid);
    const tires = D.tirages.map(t => t.proposition_id);
    const anc = D.s.formule !== 'trois_films' && D.props.find(p => p.profil_id === S.me.id && !tires.includes(p.id));
    if (anc && anc.tmdb_id === id) return toast('C\'est déjà ton film pour cette soirée');
    if (anc) return comparer(sid, anc.tmdb_id, id);
    await choisirProp(id, S.me.id, D);
  } catch (e) { erreur(e); }
}
// « Lequel tu gardes ? » : le film déjà choisi (a) et le nouveau (b), côte à côte
async function comparer(sid, a, b) {
  S.retourCmp = null;
  try {
    const [fa, fb] = await Promise.all([getFilm(+a), getFilm(+b)]);
    const col = (f, k, lbl) => '<div style="text-align:center"><div class="small muted" style="margin-bottom:6px">' + lbl + '</div>' +
      '<button class="affc" data-act="cmp-fiche" data-s="' + sid + '" data-a="' + a + '" data-b="' + b + '" data-id="' + f.tmdb_id + '" aria-label="' + esc(f.titre) + '">' + affiche(f.affiche, 'w342', f.titre, '') + '</button>' +
      '<div style="margin-top:6px"><b>' + esc(f.titre) + '</b></div><div class="small">' + [duree(f.duree), statut(f).label].filter(Boolean).map(esc).join(' · ') + '</div><div class="small muted" id="cmp-crit-' + k + '"></div>' +
      '<button class="btn block" style="margin-top:8px" data-act="cmp-garder" data-s="' + sid + '" data-a="' + a + '" data-id="' + f.tmdb_id + '">Garder celui-ci</button></div>';
    const html = '<h2>Lequel tu gardes ?</h2><div style="display:grid;grid-template-columns:1fr 1fr;gap:14px;margin-top:12px">' + col(fa, 'a', 'Ton choix actuel') + col(fb, 'b', 'Le nouveau') + '</div>';
    if (S.modalOpen) setSheet(html); else openModal(html);
    critiques(fa.tmdb_id, '#cmp-crit-a'); critiques(fb.tmdb_id, '#cmp-crit-b');
  } catch (e) { erreur(e); }
}
async function garderCmp(sid, a, id) {
  S.retourCmp = null; S.apresFermeture = null;
  if (+id === +a) { closeModal(); return toast('Tu gardes ' + ((S.films[+a] || {}).titre || 'ton film')); }
  try { const D = await chargerSoiree(sid); await choisirProp(+id, S.me.id, D); } catch (e) { erreur(e); }
}
async function proposerDirect(soireeId, tmdbId) {
  try { const D = await chargerSoiree(soireeId); await choisirProp(tmdbId, S.me.id, D); } catch (e) { erreur(e); }
}

/* ---------- Icônes (trait fin, géométrie simple, esprit années 50) ---------- */
const ICO = {
  criteres: '<path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0"/><circle cx="16" cy="6" r="2"/><circle cx="10" cy="12" r="2"/><circle cx="18" cy="18" r="2"/>',
  chercher: '<circle cx="11" cy="11" r="6.5"/><path d="M20 20l-4.3-4.3"/>',
  partage: '<circle cx="18" cy="5.5" r="2.5"/><circle cx="6" cy="12" r="2.5"/><circle cx="18" cy="18.5" r="2.5"/><path d="M8.2 10.8l7.6-4.1M8.2 13.2l7.6 4.1"/>',
  croix: '<path d="M6 6l12 12M18 6L6 18"/>',
  lecture: '<path d="M8.5 6.5l10 5.5-10 5.5z"/>',
  urne: '<rect x="4" y="11" width="16" height="9.5" rx="1"/><path d="M9 11V4h6v7M7.5 14.5h9"/>',
  festival: '<path d="M12 3l2.6 5.5 6 .7-4.4 4.1 1.2 5.9L12 16.3 6.6 19.2l1.2-5.9L3.4 9.2l6-.7z"/>',
  cycle: '<path d="M20 12a8 8 0 0 1-14 5.3M4 12a8 8 0 0 1 14-5.3"/><path d="M18 3v4h-4M6 21v-4h4"/>',
  couronne: '<path d="M4 18h16l1-10-5 4-4-7-4 7-5-4z"/><path d="M4 21h16"/>',
  crayon: '<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="M13.5 6.5l4 4"/>',
  corbeille: '<path d="M4 7h16M9 7V4.5h6V7M6.5 7l1 13h9l1-13M10 11v6M14 11v6"/>',
  calendrier: '<rect x="3.5" y="5" width="17" height="15" rx="1"/><path d="M3.5 9.5h17M8 3v4M16 3v4"/>',
  envie: '<path d="M7 3.5h10v17l-5-3.8-5 3.8z"/>',
  vu: '<circle cx="12" cy="12" r="8.5"/><path d="M8.3 12.3l2.6 2.6 4.8-5.4"/>',
  aime: '<path d="M12 19.5s-7-4.4-7-9.6A3.9 3.9 0 0 1 12 7.6a3.9 3.9 0 0 1 7 2.3c0 5.2-7 9.6-7 9.6z"/>',
  pas_aime: '<path d="M12 19.5s-7-4.4-7-9.6A3.9 3.9 0 0 1 12 7.6a3.9 3.9 0 0 1 7 2.3c0 5.2-7 9.6-7 9.6z"/><path d="M12.6 7.9l-1.8 3.6 2.6 1.6-1.6 3.3"/>',
  encours: '<circle cx="12" cy="12" r="8.5"/><path d="M10.3 8.8l4.6 3.2-4.6 3.2z"/>',
  abandon: '<circle cx="12" cy="12" r="8.5"/><path d="M9.5 8.5v7M14.5 8.5v7"/>',
  soiree: '<path d="M6.5 10h11l-1.6 10.5H8.1z"/><path d="M10.2 10l.6 10.5M13.8 10l-.6 10.5"/><path d="M7 10a2.3 2.3 0 0 1 1.7-3.9 2.8 2.8 0 0 1 5.2-1 2.4 2.4 0 0 1 3.1 4.9"/>',
  cine: '<path d="M3.5 7h17v3.2a1.8 1.8 0 0 0 0 3.6V17h-17v-3.2a1.8 1.8 0 0 0 0-3.6z"/><path d="M14.5 7.5v1.5M14.5 11.2v1.6M14.5 15v1.5"/>',
  selection: '<path d="M4.5 6.5h10M4.5 11.5h10M4.5 16.5h6"/><path d="M17.5 13.5v7M14 17h7"/>',
  groupe: '<circle cx="9" cy="8.5" r="3"/><circle cx="16.5" cy="9.5" r="2.4"/><path d="M3.5 19c0-3.2 2.5-5 5.5-5s5.5 1.8 5.5 5M14.5 14.6c3 0 5.5 1.4 5.5 4.4"/>',
  proposer: '<path d="M4 11.5l15.5-6.5-5.8 15-2.6-6.2z"/><path d="M11.1 13.8l8.4-8.8"/>',
  fiche: '<circle cx="12" cy="12" r="8.5"/><path d="M12 11v5.5M12 7.8v.4"/>',
  ajout: '<path d="M12 5v14M5 12h14"/>',
  plus: '<circle cx="6" cy="12" r="1.2"/><circle cx="12" cy="12" r="1.2"/><circle cx="18" cy="12" r="1.2"/>',
  ok: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  suivre: '<circle cx="10" cy="8.5" r="3.5"/><path d="M3.5 20c0-3.8 3-6 6.5-6s6.5 2.2 6.5 6M19 6.5v6M16 9.5h6"/>',
  pouce: '<path d="M7.5 10.5v9h-3v-9z"/><path d="M7.5 10.5l3.6-6.2a1.6 1.6 0 0 1 2.9 1.2l-.9 3.5h5a1.8 1.8 0 0 1 1.8 2.1l-1.2 6.5a1.8 1.8 0 0 1-1.8 1.4H7.5"/>',
  pouce_bas: '<path d="M7.5 13.5v-9h-3v9z"/><path d="M7.5 13.5l3.6 6.2a1.6 1.6 0 0 0 2.9-1.2l-.9-3.5h5a1.8 1.8 0 0 0 1.8-2.1l-1.2-6.5a1.8 1.8 0 0 0-1.8-1.4H7.5"/>',
  popcorn: '<path d="M6.5 10h11l-1.6 10.5H8.1z"/><path d="M10.2 10l.6 10.5M13.8 10l-.6 10.5"/><path d="M7 10a2.3 2.3 0 0 1 1.7-3.9 2.8 2.8 0 0 1 5.2-1 2.4 2.4 0 0 1 3.1 4.9"/>'
};
const ico = n => '<svg class="i" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + (ICO[n] || '') + '</svg>';
const LIB = { envie: 'Envie', vu: 'Déjà vu', aime: 'Aimé', pas_aime: 'Pas aimé', en_cours: 'En cours' };
const ICOK = { envie: 'envie', vu: 'vu', aime: 'aime', pas_aime: 'pas_aime', en_cours: 'encours', abandon: 'abandon' };

function etatOn(type, id, k) {
  const e = (type === 'film' ? S.etat : S.etatS)[id];
  if (!e) return false;
  if (k === 'aime' || k === 'pas_aime') return e.avis === k;
  if (type === 'film') return k === 'envie' ? (!e.vu || !!e.revoir) : k === 'vu' ? !!e.vu : false;
  return e.statut === k;
}
function qaBloc(type, id) {
  const ks = type === 'film' ? ['envie', 'vu', 'aime'] : ['envie', 'en_cours', 'aime'];
  return '<div class="qa" data-qa="' + type + '" data-id="' + id + '">' + ks.map(k => '<button class="' + (etatOn(type, id, k) ? 'on k-' + k : '') + '" data-act="qa" data-type="' + type + '" data-k="' + k + '" data-id="' + id + '" title="' + LIB[k] + '" aria-label="' + LIB[k] + '">' + ico(ICOK[k]) + '</button>').join('') +
    '<button data-act="actions" data-type="' + type + '" data-id="' + id + '" title="Autres actions" aria-label="Autres actions">' + ico('plus') + '</button></div>';
}
function majQA(type, id) {
  document.querySelectorAll('.qa[data-qa="' + type + '"][data-id="' + id + '"]').forEach(el => { el.outerHTML = qaBloc(type, id); });
}
async function rafraichirEtat(type, id) {
  if (type === 'film') {
    const [n] = await DB.sel('liste', 'profil_id=eq.' + S.me.id + '&tmdb_id=eq.' + id);
    if (n) { S.etat[id] = { vu: n.vu, avis: n.avis, revoir: n.revoir }; S.mesIds.add(id); } else { delete S.etat[id]; S.mesIds.delete(id); }
    return n;
  }
  const [n] = await DB.sel('liste_series', 'profil_id=eq.' + S.me.id + '&tmdb_id=eq.' + id);
  if (n) { S.etatS[id] = { statut: n.statut, avis: n.avis }; S.mesSeries.add(id); } else { delete S.etatS[id]; S.mesSeries.delete(id); }
  return n;
}
async function appliquerAvisFilm(id, k) {
  const [r] = await DB.sel('liste', 'profil_id=eq.' + S.me.id + '&tmdb_id=eq.' + id);
  const now = new Date().toISOString();
  await getFilm(id);
  if (k === 'envie') {
    if (r && r.vu) await DB.upd('liste', 'profil_id=eq.' + S.me.id + '&tmdb_id=eq.' + id, { revoir: !r.revoir });   // vu : « envie de le revoir »
    else if (r && !r.vu) await DB.del('liste', 'profil_id=eq.' + S.me.id + '&tmdb_id=eq.' + id);
    else await DB.ups('liste', [{ profil_id: S.me.id, tmdb_id: id, vu: false, vu_le: null, avis: null }], 'profil_id,tmdb_id');
  } else if (k === 'vu') {
    if (r && r.vu) await DB.upd('liste', 'profil_id=eq.' + S.me.id + '&tmdb_id=eq.' + id, { vu: false, avis: null, vu_le: null });
    else await DB.ups('liste', [{ profil_id: S.me.id, tmdb_id: id, vu: true, revoir: false, vu_le: now }], 'profil_id,tmdb_id');
  } else {
    const avis = r && r.avis === k ? null : k;
    await DB.ups('liste', [{ profil_id: S.me.id, tmdb_id: id, vu: true, vu_le: (r && r.vu_le) || now, avis }], 'profil_id,tmdb_id');
  }
  return rafraichirEtat('film', id);
}
async function appliquerAvisSerie(id, k) {
  const [r] = await DB.sel('liste_series', 'profil_id=eq.' + S.me.id + '&tmdb_id=eq.' + id);
  const se = await getSerie(id);
  if (k === 'aime' || k === 'pas_aime') {
    const avis = r && r.avis === k ? null : k;
    await DB.ups('liste_series', [{ profil_id: S.me.id, tmdb_id: id, statut: (r && r.statut) || 'vu', avis }], 'profil_id,tmdb_id');
  } else if (r && r.statut === k) await DB.del('liste_series', 'profil_id=eq.' + S.me.id + '&tmdb_id=eq.' + id);
  else await DB.ups('liste_series', [{ profil_id: S.me.id, tmdb_id: id, statut: k, ...(k === 'vu' ? { vu_saisons: se.nb_saisons || null } : {}) }], 'profil_id,tmdb_id');
  return rafraichirEtat('serie', id);
}
function etatPrevu(type, id, k) {
  const M = type === 'film' ? S.etat : S.etatS, e = M[id] ? { ...M[id] } : null;
  if (type === 'film') {
    if (k === 'envie') return e && e.vu ? { ...e, revoir: !e.revoir } : e ? null : { vu: false, avis: null };
    if (k === 'vu') return e && e.vu ? { vu: false, avis: null } : { vu: true, avis: e ? e.avis : null, revoir: false };
    return { vu: true, avis: e && e.avis === k ? null : k, revoir: !!(e && e.revoir) };
  }
  if (k === 'aime' || k === 'pas_aime') return { statut: (e && e.statut) || 'vu', avis: e && e.avis === k ? null : k };
  return e && e.statut === k ? null : { statut: k, avis: e ? e.avis : null };
}
async function quickAvis(type, id, k) {
  id = +id;
  const M = type === 'film' ? S.etat : S.etatS, avant = M[id];
  const apres = etatPrevu(type, id, k);
  if (apres) M[id] = apres; else delete M[id];
  majQA(type, id);
  const actif = etatOn(type, id, k);
  try {
    if (type === 'film' && k === 'vu' && actif) apresVu(id); else toast(actif ? (LIB[k] + (type === 'serie' && k !== 'en_cours' && k !== 'envie' ? 'e' : '') + ' ✓') : 'Retiré');
    if (type === 'film') await appliquerAvisFilm(id, k); else await appliquerAvisSerie(id, k);
    majQA(type, id);
  } catch (e) { if (avant) M[id] = avant; else delete M[id]; majQA(type, id); erreur(e); }
}
// Après « déjà vu » : soirée prévue avec ce film → on la complète ; sinon, lien discret
async function apresVu(id) {
  try {
    const r = await DB.sel('participants', 'profil_id=eq.' + S.me.id + '&select=soiree_id,soirees(*)');
    const x = r.find(p => p.soirees && p.soirees.etat === 'resultat' && p.soirees.gagnant_tmdb === +id && (TEST || !p.soirees.test));
    if (x) { await onLaVu(x.soirees, true); toast('Soirée complétée : les autres vont confirmer'); return; }
  } catch (e) { console.warn(e); }
  // directement « Vu avec qui ? » (on ferme la fenêtre si on l'a vu seul)
  const depuisFiche = S.modalOpen && $('#modal .sheet .hero');
  S.vueDirecte = true; modalSoireeVue(id);
  if (depuisFiche) S.apresFermeture = () => openFilm(id);
}

/* ---------- Idées de film à regarder ensemble (sans vote ni date) ---------- */
async function modalIdee(type, id) {
  S.idee = { type: type || 'film', tmdb: id ? +id : null, pour: [] };
  openModal('<h2>Une idée de ' + (S.idee.type === 'serie' ? 'série' : 'film') + ' à voir ensemble</h2><p class="small muted">Sans date ni vote : juste « et si on regardait ça ensemble ? »</p>' +
    '<div class="sec"><div id="idee-film"></div>' + (id ? '' : '<input type="search" id="iq" placeholder="Chercher un film ou une série…" autocomplete="off"><div id="ires"></div>') + '</div>' +
    '<div class="sec"><h3>Avec qui ?</h3><div class="who">' + famille().filter(p => p.id !== S.me.id).map(p => '<button class="chip" data-act="idee-pour" data-id="' + p.id + '">' + av(p) + esc(p.nom) + '</button>').join('') + '</div></div>' +
    '<div class="sec"><input type="text" id="idee-msg" placeholder="Un mot (facultatif)" maxlength="120"></div>' +
    '<button class="btn red block" data-act="creer-idee">' + ico('proposer') + ' Envoyer l\'idée</button>');
  if (id) ideeChoisir(S.idee.type, id);
  else $('#iq').addEventListener('input', e => { clearTimeout(S.timers.iq); const v = e.target.value; S.timers.iq = setTimeout(async () => {
    const el = $('#ires'); if (!el) return; if (v.trim().length < 2) { el.innerHTML = ''; return; }
    const r = await TMDB('/search/multi', { query: v, include_adult: 'false' });
    el.innerHTML = '<div class="stack" style="margin-top:8px">' + (r.results || []).filter(x => x.media_type === 'movie' || x.media_type === 'tv').slice(0, 8).map(m =>
      '<button class="hist" data-act="idee-choisir" data-type="' + (m.media_type === 'tv' ? 'serie' : 'film') + '" data-id="' + m.id + '">' + poster(m.poster_path, 'w92') + '<span><b>' + esc(m.title || m.name) + '</b><br><span class="small muted">' +
      (m.media_type === 'tv' ? 'Série · ' : '') + esc(String(m.release_date || m.first_air_date || '').slice(0, 4)) + '</span></span></button>').join('') + '</div>';
  }, 350); });
}
async function ideeChoisir(type, id) {
  const o = type === 'serie' ? await getSerie(id) : await getFilm(id);
  S.idee.type = type; S.idee.tmdb = +id;
  $('#idee-film').innerHTML = '<div class="hist">' + poster(o.affiche, 'w92') + '<span><b>' + esc(o.titre) + '</b>' + (type === 'serie' ? '<br><span class="small muted">Série</span>' : '') + '</span></div>';
  if ($('#ires')) $('#ires').innerHTML = '';
}
// Contacts WhatsApp : numéros gardés seulement sur ce téléphone (jamais envoyés à la base)
const waContacts = () => lsGet('sf_wa', {});
const waNum = t => { let n = String(t || '').replace(/[^\d+]/g, ''); if (n.startsWith('+')) n = n.slice(1); else if (n.startsWith('00')) n = n.slice(2); else if (/^0\d{9}$/.test(n)) n = '33' + n.slice(1); return n.length >= 8 ? n : ''; };
async function waAssocier(pid) {
  if (navigator.contacts && navigator.contacts.select) {
    try { const [c] = await navigator.contacts.select(['tel'], { multiple: false }); const n = c && waNum((c.tel || [])[0]); if (n) { const C = waContacts(); C[pid] = n; lsSet('sf_wa', C); toast('Contact associé'); if (S.modalOpen) closeModal(); if (S.tab === 'reglages') setTimeout(renderReglages, 450); return; } } catch (e) { /* on passe à la saisie */ }
  }
  openModal('<h2>WhatsApp de ' + esc(profil(pid).nom) + '</h2><p class="small muted">Gardé uniquement sur ce téléphone.</p><input type="tel" id="wa-num" placeholder="06 12 34 56 78" value="' + esc(waContacts()[pid] ? '+' + waContacts()[pid] : '') + '">' +
    '<button class="btn red block" style="margin-top:12px" data-act="wa-sauver" data-id="' + pid + '">Enregistrer</button>');
}
async function creerIdee() {
  const I = S.idee;
  if (!I.tmdb) { toast('Choisis un film ou une série'); return; }
  if (!I.pour.length) { toast('Choisis au moins une personne'); return; }
  try {
    const titre = (I.type === 'serie' ? S.series : S.films)[I.tmdb].titre;
    const [idee] = await DB.ins('idees', [{ tmdb_id: I.tmdb, type: I.type, de: S.me.id, pour: I.pour, message: $('#idee-msg').value.trim() || null, test: TEST }]);
    if (I.type === 'film') await DB.ups('liste', [{ profil_id: S.me.id, tmdb_id: I.tmdb, vu: false }], 'profil_id,tmdb_id').catch(() => {});
    await notifier(I.pour, S.me.nom + ' te propose ' + titre, 'On le regarde ensemble ? ' + ($('#idee-msg').value.trim() || ''), '?i=' + idee.id);
    // et maintenant WhatsApp : conversation directe si le contact est associé sur ce téléphone, sinon on choisit le destinataire
    const url = location.origin + location.pathname + '?i=' + idee.id, msg = S.me.nom + ' te propose ' + titre + ' : on le regarde ensemble ? ' + url;
    const C = waContacts();
    setSheet('<h2>Idée envoyée</h2><p class="muted">Une notification est partie. Tu peux aussi prévenir sur WhatsApp :</p><div class="stack" style="margin-top:12px">' +
      I.pour.map(pid => '<a class="btn ' + (C[pid] ? 'red' : 'ghost') + ' block" target="_blank" rel="noopener" href="https://wa.me/' + (C[pid] || '') + '?text=' + enc(msg) + '">WhatsApp ' + (C[pid] ? 'à ' : '(choisir le contact) · ') + esc(profil(pid).nom) + '</a>').join('') +
      '<button class="btn ghost block" data-act="fermer">Fermer</button></div>');
    if (S.tab === 'soirees') renderSoirees();
  } catch (e) { erreur(e); }
}
async function openIdee(id) {
  if (!S.modalOpen) openModal('<div class="loader">…</div>');
  try {
    const [i] = await DB.sel('idees', 'id=eq.' + id);
    const o = i.type === 'serie' ? await getSerie(i.tmdb_id) : await getFilm(i.tmdb_id);
    const rep = i.reponses || {};
    const moi = (i.pour || []).includes(S.me.id);
    setSheet('<div class="hero">' + poster(o.affiche, 'w342') + '<div><div class="small" style="letter-spacing:2px;text-transform:uppercase;font-weight:600">Idée de ' + esc(profil(i.de).nom) + '</div>' +
      '<h2 style="margin-top:6px">' + esc(o.titre) + '</h2>' + (i.message ? '<p>« ' + esc(i.message) + ' »</p>' : '') + '<div class="badges">' + badgeStatut(i.type === 'serie' ? { offres: o.offres } : o) + '</div></div></div>' +
      bandeAnnonce(o.video) +
      (moi ? '<div class="avis avis2" style="margin-top:14px"><button class="' + (rep[S.me.id] === 'oui' ? 'on' : '') + '" data-act="idee-rep" data-id="' + i.id + '" data-k="oui">' + ico('ok') + ' Partant</button>' +
        '<button class="' + (rep[S.me.id] === 'non' ? 'on' : '') + '" data-act="idee-rep" data-id="' + i.id + '" data-k="non">Pas pour moi</button></div>' : '') +
      '<div class="sec"><h3>Réponses</h3>' + (i.pour || []).map(pid => '<div class="offre">' + av(profil(pid)) + '<span class="n">' + esc(profil(pid).nom) + '</span><span class="small">' +
        (rep[pid] === 'oui' ? 'partant' : rep[pid] === 'non' ? 'pas pour lui/elle' : 'pas encore répondu') + '</span></div>').join('') + '</div>' +
      '<button class="btn ghost block" style="margin-top:12px" data-act="' + (i.type === 'serie' ? 'serie' : 'film') + '" data-id="' + i.tmdb_id + '">' + ico('fiche') + ' Voir la fiche</button>');
  } catch (e) { erreur(e); }
}
async function repondreIdee(id, k) {
  try {
    const [i] = await DB.sel('idees', 'id=eq.' + id);
    const reponses = Object.assign({}, i.reponses || {}, { [S.me.id]: k });
    await DB.upd('idees', 'id=eq.' + id, { reponses });
    if (k === 'oui') {
      if (i.type === 'film') {
        await getFilm(i.tmdb_id);
        for (const [pid, autre] of [[S.me.id, i.de], [i.de, S.me.id]]) {
          const [r] = await DB.sel('liste', 'profil_id=eq.' + pid + '&tmdb_id=eq.' + i.tmdb_id);
          const avec = [...new Set([...(r && r.avec) || [], autre])];
          if (r) await DB.upd('liste', 'profil_id=eq.' + pid + '&tmdb_id=eq.' + i.tmdb_id, { avec });
          else await DB.ins('liste', [{ profil_id: pid, tmdb_id: i.tmdb_id, avec }]);
        }
      } else {
        await getSerie(i.tmdb_id);
        await DB.ups('liste_series', [S.me.id, i.de].map(pid => ({ profil_id: pid, tmdb_id: i.tmdb_id, statut: 'envie' })), 'profil_id,tmdb_id');
        const [g] = await DB.sel('series_groupes', 'tmdb_id=eq.' + i.tmdb_id + '&actif=eq.true' + TF);
        if (g) await DB.upd('series_groupes', 'id=eq.' + g.id, { membres: [...new Set([...(g.membres || []), i.de, S.me.id])] });
        else await DB.ins('series_groupes', [{ tmdb_id: i.tmdb_id, membres: [i.de, S.me.id], cree_par: i.de, test: TEST }]);
      }
    }
    const o = (i.type === 'serie' ? S.series : S.films)[i.tmdb_id] || {};
    await notifier([i.de], 'Idée : ' + o.titre, S.me.nom + (k === 'oui' ? ' est partant·e !' : ' passe son tour.'), '?i=' + id);
    S.ideesPour = (S.ideesPour || []).filter(x => x.id !== id); drawBanner();
    closeModal(); toast(k === 'oui' ? 'Ajouté à vos listes' : 'C\'est noté');
  } catch (e) { erreur(e); }
}
async function chargerIdees() {
  const r = await DB.sel('idees', 'order=cree_le.desc&limit=60' + TF);
  await filmsEnCache(r.filter(i => i.type === 'film').map(i => i.tmdb_id));
  const sids = r.filter(i => i.type === 'serie' && !S.series[i.tmdb_id]).map(i => i.tmdb_id);
  if (sids.length) (await DB.sel('series', 'tmdb_id=in.(' + sids.join(',') + ')')).forEach(s => { S.series[s.tmdb_id] = s; });
  return r;
}
const titreIdee = i => ((i.type === 'serie' ? S.series : S.films)[i.tmdb_id] || {}).titre || '…';

/* ---------- Artistes suivis ---------- */
async function renderArtistes() {
  app.innerHTML = switchListe() + '<div class="loader">…</div>';
  try {
    const s = await DB.sel('suivis', 'profil_id=eq.' + S.me.id + '&order=nom');
    if (S.tab !== 'liste' || S.vueListe !== 'artistes') return;
    app.innerHTML = switchListe() + (s.length ? '<div class="persons">' + s.map(p => '<button class="pers" data-act="personne" data-id="' + p.personne_id + '">' +
      (p.photo ? poster(p.photo, 'w92') : '<span class="pers-ph">' + ICONE_PERS + '</span>') + '<span>' + esc(p.nom) + '<span class="small muted">touche pour voir ses films dispo</span></span></button>').join('') + '</div>'
      : '<div class="empty">Tu ne suis encore personne.<br>Cherche un réalisateur ou un acteur, puis touche « Suivre ».</div>') +
      '<button class="btn ghost block" style="margin-top:14px" data-act="tab" data-k="chercher">' + ico('suivre') + ' Chercher un artiste</button>';
  } catch (e) { app.innerHTML = switchListe() + '<div class="err">' + esc(e.message) + '</div>'; }
}

/* ---------- Actions ---------- */
async function majEtat(filtre, patch) {
  try { await DB.upd('soirees', filtre, patch); majSoiree(true); } catch (e) { erreur(e); }
}
const ACT = {
  fond: () => {},
  fermer: () => closeModal(),
  choisir: el => { S.choixProfil = false; S.meAvant = null; S.me = profil(el.dataset.id); store.set('sf_me', S.me.id); startApp(); },
  'nouveau-profil': () => modalProfil(null),
  'editer-profil': el => modalProfil(el.dataset.id),
  couleur: el => { S.edition.couleur = el.dataset.k; document.querySelectorAll('.colors button').forEach(b => b.classList.toggle('on', b === el)); },
  'sauver-profil': sauverProfil,
  'archiver-profil': archiverProfil,
  'revanche-maudits': async () => { await modalNouvelleSoiree(); const r = document.querySelector('input[name=formule][value=maudits]'); if (r) { r.checked = true; majProposeur(); } },
  'restaurer-profil': el => restaurerProfil(el.dataset.id),
  'mdp-ok': mdpValider,
  // changer de profil : l'ancien reste actif tant qu'on n'en a pas choisi un autre ; le retour arrière y revient
  profils: () => { S.meAvant = S.me; S.choixProfil = true; try { history.pushState({ p: 1 }, ''); } catch (e) { /* rien */ } showProfils(); },
  reglages: () => go('reglages'),
  tab: el => go(el.dataset.k),
  filtre: el => { S.filtre = el.dataset.k; drawListe(); },
  'vue-liste': el => { S.vueListe = el.dataset.k; renderListe(); },
  'type-l': el => { S.typeL = el.dataset.k; if (S.typeL === 'films' && ['encours', 'episodes'].includes(S.filtreL)) S.filtreL = 'tout'; if (S.vueListe === 'liste' && S.liste) { app.innerHTML = ''; drawListe(); } else { S.vueListe = 'liste'; renderListe(); } },
  'duree-l': el => { const k = +el.dataset.k; S.dureeL = S.dureeL === k ? 0 : k; document.querySelectorAll('.duree-l button').forEach(b => b.classList.toggle('on', +b.dataset.k === S.dureeL)); drawListe(); },
  'filtre-l': el => { S.filtreL = el.dataset.k; if (S.vueListe !== 'liste') { S.vueListe = 'liste'; renderListe(); } else { document.querySelectorAll('.chips button').forEach(b => b.classList.toggle('on', b === el)); drawListe(); } },
  film: el => openFilm(el.dataset.id),
  liste: el => basculerListe(el.dataset.id),
  vu: el => marquerVu(el.dataset.id),
  avec: el => basculerAvec(el.dataset.id),
  video: el => { el.outerHTML = '<div class="video"><iframe src="https://www.youtube-nocookie.com/embed/' + enc(el.dataset.k) + '?autoplay=1&rel=0&hl=fr&cc_load_policy=0&enablejsapi=1&origin=' + enc(location.origin) + '" onload="baEcoute(this)" allow="autoplay; encrypted-media; fullscreen" allowfullscreen title="Bande-annonce"></iframe></div>'; },
  sorties: el => { S.sorties.type = el.dataset.k; renderSorties(); },
  plus: el => { el.disabled = true; renderSorties(true); },
  'mode-recherche': el => { S.recherche = { q: '', items: [], mode: el.dataset.k }; renderChercher(); },
  personne: el => openPerson(el.dataset.id),
  // depuis une fiche film : la croix ferme tout, une petite flèche ramène au film
  'personne-fiche': el => { S.retourFilm = { f: el.dataset.f, tv: !!el.dataset.tv, avant: S.apresFermeture }; openPerson(el.dataset.id); },
  'crit-type': el => { const pf = el.dataset.pf, C = S.crit[pf], tv = el.dataset.k === 'tv'; if (estSerieC(C) === tv) return;
    C.type = tv ? 'tv' : 'movie'; C.genres = []; C.recomp = []; C.classe = []; C.duree = []; C.age = []; C.dispo = (C.dispo || []).filter(k => k !== 'cine'); if (!C.dispo.length && pf !== 'pl') C.dispo = ['abo', 'gratuit'];
    S.critOuv = S.critOuv || {}; if (tv && ['duree', 'age'].includes(S.critOuv[pf])) S.critOuv[pf] = null;
    const ch = $('#crit-ch-' + pf); if (ch) ch.innerHTML = critChips(pf); rechercheCriteres(pf); },
  'crit-env': el => { const pf = el.dataset.pf, C = S.crit[pf]; C.env = !C.env; const ch = $('#crit-ch-' + pf); if (ch) ch.innerHTML = critChips(pf); else $('#crit-' + pf).innerHTML = critPanel(pf); rechercheCriteres(pf); },
  'crit-jv': el => { const pf = el.dataset.pf, C = S.crit[pf]; C.jv = !C.jv; const ch = $('#crit-ch-' + pf); if (ch) ch.innerHTML = critChips(pf); else $('#crit-' + pf).innerHTML = critPanel(pf); if (pf === 't') { const b = $('#crit-ch-t [data-act=crit-jv]'); if (b) b.focus(); } rechercheCriteres(pf); },
  studio: el => { S.retourFilm = { f: el.dataset.f, tv: !!el.dataset.tv, avant: S.apresFermeture }; openStudio(el.dataset.id, !!el.dataset.r); },
  'studio-type': el => studioListe(el.dataset.k),
  face: el => modalFaceAFace(el.dataset.id),
  'face-ouvrir': () => modalFaceAFace(),
  'retour-film': () => { const r = S.retourFilm; S.retourFilm = null; if (!r) return; r.tv ? openSerie(r.f) : openFilm(r.f); S.apresFermeture = r.avant; },
  suivre: suivre,
  'si-abo': modalSiAbo,
  'nouvelle-selection': el => modalNouvelleSelection(el.dataset.id),
  'creer-selection': el => creerSelection(el.dataset.id),
  selection: el => openSelection(el.dataset.id),
  'ajout-sel': el => ajoutSelection(el.dataset.id, el.dataset.p),
  'choix-selection': el => modalChoixSelection(el.dataset.id),
  'suppr-selection': async el => { try { await DB.del('selections', 'id=eq.' + el.dataset.id); closeModal(); renderListe(); } catch (e) { erreur(e); } },
  'nouvelle-soiree': () => modalNouvelleSoiree(),
  'toggle-inv': () => { const z = $('#inv-zone'); z.hidden = !z.hidden; if (!z.hidden) $('#inv').focus(); },
  'ns-quand': el => quandRapide(el.dataset.k),
  'dict-choisir': el => dictChoisir(el.dataset.id),
  'on-la-vu': () => onLaVu(S.D.s),
  reporter: modalReporter,
  'valider-report': validerReport,
  'ajout-invite': () => { const i = $('#inv'); const n = i.value.trim(); if (!n) return; S.nouvelle.invites.push(n); i.value = ''; majProposeur(); },
  'suppr-invite': el => { S.nouvelle.invites.splice(+el.dataset.k, 1); majProposeur(); },
  'creer-soiree': creerSoiree,
  'voir-soiree': () => closeModal(),
  'soiree-vue': modalSoireeVue,
  'vue-choisir': el => vueChoisir(el.dataset.id),
  'vue-jour': el => { const d = $('#vue-date'); d.hidden = el.dataset.k === 'jsp'; if ($('#vue-heure')) $('#vue-heure').hidden = d.hidden; d.value = el.dataset.k === 'jsp' ? '' : isoJour(new Date(Date.now() - (el.dataset.k === 'hier' ? 864e5 : 0))); document.querySelectorAll('[data-act="vue-jour"]').forEach(b => b.classList.toggle('on', b === el)); },
  'vue-etoile': el => { S.vue.etoiles = +el.dataset.k; document.querySelectorAll('#stars button').forEach((b, i) => b.classList.toggle('on', i < S.vue.etoiles)); },
  'creer-vue': creerVue,
  confirmer: () => modalConfirmerTout(),
  'cf-etoile': el => { S.cfNotes = S.cfNotes || {}; const k = +el.dataset.k; S.cfNotes[el.dataset.id] = S.cfNotes[el.dataset.id] === k ? 0 : k;
    el.parentElement.querySelectorAll('button').forEach((b, i) => b.classList.toggle('on', S.cfNotes[el.dataset.id] > i)); },
  'cf-oui': async el => { try { await confirmerUne(el.dataset.id, true); toast('Confirmé'); modalConfirmerTout(); } catch (e) { erreur(e); } },
  'cf-non': async el => { try { await confirmerUne(el.dataset.id, false); toast('C\'est noté'); modalConfirmerTout(); } catch (e) { erreur(e); } },
  'dictature-non': () => toast(['Bien essayé 😉', 'Il faudra attendre d\'être parent…', 'La dictature, c\'est pour les grands.'][Math.floor(Math.random() * 3)]),
  'cf-tout': async () => { try { for (const s of (S.aConfirmer || []).slice()) await confirmerUne(s.id, true); toast('Tout est confirmé'); modalConfirmerTout(); } catch (e) { erreur(e); } },
  'confirmer-oui': () => confirmer(true),
  'confirmer-non': () => confirmer(false),
  'fiche-soiree': el => { const id = el.dataset.id; closeModal(); setTimeout(() => openSoiree(id), 60); },
  'ouvrir-soiree': el => { if (S.modalOpen) closeModal(); if (el.dataset.k === 'vote') S.voterDirect = el.dataset.id; openSoiree(el.dataset.id); },
  rejoindre: async () => { try { await DB.ins('participants', [{ soiree_id: S.soireeId, profil_id: S.me.id }]); toast('Tu as rejoint la soirée'); majSoiree(true); } catch (e) { erreur(e); } },
  proposer: el => modalProposer(el.dataset.p, el.dataset.r),
  'mon-film': el => monFilm(el.dataset.p, el.dataset.r),
  'changer-prop': el => { closeModal(); setTimeout(() => modalProposer(el.dataset.id, el.dataset.r), 60); },
  'crit-ouvrir': el => critOuvrir(el.dataset.pf),
  'primes-raz': () => { S.primes = null; try { localStorage.removeItem('sf_primes'); } catch (e) { /* rien */ } const pf = S.critRes && S.critRes.pf; if (pf) rechercheCriteres(pf); },
  'crit-fam': el => { S.critOuv = S.critOuv || {}; const pf = el.dataset.pf; S.critOuv[pf] = S.critOuv[pf] === el.dataset.g ? null : el.dataset.g; const ch = $('#crit-ch-' + pf); if (ch) ch.innerHTML = critChips(pf); if (pf === 't') { const b = $('#crit-ch-t [data-act=crit-fam][data-g="' + el.dataset.g + '"]'); if (b) b.focus(); } },
  'crit-melanger': () => { const R = S.critRes; if (!R) return; noterIgnores(); S.melange = (S.melange || 0) + 1; R.liste = ordreTournant(R.liste, R.tv ? id => R.vusS && R.vusS.has(id) : null); R.vus = 0; critPlus(true); },
  'q-effacer': () => { const q = $('#q'); if (!q) return; q.value = ''; const x = $('.q-x'); if (x) x.hidden = true; clearTimeout(S.timers.q); chercher(''); },
  'crit-plus': async el => { const g = el.parentNode.querySelector('.grid'), n = g ? g.children.length : 0; el.disabled = true; el.textContent = '…'; await critPlus(false); const nv = g && g.children[n]; if (nv) nv.focus(); },
  crit: el => critToggle(el.dataset.pf, el.dataset.g, el.dataset.k),
  'pas-vod': () => toast('Pas disponible en VOD'),
  'fiche-vote': el => { const b = S.bulletin; if (b.inline) { openFilm(el.dataset.id); return; } S.retourBulletin = { pid: b.pid, ordre: b.ordre.slice() }; openFilm(el.dataset.id); S.apresFermeture = () => { const r = S.retourBulletin; S.retourBulletin = null; if (r && S.tab === 'soiree') modalVote(r.pid, r.ordre); }; },
  'ba-film': el => { const f = S.films[el.dataset.id]; if (f && f.video) lancerBA([f]); else toast('Pas de bande-annonce'); },
  'prop-source': el => { S.propSrc = el.dataset.k + el.dataset.id; propSource(el.dataset.k, +el.dataset.id, el.dataset.n, el.dataset.p); },
  'prop-source-retour': () => { S.propSrc = null; const el = $('#pres'); if (el && S.propRes && S.propRes.html) el.innerHTML = S.propRes.html; },
  'choisir-prop': el => choisirProp(el.dataset.id, el.dataset.p),
  'devoiler': () => devoiler(PARAMS.get('tv') ? S.ecranD : S.D),
  'ouvrir-vote': () => ouvrirVote(PARAMS.get('tv') ? S.ecranD : S.D),
  'retirer-prop': async el => { try { await DB.del('propositions', 'id=eq.' + el.dataset.id); majSoiree(true); } catch (e) { erreur(e); } },
  'pf-duree': el => { S.prop.duree = S.prop.duree === +el.dataset.k ? 0 : +el.dataset.k; document.querySelectorAll('[data-act="pf-duree"]').forEach(b => b.classList.toggle('on', +b.dataset.k === S.prop.duree)); drawPropositions(); },
  'pf-age': el => { S.prop.age = !S.prop.age; el.classList.toggle('on', S.prop.age); drawPropositions(); },
  'pf-abo': el => { S.prop.abo = !S.prop.abo; el.classList.toggle('on', S.prop.abo); drawPropositions(); },
  voter: el => modalVote(el.dataset.p),
  bul: el => { const b = S.bulletin, id = el.dataset.id, i = b.ordre.indexOf(id); if (i >= 0) b.ordre.splice(i, 1); else if (b.ordre.length < b.bar.length) b.ordre.push(id); drawBulletin(); },
  'valider-vote': validerVote,
  depouiller: el => { el.disabled = true; depouiller(); },
  tirer: el => { el.disabled = true; tirer(); },
  'lancer-tirage': el => lancerTirage(el.dataset.id),
  'lancer-film': async () => {
    const D = S.D, f = S.films[D.s.gagnant_tmdb] || {};
    const now = Date.now(), fin = new Date(now + (f.duree || 120) * 60e3);
    await majEtat('id=eq.' + S.soireeId + '&etat=eq.resultat', { etat: 'en_cours', lancee_le: new Date(now).toISOString(), fin_prevue: fin.toISOString() });
    if (D.s.mode_vote === 'telephones') await notifier(D.parts, 'Alors, ce film ?', 'Note ' + f.titre + ' dans Soirée films.', lienSoiree(D.s.id), 'soirees', new Date(fin.getTime() + 30 * 60e3).toISOString());
  },
  noter: el => modalNote(S.D.s, el.dataset.p, el.dataset.id),
  etoile: el => { S.note.etoiles = +el.dataset.k; document.querySelectorAll('#stars button').forEach((b, i) => b.classList.toggle('on', i < S.note.etoiles)); $('#valider-note').disabled = false; },
  'valider-note': validerNote,
  clore: async () => {
    const D = S.D;
    try {
      await DB.upd('soirees', 'id=eq.' + D.s.id + '&etat=eq.en_cours', { etat: 'terminee' });
      const invites = D.parts.filter(id => profil(id).invite);
      if (invites.length) await DB.upd('profils', 'id=in.(' + invites.join(',') + ')', { actif: false });
      await vuPourTous(D.s.gagnant_tmdb, D.parts, D.s.lancee_le || new Date().toISOString());
      await loadHist();
      toast('Soirée close'); majSoiree(true);
    } catch (e) { erreur(e); }
  },
  masquer: el => masquer(el.dataset.mask),
  'histo-famille': () => { S.histoFamille = !S.histoFamille; if (S.modalOpen) { S.rouvrir = 'histo'; closeModal(); } renderSoirees(); },
  annee: el => modalAnnee(el.dataset.y),
  'tout-series': () => { if (S.seriesTout) openModal(S.seriesTout); },
  'tout-bouge': () => { if (S.bougeTout) openModal(S.bougeTout); },
  'tout-idees': () => { if (S.listes) openModal(S.listes.idees); },
  'tout-histo': () => { if (S.listes) openModal(S.listes.histo); },
  'annuler-soiree': () => majEtat('id=eq.' + S.soireeId, { etat: 'annulee' }),
  'modifier-soiree': () => modalModifierSoiree(),
  'modifier-ok': () => enregistrerModif(),
  'supprimer-soiree': () => openModal('<h2>Supprimer cette soirée ?</h2><p class="muted">Elle disparaît pour tout le monde, avec ses propositions, ses votes et ses notes. Les films restent dans vos listes.</p>' +
    '<div class="stack" style="margin-top:16px"><button class="btn red block" data-act="supprimer-ok">Supprimer</button><button class="btn ghost block" data-act="fermer">Garder</button></div>'),
  'supprimer-ok': async () => { try { await DB.del('soirees', 'id=eq.' + S.soireeId); closeModal(); toast('Soirée supprimée'); S.actives = (S.actives || []).filter(x => x.id !== S.soireeId); drawBanner(); setTimeout(() => go('soirees'), 450); } catch (e) { erreur(e); } },
  'annuler-balaye': async el => { try { await DB.upd('soirees', 'id=eq.' + el.dataset.id, { etat: 'annulee' }); closeModal(); toast('Soirée annulée'); S.actives = (S.actives || []).filter(x => String(x.id) !== el.dataset.id); drawBanner(); renderSoirees(); } catch (e) { erreur(e); } },
  partager: async () => {
    const s = S.D.s, url = location.origin + location.pathname + '?s=' + s.id;
    const txt = (s.titre || 'Soirée films') + (s.date_prevue ? ' ' + fmtQuand(s.date_prevue) : '') + ' : choisis ton film et vote !';
    try { if (navigator.share) { await navigator.share({ title: s.titre || 'Soirée films', text: txt, url }); return; } } catch (e) { if (e && e.name === 'AbortError') return; }
    try { await navigator.clipboard.writeText(txt + ' ' + url); toast('Lien copié'); } catch (e) { window.open('https://wa.me/?text=' + enc(txt + ' ' + url), '_blank'); }
  },
  'avis-film': el => avisFilm(el.dataset.id, el.dataset.k),
  actions: el => modalActions(el.dataset.type, el.dataset.id),
  qa: el => quickAvis(el.dataset.type, el.dataset.id, el.dataset.k),
  idee: el => { closeModal(); setTimeout(() => modalIdee(el.dataset.type, el.dataset.id), 60); },
  'idee-choisir': el => ideeChoisir(el.dataset.type, el.dataset.id),
  'idee-pour': el => { const I = S.idee, id = el.dataset.id; I.pour = I.pour.includes(id) ? I.pour.filter(x => x !== id) : [...I.pour, id]; el.classList.toggle('on', I.pour.includes(id)); },
  'creer-idee': creerIdee,
  exporter: () => exporterDonnees(),
  citation: (el, ev) => { if (ev) ev.preventDefault(); ouvrirCitation(el); },
  'prix-liste': (el, ev) => { if (ev) ev.preventDefault(); ouvrirPrixRecherche(el.dataset.k); },
  'prix-off': () => { const C = S.crit && S.crit.c; if (!C) return; delete C.prixL; $('#crit-c').innerHTML = critPanel('c'); rechercheCriteres('c'); },
  'export-letterboxd': () => exporterLetterboxd(),
  'wa-associer': el => waAssocier(el.dataset.id),
  'wa-sauver': el => { const n = waNum($('#wa-num').value); if (!n) { toast('Numéro incomplet'); return; } const C = waContacts(); C[el.dataset.id] = n; lsSet('sf_wa', C); closeModal(); toast('Contact associé'); if (S.tab === 'reglages') setTimeout(renderReglages, 450); },
  'wa-retirer': el => { const C = waContacts(); delete C[el.dataset.id]; lsSet('sf_wa', C); toast('Numéro retiré'); if (S.modalOpen) closeModal(); if (S.tab === 'reglages') renderReglages(); },
  'img-film': imgFilm,
  'img-titre': el => imgTitre(el.dataset.type, el.dataset.id),
  'img-pick': el => { S.edition.image = el.dataset.v; majApercu(); recadrer(); },
  'img-photo': () => $('#img-file').click(),
  'img-init': () => { S.edition.image = null; majApercu(); $('#img-zone').innerHTML = ''; },
  'img-cadre': () => { if (S.edition.image === undefined) S.edition.image = S.edition.base.image; if (S.edition.image) recadrer(); },
  'test-moi': el => devenir(el.dataset.id),
  'ouvrir-idee': el => openIdee(el.dataset.id),
  'idee-rep': el => repondreIdee(el.dataset.id, el.dataset.k),
  'pour-soiree': el => pourSoiree(el.dataset.id),
  'choisir-fiche': el => choisirFiche(el.dataset.s, el.dataset.id),
  'cmp-fiche': el => { const c = { s: el.dataset.s, a: el.dataset.a, b: el.dataset.b }; S.retourCmp = c; openFilm(el.dataset.id); S.apresFermeture = () => comparer(c.s, c.a, c.b); },
  'retour-cmp': () => { const c = S.retourCmp; S.retourCmp = null; S.apresFermeture = null; if (c) comparer(c.s, c.a, c.b); },
  'cmp-garder': el => garderCmp(el.dataset.s, el.dataset.a, el.dataset.id),
  'proposer-direct': el => proposerDirect(el.dataset.id, el.dataset.p),
  'soiree-avec-film': el => { closeModal(); setTimeout(() => modalNouvelleSoiree(el.dataset.id), 60); },
  'sortie-cine-film': el => { closeModal(); setTimeout(() => modalSortieCine(el.dataset.id), 60); },
  'serie-groupe': el => openSerie(el.dataset.id, true),
  'avis-serie': el => avisSerie(el.dataset.id, el.dataset.k),
  'serie-etoile': async el => { const id = +el.dataset.id, k = +el.dataset.k, r = S.ficheSerie; const n = r && r.etoiles === k ? null : k;
    try { await DB.upd('liste_series', 'profil_id=eq.' + S.me.id + '&tmdb_id=eq.' + id, { etoiles: n }); if (r) r.etoiles = n; document.querySelectorAll('.note-serie .stars button').forEach((b, i) => b.classList.toggle('on', n > i)); toast(n ? n + ' ★' : 'Note retirée'); } catch (e) { erreur(e); } },
  serie: el => openSerie(el.dataset.id),
  plus1: el => { if (S.lp) { S.lp = false; return; } plusUn(el.dataset.id); },
  'fin-serie': el => finSerie(+el.dataset.k),
  'liste-serie': el => basculerSerie(el.dataset.id),
  'grp-membre': el => { const G = S.groupe, id = el.dataset.id; G.membres = G.membres.includes(id) ? G.membres.filter(x => x !== id) : [...G.membres, id]; el.classList.toggle('on', G.membres.includes(id)); },
  'grp-sauver': sauverGroupe,
  'grp-arreter': async () => { try { await DB.upd('series_groupes', 'id=eq.' + S.groupe.id, { actif: false }); toast('Groupe arrêté'); openSerie(S.groupe.tmdb); } catch (e) { erreur(e); } },
  'reco-avis': async el => { const id = +el.dataset.id, k = el.dataset.k; el.closest('.reco').remove(); try { await appliquerAvisFilm(id, k); majQA('film', id); toast(LIB[k] + ' ✓'); } catch (e) { erreur(e); } },
  'soiree-vue-film': el => { closeModal(); setTimeout(() => modalSoireeVue(el.dataset.id), 60); },
  'reco-envie': async el => { try { await getFilm(el.dataset.id); await DB.ups('liste', [{ profil_id: S.me.id, tmdb_id: +el.dataset.id, vu: false }], 'profil_id,tmdb_id'); S.mesIds.add(+el.dataset.id); el.closest('.reco').remove(); toast('Ajouté à ta liste'); } catch (e) { erreur(e); } },
  ecarter: async el => { try { await DB.ups('ecartes', [{ profil_id: S.me.id, tmdb_id: +el.dataset.id, type: 'film' }], 'profil_id,tmdb_id,type'); el.closest('.reco').remove(); toast('Noté, on ne te le proposera plus'); } catch (e) { erreur(e); } },
  'sortie-cine': () => modalSortieCine(),
  'cine-film': el => cineFilm(el.dataset.id),
  'cine-salle': el => { $('#cine-salle').value = el.dataset.k; },
  'creer-sortie': creerSortie,
  sortie: el => openSortie(el.dataset.id),
  'sortie-eu': el => sortieEuLieu(el.dataset.id),
  'sortie-pas': el => sortiePasLieu(el.dataset.id),
  'sortie-rep': el => repondreSortie(el.dataset.id, el.dataset.k),
  'sortie-annuler': async el => { try { await DB.upd('sorties', 'id=eq.' + el.dataset.id, { annulee: true }); toast('Sortie annulée'); closeModal(); if (S.tab === 'soirees') renderSoirees(); } catch (e) { erreur(e); } },
  'push-on': pushOn,
  'push-off': pushOff,
  'quitter-tv': () => { if (!/SoireeFilmsTV/.test(navigator.userAgent)) location.href = location.pathname; },
  'ecran-noir': () => { location.href = location.pathname + '?tv=1'; },
  plat: el => S.tab === 'tv' ? ecranBasculer(el, E => { const ids = el.dataset.id.split(',').map(Number), tous = ids.every(id => E.ids.includes(id)); E.ids = tous ? E.ids.filter(id => !ids.includes(id)) : [...new Set(E.ids.concat(ids))]; }) : pagePlateforme(el.dataset.id),
  'plat-tout': el => ecranBasculer(el, E => { const t = S.abos.slice(), tous = t.every(id => E.ids.includes(id)); E.ids = tous ? [] : t; }),
  'plat-gratuit': el => ecranBasculer(el, E => { E.gratuit = !E.gratuit; }),
  'plat-loc': el => ecranBasculer(el, E => { E.loc = !E.loc; }),
  qui: el => { const id = el.dataset.id; S.qui.has(id) ? S.qui.delete(id) : S.qui.add(id);
    if (S.tab === 'tv' && S.ecranVue === 'plats') { el.classList.toggle('on', S.qui.has(id)); clearTimeout(S.quiT); S.quiT = setTimeout(() => chargerPourNous(false), 600); }
    else if (S.tab === 'tv' && S.ecranVue === 'chercher') { el.classList.toggle('on', S.qui.has(id)); clearTimeout(S.quiT); S.quiT = setTimeout(() => { if (!$('#tv-q') || $('#tv-q').hidden) rechercheCriteres('t'); }, 600); }
    else if (S.plat) vuePlateforme(S.plat, $('#platv'), S.tab === 'tv', true); },
  'ecran-plats': () => { S.ecranVue = 'plats'; ecranPlats(); },
  'pn-type': el => { S.pnType = el.dataset.k; document.querySelectorAll('[data-act=pn-type]').forEach(b => b.classList.toggle('on', b.dataset.k === S.pnType)); $('#platv').innerHTML = '<div class="loader">…</div>'; chargerPourNous(false); },
  'ecran-chercher': () => ecranChercher(),
  'ecran-soiree': () => { S.ecranVue = 'soiree'; S.ecranSig = ''; ecranMaj(); },
  // Grand écran : une croix efface le titre, referme le champ et revient aux critères
  'tv-artiste': el => tvArtiste(+el.dataset.id),
  'tv-q-effacer': () => { const i = $('#tv-q'); if (i) { i.value = ''; i.hidden = true; } const x = $('.tv-q-x'); if (x) x.hidden = true; const b = $('.tv-q-b'); if (b) { b.hidden = false; b.focus(); } tvChercherTitre(''); },
  'tv-q-ouvrir': async () => { if (!$('#crit-res-t')) { await ecranChercher(); S.focusPremier = false; } const i = $('#tv-q'); if (!i) return; i.hidden = false; const x = $('.tv-q-x'); if (x) x.hidden = false; const b = $('.tv-q-b'); if (b) b.hidden = true; i.focus();
    if (!i.dataset.ok) { i.dataset.ok = '1'; i.addEventListener('input', () => { clearTimeout(S.tvQT); S.tvQT = setTimeout(() => tvChercherTitre(i.value), 400); });
      i.addEventListener('keydown', e => { if (e.key === 'Backspace' && !i.value) { e.preventDefault(); e.stopPropagation(); ACT['tv-q-effacer'](); return; }
        if (e.key === 'ArrowRight' && i.selectionStart === i.value.length) { const x = $('.tv-q-x'); if (x) { e.preventDefault(); e.stopPropagation(); x.focus(); } return; }
        if (e.key === 'Enter' || e.key === 'ArrowDown') { const t = document.querySelector('#crit-res-t .tv-tile.poster'); if (t) { e.preventDefault(); e.stopPropagation(); t.focus(); } } }); } },
  'fe-nav': el => carrouselAller(+el.dataset.k),
  'fe-ba': el => { const f = el.dataset.tv ? S.series[+el.dataset.id] : S.films[+el.dataset.id]; if (f) lancerBA([f]); },
  'ba-lancer': () => { const D = S.ecranD; const l = (D.s.etat === 'propositions' ? D.props : candidatsDe(D)).map(p => S.films[p.tmdb_id]).filter(Boolean); for (let i = l.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [l[i], l[j]] = [l[j], l[i]]; } if (l.length) autresBA(l, D.s.id).then(x => lancerBA(x, true)); },
  'tv-lancer': el => { try { if (!window.SoireeTV.lancer(el.dataset.p, el.dataset.u)) toast('Appli introuvable sur le projecteur'); } catch (e) { toast('Impossible de lancer l\'appli'); } },
  'tv-depouiller': () => { const D = S.ecranD; if (D) depouiller(D.s.id, true); },
  'rev-rejouer': () => { S.revRejouer = true; S.ecranSig = ''; ecranMaj(); },
  notifs: () => modalNotifs(),
  // essai : réabonne ce téléphone puis met une notification dans la file (le robot l'envoie dans la minute)
  'push-test': async () => { try { await verifierAbonnementPush(); await DB.ins('notifications', [{ profil_id: S.me.id, type: 'soirees', titre: 'Essai réussi', corps: 'Les notifications de Soirée films arrivent bien sur ce téléphone.', url: null }]); toast('Envoyée : elle doit arriver d\'ici une à deux minutes'); } catch (e) { erreur(e); } },
  'notif-ouvrir': el => ouvrirLienNotif(el.dataset.u),
  'voir-seances': el => afficherSeances(+el.dataset.id),
  'chercher-creneau': () => chercherCreneau(),
  'creneau-choisir': async el => { if (!el.dataset.id) { toast('Film introuvable'); return; }
    await cineFilm(+el.dataset.id); const s = $('#cine-salle'), w = $('#cine-quand'); if (s) s.value = el.dataset.c; if (w) w.value = el.dataset.q;
    document.querySelectorAll('[data-act=creneau-choisir]').forEach(b => b.classList.toggle('on', b === el));
    const f = $('#cine-film'); if (f) f.scrollIntoView({ behavior: 'smooth', block: 'center' }); toast('Séance choisie : vérifie les invités et envoie'); },
  'seance-sortie': async el => { const c = el.dataset.c, q = el.dataset.q; await modalSortieCine(el.dataset.id);
    setTimeout(() => { const s = $('#cine-salle'), w = $('#cine-quand'); if (s) s.value = c; if (w) w.value = q; }, 80); },
  // soirée vue ou terminée : corriger la date à laquelle on a vu le film
  'modifier-vue': () => modifierVue(),
  'date-soiree-vue': () => { const s = S.D && S.D.s; if (!s) return; const d = s.date_film || isoJour(new Date(s.lancee_le || s.cree_le));
    openModal('<h2>Date de la soirée</h2><p class="small muted">Le jour où vous avez regardé le film.</p><input type="date" id="dsv" value="' + esc(d) + '" max="' + isoJour(new Date()) + '" style="width:100%;margin:10px 0">' +
      '<button class="btn red block" data-act="date-soiree-ok">Enregistrer</button>'); },
  'date-soiree-ok': async () => { const v = $('#dsv') && $('#dsv').value; if (!v) return; try { await DB.upd('soirees', 'id=eq.' + S.D.s.id, { date_film: v }); closeModal(); toast('Date corrigée'); majSoiree(true); } catch (e) { erreur(e); } },
  'ba-gagnant': () => lancerBA([S.films[S.ecranD.s.gagnant_tmdb]]),
  'ba-suiv': () => baAller(1),
  'ba-prec': () => baAller(-1),
  'ba-fermer': fermerBA,
  abo: () => {}, pref: () => {}
};

// toute affiche de film ou de série ouvre sa fiche (sauf la fiche déjà ouverte)
function afficheVersFiche(t) {
  const img = t.closest && t.closest('.aff') && t.closest('.aff').querySelector('img'); if (!img) return;
  const m = (img.getAttribute('src') || '').match(/\/t\/p\/[^/]+(\/.+)$/); if (!m) return;
  const path = decodeURIComponent(m[1]);
  const f = Object.values(S.films || {}).find(x => x && x.affiche === path), sr = !f && Object.values(S.series || {}).find(x => x && x.affiche === path);
  const id = f ? f.tmdb_id : sr ? sr.tmdb_id : null; if (!id) return;
  if (S.modalOpen && S.ficheOuverte === (f ? 'f' : 's') + id) return;
  S.ficheOuverte = (f ? 'f' : 's') + id;
  f ? openFilm(id) : openSerie(id);
}
document.addEventListener('click', ev => {
  const tabBtn = ev.target.closest('#tabs button');
  if (tabBtn) { go(tabBtn.dataset.tab); return; }
  const el = ev.target.closest('[data-act]');
  if (!el) { afficheVersFiche(ev.target); return; }
  if (!ACT[el.dataset.act]) return;
  if (el.tagName === 'INPUT') return;
  ACT[el.dataset.act](el, ev);
});
document.addEventListener('change', ev => {
  const a = ev.target.dataset && ev.target.dataset.act;
  if (ev.target.id === 'grp-s' && $('#grp-e')) { $('#grp-e').innerHTML = optionsEpisodes(S.groupe.tmdb, +ev.target.value, null); return; }
  if (a === 'abo') majAbo(ev.target);
  else if (a === 'locplat') majLocPlat(ev.target);
  else if (a === 'pref') majPref(ev.target);
  else if (ev.target.id === 'img-file') imgFichier(ev.target.files[0]);
  else if ($('#prop-zone')) majProposeur();
});
document.addEventListener('keydown', ev => { if (ev.key === 'Enter' && ev.target.id === 'inv') ACT['ajout-invite'](); });

init();
}

// numéro de version (date de mise en ligne), pour vérifier que la page est bien rechargée
(() => {
  const s = document.querySelector('script[src*="app.js"]'), m = s && s.src.match(/v=(\d+)/), el = document.getElementById('ver');
  if (!m || !el) return;
  const d = new Date(+m[1] * 1000), z = n => String(n).padStart(2, '0');
  el.textContent = 'v ' + z(d.getDate()) + '/' + z(d.getMonth() + 1) + ' ' + z(d.getHours()) + ':' + z(d.getMinutes());
})();
