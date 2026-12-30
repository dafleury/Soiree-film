// Soirée films — construit listes.json : classements de la critique et listes de cinéastes, chaque film relié à TMDB.
// Lancé par .github/workflows/listes.yml (à la main ou une fois par an). Les correspondances déjà trouvées sont gardées.
import fs from 'node:fs';

const TMDB_KEY = '3cec9c1b5efd8809678b1f5f99a4329a';
const SORTIE = 'listes.json', CACHE = 'scripts/listes-cache.json';

// [rang, titre, année] — rang null quand la liste n'est pas classée
const SS2022 = `1|Jeanne Dielman, 23 Quai du Commerce, 1080 Bruxelles|1975
2|Vertigo|1958
3|Citizen Kane|1941
4|Tokyo Story|1953
5|In the Mood for Love|2000
6|2001: A Space Odyssey|1968
7|Beau travail|1999
8|Mulholland Drive|2001
9|Man with a Movie Camera|1929
10|Singin' in the Rain|1952
11|Sunrise: A Song of Two Humans|1927
12|The Godfather|1972
13|The Rules of the Game|1939
14|Cléo from 5 to 7|1962
15|The Searchers|1956
16|Meshes of the Afternoon|1943
17|Close-Up|1990
18|Persona|1966
19|Apocalypse Now|1979
20|Seven Samurai|1954
21|Late Spring|1949
21|The Passion of Joan of Arc|1928
23|Playtime|1967
24|Do the Right Thing|1989
25|Au hasard Balthazar|1966
25|The Night of the Hunter|1955
27|Shoah|1985
28|Daisies|1966
29|Taxi Driver|1976
30|Portrait of a Lady on Fire|2019
31|Mirror|1975
31|8½|1963
31|Psycho|1960
34|L'Atalante|1934
35|Pather Panchali|1955
36|M|1931
36|City Lights|1931
38|Rear Window|1954
38|Breathless|1960
38|Some Like It Hot|1959
41|Rashomon|1950
41|Bicycle Thieves|1948
43|Stalker|1979
43|Killer of Sheep|1978
45|Barry Lyndon|1975
45|North by Northwest|1959
45|The Battle of Algiers|1966
48|Ordet|1955
48|Wanda|1970
50|The Piano|1993
50|The 400 Blows|1959
52|News from Home|1977
52|Ali: Fear Eats the Soul|1974
54|The Apartment|1960
54|Sherlock Jr.|1924
54|Contempt|1963
54|Battleship Potemkin|1925
54|Blade Runner|1982
59|Sans Soleil|1983
60|Daughters of the Dust|1991
60|La Dolce Vita|1960
60|Moonlight|2016
63|The Third Man|1949
63|GoodFellas|1990
63|Casablanca|1942
66|Touki Bouki|1973
67|Metropolis|1927
67|Andrei Rublev|1966
67|La Jetée|1962
67|The Gleaners and I|2000
67|The Red Shoes|1948
72|L'Avventura|1960
72|Journey to Italy|1954
72|My Neighbor Totoro|1988
75|Spirited Away|2001
75|Sansho the Bailiff|1954
75|Imitation of Life|1959
78|Histoire(s) du cinéma|1998
78|A Matter of Life and Death|1946
78|Modern Times|1936
78|Sunset Boulevard|1950
78|Céline and Julie Go Boating|1974
78|A Brighter Summer Day|1991
78|Sátántangó|1994
85|Blue Velvet|1986
85|The Spirit of the Beehive|1973
85|Pierrot le Fou|1965
88|The Shining|1980
88|Chungking Express|1994
90|Yi Yi|2000
90|Ugetsu|1953
90|The Leopard|1963
90|The Earrings of Madame de...|1953
90|Parasite|2019
95|Once Upon a Time in the West|1968
95|A Man Escaped|1956
95|The General|1926
95|Black Girl|1966
95|Tropical Malady|2004
95|Get Out|2017`;

const SCORSESE39 = `Nosferatu|1922
Metropolis|1927
Dr. Mabuse: The Gambler|1922
Napoleon|1927
Grand Illusion|1937
The Rules of the Game|1939
Children of Paradise|1945
Rome, Open City|1945
Paisan|1946
La Terra Trema|1948
Bicycle Thieves|1948
Umberto D.|1952
Beauty and the Beast|1946
Tokyo Story|1953
Ikiru|1952
Seven Samurai|1954
Ugetsu|1953
Sansho the Bailiff|1954
High and Low|1963
Big Deal on Madonna Street|1958
Rocco and His Brothers|1960
The 400 Blows|1959
Shoot the Piano Player|1960
Breathless|1960
Band of Outsiders|1964
Il Sorpasso|1962
L'Avventura|1960
Blow-Up|1966
Before the Revolution|1964
Le Boucher|1970
Weekend|1967
Death by Hanging|1968
The Merchant of Four Seasons|1971
Ali: Fear Eats the Soul|1974
The Marriage of Maria Braun|1979
Kings of the Road|1976
The American Friend|1977
The Enigma of Kaspar Hauser|1974
Aguirre, the Wrath of God|1972`;

const SCORSESE85 = `Ace in the Hole|1951
All That Heaven Allows|1955
America America|1963
An American in Paris|1951
Apocalypse Now|1979
Arsenic and Old Lace|1944
The Bad and the Beautiful|1952
The Band Wagon|1953
Born on the Fourth of July|1989
Cape Fear|1962
Cat People|1942
Caught|1949
Citizen Kane|1941
The Conversation|1974
Dial M for Murder|1954
Do the Right Thing|1989
Duel in the Sun|1946
The Four Horsemen of the Apocalypse|1962
Europe '51|1952
Faces|1968
The Fall of the Roman Empire|1964
The Flowers of St. Francis|1950
Force of Evil|1948
Forty Guns|1957
Germany Year Zero|1948
Gilda|1946
The Godfather|1972
Gun Crazy|1950
Health|1980
Heaven's Gate|1980
House of Wax|1953
How Green Was My Valley|1941
The Hustler|1961
I Walk Alone|1947
The Infernal Cakewalk|1903
It Happened One Night|1934
Jason and the Argonauts|1963
Journey to Italy|1954
Julius Caesar|1953
Kansas City|1996
Kiss Me Deadly|1955
Klute|1971
La Terra Trema|1948
The Lady from Shanghai|1947
The Leopard|1963
Macbeth|1948
The Magic Box|1951
MASH|1970
A Matter of Life and Death|1946
McCabe & Mrs. Miller|1971
The Messiah|1975
Midnight Cowboy|1969
Mishima: A Life in Four Chapters|1985
Mr. Deeds Goes to Town|1936
Mr. Smith Goes to Washington|1939
Nashville|1975
Night and the City|1950
One, Two, Three|1961
Othello|1951
Paisan|1946
Peeping Tom|1960
Pickup on South Street|1953
The Player|1992
The Power and the Glory|1933
Stagecoach|1939
Raw Deal|1948
The Red Shoes|1948
The Rise of Louis XIV|1966
The Roaring Twenties|1939
Rocco and His Brothers|1960
Rome, Open City|1945
Secrets of a Soul|1926
Senso|1954
Shadows|1959
Shock Corridor|1963
Some Came Running|1958
Stromboli|1950
Sullivan's Travels|1941
Sweet Smell of Success|1957
The Tales of Hoffmann|1951
The Third Man|1949
T-Men|1947
Touch of Evil|1958
The Trial|1962
Two Weeks in Another Town|1962`;

const TARANTINO = `Apocalypse Now|1979
The Bad News Bears|1976
Carrie|1976
Dazed and Confused|1993
The Good, the Bad and the Ugly|1966
The Great Escape|1963
His Girl Friday|1940
Jaws|1975
Pretty Maids All in a Row|1971
Rolling Thunder|1977
Sorcerer|1977
Taxi Driver|1976`;

const DEADLINE27 = `1|Crouching Tiger, Hidden Dragon|2000
2|Mulholland Drive|2001
3|Y tu mamá también|2001
4|The Lord of the Rings: The Fellowship of the Ring|2001
5|Lost in Translation|2003
6|Brokeback Mountain|2005
7|Casino Royale|2006
8|Borat|2006
9|There Will Be Blood|2007
10|No Country for Old Men|2007
11|The Passion of the Christ|2004
12|The Hurt Locker|2008
13|Iron Man|2008
14|Avatar|2009
15|The Social Network|2010
16|The Wolf of Wall Street|2013
17|The Revenant|2015
18|Moonlight|2016
19|Get Out|2017
20|Black Panther|2018
21|Parasite|2019
22|Joker|2019
23|Once Upon a Time in Hollywood|2019
24|Top Gun: Maverick|2022
25|Oppenheimer|2023
26|Barbie|2023
27|Sinners|2025`;
const TARANTINO21 = `1|Black Hawk Down|2001
|Toy Story 3|2010
|Lost in Translation|2003
|Dunkirk|2017
|There Will Be Blood|2007
|Zodiac|2007
|Unstoppable|2010
|Mad Max: Fury Road|2015
|Shaun of the Dead|2004
|Midnight in Paris|2011`;


// Séries : [rang, titre, année de la première diffusion]
const BBC21 = `1|The Wire|2002
2|Mad Men|2007
3|Breaking Bad|2008
4|Fleabag|2016
5|Game of Thrones|2011
6|I May Destroy You|2020
7|The Leftovers|2014
8|The Americans|2013
9|The Office|2001
10|Succession|2018
11|BoJack Horseman|2014
12|Six Feet Under|2001
13|Twin Peaks|1990
14|Atlanta|2016
15|Chernobyl|2019
16|The Crown|2016
17|30 Rock|2006
18|Deadwood|2004
19|Lost|2004
20|The Thick of It|2005
21|Curb Your Enthusiasm|2000
22|Black Mirror|2011
23|Better Call Saul|2015
24|Veep|2012
25|Sherlock|2010
26|Watchmen|2019
27|Line of Duty|2012
28|Friday Night Lights|2006
29|Parks and Recreation|2009
30|Girls|2012
31|True Detective|2014
32|Arrested Development|2003
33|The Good Wife|2009
34|The Bridge|2011
35|Fargo|2014
36|Downton Abbey|2010
37|Band of Brothers|2001
38|The Handmaid's Tale|2017
39|The Office|2005
40|Borgen|2010
41|Schitt's Creek|2015
42|Peep Show|2003
43|Money Heist|2017
44|Community|2009
45|The Good Fight|2017
46|Homeland|2011
47|Grey's Anatomy|2005
48|Inside No. 9|2014
49|The Bureau|2015
50|Halt and Catch Fire|2014
51|Small Axe|2020
52|This Is England '86|2010
53|Call My Agent!|2015
54|Happy Valley|2014
55|The Shield|2002
56|The Big Bang Theory|2007
57|The Young Pope|2016
58|Dark|2017
59|The Underground Railroad|2021
60|House of Cards|2013
61|Avatar: The Last Airbender|2005
62|The Good Place|2016
63|Pose|2018
64|Detectorists|2014
65|Orange Is the New Black|2013
66|Mare of Easttown|2021
67|RuPaul's Drag Race|2009
68|Stranger Things|2016
69|24|2001
70|Battlestar Galactica|2004
71|Enlightened|2011
72|Gilmore Girls|2000
73|Planet Earth|2006
74|Utopia|2013
75|Babylon Berlin|2017
76|Rick and Morty|2013
77|American Crime Story|2016
78|The Killing|2007
79|Mindhunter|2017
80|House|2004
81|O.J.: Made in America|2016
82|Big Little Lies|2017
83|Insecure|2016
84|Normal People|2020
85|Narcos|2015
86|How I Met Your Mother|2005
87|The Comeback|2005
88|The OA|2016
89|Dexter|2006
90|It's Always Sunny in Philadelphia|2005
91|Westworld|2016
92|Show Me a Hero|2015
93|Treme|2010
94|Louie|2010
95|Luther|2010
96|Catastrophe|2015
97|Hannibal|2013
98|Crazy Ex-Girlfriend|2015
99|Steven Universe|2013
100|The Queen's Gambit|2020`;

const RS100 = `1|The Sopranos|1999
2|The Simpsons|1989
3|Breaking Bad|2008
4|The Wire|2002
5|Fleabag|2016
6|Seinfeld|1989
7|Mad Men|2007
8|Cheers|1982
9|Atlanta|2016
10|The Mary Tyler Moore Show|1970
11|Succession|2018
12|The Twilight Zone|1959
13|Veep|2012
14|The Americans|2013
15|The Larry Sanders Show|1992
16|Twin Peaks|1990
17|The Leftovers|2014
18|Saturday Night Live|1975
19|I May Destroy You|2020
20|30 Rock|2006
21|All in the Family|1971
22|Star Trek|1966
23|Watchmen|2019
24|Freaks and Geeks|1999
25|M*A*S*H|1972
26|Sesame Street|1969
27|Deadwood|2004
28|Friday Night Lights|2006
29|Roots|1977
30|Parks and Recreation|2009
31|Game of Thrones|2011
32|Better Call Saul|2015
33|Monty Python's Flying Circus|1969
34|The Office|2005
35|Lost|2004
36|I Love Lucy|1951
37|Arrested Development|2003
38|Hill Street Blues|1981
39|Curb Your Enthusiasm|2000
40|The Good Place|2016
41|BoJack Horseman|2014
42|Battlestar Galactica|2004
43|Insecure|2016
44|Late Night with David Letterman|1982
45|Columbo|1971
46|The West Wing|1999
47|My So-Called Life|1994
48|The Shield|2002
49|Friends|1994
50|Jeopardy!|1984
51|The X-Files|1993
52|Barry|2018
53|The Office|2001
54|ER|1994
55|Halt and Catch Fire|2014
56|Community|2009
57|Russian Doll|2019
58|Six Feet Under|2001
59|Key & Peele|2012
60|Taxi|1978
61|The Underground Railroad|2021
62|The Dick Van Dyke Show|1961
63|South Park|1997
64|The Golden Girls|1985
65|Girls|2012
66|The Daily Show|1996
67|NYPD Blue|1993
68|Fawlty Towers|1975
69|Chappelle's Show|2003
70|SCTV|1976
71|Better Things|2016
72|Good Times|1974
73|Buffy the Vampire Slayer|1997
74|The Honeymooners|1955
75|Frasier|1993
76|Justified|2010
77|The Jeffersons|1975
78|Sex and the City|1998
79|Mr. Show with Bob and David|1995
80|Band of Brothers|2001
81|It's Always Sunny in Philadelphia|2005
82|Party Down|2009
83|I'm Alan Partridge|1997
84|Fargo|2014
85|Orange Is the New Black|2013
86|The Bob Newhart Show|1972
87|The Kids in the Hall|1988
88|The Crown|2016
89|The Carol Burnett Show|1967
90|The Wonder Years|1988
91|The Tonight Show Starring Johnny Carson|1962
92|The Muppet Show|1976
93|The Rockford Files|1974
94|NewsRadio|1995
95|Squid Game|2021
96|Rick and Morty|2013
97|The Odd Couple|1970
98|The Good Fight|2017
99|Oz|1997
100|What We Do in the Shadows|2019`;

const WGA101 = `1|The Sopranos|1999
2|Seinfeld|1989
3|The Twilight Zone|1959
4|All in the Family|1971
5|M*A*S*H|1972
6|The Mary Tyler Moore Show|1970
7|Mad Men|2007
8|Cheers|1982
9|The Wire|2002
10|The West Wing|1999
11|The Simpsons|1989
12|I Love Lucy|1951
13|Breaking Bad|2008
14|The Dick Van Dyke Show|1961
15|Hill Street Blues|1981
16|Arrested Development|2003
17|The Daily Show|1996
18|Six Feet Under|2001
19|Taxi|1978
20|The Larry Sanders Show|1992
21|30 Rock|2006
22|Friday Night Lights|2006
23|Frasier|1993
24|Friends|1994
25|Saturday Night Live|1975
26|The X-Files|1993
27|Lost|2004
28|ER|1994
29|The Cosby Show|1984
30|Curb Your Enthusiasm|2000
31|The Honeymooners|1955
32|Deadwood|2004
33|Star Trek|1966
34|Modern Family|2009
35|Twin Peaks|1990
36|NYPD Blue|1993
37|The Carol Burnett Show|1967
38|Battlestar Galactica|2004
39|Sex and the City|1998
40|Game of Thrones|2011
41|The Bob Newhart Show|1972
41|Your Show of Shows|1950
43|Downton Abbey|2010
43|thirtysomething|1987
43|Law & Order|1990
46|Homicide: Life on the Street|1993
46|St. Elsewhere|1982
48|Homeland|2011
49|Buffy the Vampire Slayer|1997
50|The Colbert Report|2005
50|The Office|2001
50|The Good Wife|2009
53|Northern Exposure|1990
54|The Wonder Years|1988
55|L.A. Law|1986
56|Sesame Street|1969
57|Columbo|1971
58|Fawlty Towers|1975
58|The Rockford Files|1974
60|Moonlighting|1985
60|Freaks and Geeks|1999
62|Roots|1977
63|South Park|1997
63|Everybody Loves Raymond|1996
65|Playhouse 90|1956
66|Dexter|2006
66|The Office|2005
68|My So-Called Life|1994
69|The Golden Girls|1985
70|The Andy Griffith Show|1960
71|24|2001
71|The Shield|2002
71|Roseanne|1988
74|Murphy Brown|1988
74|House|2004
76|I, Claudius|1976
76|Barney Miller|1975
78|The Odd Couple|1970
79|Star Trek: The Next Generation|1987
79|Alfred Hitchcock Presents|1955
79|Upstairs, Downstairs|1971
79|Monty Python's Flying Circus|1969
83|Get Smart|1965
84|The Defenders|1961
84|Gunsmoke|1955
86|Justified|2010
86|The Phil Silvers Show|1955
88|Band of Brothers|2001
89|Rowan & Martin's Laugh-In|1968
90|The Prisoner|1967
91|The Muppet Show|1976
91|Absolutely Fabulous|1992
93|Boardwalk Empire|2010
94|Will & Grace|1998
95|Family Ties|1982
96|Lonesome Dove|1989
96|Soap|1977
98|The Fugitive|1963
98|Late Night with David Letterman|1982
98|Louie|2010
101|Oz|1997`;

const lignes = (txt, classe) => txt.split('\n').map(l => l.split('|')).map(p => classe ? [p[0] ? +p[0] : null, p[1], +p[2]] : [null, p[0], +p[1]]);

// TSPDT : tableaux HTML publiés sur theyshootpictures.com (Pos | rang précédent | Titre | Réalisateur | Année | …)
async function tspdt(urls) {
  for (const u of urls) {
    try {
      const r = await fetch(u, { headers: { 'User-Agent': 'Mozilla/5.0 (soiree-films)' } });
      if (!r.ok) { console.log(u, r.status); continue; }
      const html = await r.text();
      const out = [];
      for (const tr of html.split(/<tr[\s>]/i).slice(1)) {
        const td = [...tr.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/gi)].map(m => m[1].replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&#0?39;|&rsquo;/g, "'").replace(/&nbsp;/g, ' ').trim());
        if (td.length < 5 || !/^\d+$/.test(td[0])) continue;
        const an = td.find((x, i) => i >= 3 && /^(18|19|20)\d\d$/.test(x));
        if (!an) continue;
        out.push([+td[0], td[2], +an]);
      }
      console.log(u, '→', out.length, 'films');
      if (out.length > 50) return out;
    } catch (e) { console.log(u, e.message); }
  }
  return [];
}

// « Day in the Country, A » → « A Day in the Country »
const remettre = t => { const m = t.match(/^(.*), (The|A|An|La|Le|Les|L'|Il|Der|Die|Das|El)$/); return m ? m[2] + (m[2].endsWith("'") ? '' : ' ') + m[1] : t; };
async function tmdb(path, params) {
  const u = new URL('https://api.themoviedb.org/3' + path);
  u.searchParams.set('api_key', TMDB_KEY);
  Object.entries(params).forEach(([k, v]) => u.searchParams.set(k, v));
  for (let i = 0; i < 3; i++) {
    const r = await fetch(u);
    if (r.status === 429) { await new Promise(s => setTimeout(s, 1500)); continue; }
    if (!r.ok) throw new Error('TMDB ' + r.status);
    return r.json();
  }
  throw new Error('TMDB 429');
}
const anDe = m => +(m.release_date || m.first_air_date || '0').slice(0, 4);
async function trouver(titre, an, tv) {
  const q = remettre(titre).replace(/\s*\[\d{4}\]\s*$/, '');
  const essais = [{ query: q, year: an }, { query: q, year: an - 1 }, { query: q, year: an + 1 }, { query: q }];
  for (const p of essais) {
    const q2 = tv ? { query: p.query, ...(p.year ? { first_air_date_year: p.year } : {}) } : p;
    const r = await tmdb(tv ? '/search/tv' : '/search/movie', { ...q2, include_adult: 'false' });
    const ok = (r.results || []).filter(m => !an || Math.abs(anDe(m) - an) <= 1).sort((a, b) => (b.vote_count || 0) - (a.vote_count || 0));
    if (ok.length) return ok[0].id;
  }
  return null;
}

const avant = fs.existsSync(SORTIE) ? JSON.parse(fs.readFileSync(SORTIE, 'utf8')) : {};
const cache = fs.existsSync(CACHE) ? JSON.parse(fs.readFileSync(CACHE, 'utf8')) : {};
const cle = (t, a, tv) => (tv ? 'tv:' : '') + t.toLowerCase() + '|' + a;

// TSPDT : export CSV du tableau (Pos, 2025, Title, Director, Year, Country, Mins) déposé dans scripts/, sinon le site
function csvTspdt(fichier) {
  if (!fs.existsSync(fichier)) return [];
  const out = [];
  for (const l of fs.readFileSync(fichier, 'utf8').split(/\r?\n/).slice(1)) {
    const c = [...l.matchAll(/"((?:[^"]|"")*)"/g)].map(m => m[1].replace(/""/g, '"'));
    if (c.length < 5 || !/^\d+$/.test(c[0])) continue;
    out.push([+c[0], c[2].replace(/\s*\[TV\]\s*$/, ''), +String(c[4]).slice(0, 4)]);
  }
  console.log(fichier, '→', out.length, 'films');
  return out;
}
const csv1000 = csvTspdt('scripts/tspdt1000.csv'), csv21 = csvTspdt('scripts/tspdt21.csv'), csvPoll = csvTspdt('scripts/tspdtpoll.csv');
const t1000 = csv1000.length ? csv1000 : await tspdt(['https://www.theyshootpictures.com/gf1000_all1000films_table.php']);
const t21 = csv21.length ? csv21 : await tspdt(['https://www.theyshootpictures.com/21stcentury_allfilms_table.php']);
const garder = id => (avant.listes || []).find(l => l.id === id);

const SOURCES = [
  { id: 'ss', desc: "La revue du British Film Institute demande tous les dix ans, depuis 1952, leur top 10 aux critiques du monde entier. En 2022, 1 639 critiques ont voté et Jeanne Dielman de Chantal Akerman est passé premier, devant Vertigo et Citizen Kane. Prochaine édition en 2032.", nom: 'Sight and Sound : les 100 plus grands films (2022)', court: 'Sight and Sound', type: 'classement', classe: true, films: lignes(SS2022, true) },
  { id: 'tspdt', desc: "They Shoot Pictures, Don't They? est un site tenu par Bill Georgaris. Chaque année, il additionne des milliers de classements de critiques et de cinéastes (plus de 16 000 listes) pour en tirer les 1 000 films les plus cités. Citizen Kane reste en tête.", nom: 'TSPDT : les 1 000 plus grands films', court: 'TSPDT', type: 'classement', classe: true, films: t1000 },
  { id: 'tspdt21', desc: "Même méthode que les 1 000 plus grands films de TSPDT, limitée aux films sortis depuis 2000, en ajoutant les bilans de fin d'année des critiques (plus de 7 000 listes). In the Mood for Love est premier.", nom: 'TSPDT : les films les plus acclamés du XXIe siècle', court: 'TSPDT XXIe', type: 'classement', classe: true, films: t21 },
  { id: 'tspdtpoll', desc: "Sondage organisé en 2026 par TSPDT auprès de ses lecteurs : 1 289 passionnés ont envoyé leur liste. C'est le goût des cinéphiles plutôt que celui des critiques. 2001 : l'Odyssée de l'espace arrive en tête.", nom: 'TSPDT : sondage 2026 des cinéphiles (250 films)', court: 'Sondage TSPDT', type: 'classement', classe: true, films: csvPoll },
  { id: 'scorsese39', desc: "Après l'avoir rencontré, Martin Scorsese a fait envoyer à un jeune cinéaste, Colin Levy, une liste de 39 films étrangers à voir absolument, du cinéma muet allemand à Herzog en passant par le néoréalisme italien et la Nouvelle Vague.", nom: 'Scorsese : 39 films étrangers essentiels', court: 'Scorsese', type: 'cineaste', films: lignes(SCORSESE39) },
  { id: 'scorsese85', desc: "Une liste plus large de films que Martin Scorsese conseille à tout apprenti cinéaste, surtout du cinéma américain classique : films noirs, westerns, comédies musicales.", nom: 'Scorsese : 85 films pour les jeunes cinéastes', court: 'Scorsese', type: 'cineaste', films: lignes(SCORSESE85) },
  { id: 'tarantino', desc: "Les 12 films que Quentin Tarantino a choisis pour le sondage des cinéastes de Sight and Sound en 2012 : du western spaghetti au film de série B des années 70.", nom: 'Tarantino : ses 12 films de chevet (Sight and Sound)', court: 'Tarantino', type: 'cineaste', films: lignes(TARANTINO) },
  { id: 'tarantino21', desc: "Le top 10 des films du XXIe siècle selon Quentin Tarantino, avec La Chute du faucon noir en numéro 1.", nom: 'Tarantino : son top 10 du XXIe siècle', court: 'Tarantino', type: 'cineaste', films: lignes(TARANTINO21, true) },
  { id: 'deadline27', desc: "Les 27 films les plus influents du siècle selon Deadline, le site américain de l'industrie du cinéma, repris par Konbini : ceux qui ont changé la façon de faire ou de vendre des films, de Tigre et Dragon (2000) à Sinners (2025).", nom: 'Deadline : les 27 films les plus influents du siècle', court: 'Deadline', type: 'classement', classe: true, films: lignes(DEADLINE27, true) },
  { id: 'bbc21', tv: true, classe: true, type: 'classement', nom: 'BBC Culture : les 100 meilleures séries du XXIe siècle', court: 'BBC', films: lignes(BBC21, true), desc: "Sondage réalisé en 2021 par BBC Culture auprès de 206 spécialistes de la télévision (critiques, journalistes, universitaires, professionnels) de 43 pays. Seules les séries lancées depuis 2000 comptaient. The Wire arrive en tête, devant Mad Men et Breaking Bad." },
  { id: 'rs100', tv: true, classe: true, type: 'classement', nom: 'Rolling Stone : les 100 meilleures séries de tous les temps', court: 'Rolling Stone', films: lignes(RS100, true), desc: "Le magazine américain a fait voter en 2022 des acteurs, créateurs, scénaristes et critiques, toutes époques confondues, des débuts de la télévision au streaming. Les Soprano sont premiers, devant Les Simpson et Breaking Bad." },
  { id: 'wga101', tv: true, classe: true, type: 'classement', nom: 'Les 101 séries les mieux écrites (Writers Guild of America)', court: 'WGA', films: lignes(WGA101, true), desc: "Le syndicat des scénaristes américains a fait voter ses membres en 2013 sur la qualité d'écriture, séries anglophones de toutes époques. Les Soprano sont premiers, devant Seinfeld et La Quatrième Dimension." }
];

const listes = [], echecs = [];
for (const s of SOURCES) {
  if (!s.films.length) { const g = garder(s.id); if (g) { listes.push(g); console.log(s.id, ': source indisponible, liste précédente gardée'); } continue; }
  const films = [];
  for (const [r, t, a] of s.films) {
    const k = cle(t, a, s.tv);
    let id = cache[k];
    if (id === undefined) { try { id = await trouver(t, a, s.tv); } catch (e) { console.log(t, e.message); id = undefined; } if (id !== undefined) cache[k] = id; }
    if (id) films.push([id, r || 0, a]); else echecs.push(s.id + ' : ' + t + ' (' + a + ')');
  }
  listes.push({ id: s.id, nom: s.nom, court: s.court, desc: s.desc, type: s.type, classe: !!s.classe, ...(s.tv ? { tv: true } : {}), films });
  console.log(s.id, films.length + '/' + s.films.length);
}
fs.writeFileSync(SORTIE, JSON.stringify({ maj: new Date().toISOString().slice(0, 10), listes, echecs }));
fs.writeFileSync(CACHE, JSON.stringify(cache, null, 0));
console.log('Non trouvés :', echecs.length); echecs.forEach(e => console.log(' -', e));
