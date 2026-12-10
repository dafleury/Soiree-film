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
    return candidats.filter(c => c.profil_id !== votantId);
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
  //  - égalité → revote entre ex-aequo
  //  - égalité qui ne départage plus rien (même liste qu'au tour précédent, dès le 2e tour) → tirage au sort
  function suite(tour, candidatIds, res, hasard = Math.random) {
    if (!res.egalite) return { type: 'gagnant', id: res.premiers[0], tirage: false };
    const progres = res.premiers.length < candidatIds.length;
    if (tour === 1 || progres) return { type: 'revote', candidats: res.premiers };
    const id = res.premiers[Math.floor(hasard() * res.premiers.length)];
    return { type: 'gagnant', id, tirage: true };
  }

  // Classement final : gagnant en tête, puis les autres selon leurs points du 1er tour
  function classementFinal(gagnantId, tours) {
    const premierTour = tours[0] ? tours[0].totaux : {};
    const ids = Object.keys(premierTour);
    ids.sort((a, b) => {
      if (a === gagnantId) return -1;
      if (b === gagnantId) return 1;
      return (premierTour[b] || 0) - (premierTour[a] || 0);
    });
    let rang = 0, prev = null;
    return ids.map((id, i) => {
      const pts = premierTour[id] || 0;
      if (id === gagnantId) { rang = 1; prev = null; }
      else if (pts !== prev) { rang = i + 1; prev = pts; }
      return { id, points: pts, rang };
    });
  }

  return { votants, eligibles, bareme, votantsAttendus, propositionsCompletes, depouiller, suite, classementFinal };
})();
if (typeof module !== 'undefined') module.exports = Logic;
