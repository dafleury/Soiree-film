// Soirée films — robot : envoi des notifications (toutes les 10 min) et vérification quotidienne des disponibilités
import webpush from 'web-push';

const SUPA = 'https://uulxfdsyxdkrjntndpql.supabase.co/rest/v1/';
const KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InV1bHhmZHN5eGRrcmpudG5kcHFsIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTY2NjQ4MzQsImV4cCI6MjExMjI0MDgzNH0.bQaPva7OjIATJJOIIDeERVTkCxc9tXyvL-0v3aAtq6Q';
const TMDB_KEY = '3cec9c1b5efd8809678b1f5f99a4329a';
const VAPID_PUBLIC = 'BBivTcUduRN7GEk4OoJ6fRp1cePzxfZMropWcfZlhQmtjeRvAnIpJ0VZSfvRV974mVRFHAB6uk-YQmzXY4JaOBU';
const MODE = process.env.MODE || 'envoi';

async function db(method, path, body, prefer) {
  const headers = { apikey: KEY, Authorization: 'Bearer ' + KEY, 'Content-Type': 'application/json' };
  if (prefer) headers.Prefer = prefer;
  const r = await fetch(SUPA + path, { method, headers, body: body ? JSON.stringify(body) : undefined });
  const t = await r.text();
  if (!r.ok) throw new Error(method + ' ' + path + ' → ' + r.status + ' ' + t.slice(0, 200));
  return t ? JSON.parse(t) : null;
}
// au plus 1 000 lignes par requête côté base : on enchaîne les pages
async function sel(t, q) {
  if (/(^|&)limit=/.test(q)) return db('GET', t + '?' + q);
  let tout = [];
  for (let off = 0; off < 50000; off += 1000) { const r = await db('GET', t + '?' + q + '&limit=1000&offset=' + off); tout = tout.concat(r || []); if (!r || r.length < 1000) break; }
  return tout;
}
const ins = (t, rows, prefer = 'return=minimal') => db('POST', t, rows, prefer);
const upd = (t, q, patch) => db('PATCH', t + '?' + q, patch, 'return=minimal');
async function tmdb(path, params = {}) {
  const u = new URL('https://api.themoviedb.org/3' + path);
  u.searchParams.set('api_key', TMDB_KEY); u.searchParams.set('language', 'fr-FR');
  Object.entries(params).forEach(([k, v]) => u.searchParams.set(k, v));
  const r = await fetch(u);
  if (!r.ok) throw new Error('TMDB ' + path + ' ' + r.status);
  return r.json();
}

/* --- Envoi de la file de notifications --- */
async function envoyer() {
  if (!process.env.VAPID_PRIVATE) { console.log('VAPID_PRIVATE absent : envoi impossible'); return; }
  webpush.setVapidDetails('mailto:soiree-films@users.noreply.github.com', VAPID_PUBLIC, process.env.VAPID_PRIVATE);
  const now = new Date().toISOString();
  const notifs = await sel('notifications', 'envoye_le=is.null&envoyer_apres=lte.' + now + '&order=id&limit=300');
  if (!notifs.length) { console.log('Rien à envoyer'); return; }
  const ids = [...new Set(notifs.map(n => n.profil_id))];
  const [profils, subs] = await Promise.all([
    sel('profils', 'id=in.(' + ids.join(',') + ')&select=id,prefs'),
    sel('push_abonnements', 'profil_id=in.(' + ids.join(',') + ')')
  ]);
  // notifications conditionnelles : envoyées seulement si la soirée est encore dans l'état prévu
  const cond = notifs.filter(n => n.si_etat && /[?&]s=([0-9a-f-]{36})/.test(n.url || ''));
  const soirees = cond.length ? await sel('soirees', 'id=in.(' + [...new Set(cond.map(n => n.url.match(/[?&]s=([0-9a-f-]{36})/)[1]))].join(',') + ')&select=id,etat') : [];
  let ok = 0;
  // les nouveautés (dispos, séries, suivis) partent en une seule notification par personne ; le détail reste dans la cloche
  const GROUPES = ['dispo', 'series', 'suivis'];
  const aPousser = [], lots = {};
  for (const n of notifs) {
    if (n.si_etat) { const m = (n.url || '').match(/[?&]s=([0-9a-f-]{36})/); const so = m && soirees.find(x => x.id === m[1]); if (!so || so.etat !== n.si_etat) continue; }
    const prefs = (profils.find(p => p.id === n.profil_id) || {}).prefs || {};
    if (prefs[n.type] === false) continue;
    if (GROUPES.includes(n.type)) (lots[n.profil_id] = lots[n.profil_id] || []).push(n); else aPousser.push(n);
  }
  for (const [pid, l] of Object.entries(lots)) {
    if (l.length === 1) { aPousser.push(l[0]); continue; }
    const noms = l.map(n => n.titre.replace(/ est disponible$/, '').replace(/ : .*$/, ''));
    aPousser.push({ id: 'lot' + l[0].id, profil_id: pid, titre: l.length + ' nouveautés pour toi', corps: [...new Set(noms)].slice(0, 4).join(', ') + (new Set(noms).size > 4 ? '…' : ''), url: '?cloche=1' });
  }
  for (const n of aPousser) {
    for (const s of subs.filter(x => x.profil_id === n.profil_id)) {
      try {
        await webpush.sendNotification(s.abonnement, JSON.stringify({ titre: n.titre, corps: n.corps, url: n.url, tag: 'n' + n.id }), { TTL: 86400 });
        ok++;
      } catch (e) {
        if ([400, 401, 403, 404, 410].includes(e.statusCode)) await db('DELETE', 'push_abonnements?endpoint=eq.' + encodeURIComponent(s.endpoint));
        else console.log('Échec envoi', e.statusCode || e.message);
      }
    }
  }
  await upd('notifications', 'id=in.(' + notifs.map(n => n.id).join(',') + ')', { envoye_le: now });
  console.log(notifs.length + ' notifications traitées, ' + ok + ' envois');
}

/* --- Vérification quotidienne --- */
const CATS = [['flatrate', 'abonnement'], ['free', 'gratuit'], ['ads', 'gratuit avec pub'], ['rent', 'location'], ['buy', 'achat']];
const compact = fr => {
  if (!fr) return {};
  const m = a => (a || []).map(p => ({ id: p.provider_id, n: p.provider_name, l: p.logo_path }));
  return { link: fr.link, flatrate: m(fr.flatrate), free: m(fr.free), ads: m(fr.ads), rent: m(fr.rent), buy: m(fr.buy) };
};
function diff(a, b) {
  const parts = [];
  CATS.forEach(([k, lab]) => {
    const av = (a[k] || []).map(p => p.n), bv = (b[k] || []).map(p => p.n);
    bv.filter(n => !av.includes(n)).forEach(n => parts.push('+ ' + n + ' (' + lab + ')'));
    av.filter(n => !bv.includes(n)).forEach(n => parts.push('− ' + n + ' (' + lab + ')'));
  });
  return parts.join(' · ');
}
// Plateforme qui rend le film visible pour nous (abonnement du foyer ou gratuit), sinon null
function ouVoir(o, abos) {
  const p = (o.flatrate || []).find(x => abos.includes(x.id)) || (o.free || [])[0] || (o.ads || [])[0];
  return p ? p.n : null;
}

async function quotidien() {
  const reg = await sel('reglages', 'cle=eq.abonnements');
  const abos = (reg[0] && reg[0].valeur) || [];
  // envies, films à revoir, et films aimés (pour les revoir ou les faire découvrir)
  const liste = await sel('liste', 'or=(vu.eq.false,revoir.eq.true,avis.eq.aime)&select=profil_id,tmdb_id,vu,revoir,avis');
  const filmIds = [...new Set(liste.map(l => l.tmdb_id))];
  const films = filmIds.length ? await sel('films', 'tmdb_id=in.(' + filmIds.join(',') + ')') : [];
  const aEnvoyer = [];
  for (const f of films) {
    try {
      const w = await tmdb('/movie/' + f.tmdb_id + '/watch/providers');
      const nouv = compact(w.results && w.results.FR), anc = f.offres || {};
      const resume = diff(anc, nouv);
      if (resume) await ins('historique_offres', [{ tmdb_id: f.tmdb_id, resume, avant: anc, apres: nouv }]);
      await upd('films', 'tmdb_id=eq.' + f.tmdb_id, { offres: nouv, offres_maj: new Date().toISOString() });
      const avant = ouVoir(anc, abos), apres = ouVoir(nouv, abos);
      if (!avant && apres) liste.filter(l => l.tmdb_id === f.tmdb_id && (!l.vu || l.revoir)).forEach(l => aEnvoyer.push(
        { profil_id: l.profil_id, type: 'dispo', titre: f.titre + ' est disponible', corps: 'Le film de ta liste est maintenant sur ' + apres + '.', url: '?f=' + f.tmdb_id }));
    } catch (e) { console.log(e.message); }
  }
  // Personnes suivies
  const suivis = await sel('suivis', 'select=*');
  const dejaAlertes = suivis.length ? await sel('suivi_alertes', 'select=*') : [];
  const providersCache = {};
  for (const pid of [...new Set(suivis.map(s => s.personne_id))]) {
    try {
      const c = await tmdb('/person/' + pid + '/movie_credits');
      const tous = [...(c.crew || []).filter(x => x.job === 'Director'), ...(c.cast || [])].filter(m => m.release_date && m.release_date <= new Date().toISOString().slice(0, 10));
      const top = [...new Map(tous.map(m => [m.id, m])).values()].sort((a, b) => b.popularity - a.popularity).slice(0, 30);
      for (const m of top) {
        if (!(m.id in providersCache)) {
          const w = await tmdb('/movie/' + m.id + '/watch/providers');
          providersCache[m.id] = ouVoir(compact(w.results && w.results.FR), abos);
        }
        const ou = providersCache[m.id];
        if (!ou) continue;
        for (const s of suivis.filter(x => x.personne_id === pid)) {
          if (dejaAlertes.some(a => a.profil_id === s.profil_id && a.tmdb_id === m.id)) continue;
          dejaAlertes.push({ profil_id: s.profil_id, tmdb_id: m.id });
          await ins('suivi_alertes', [{ profil_id: s.profil_id, tmdb_id: m.id }], 'return=minimal,resolution=ignore-duplicates').catch(() => {});
          const recent = Date.now() - new Date(s.cree_le).getTime() < 26 * 3600e3;
          if (!recent) aEnvoyer.push({ profil_id: s.profil_id, type: 'suivis', titre: (m.title || '') + ' est disponible',
            corps: 'Un film de ' + s.nom + ' est maintenant sur ' + ou + '.', url: '?f=' + m.id });
        }
      }
    } catch (e) { console.log(e.message); }
  }
  // Séries : groupes + statut de chacun.
  //   en cours (ou membre d'un groupe) → chaque nouvel épisode ; vue (« à jour ») → nouvelle saison annoncée / disponible ;
  //   envie → arrive sur une de nos plateformes ; abandonnée → rien.
  const groupes = await sel('series_groupes', 'actif=eq.true&select=*');
  const lsS = await sel('liste_series', 'statut=in.(en_cours,vu,envie,abandon)&select=profil_id,tmdb_id,statut');
  const auj = new Date().toISOString().slice(0, 10);
  const ep = e => e ? { id: e.id, s: e.season_number, e: e.episode_number, nom: e.name, date: e.air_date } : null;
  const dejaS = new Set(), histoS = [];
  const noterS = (id, genre, resume) => histoS.push({ tmdb_id: id, genre, resume });
  const envoyerS = (ids, id, titre, corps) => ids.forEach(m => { const k = m + '|' + id + '|' + titre; if (dejaS.has(k)) return; dejaS.add(k); aEnvoyer.push({ profil_id: m, type: 'series', titre, corps, url: '?t=' + id }); });
  for (const id of [...new Set(groupes.map(g => g.tmdb_id).concat(lsS.filter(l => l.statut !== 'abandon').map(l => l.tmdb_id)))]) {
    try {
      const [anc] = await sel('series', 'tmdb_id=eq.' + id);
      if (!anc) continue;
      const d = await tmdb('/tv/' + id, { append_to_response: 'watch/providers' });
      const offres = compact(d['watch/providers'] && d['watch/providers'].results && d['watch/providers'].results.FR);
      const dernier = ep(d.last_episode_to_air), prochain = ep(d.next_episode_to_air);
      const st = q => lsS.filter(l => l.tmdb_id === id && l.statut === q).map(l => l.profil_id);
      const abandon = new Set(st('abandon'));
      const membres = [...new Set(groupes.filter(g => g.tmdb_id === id).flatMap(g => g.membres || []))].filter(m => !abandon.has(m));
      const enCours = [...new Set(membres.concat(st('en_cours')))], aJour = st('vu').filter(m => !enCours.includes(m));
      const ou = ouVoir(offres, abos);
      const nouvelEp = dernier && (!anc.dernier_ep || anc.dernier_ep.id !== dernier.id) && dernier.date && dernier.date <= auj;
      if (nouvelEp) {
        noterS(id, dernier.e === 1 ? 'saison' : 'episode', dernier.e === 1 ? 'La saison ' + dernier.s + ' commence' + (ou ? ' sur ' + ou : '') : 'Épisode S' + dernier.s + 'E' + dernier.e + ' disponible' + (ou ? ' sur ' + ou : ''));
        envoyerS(enCours, id, d.name + ' : nouvel épisode', (dernier.e === 1 ? 'La saison ' + dernier.s + ' commence' : 'Épisode S' + dernier.s + 'E' + dernier.e + (dernier.nom ? ' « ' + dernier.nom + ' »' : '') + ' disponible') + (ou ? ' sur ' + ou : '') + '.');
        if (dernier.e === 1) envoyerS(aJour, id, d.name + ' : saison ' + dernier.s + ' disponible', 'La nouvelle saison commence' + (ou ? ' sur ' + ou : '') + '.');
      }
      if (prochain && prochain.e === 1 && (!anc.prochain_ep || anc.prochain_ep.s !== prochain.s)) noterS(id, 'annonce', 'Saison ' + prochain.s + ' annoncée' + (prochain.date ? ' pour le ' + prochain.date.split('-').reverse().join('/') : ''));
      if (prochain && prochain.e === 1 && (!anc.prochain_ep || anc.prochain_ep.s !== prochain.s))
        envoyerS(enCours.concat(aJour), id, d.name + ' : saison ' + prochain.s + ' annoncée', 'Premier épisode prévu le ' + (prochain.date ? prochain.date.split('-').reverse().join('/') : 'bientôt') + '.');
      if (ou && !ouVoir(anc.offres || {}, abos)) noterS(id, 'dispo', 'Arrive sur ' + ou);
      if (ou && !ouVoir(anc.offres || {}, abos)) envoyerS(st('envie'), id, d.name + ' est disponible', 'Une série que tu as envie de voir est maintenant sur ' + ou + '.');
      await db('POST', 'series?on_conflict=tmdb_id', [{ tmdb_id: id, titre: d.name, statut: d.status, nb_saisons: d.number_of_seasons, nb_episodes: d.number_of_episodes,
        offres, dernier_ep: dernier, prochain_ep: prochain, maj: new Date().toISOString() }], 'return=minimal,resolution=merge-duplicates');
    } catch (e) { console.log(e.message); }
  }
  // historique des nouveautés pour « Ça a bougé » (table créée par la migration 014 : sans elle, on continue sans)
  if (histoS.length) try { await ins('historique_series', histoS); } catch (e) { console.log('historique_series :', e.message); }
  if (aEnvoyer.length) await ins('notifications', aEnvoyer);
  console.log(films.length + ' films vérifiés, ' + groupes.length + ' groupes de séries, ' + aEnvoyer.length + ' alertes');
}

/* --- Prix de location / achat (JustWatch : TMDB ne donne pas les prix) --- */
const JW_Q = `query P($f: TitleFilter!, $country: Country!, $language: Language!, $first: Int!) {
  popularTitles(country: $country, filter: $f, first: $first) { edges { node { objectType
    content(country: $country, language: $language) { title originalTitle originalReleaseYear externalIds { tmdbId } }
    offers(country: $country, platform: WEB) { monetizationType retailPriceValue standardWebURL package { clearName } } } } } }`;
const normP = n => String(n || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]/g, '');
async function prixJustWatch(f) {
  const essais = [...new Set([f.titre, f.titre_original].filter(Boolean))];
  for (const q of essais) {
    const r = await fetch('https://apis.justwatch.com/graphql', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: JW_Q, variables: { f: { searchQuery: q, objectTypes: ['MOVIE'] }, country: 'FR', language: 'fr', first: 6 } }) });
    const j = await r.json();
    if (j.errors) throw new Error('JustWatch : ' + j.errors.map(e => e.message).join(' / ').slice(0, 300));
    const noeuds = ((j.data || {}).popularTitles || { edges: [] }).edges.map(e => e.node);
    const an = f.sortie ? +String(f.sortie).slice(0, 4) : 0, ti = essais.map(t => t.toLowerCase());
    // JustWatch a parfois un mauvais identifiant TMDB : on reconnaît aussi le film par son titre et son année
    const n = noeuds.find(n => String(((n.content || {}).externalIds || {}).tmdbId) === String(f.tmdb_id))
      || noeuds.find(n => an && Math.abs((n.content.originalReleaseYear || 0) - an) <= 1 && (ti.includes(String(n.content.title).toLowerCase()) || ti.includes(String(n.content.originalTitle).toLowerCase())));
    if (!n) continue;
    const o = {};
    (n.offers || []).forEach(x => {
      const k = x.monetizationType === 'RENT' ? 'rent' : x.monetizationType === 'BUY' ? 'buy' : null;
      if (!k || !(x.retailPriceValue > 0) || !x.package) return;
      const c = normP(x.package.clearName), e = o[c] = o[c] || { n: x.package.clearName };
      if (!e[k] || x.retailPriceValue < e[k]) { e[k] = x.retailPriceValue; if (k === 'rent' || !e.url) e.url = x.standardWebURL; }
    });
    return o;
  }
  return null;
}
async function prix() {
  const abos = ((await sel('reglages', 'cle=eq.abonnements&select=valeur'))[0] || {}).valeur || [];
  const envies = await sel('liste', 'vu=eq.false&select=tmdb_id');
  const soirees = await sel('soirees', 'etat=in.(propositions,vote)&select=id');
  const props = soirees.length ? await sel('propositions', 'soiree_id=in.(' + soirees.map(s => s.id).join(',') + ')&select=tmdb_id') : [];
  const ids = [...new Set(envies.concat(props).map(r => r.tmdb_id).filter(Boolean))];
  if (!ids.length) return;
  let deja = [];
  try { deja = await sel('prix', 'select=tmdb_id,maj'); } catch (e) { console.log('Table prix absente (migration 015) : ' + e.message); return; }
  const frais = new Set(deja.filter(d => Date.now() - Date.parse(d.maj) < 3 * 864e5).map(d => d.tmdb_id));
  const films = [];
  for (let i = 0; i < ids.length; i += 150) films.push(...await sel('films', 'tmdb_id=in.(' + ids.slice(i, i + 150).join(',') + ')&select=tmdb_id,titre,titre_original,sortie,offres'));
  if (MODE === 'prix') try { console.log('Test SQL Memento : ' + JSON.stringify(await db('POST', 'rpc/prix_film', { p_tmdb: 77, p_titres: ['Memento'], p_annee: 2000 })).slice(0, 300)); } catch (e) { console.log('Test SQL Memento : ' + e.message); }
  if (MODE === 'prix') try {
    const abos2 = ((await sel('reglages', 'cle=eq.abonnements&select=valeur'))[0] || {}).valeur || [];
    const h = await sel('historique_offres', 'date=gte.' + new Date(Date.now() - 21 * 864e5).toISOString() + '&select=tmdb_id,date,resume,avant,apres&order=date.desc');
    const dispo = o => o && (((o.flatrate || []).some(p => abos2.includes(p.id))) || (o.free || []).length || (o.ads || []).length || (o.rent || []).length);
    const envD = new Set((await sel('liste', 'vu=eq.false&profil_id=eq.' + ((await sel('profils', 'nom=eq.David&select=id'))[0] || {}).id + '&select=tmdb_id')).map(r => r.tmdb_id));
    const arr = h.filter(x => !dispo(x.avant) && dispo(x.apres));
    console.log('Diag arrivées : ' + h.length + ' changements en 21 j, ' + arr.length + ' arrivées, dont ' + arr.filter(x => envD.has(x.tmdb_id)).length + ' dans les envies de David : ' + JSON.stringify(arr.filter(x => envD.has(x.tmdb_id)).map(x => [x.tmdb_id, x.date.slice(0, 10), x.resume])).slice(0, 600));
    console.log('Diag exemples changements envies : ' + JSON.stringify(h.filter(x => envD.has(x.tmdb_id)).slice(0, 8).map(x => [x.tmdb_id, x.date.slice(0, 10), x.resume])).slice(0, 900));
  } catch (e) { console.log('Diag : ' + e.message); }
  if (MODE === 'prix') console.log('Exemples : ' + JSON.stringify(await sel('prix', 'select=tmdb_id,offres&limit=3')).slice(0, 900));
  const aFaire = films.filter(f => !frais.has(f.tmdb_id) && f.offres && ((f.offres.rent || []).length || (f.offres.buy || []).length)
    && !(f.offres.flatrate || []).some(p => abos.includes(p.id))).slice(0, 120);
  let ok = 0, rien = 0;
  for (const f of aFaire) {
    try {
      const o = await prixJustWatch(f);
      if (!o) { rien++; continue; }
      await db('POST', 'prix?on_conflict=tmdb_id', [{ tmdb_id: f.tmdb_id, offres: o, maj: new Date().toISOString() }], 'return=minimal,resolution=merge-duplicates');
      ok++;
      if (ok <= 3) console.log('Prix ' + f.titre + ' : ' + Object.values(o).map(e => e.n + (e.rent ? ' loc ' + e.rent : '') + (e.buy ? ' achat ' + e.buy : '')).join(', '));
    } catch (e) { console.log(f.titre + ' → ' + e.message); if (/JustWatch/.test(e.message) && ok === 0) break; }
    await new Promise(r => setTimeout(r, 400));
  }
  console.log('Prix : ' + ok + ' films mis à jour, ' + rien + ' introuvables sur JustWatch, ' + aFaire.length + ' à faire');
}

if (MODE === 'quotidien') await quotidien();
if (MODE === 'quotidien' || MODE === 'prix') try { await prix(); } catch (e) { console.log('Prix : ' + e.message); }
if (MODE !== 'prix') await envoyer();
