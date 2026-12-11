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
  for (const n of notifs) {
    if (n.si_etat) { const m = (n.url || '').match(/[?&]s=([0-9a-f-]{36})/); const so = m && soirees.find(x => x.id === m[1]); if (!so || so.etat !== n.si_etat) continue; }
    const prefs = (profils.find(p => p.id === n.profil_id) || {}).prefs || {};
    if (prefs[n.type] === false) continue;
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
      if (!avant && apres) liste.filter(l => l.tmdb_id === f.tmdb_id).forEach(l => aEnvoyer.push(!l.vu || l.revoir
        ? { profil_id: l.profil_id, type: 'dispo', titre: f.titre + ' est disponible', corps: 'Le film de ta liste est maintenant sur ' + apres + '.', url: '?f=' + f.tmdb_id }
        : { profil_id: l.profil_id, type: 'dispo', titre: 'Un film que tu as aimé est sur ' + apres, corps: f.titre + ' : l\'occasion de le revoir ou de le faire découvrir ?', url: '?f=' + f.tmdb_id }));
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
  const dejaS = new Set();
  const envoyerS = (ids, id, titre, corps) => ids.forEach(m => { const k = m + '|' + id + '|' + titre; if (dejaS.has(k)) return; dejaS.add(k); aEnvoyer.push({ profil_id: m, type: 'soirees', titre, corps, url: '?t=' + id }); });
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
        envoyerS(enCours, id, d.name + ' : nouvel épisode', (dernier.e === 1 ? 'La saison ' + dernier.s + ' commence' : 'Épisode S' + dernier.s + 'E' + dernier.e + (dernier.nom ? ' « ' + dernier.nom + ' »' : '') + ' disponible') + (ou ? ' sur ' + ou : '') + '.');
        if (dernier.e === 1) envoyerS(aJour, id, d.name + ' : saison ' + dernier.s + ' disponible', 'La nouvelle saison commence' + (ou ? ' sur ' + ou : '') + '.');
      }
      if (prochain && prochain.e === 1 && (!anc.prochain_ep || anc.prochain_ep.s !== prochain.s))
        envoyerS(enCours.concat(aJour), id, d.name + ' : saison ' + prochain.s + ' annoncée', 'Premier épisode prévu le ' + (prochain.date ? prochain.date.split('-').reverse().join('/') : 'bientôt') + '.');
      if (ou && !ouVoir(anc.offres || {}, abos)) envoyerS(st('envie'), id, d.name + ' est disponible', 'Une série que tu as envie de voir est maintenant sur ' + ou + '.');
      await db('POST', 'series?on_conflict=tmdb_id', [{ tmdb_id: id, titre: d.name, statut: d.status, nb_saisons: d.number_of_seasons, nb_episodes: d.number_of_episodes,
        offres, dernier_ep: dernier, prochain_ep: prochain, maj: new Date().toISOString() }], 'return=minimal,resolution=merge-duplicates');
    } catch (e) { console.log(e.message); }
  }
  await seancesProches(films, liste, abos, aEnvoyer).catch(e => console.log('Séances : ' + e.message));
  if (aEnvoyer.length) await ins('notifications', aEnvoyer);
  console.log(films.length + ' films vérifiés, ' + groupes.length + ' groupes de séries, ' + aEnvoyer.length + ' alertes');
}

/* --- Séances près de chez nous (API Cinéma) ---
   Pour les envies sorties en salle depuis moins de 4 mois et pas encore sur nos abonnements :
   séances des 7 prochains jours dans un rayon de 10 km autour d'un point entre Lille centre et Villeneuve-d'Ascq
   (UGC Ciné Cité Villeneuve-d'Ascq, UGC Lille, Majestic, Métropole…). Au plus 12 films par jour : le quota gratuit est de 100 à 150 requêtes par semaine. */
const CINE_POINT = '50.639,3.101', CINE_RAYON = 10, CINE_MAX = 12;
async function seancesProches(films, liste, abos, aEnvoyer) {
  const cle = process.env.API_CINEMA;
  if (!cle) { console.log('API_CINEMA absent : séances non rafraîchies'); return; }
  const loc = d => d.toLocaleString('sv-SE', { timeZone: 'Europe/Paris' }).slice(0, 16).replace(' ', 'T');
  const maint = new Date(), fin = new Date(Date.now() + 7 * 86400e3), j = n => new Date(Date.now() + n * 86400e3).toISOString().slice(0, 10);
  await db('DELETE', 'seances?debut=lt.' + encodeURIComponent(loc(maint)));
  const envies = new Set(liste.filter(l => !l.vu || l.revoir).map(l => l.tmdb_id));
  const cibles = films.filter(f => envies.has(f.tmdb_id) && f.sortie && f.sortie >= j(-120) && f.sortie <= j(7) && !ouVoir(f.offres || {}, abos))
    .sort((a, b) => String(b.sortie).localeCompare(String(a.sortie))).slice(0, CINE_MAX);
  let n = 0;
  for (const f of cibles) {
    const q = new URLSearchParams({ tmdb_id: f.tmdb_id, near: CINE_POINT, radius_km: CINE_RAYON, from: loc(maint), to: loc(fin), limit: 50, include: 'cinema' });
    const r = await fetch('https://api.api-cinema.com/v1/showtimes?' + q, { headers: { Authorization: 'Bearer ' + cle } });
    if (!r.ok) { console.log('API Cinéma ' + r.status + ' pour ' + f.titre); if (r.status === 429 || r.status === 401) break; continue; }
    const data = ((await r.json()).data || []).filter(x => !x.removedAt);
    const avant = await sel('seances', 'tmdb_id=eq.' + f.tmdb_id + '&select=version&limit=200');
    await db('DELETE', 'seances?tmdb_id=eq.' + f.tmdb_id);
    const rows = data.map(x => ({ tmdb_id: f.tmdb_id, cinema: (x.cinema && x.cinema.name) || 'Cinéma', cinema_id: String(x.cinemaId || (x.cinema && x.cinema.id) || ''),
      debut: String(x.startsAt || '').slice(0, 16), version: x.version || null, format: x.format || null, lien: x.bookingLink || (x.cinema && x.cinema.ticketingLink) || null })).filter(x => x.debut);
    if (rows.length) await ins('seances', rows);
    n += rows.length;
    // première fois qu'une séance en VOST apparaît près de chez nous : on prévient ceux qui ont le film en envie
    const vost = rows.filter(x => x.version === 'VOST');
    if (vost.length && !avant.some(x => x.version === 'VOST')) {
      const salles = [...new Set(vost.map(x => x.cinema))].slice(0, 2).join(', ');
      liste.filter(l => l.tmdb_id === f.tmdb_id && (!l.vu || l.revoir)).forEach(l => aEnvoyer.push({ profil_id: l.profil_id, type: 'dispo',
        titre: f.titre + ' en VOST près de chez nous', corps: 'Séances cette semaine : ' + salles + '.', url: '?f=' + f.tmdb_id }));
    }
  }
  console.log(cibles.length + ' films au cinéma, ' + n + ' séances près de chez nous');
}

if (MODE === 'quotidien') await quotidien();
await envoyer();
