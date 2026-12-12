// Soirée films — règles de vote (sans dépendance, testable seule)
const Logic = (() => {
  // Qui vote : tout le monde, sauf le proposeur en formule « trois films »
  function votants(soiree, participantIds) {
    return soiree.formule === 'trois_films'
      ? participantIds.filter(id => id !== soiree.proposeur_id)
      : participantIds.slice();
  }

  // Films pour lesquels un votant peut voter (jamais le sien)
  function eligibles(candidats, votantId) {
    // on ne vote pas pour son propre film, sauf s'il a été proposé par plusieurs personnes (c.co non vide)
    return candidats.filter(c => c.profil_id !== votantId || (c.co && c.co.length > 0));
  }

  // Points à distribuer : 3, 2, 1 (moins s'il y a moins de films éligibles)
  // max = 3 (barème 3-2-1) ou 2 (barème 2-1, choisi dans les options de la soirée)
  function bareme(nbEligibles, max) {
    const m = max === 2 ? 2 : 3;
    return [3, 2, 1].slice(3 - m).slice(0, Math.min(m, nbEligibles));
  }

  // Votants qui ont effectivement quelque chose à départager
  function votantsAttendus(soiree, participantIds, candidats) {
    return votants(soiree, participantIds).filter(v => eligibles(candidats, v).length > 0);
  }

  // Propositions nécessaires avant de passer au vote
  function propositionsCompletes(soiree, participantIds, propositions) {
    if (soiree.formule === 'trois_films') {
      return propositions.filter(p => p.profil_id === soiree.proposeur_id).length >= 3;
    }
    return participantIds.every(id => propositions.some(p => p.profil_id === id));
  }

  // Dépouillement d'un tour : candidatIds = ids de propositions, votes = [{proposition_id, points}]
  function depouiller(candidatIds, votes) {
    const tot = {};
    candidatIds.forEach(id => { tot[id] = 0; });
    votes.forEach(v => { if (v.proposition_id in tot) tot[v.proposition_id] += v.points; });
    const classement = candidatIds
      .map(id => ({ id, points: tot[id] }))
      .sort((a, b) => b.points - a.points);
    const max = classement.length ? classement[0].points : 0;
    const premiers = classement.filter(c => c.points === max).map(c => c.id);
    return { classement, premiers, egalite: premiers.length > 1 };
  }

  // Suite à donner après un tour :
  //  - gagnant unique → fin
  //  - égalité au 1er tour → un seul revote entre ex-aequo
  //  - encore égalité ensuite → on départage sans revoter (voir departager)
  function suite(tour, candidatIds, res, hasard = Math.random, votes = []) {
    if (!res.egalite) return { type: 'gagnant', id: res.premiers[0], tirage: false };
    if (tour === 1 && res.premiers.length > 1) return { type: 'revote', candidats: res.premiers };
    const d = departager(res.premiers, votes, hasard);
    return { type: 'gagnant', id: d.id, tirage: d.critere === 'tirage', critere: d.critere };
  }

  // Départage des ex-aequo, dans l'ordre : le plus de votants (tous tours), le plus de premiers choix,
  // le plus de points au 1er tour, et seulement en dernier recours le tirage au sort
  function departager(ids, votes, hasard = Math.random) {
    const votants = {}, premiers = {}, pts1 = {};
    ids.forEach(id => { votants[id] = new Set(); premiers[id] = 0; pts1[id] = 0; });
    const maxBulletin = {};
    votes.forEach(v => { const k = v.tour + '|' + v.votant_id; maxBulletin[k] = Math.max(maxBulletin[k] || 0, v.points); });
    votes.forEach(v => {
      if (!(v.proposition_id in votants) || !v.points) return;
      votants[v.proposition_id].add(v.votant_id);
      if (v.points === maxBulletin[v.tour + '|' + v.votant_id]) premiers[v.proposition_id]++;
      if (v.tour === 1) pts1[v.proposition_id] += v.points;
    });
    const criteres = [['votants', id => votants[id].size], ['premiers', id => premiers[id]], ['points1', id => pts1[id]]];
    let reste = ids.slice();
    for (const [nom, f] of criteres) {
      const max = Math.max(...reste.map(f));
      const garde = reste.filter(id => f(id) === max);
      if (garde.length === 1) return { id: garde[0], critere: nom };
      reste = garde;
    }
    return { id: reste[Math.floor(hasard() * reste.length)], critere: 'tirage' };
  }

  // Classement final : gagnant en tête, puis les autres selon leurs points du 1er tour
  // Classement final : le gagnant d'abord, puis les films qui sont allés le plus loin (revotes),
  // départagés par leurs points au dernier tour qu'ils ont joué, puis au premier tour.
  // « points » = points au dernier tour joué par le film, « tour » = ce tour-là.
  function classementFinal(gagnantId, tours) {
    if (!tours.length) return [];
    const ids = Object.keys(tours[0].totaux || {});
    const info = id => { let k = 0; tours.forEach((t, i) => { if (t.totaux && id in t.totaux) k = i; });
      return { k, pts: tours[k].totaux[id] || 0, tour: tours[k].tour || k + 1, pts1: tours[0].totaux[id] || 0 }; };
    const I = Object.fromEntries(ids.map(id => [id, info(id)]));
    ids.sort((a, b) => (a === gagnantId ? -1 : b === gagnantId ? 1 : 0) || I[b].k - I[a].k || I[b].pts - I[a].pts || I[b].pts1 - I[a].pts1);
    let rang = 0, prev = null;
    return ids.map((id, i) => {
      const cle = I[id].k + '|' + I[id].pts;
      if (id === gagnantId) { rang = 1; prev = null; }
      else if (cle !== prev) { rang = i + 1; prev = cle; }
      return { id, points: I[id].pts, rang, tour: I[id].tour };
    });
  }

  return { votants, eligibles, bareme, votantsAttendus, propositionsCompletes, depouiller, suite, departager, classementFinal };
})();
if (typeof module !== 'undefined') module.exports = Logic;
