// La pagina della segreteria: un documento solo, con CSS e JS dentro, perché Apps Script carica solo `Code.js` e
// HtmlService serve l'HTML che gli si passa (docs/design/sistema.md, «Nella web app di Google»). Arriva subito con lo
// scheletro, poi chiede i dati al motore con `google.script.run` (le chiamate e le risposte sono in office-api.ts).
// Il JS è per il browser (Safari iOS e Chrome Android recenti), senza framework. Sta in `String.raw`, così le barre
// rovesciate restano com'è scritto: per questo dentro non ci sono né backtick né dollaro con graffa.

const ICON =
  'class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"'

// Lo stile di casa della vetrina (sito/public/static/style.css, TSa e TSb), portato qui con TSc: gli stessi colori,
// coi nomi e i valori del suo `:root` (office-page.test.ts li confronta), le stesse forme e le stesse classi (`main`,
// `.stato`, `.vh`), così la definizione di fatto delle E2E vale anche qui. I caratteri no: restano quelli del
// telefono, perché la pagina gira dentro Google. Larghezza massima 720 px, quella della segreteria.
const CSS = String.raw`
:root {
  color-scheme: light;

  /* I colori di casa, di giorno: gli stessi del foglio della vetrina (sito/public/static/style.css), in esadecimale
     come lì, perché i telefoni di qualche anno fa non capiscono le notazioni nuove dei colori. */
  --carta: #fbf3df;
  --carta-chiara: #fffaee;
  --carta-scura: #f1e6c8;
  --terra: #4a3428;
  --terra-chiara: #725c4e;
  --pisello: #bfd8a5;
  --carota: #f6c19a;
  --ravanello: #f2b8b5;
  --mais: #f5de8c;
  --cielo: #bcd9e6;
  --peperone: #b0412e;

  /* I ruoli, coi nomi e i valori della vetrina: anche quelli che la pagina non usa (--secondary, --success),
     perché le prove dei tetti (sito/e2e/tetti.ts) leggono tutti i fondi colorati di casa. */
  --radius: 6px;
  --background: var(--carta);
  --foreground: var(--terra);
  --card: var(--carta-chiara);
  --card-foreground: var(--terra);
  --primary: var(--pisello);
  --primary-foreground: var(--terra);
  --secondary: var(--carota);
  --secondary-foreground: var(--terra);
  --muted: var(--carta-scura);
  --muted-foreground: var(--terra-chiara);
  --accent: var(--carta-scura);
  --accent-foreground: var(--terra);
  --destructive: var(--peperone);
  --border: var(--terra);
  --input: var(--terra);
  --ring: var(--terra);
  --success: var(--pisello);
  --warning: var(--mais);
  --info: var(--cielo);
  --error: var(--ravanello);
  /* Il filo da 1 px fra le righe: il contorno al 40% sulla carta chiara, già mescolato. */
  --filo: #b7ab9f;

  /* Le ombre nette. */
  --ombra: var(--terra);
  --shadow-netta: 3px 3px 0 0 var(--ombra);
  --shadow-su: 4px 4px 0 0 var(--ombra);

  /* Il movimento: il tasto che scende sulla sua ombra e, da TSd, il gruppo che si apre. */
  --durata-premuto: 100ms;
  --durata-passaggio: 150ms;
  --curva-arrivo: cubic-bezier(0.2, 0.7, 0.3, 1);
  --distanza-su: 1px;
  --distanza-premuto: 3px;
  --distanza-apre: 4px;

  /* Il carattere del telefono: quelli della vetrina vivono nel sito, e la pagina gira dentro Google. */
  --font-sans: -apple-system, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif;
}
* { box-sizing: border-box; }
[hidden] { display: none !important; }
html { font-size: 17px; }
body {
  margin: 0;
  background: var(--background);
  color: var(--foreground);
  font-family: var(--font-sans);
  line-height: 1.45;
  overflow-wrap: break-word;
}
.testata, main, .piede { width: 100%; max-width: 720px; margin: 0 auto; padding: 0 16px; }
.testata { padding-top: 12px; }
main { padding-bottom: 16px; }
.marchio { display: flex; align-items: center; gap: 8px; margin: 0; color: var(--foreground); font-weight: 700; font-size: 20px; }
.marchio .ic { width: 22px; height: 22px; flex: none; }
h1 { font-size: 27px; line-height: 1.2; margin: 24px 0 8px; }
/* Dopo le sezioni il titolo sta più vicino: i numeri di Soci arrivano prima. */
.sezioni + h1 { margin-top: 16px; }
h2 { font-size: 19px; line-height: 1.3; margin: 24px 0 8px; }
/* Il titolo di una parte della pagina: un filo d'inchiostro da 2 px sopra, e sotto le righe senza scatola. */
main > h2 { margin-top: 32px; padding-top: 12px; border-top: 2px solid var(--border); }
main > h1 + h2 { margin-top: 16px; }
h3 { font-size: 18px; line-height: 1.3; margin: 0 0 4px; }
p { margin: 0 0 8px; }
.sub { color: var(--muted-foreground); margin: 0 0 16px; }
/* Il testo piccolo che fa decidere (date, quantità, chi ha fatto cosa) è a inchiostro. */
.small { font-size: 14px; color: var(--foreground); }
/* I link sono a inchiostro e si riconoscono dalla sottolineatura. */
a { color: var(--foreground); text-decoration-thickness: 2px; text-underline-offset: 3px; }
/* Il focus di casa: un secondo contorno a inchiostro, staccato di 2 px; da 3 px, come vuole la Bussola. */
:focus-visible { outline: 3px solid var(--ring); outline-offset: 2px; }
[tabindex="-1"]:focus { outline: none; }
button { font: inherit; color: inherit; cursor: pointer; }

/* La fascia della stanza: dice dove sei e chi può vederlo. Il fondo «informazione», come nella Riservata. */
.stanza {
  display: flex; gap: 8px; align-items: center; margin: 12px 0 0; padding: 8px 16px;
  font-size: 14px; font-weight: 600; background: var(--info); color: var(--foreground);
  border-top: 2px solid var(--border); border-bottom: 2px solid var(--border);
}
.stanza .ic { width: 18px; height: 18px; flex: none; }

/* La scheda di una cosa sola (un pagamento, l'ultimo invio, il testo come lo riceve il socio): il contorno a inchiostro. */
.card { background: var(--card); color: var(--card-foreground); border: 2px solid var(--border); border-radius: var(--radius); padding: 12px 16px; margin: 0 0 12px; }
/* Gli elenchi non hanno scatola: le righe stanno sotto il loro titolo, col filo da 1 px fra l'una e l'altra. Le schede
   che raccolgono righe sono div.card; quelle di una cosa sola sono article e section. */
div.card { background: none; border: 0; border-radius: 0; padding: 0; }

/* Il tasto principale: pieno, più grande degli altri, col contorno e l'ombra netta. Premuto scende sulla sua ombra. */
.btn {
  display: block; width: 100%; min-height: 52px; border: 2px solid var(--border); border-radius: var(--radius);
  background: var(--primary); color: var(--primary-foreground); box-shadow: var(--shadow-netta);
  font-weight: 600; font-size: 18px; line-height: 1.3; text-align: center; text-decoration: none; padding: 12px 24px;
  margin: 12px 0 7px; overflow-wrap: anywhere;
  transition: transform var(--durata-passaggio) var(--curva-arrivo), box-shadow var(--durata-passaggio) var(--curva-arrivo);
}
/* Il secondo tasto: fondo di carta, più basso del principale. */
.btn.sec { min-height: 44px; background: var(--background); color: var(--foreground); font-size: 17px; padding: 8px 16px; }
/* Il tasto piccolo, accanto a una riga: 44 px, fondo di carta. Il pieno resta a un tasto solo per schermata. */
.btn.mini {
  display: inline-flex; align-items: center; width: auto; min-height: 44px; min-width: 44px; padding: 8px 16px;
  background: var(--background); color: var(--foreground); font-size: 16px; margin: 8px 0 3px;
}
/* Il tasto spento: tratteggiato, senza ombra, fermo. */
.btn:disabled { background: var(--muted); color: var(--muted-foreground); border-style: dashed; box-shadow: none; transform: none; cursor: default; }

/* Gli stati: parola e forma, a inchiostro. Il rosso è solo di ciò che chiede di agire, e ha sempre il triangolo; il
   triangolo a inchiostro dice «da guardare». */
.stato { display: inline-flex; align-items: flex-start; gap: 8px; font-weight: 600; font-size: 15px; }
p.stato { display: flex; margin: 8px 0 0; }
/* Nel flex il testo non scende sotto la parola più lunga: a 320 px con lo zoom «Convocazione» deve poter andare a capo. */
.stato { overflow-wrap: anywhere; }
/* La forma sta accanto alla prima riga, non a metà di una frase su più righe: il margine la centra sulla riga di 15 px. */
.dot { width: 13px; height: 13px; border-radius: 50%; border: 2px solid currentColor; flex: none; margin-top: .3em; }
.dot.pieno { background: currentColor; }
.dot.mezzo { background: linear-gradient(90deg, currentColor 50%, transparent 50%); }
.tri { width: 0; height: 0; border-left: 7px solid transparent; border-right: 7px solid transparent; border-bottom: 12px solid currentColor; flex: none; margin-top: .3em; }
/* Il trattino: niente da fare, il socio è uscito o il pagamento non conta più. */
.linea { width: 14px; height: 4px; border-radius: 2px; background: currentColor; flex: none; margin-top: .6em; }
.ok { color: var(--foreground); }
.warn { color: var(--foreground); }
.bad { color: var(--destructive); font-weight: 700; }
.muto { color: var(--muted-foreground); }

dl.dati { display: grid; grid-template-columns: auto 1fr; gap: 2px 8px; margin: 8px 0; font-size: 15px; }
dl.dati dt { color: var(--muted-foreground); }
dl.dati dd { margin: 0; font-weight: 600; min-width: 0; }
.riga { padding: 8px 0; border-bottom: 1px solid var(--filo); font-size: 15px; }
.riga:first-child { padding-top: 0; }
.riga:last-child { border-bottom: 0; padding-bottom: 0; }
.riga p { margin: 0 0 4px; }
p.riga { margin: 0; }
.etichetta { font-weight: 700; }

/* Quattro numeri: due per riga sul telefono, quattro in fila quando c'è posto. */
.numeri { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 8rem), 1fr)); gap: 8px; }
.numeri .card {
  background: var(--card); border: 2px solid var(--border); border-radius: var(--radius);
  text-align: center; margin: 0; padding: 12px 4px; font-size: 14px; line-height: 1.4;
}
.numeri b { display: block; font-size: 30px; line-height: 1.1; font-variant-numeric: tabular-nums; }
/* Il numero in rosso («Non in regola») ha il suo triangolo davanti, come ogni rosso. */
.numeri b.bad::before {
  content: ""; display: inline-block; vertical-align: .1em; margin-right: 8px; width: 0; height: 0;
  border-left: 9px solid transparent; border-right: 9px solid transparent; border-bottom: 16px solid currentColor;
}
.totale { margin: 8px 0 4px; font-size: 15px; }

/* Le quattro schermate interne: la voce scelta ha il fondo della scheda, la barra d'inchiostro e il grassetto. */
/* Con «N da guardare» e lo zoom al 200% le voci non stanno in fila: vanno a capo, ognuna intera. */
.sezioni { display: flex; flex-wrap: wrap; gap: 0 8px; margin: 12px 0 0; border-bottom: 1px solid var(--filo); }
.sezioni button {
  flex: 1 1 8rem; min-height: 48px; background: none; border: 0; border-bottom: 4px solid transparent; color: var(--muted-foreground);
  font-size: 17px; font-weight: 600;
}
.sezioni button[aria-current="page"] { background: var(--card); color: var(--foreground); font-weight: 700; border-bottom-color: var(--foreground); }
.sezioni button:focus-visible { outline-offset: -3px; }
.sezioni .stato { display: flex; justify-content: center; }

.indietro {
  display: inline-flex; align-items: center; min-height: 44px; min-width: 44px; margin: 12px 0 0; padding: 0 8px 0 0;
  background: none; border: 0; color: var(--foreground); font-weight: 700;
}
.collegamento {
  display: inline-flex; align-items: center; min-height: 44px; min-width: 44px; padding: 0 8px; background: none;
  border: 0; color: var(--foreground); font-weight: 700; text-decoration: underline; text-decoration-thickness: 2px;
  text-underline-offset: 3px;
}
/* Un tasto-testo da solo su una riga: il testo parte dove parte il resto, e l'area da toccare sporge di 8 px a sinistra. */
.collegamento.a-filo { margin-left: -8px; }

/* I campi: etichetta sopra, contorno a inchiostro, almeno 16 px perché iOS non ingrandisca. */
.campo { margin: 16px 0; }
.campo label, .campo .etichetta, .scelte legend { display: block; margin: 0 0 4px; font-weight: 700; font-size: 15px; }
.hint { margin: 0 0 8px; font-size: 14px; color: var(--muted-foreground); }
input[type="text"], input[type="search"], input[type="date"], textarea, select {
  display: block; width: 100%; min-width: 0; min-height: 48px; padding: 8px 12px; border: 2px solid var(--input);
  border-radius: var(--radius); background: var(--card); color: var(--foreground); font: inherit; font-size: 17px;
}
textarea { min-height: 88px; resize: vertical; }
/* A 320 px con lo zoom al 200% la data di WebKit ci sta solo con 8 px ai lati. */
input[type="date"] { padding-left: 8px; padding-right: 8px; }
input[aria-invalid="true"], textarea[aria-invalid="true"] { border-color: var(--destructive); }
.euro { display: flex; align-items: center; gap: 8px; }
.euro input { flex: 1; max-width: 10rem; }
.euro span { font-weight: 700; }
.errore { margin: 8px 0 0; color: var(--destructive); font-weight: 700; font-size: 15px; }
.errore:empty { margin: 0; }
/* Il rosso ha sempre il triangolo: davanti al messaggio d'errore, solo quando c'è. */
.errore:not(:empty)::before {
  content: ""; display: inline-block; vertical-align: -1px; margin-right: 8px; width: 0; height: 0;
  border-left: 7px solid transparent; border-right: 7px solid transparent; border-bottom: 12px solid currentColor;
}
.scelte { margin: 16px 0; padding: 0; border: 0; min-width: 0; }
.scelte legend { padding: 0; }
.scelta {
  display: inline-flex; align-items: center; gap: 12px; min-height: 48px; margin: 0 8px 8px 0; padding: 8px 16px 8px 12px;
  border: 2px solid var(--border); border-radius: var(--radius); background: var(--card); font-weight: 600;
}
/* La scelta fatta: oltre al pallino, la barra d'inchiostro sotto, come la voce scelta delle sezioni. */
.scelta:has(input:checked) { box-shadow: inset 0 -4px 0 0 var(--foreground); }
/* Il cerchio non si restringe col testo: sempre 22 px, come tutti gli altri; scelto è a inchiostro. */
.scelta input { width: 22px; height: 22px; margin: 0; accent-color: var(--foreground); flex: none; }
.scelto { margin: 0; font-weight: 700; }

/* Ricerca e filtri dei soci: tasti col contorno e l'ombra; quello scelto ha la barra d'inchiostro e la spunta. */
.filtri { display: flex; flex-wrap: wrap; gap: 12px 8px; margin: 12px 0 16px; }
.filtri button {
  display: inline-flex; align-items: center; min-height: 44px; padding: 8px 12px; border: 2px solid var(--border);
  border-radius: var(--radius); background: var(--background); box-shadow: var(--shadow-netta); color: var(--foreground);
  font-size: 15px; font-weight: 600;
}
.filtri button[aria-pressed="true"] { background: var(--card); box-shadow: inset 0 -4px 0 0 var(--foreground); font-weight: 700; }
/* La spunta disegnata col CSS, senza testo: aria-pressed lo dice già al lettore di schermo. */
.filtri button[aria-pressed="true"]::before {
  content: ""; flex: none; width: 6px; height: 11px; margin: 0 8px 0 2px;
  border-right: 3px solid var(--foreground); border-bottom: 3px solid var(--foreground); transform: translateY(-2px) rotate(45deg);
}
.elenco, .proposte { list-style: none; margin: 0; padding: 0; }
.elenco li { margin: 0; }
/* L'elenco dei soci senza scatole: ogni riga si tocca tutta. Fra due righe in vista 16 px, col filo da 1 px a metà,
   disegnato fuori dall'area della seconda, come nella vetrina: le aree da toccare restano staccate. La ricerca nasconde
   le righe intere, e sopra la prima in vista il filo non c'è. */
.elenco li:not([hidden]) ~ li:not([hidden]) > .socio { position: relative; margin-top: 16px; }
.elenco li:not([hidden]) ~ li:not([hidden]) > .socio::before {
  content: ""; position: absolute; top: -9px; left: 0; right: 0; border-top: 1px solid var(--filo);
}
/* I cinque tasti di «Messaggi»: 12 px fra l'uno e l'altro, perché l'ombra non tocchi il tasto sotto. */
.elenco li + li > .voce { margin-top: 12px; }
.socio { display: block; width: 100%; padding: 4px 0; border: 0; background: none; text-align: left; }
/* Due righe: nome, numero e stato (a destra) sopra, l'ultima quota sotto. */
.socio-testa { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: baseline; gap: 4px 12px; margin: 0 0 4px; }
.socio-nome { font-size: 18px; font-weight: 700; line-height: 1.3; min-width: 0; }
.socio-dati { display: block; font-size: 15px; color: var(--foreground); }
.proposte li { margin: 12px 0 0; }
.proposta {
  display: block; width: 100%; min-height: 44px; padding: 8px 12px; border: 2px solid var(--border); border-radius: var(--radius);
  background: var(--background); box-shadow: var(--shadow-netta); text-align: left;
}

.azioni { display: flex; flex-wrap: wrap; gap: 12px 8px; margin: 8px 0 0; }
.azioni .btn.mini { margin: 0; }
/* «Ritira i link» toglie qualcosa: sta staccato dai due tasti che mandano. */
.azioni .btn.stacco { margin-top: 24px; }
.nota { white-space: pre-line; font-size: 15px; }
.chi, .sei { display: flex; flex-wrap: wrap; align-items: center; gap: 0 8px; margin: 12px 0 0; }
.sei { margin: 4px 0 0; }
.cambia { display: inline-flex; align-items: center; white-space: nowrap; }
.cambia .collegamento { padding-left: 8px; }
.sotto { display: block; margin: 4px 0 0; }
/* L'avviso: fondo di stato col contorno e il testo a inchiostro, e la parola in grassetto davanti. */
.avviso { margin: 8px 0 0; padding: 8px 12px; border: 2px solid var(--border); border-radius: var(--radius); background: var(--warning); color: var(--foreground); }

/* «Altre N nei prossimi 30 giorni»: un tasto come gli altri, da 44 px. */
details.altre { margin: 8px 0 0; }
details.altre summary {
  display: flex; align-items: center; min-height: 44px; padding: 0 8px; margin: 0 -8px; cursor: pointer;
  color: var(--foreground); font-weight: 700; list-style: none;
}
details.altre summary::-webkit-details-marker { display: none; }
details.altre summary::before { content: "›" / ""; display: inline-block; margin-right: 8px; transition: transform var(--durata-passaggio) var(--curva-arrivo); }
details.altre[open] summary::before { transform: rotate(90deg); }
details.altre[open] summary { margin-bottom: 8px; }

/* Il gruppo che si apre (TSd), come nella Riservata (pezzo 17 di casa): le parti di «Oggi» e di «Pagamenti», senza
   scatola, con un filo da 2 px sopra la testata e sotto l'ultimo. La testata ha la freccia, il nome, il numero e,
   sotto, col triangolo, ciò che dentro chiede di agire o è da guardare. Dentro la testata solo un titolo e degli span:
   è ciò che summary può contenere. «Come sta la Bussola» ha i suoi gruppi dentro, col titolo un po' più piccolo e il
   filo sottile. */
details.sezione { padding: 4px 0; border-top: 2px solid var(--border); }
details.sezione:last-of-type { border-bottom: 2px solid var(--border); }
main > details.sezione:first-of-type { margin-top: 24px; }
details.sezione[open] { padding-bottom: 16px; }
/* Fra due testate vicine e fra la testata e il primo tasto del gruppo aperto restano almeno 8 px, anche mentre il
   contenuto scende di 4: le aree da toccare non si sfiorano. */
details.sezione[open] > summary { margin-bottom: 12px; }
details.sezione > summary {
  position: relative; display: block; min-height: 44px; padding: 12px 0 12px 32px; cursor: pointer; list-style: none;
}
details.sezione > summary::-webkit-details-marker { display: none; }
/* La freccia è un angolo (due bordi) ruotato: a destra chiuso, in giù aperto. Gira in 150 ms e si ferma. */
details.sezione > summary::before {
  content: ""; position: absolute; left: 8px; top: 20px; width: 9px; height: 9px;
  border-right: 2px solid currentColor; border-bottom: 2px solid currentColor; transform: rotate(-45deg);
  transition: transform var(--durata-passaggio) var(--curva-arrivo);
}
details.sezione[open] > summary::before { transform: rotate(45deg); }
/* Il titolo senza i margini di un h2: la testata ha già i suoi riempimenti. «· 6» va a capo insieme. */
details.sezione > summary .testa { margin: 0; }
details.sezione > summary .conto { font-size: 16px; font-weight: 400; white-space: nowrap; }
details.sezione > summary .stato { display: flex; margin: 4px 0 0; }
@media (hover: hover) {
  details.sezione > summary:hover { background: var(--card); }
}
/* Il fuoco rientra: la testata sta fra due fili, e fuori dal bordo finirebbe tagliato. */
details.sezione > summary:focus-visible { outline-offset: -3px; }
/* Il contenuto, aprendo, scende di 4 px e si ferma; l'altezza non si anima. Scende con top e non con transform: le
   misure restano esatte mentre scende. */
details.sezione[open] > :not(summary) { position: relative; animation: apre var(--durata-passaggio) var(--curva-arrivo); }
@keyframes apre {
  from { top: calc(-1 * var(--distanza-apre)); }
  to { top: 0; }
}
/* I gruppi dentro un gruppo, in «Come sta la Bussola»: il filo sottile, perché si veda che stanno dentro e non
   accanto; l'ultimo senza il filo sotto, che c'è già quello del gruppo di fuori (scelta del titolare del 2/12/2026,
   fra le proposte del designer). */
details.sezione details.sezione { border-top-width: 1px; padding-top: 2px; }
details.sezione details.sezione:last-of-type { border-bottom: 0; }
/* I sottotitoli dentro un gruppo aperto («In ritardo», «Le prossime», «Impegni presi»): aria sopra, perché non stiano
   attaccati alle righe (scelta del titolare del 2/12/2026). Le schede dei pagamenti hanno il titolo dentro la scheda,
   e restano com'erano. */
details.sezione div.card > p.etichetta, details.sezione > h3 { margin: 24px 0 8px; font-size: 17px; }
details.sezione div.card > p.etichetta:first-child { margin-top: 0; }

/* «Oggi»: le righe di «Da controllare» e di «Salute», e i tasti piccoli in fila. */
.lista { margin: 0; padding: 0 0 0 24px; }
.lista li { margin: 0 0 8px; }
.riga .azioni { margin-top: 8px; }
.riga .stato { margin: 4px 0 0; }
.importa textarea { font-size: 15px; min-height: 120px; }
input[type="file"] { display: block; width: 100%; max-width: 100%; min-width: 0; margin: 0 0 8px; font: inherit; font-size: 15px; }
/* «Scegli file», per l'estratto conto: il tasto del telefono è alto 23 px; qui è di carta come gli altri, alto 44. Tiene
   i margini del telefono e la scritta senza grassetto: così Chrome accorcia il nome del file accanto, che col testo al
   200% su un telefono da 320 px resta dentro il campo. In grassetto, o con più margine, il nome esce dal campo. */
input[type="file"] { min-height: 44px; }
input[type="file"]::file-selector-button {
  min-height: 44px; border: 2px solid var(--border); border-radius: var(--radius); background: var(--background);
  color: var(--foreground); box-shadow: var(--shadow-netta); font: inherit; font-size: 15px; cursor: pointer;
}

/* «Scrivi ai soci» (T5): i tipi a tutta larghezza, il nome sopra e a chi va sotto. */
.scelte.tipi .scelta { display: flex; width: 100%; min-height: 56px; margin: 0 0 8px; }
.scelte.tipi .scelta .small { font-weight: 400; }
/* Il testo va a capo alle sillabe (la pagina è «lang=it»); solo se non c'è altro modo, dentro la parola: a 320 px con
   lo zoom al 200% «Convocazione» non ci sta intera. */
.scelta > span { min-width: 0; hyphens: auto; }
/* La casella della conferma in più, a tutta riga: col margine a destra sporgerebbe dallo schermo. */
.scelta.conferma { display: flex; margin: 8px 0 0; }
/* Il cerchio e la casella stanno accanto alla prima riga del testo, non a metà di due. */
.scelte.tipi .scelta, .scelta.conferma { align-items: flex-start; padding-top: 12px; padding-bottom: 12px; }
.scelte.tipi .scelta input, .scelta.conferma input { margin-top: 1px; }
@media (max-width: 359px) {
  .scelte.tipi .scelta, .scelta.conferma { gap: 8px; padding-left: 8px; padding-right: 8px; }
}
/* WebKit dà il fuoco alle parti del giorno, dentro il campo: senza questa riga il campo non mostra il bordo. */
input[type="date"]:focus { outline: 3px solid var(--ring); outline-offset: 2px; }
.card h2 { margin-top: 0; }
/* Il testo come lo riceve il socio: a capo com'è scritto, a 17 px. */
.campione { white-space: pre-line; font-size: 17px; }
/* La risposta pronta: alta quanto il testo, perché non si scorra dentro il campo. */
textarea.pronta { field-sizing: content; }
textarea.oggetto { min-height: 48px; resize: none; field-sizing: content; }
/* «Messaggi»: i cinque tasti, schede che si aprono: contorno, ombra netta e la freccia a destra; premuti scendono. */
.voce {
  display: flex; align-items: center; gap: 12px; width: 100%; min-height: 56px; padding: 12px 16px;
  border: 2px solid var(--border); border-radius: var(--radius); background: var(--card); box-shadow: var(--shadow-netta);
  text-align: left;
  transition: transform var(--durata-passaggio) var(--curva-arrivo), box-shadow var(--durata-passaggio) var(--curva-arrivo);
}
.voce::after { content: "›" / ""; margin-left: auto; color: var(--foreground); font-size: 24px; font-weight: 700; }
.voce-testo { min-width: 0; }
.voce-nome { display: block; font-size: 18px; font-weight: 700; line-height: 1.3; }

/* Sotto il puntatore il tasto sale di 1 px e l'ombra cresce; premuto scende di 3 px, quanto l'ombra, che sparisce. */
@media (hover: hover) {
  .btn:not(:disabled):hover, .voce:hover {
    transform: translate(calc(-1 * var(--distanza-su)), calc(-1 * var(--distanza-su)));
    box-shadow: var(--shadow-su);
  }
}
.btn:not(:disabled):active, .voce:active {
  transform: translate(var(--distanza-premuto), var(--distanza-premuto));
  box-shadow: 0 0 0 0 var(--ombra);
  transition-duration: var(--durata-premuto);
}

/* Una frase lunga di avviso: la parola-chiave sta in grassetto, col suo segno; il resto è testo normale. */
.stato.lungo { font-size: 16px; }
.stato.lungo .resto { color: var(--foreground); font-weight: 400; }
/* A capo dove la frase finisce: una frase per riga, senza cambiare le parole. */
.a-capo { white-space: pre-line; margin-top: 8px; }
/* Il campo del testo cresce con ciò che scrivi, fino a un tetto; dove il browser non lo sa fare restano le dieci righe. */
textarea.cresce { field-sizing: content; min-height: 12rem; max-height: 60vh; }

/* L'invio e le mail che non sono partite: l'avviso d'errore, col nome di ognuno da aprire. */
.avviso.rosso { background: var(--error); margin: 12px 0; }
/* Sul fondo d'errore il testo resta a inchiostro, col triangolo: il peperone sul ravanello non si legge abbastanza. */
.avviso .bad { color: var(--foreground); }
/* Dentro la scheda di una cosa sola (l'ultimo invio) l'avviso non ha il suo contorno: una scheda dentro l'altra no.
   Fuori da una scheda il contorno resta. */
article.card .avviso, section.card .avviso { border: 0; }
.avviso ul + p { margin-top: 4px; }
.avviso > :first-child { margin-top: 0; }
.avviso p { margin-bottom: 0; }
.nonpartite { list-style: none; margin: 4px 0 0; padding: 0; }
.nonpartite li { margin: 0; }
.nonpartite li + li { margin-top: 8px; }
/* Le mail tornate indietro (T11a): l'avviso sul controllo ha aria anche sotto, prima del conto. */
.rimbalzi > p.stato { margin: 8px 0 12px; }
/* Il numero dell'invio in grande, con una barra che è solo un disegno: il numero dice già tutto. */
.grande { margin: 8px 0; font-size: 19px; font-weight: 700; line-height: 1.3; font-variant-numeric: tabular-nums; }
.barra {
  display: block; width: 100%; height: 12px; margin: 0 0 12px; border: 2px solid var(--border); border-radius: var(--radius);
  overflow: hidden; -webkit-appearance: none; appearance: none; background: var(--card);
}
.barra::-webkit-progress-bar { background: var(--card); }
.barra::-webkit-progress-value { background: currentColor; }
.barra::-moz-progress-bar { background: currentColor; }
.card .stop { margin-top: 8px; }
.card .stato + .small { margin-top: 8px; }

/* Lo scheletro: c'è subito, mentre il motore si sveglia. */
.scheletro i { display: block; height: 64px; margin: 0 0 12px; border-radius: var(--radius); background: var(--muted); }

.piede { margin-top: 24px; padding-top: 12px; padding-bottom: 32px; border-top: 2px solid var(--border); }
.piede a { display: inline-flex; align-items: center; min-height: 44px; font-weight: 700; }

/* Per chi legge con il lettore di schermo: il testo c'è, ma non si vede. */
.vh { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }

/* Sotto i 240 px (il testo al 200% su un telefono da 320 px), come nella vetrina: nelle schede il nome sta sopra il
   valore, che altrimenti resta largo pochi pixel e va a capo a ogni lettera; titoli e tasti un po' più piccoli, e le
   parole lunghe vanno a capo per sillabe. */
@media (max-width: 239px) {
  article.card, section.card { padding: 12px; }
  dl.dati { grid-template-columns: 1fr; gap: 0; }
  dl.dati dd { margin-bottom: 8px; }
  dl.dati dd:last-child { margin-bottom: 0; }
  h1 { font-size: 22px; }
  .btn { padding-left: 12px; padding-right: 12px; font-size: 17px; }
  .voce { padding: 12px; gap: 8px; }
  /* I titoli dei gruppi (TSd): un po' più piccoli e meno rientrati, perché le parole stiano intere. */
  details.sezione > summary { padding-left: 26px; }
  details.sezione > summary::before { left: 4px; }
  details.sezione > summary .testa { font-size: 17px; }
  details.sezione details.sezione > summary .testa { font-size: 16px; }
  h1, .btn, .voce-nome, .socio-dati, .stato, .testa { hyphens: auto; }
}

/* Coi colori forzati (Windows ad alto contrasto) il browser ridipinge fondi e bordi, anche quelli trasparenti: con le
   parole dei colori di sistema la voce scelta resta l'unica con la barra, il triangolo resta un triangolo e le forme
   degli stati restano diverse fra loro. */
@media (forced-colors: active) {
  .sezioni button { border-bottom-color: Canvas; }
  .sezioni button[aria-current="page"] { border-bottom-color: CanvasText; }
  .tri, .errore:not(:empty)::before, .numeri b.bad::before {
    border-left-color: Canvas; border-right-color: Canvas; border-bottom-color: CanvasText;
  }
  .dot.pieno, .linea { background-color: CanvasText; }
  .dot.mezzo {
    forced-color-adjust: none; border-color: CanvasText;
    background-image: linear-gradient(90deg, CanvasText 50%, Canvas 50%);
  }
}

/* Con «riduci movimento» niente si sposta e niente ha passaggi: il tasto premuto resta dov'è. */
@media (prefers-reduced-motion: reduce) {
  :root {
    --distanza-su: 0px; --distanza-premuto: 0px; --distanza-apre: 0px; --durata-premuto: 0s; --durata-passaggio: 0s;
  }
  .btn, .btn:active, .voce, .voce:active, details.altre summary::before, details.sezione > summary::before {
    transition: none;
  }
  details.sezione[open] > :not(summary) { animation: none; }
}
`

/**
 * Le parole e i formati della pagina: funzioni pure, senza DOM né stato, che lo script include così come sono.
 * Stanno a parte perché office-page.test.ts le prova una per una, fuori dal browser.
 */
export const OFFICE_PAGE_WORDS = String.raw`
  // --- Le parole e i formati
  const STATUS = {
    left: ["Receduto", "muto", "linea"],
    inGoodStanding: ["In regola", "ok", "dot pieno"],
    paidAhead: ["Già in regola per il ", "ok", "dot pieno"],
    dueForRenewal: ["Da rinnovare", "warn", "dot"],
    notInGoodStanding: ["Non in regola", "bad", "tri"],
  }
  const METHOD = { transfer: "bonifico", cash: "contanti", register: "dal libro soci" }
  const METHOD_NAME = { transfer: "Bonifico", cash: "Contanti", register: "Dal libro soci" }
  const KEEPER = "chi cura la Bussola"

  function dmy(date) {
    const p = String(date || "").split("-")
    return p.length === 3 ? p[2] + "/" + p[1] + "/" + p[0] : ""
  }
  function dm(date) {
    const p = String(date || "").split("-")
    return p.length === 3 ? p[2] + "/" + p[1] : ""
  }
  function euro(amount) {
    const text = String(amount).trim()
    const value = typeof amount === "number" ? amount : Number(text.replace(",", "."))
    if (text === "" || !isFinite(value)) return text + " €"
    return (Number.isInteger(value) ? String(value) : value.toFixed(2).replace(".", ",")) + " €"
  }
  // I giorni da una data all'altra, entrambe «AAAA-MM-GG»: NaN se una non si legge.
  function daysFrom(from, to) {
    const utc = (date) => {
      const p = String(date).split("-").map(Number)
      return Date.UTC(p[0], p[1] - 1, p[2])
    }
    return Math.round((utc(to) - utc(from)) / 86400000)
  }

  // Un cambio del «Registro di Accessi» in una frase. Il valore di prima che il motore non sa è scritto nel registro
  // come «non si sa» (access-log.ts): la frase allora dice solo il dopo, per non scrivere «prima vuota» di una cella
  // che non lo era. Le righe scritte prima del 16/11/2026 hanno il vuoto anche per più celle di cui non si sapeva.
  function accessChangeText(c) {
    const at = /^(\d{2}\/\d{2})\/\d{4} (\d{2}:\d{2})$/.exec(c.when)
    const when = at ? at[1] + " alle " + at[2] : c.when
    const rows = /^[A-Z]*(\d+)(?::[A-Z]*(\d+))?$/i.exec(String(c.cells).trim())
    const first = rows ? Number(rows[1]) : 0
    const last = rows && rows[2] ? Number(rows[2]) : first
    const one = rows && first === last
    const where = !rows
      ? "le celle " + c.cells + " di «Accessi» sono cambiate"
      : one
        ? "la riga " + first + " di «Accessi» è cambiata"
        : "le righe " + Math.min(first, last) + "–" + Math.max(first, last) + " di «Accessi» sono cambiate"
    const value = (v) => (v ? "«" + v + "»" : one ? "vuota" : "vuote")
    const single = !/:/.test(c.cells) && !!rows
    const known = c.before !== "non si sa" && (single || c.before)
    const what = (known ? "prima " + value(c.before) + ", " : "") + "ora " + value(c.after)
    const who = !c.who || c.who === "non noto" ? "Non si sa chi l'ha fatto." : "L'ha fatto " + c.who + "."
    return when + " " + where + ": " + what + ". " + who
  }
  // Il controllo delle condivisioni gira ogni giorno: oltre due giorni di silenzio qualcosa si è fermato.
  function sharingWarning(checkedOn, today) {
    if (!checkedOn) return "Il controllo delle condivisioni non ha ancora girato: avvisa " + KEEPER + "."
    return daysFrom(checkedOn, today) > 2
      ? "Il controllo delle condivisioni non gira dal " + dmy(checkedOn) + ": avvisa " + KEEPER + "."
      : ""
  }
  // «il Foglio soci» → «dal Foglio soci», «la cartella «Bussola»» → «dalla cartella «Bussola»».
  function revokeAdvice(s) {
    const from = /^il /.test(s.where) ? s.where.replace(/^il /, "dal ") : /^la /.test(s.where) ? s.where.replace(/^la /, "dalla ") : "da " + s.where
    // «chiunque abbia il link» non è una persona da mettere in «Accessi».
    return /@/.test(s.account)
      ? "Togli l'accesso " + from + ", oppure aggiungi la persona in «Accessi»."
      : "Togli l'accesso " + from + "."
  }
  function emptySearchText(query, filterLabel) {
    const text = String(query).trim()
    if (!text) return "Nessun socio in questo elenco."
    if (!filterLabel) return "Nessun socio con «" + text + "»."
    return "Nessun socio con «" + text + "» fra quelli «" + filterLabel + "». Tocca «Tutti» per cercare fra tutti."
  }
  // La riga della conferma, come [testo, colore, forma]: «in regola» solo se lo stato dopo il pagamento lo dice.
  function outcomeLine(r) {
    if (!r.payment.memberNumber) return ["Registrato senza socio: va in «Da abbinare».", "warn", "dot mezzo"]
    if (r.pending) return ["Registrato. Il pagamento è in attesa del tesoriere: conta quando lo conferma.", "warn", "dot mezzo"]
    const year = r.payment.validYear
    if (r.status === "inGoodStanding" || r.status === "paidAhead") return ["Registrato. " + r.memberName + " è in regola per il " + year + ".", "ok", "dot pieno"]
    const label = STATUS[r.status]
    return [label ? "Registrato per il " + year + ". Lo stato di " + r.memberName + " è «" + label[0] + "»." : "Registrato per il " + year + ".", "warn", "dot mezzo"]
  }
  function noAccessText(email) {
    const rest = "se il telefono ne ha più di uno, esci da Google e rientra con quello giusto. Se è già quello giusto, scrivi a " + KEEPER + "."
    return email ? "Stai usando l'account " + email + ". Entra con quello della segreteria: " + rest : "Entra con l'account della segreteria: " + rest
  }

  // --- Le parole di «Oggi» e di Pagamenti (T4)
  const EMPTY = {
    toMatch: "Niente da abbinare: banca e registro tornano.",
    toCheck: "Niente da controllare.",
    pending: "Nessun pagamento in attesa del tesoriere.",
    cash: "Nessun contante da consegnare.",
    deadlines: "Nessuna scadenza nei prossimi 30 giorni.",
    health: "«Salute» è vuota: il motore non ha ancora fatto un giro.",
  }
  // Oltre questi giorni senza registrazioni «Oggi» va in rosso, a parole.
  const LAST_RECORDING_DAYS = 7
  const KIND = { call: "Bando", duty: "Adempimento", tax: "Fiscale", event: "Evento", assembly: "Assemblea", measure: "Misura" }
  // Un valore che il motore manda a null: Google, fra il motore e la pagina, non consegna le proprietà a null, e qui
  // si leggono undefined. Manca in tutti e due i casi; zero e il testo vuoto sono valori.
  function missing(value) {
    return value === null || value === undefined
  }
  function days(n) {
    return n === 1 ? "1 giorno" : n + " giorni"
  }
  function plural(n, one, many) {
    return n === 1 ? one : many
  }
  // L'ultima registrazione, come [testo, colore, forma]: in rosso e a parole oltre i 7 giorni.
  function lastRecordingLine(last) {
    if (!last) return ["Nessun pagamento registrato finora.", "warn", "dot"]
    const when = last.daysAgo === 0 ? "oggi" : last.daysAgo === 1 ? "ieri" : days(last.daysAgo) + " fa"
    if (last.daysAgo > LAST_RECORDING_DAYS)
      return ["Nessuna registrazione da " + days(last.daysAgo) + ": l'ultima è " + last.id + " del " + dmy(last.on) + ".", "bad", "tri"]
    return ["Ultima registrazione: " + last.id + " del " + dmy(last.on) + ", " + when + ".", "ok", "dot pieno"]
  }
  // La riga dei rinnovi: verde oltre il bersaglio, se no gialla.
  function renewalsLine(r, label) {
    return r && r.percent > 92 ? [label, "ok", "dot pieno"] : [label, "warn", "dot"]
  }
  // Il ritardo o l'attesa di una scadenza, come [testo, colore, forma]; null se non c'è niente da dire.
  function deadlineLine(d) {
    if (!missing(d.lateByDays)) return ["In ritardo di " + days(d.lateByDays), "bad", "tri"]
    if (!missing(d.overdueByDays)) return ["Passata da " + days(d.overdueByDays), "warn", "dot"]
    if (d.daysLeft === 0) return ["Oggi", "warn", "dot"]
    if (d.daysLeft === 1) return ["Domani", "warn", "dot"]
    return ["Fra " + days(d.daysLeft), "muto", "dot"]
  }
  // Gli adempimenti in ritardo: quelli che «Oggi» conta fra le cose da guardare.
  function lateDeadlines(deadlines) {
    return deadlines.filter((x) => !missing(x.lateByDays))
  }
  function deadlineWhen(d) {
    return KIND[d.kind] + " · " + dmy(d.dueOn)
  }
  function ownerText(role) {
    return role ? "Segue: " + role : "Nessuno la segue"
  }
  // Una voce di «Da abbinare», in una frase.
  function toMatchText(item) {
    if (item.kind === "bankWithoutPayment") {
      const who = item.memberNumber ? " · nella causale: socio n. " + item.memberNumber : ""
      return bankLineText(item.line) + " Nessuna registrazione" + who + "."
    }
    const p = item.payment
    const what = p.id + ", " + euro(p.amount) + (p.date ? " del " + dmy(p.date) : "")
    if (item.kind === "paymentWithoutBank") return what + ": bonifico registrato " + days(item.daysAgo) + " fa, in banca non c'è."
    return what + ": registrato senza socio" + (p.reference ? ", rif. " + p.reference : "") + "."
  }
  // Le righe della banca messe da parte: le iscrizioni al Raduno e quelle che chi registra ha segnato «Non è una quota».
  function setAsideCountText(kind, n) {
    return (kind === "raduno" ? "Iscrizioni al Raduno: " : "Non sono quote: ") + n
  }
  // Ognuna dice la sua via d'uscita: il Raduno si recupera col riferimento o con la causale, il motivo a mano
  // cancellandolo. La vista si ricalcola a ogni apertura.
  function setAsideNoteText(kind) {
    return kind === "raduno"
      ? "Chi si iscrive al Raduno paga con un bonifico a parte: queste righe non sono quote e non si abbinano. Se una è una quota, registrala con «Registra un pagamento» e lo stesso riferimento; se non ha riferimento, nel Foglio soci apri la scheda «Estratto conto» e correggi la causale: torna fra le quote alla prossima apertura della Bussola."
      : "Le ha segnate chi registra. Se ti sbagli, nel Foglio soci apri la scheda «Estratto conto» e cancella la cella della colonna «ignorato perché» di quella riga: la riga torna in «Da abbinare» alla prossima apertura della Bussola."
  }
  // La riga di sintesi dell'estratto conto: ciò che è abbinato e ciò che è da parte, perché il conto torni. L'ultima
  // data sta in una frase sua: in coda all'elenco sembrerebbe la data dell'ultima voce.
  function bankSummaryText(bank, matched) {
    if (!bank.lines) return "Nessuna riga della banca finora."
    const parts = [bank.lines + " " + plural(bank.lines, "riga", "righe") + " in «Estratto conto»", matched + " " + plural(matched, "abbinata", "abbinate")]
    if (bank.outflows) parts.push(bank.outflows + " " + plural(bank.outflows, "uscita", "uscite"))
    if (bank.raduno.length) parts.push(bank.raduno.length + " " + plural(bank.raduno.length, "iscrizione", "iscrizioni") + " al Raduno")
    if (bank.notDues.length) parts.push(bank.notDues.length + " " + plural(bank.notDues.length, "che non è una quota", "che non sono quote"))
    return parts.join(", ") + "." + (bank.lastDate ? " Ultima riga: " + dmy(bank.lastDate) + "." : "")
  }
  function bankLineText(l) {
    return "In banca il " + dmy(l.date) + ": " + euro(l.amount) + ", «" + l.reason + "»" + (l.reference ? ", rif. " + l.reference : "") + "."
  }
  // Col motivo, la riga del Foglio (l'intestazione è la riga 1): se il motivo è sbagliato, è la cella da svuotare.
  function setAsideText(item, withWhy) {
    return bankLineText(item.line) + (withWhy ? " Motivo: " + item.why + " (riga " + (item.line.index + 1) + ")." : "")
  }
  function notDuesDoneText(l, reason) {
    return "La riga del " + dmy(l.date) + " da " + euro(l.amount) + " ora è fra quelle che non sono quote: «" + reason + "»."
  }
  function cashTotalText(cash) {
    const n = cash.payments.length
    return n ? n + " " + plural(n, "pagamento", "pagamenti") + " in contanti da consegnare: " + euro(cash.total) : EMPTY.cash
  }
  function pendingCountText(n) {
    return n ? n + " " + plural(n, "pagamento", "pagamenti") + " in attesa del tesoriere" : EMPTY.pending
  }
  function toMatchCountText(n) {
    return n ? n + " da abbinare" : EMPTY.toMatch
  }
  // Il libro soci nel Drive: la data dell'ultimo, e se la copia non è riuscita.
  function registerText(r) {
    return r.savedOn ? "Ultimo libro soci nel Drive: " + dmy(r.savedOn) + "." : "Nessun libro soci nel Drive finora: il primo si fa il primo del mese, o con «Salva nel Drive»."
  }
  function registerWarning(r) {
    if (!r.failedOn || (r.savedOn && r.savedOn > r.failedOn)) return ""
    return "La copia del " + dmy(r.failedOn) + " non è riuscita: " + r.error + ". Riprova con «Salva nel Drive»; se non va, avvisa " + KEEPER + "."
  }
  // La pulizia dei dati scaduti (T8): vuota se è riuscita dappertutto. Riprova da sola, e non va in rosso.
  function cleanupWarning(c) {
    return c.problems.length ? "La pulizia non è riuscita dappertutto: riprovo ogni notte. Se dura, avvisa " + KEEPER + "." : ""
  }
  // La pubblicazione dei numeri dei soci sulla Riservata, quando KV non risponde.
  function publicationWarning(p) {
    if (!p.pendingSince) return ""
    return "I numeri dei soci non arrivano alla Riservata dal " + dmy(p.pendingSince) + ": riprovo a ogni giro. " + p.error
  }
  // Una riga di «Salute»: lo stato come colore e forma.
  function healthMark(status) {
    const s = String(status || "").toLowerCase()
    if (s === "a posto") return ["ok", "dot pieno"]
    if (s === "ferma") return ["bad", "tri"]
    return ["warn", "dot"]
  }
  function healthWhen(h) {
    const parts = []
    if (h.checkedOn) parts.push("controllato " + h.checkedOn)
    if (h.updatedOn) parts.push("aggiornato " + h.updatedOn)
    return parts.join(" · ")
  }
  // --- Le parole degli impegni (T6)
  // «Impegni da scrivere: 2»: le righe preparate dalla segreteria che aspettano la scheda; vuota senza la scheda.
  function commitmentsToWriteText(n) {
    return missing(n) ? "" : "Impegni da scrivere: " + n
  }
  const COMMITMENTS_HINT = "Quando il Coordinamento dice che un impegno serve, aggiungi la riga nella scheda «Impegni» del Foglio contenuti: chi lo propone completa la scheda col Modulo «Proponi un impegno»."
  // «Impegni presi» (T10): chi ha preso un impegno, col nome da «Soci», perché la segreteria veda se ha scritto il
  // numero giusto. I nomi stanno solo in questa pagina. «Banco dei semi agli scambi · IMP-0007».
  function takenTitleText(c) {
    return c.title ? c.title + " · " + c.id : c.id
  }
  // «Incaricato: Sara Carli (n. 34)». Il numero che non è in «Soci», la cella vuota dell'incaricato e il nome al posto
  // del numero col segno da guardare; il sostituto vuoto, niente. Il receduto si vede e basta: il recesso che chiude
  // l'impegno è un'altra cosa. [frase, colore, forma]; senza colore, una riga semplice.
  function takenPersonLine(role, p, required) {
    if (!p) return required ? [role + ": non ancora scritto in «Impegni»", "warn", "tri"] : null
    if (!p.number) return [role + ": in «Impegni» va il numero socio, non il nome", "warn", "tri"]
    if (!p.name) return [role + ": n. " + p.number + ", che non è in «Soci»", "warn", "tri"]
    return [role + ": " + p.name + " (n. " + p.number + ")" + (p.leftOn ? ", receduto il " + dmy(p.leftOn) : ""), "", ""]
  }
  function takenLines(c) {
    return [takenPersonLine("Incaricato", c.assignee, true), takenPersonLine("Sostituto", c.substitute, false)].filter(Boolean)
  }
  // --- Le mail tornate indietro (T11a): il controllo di ogni ora del motore, sugli ultimi 7 giorni.
  // «Mail tornate indietro: 3»; a zero una frase, come le altre righe di «Oggi». A controllo fermo, lo zero è di allora.
  function bouncedCountText(n, stale) {
    if (n) return "Mail tornate indietro: " + n
    return stale ? "Nessuna mail tornata indietro all'ultimo controllo." : "Nessuna mail tornata indietro negli ultimi 7 giorni."
  }
  const BOUNCED_NOT_YET = "Le mail tornate indietro non sono ancora state cercate: la ricerca parte da sola, una volta all'ora."
  // Il codice del rimbalzo a parole: la cifra di mezzo dice dov'è il problema. Un codice che non comincia per 5, niente.
  function bounceReasonText(status) {
    const p = String(status || "").split(".")
    if (p[0] !== "5" || p.length !== 3) return ""
    if (p[1] === "1") return "l'indirizzo non esiste"
    if (p[1] === "2") return p[2] === "2" ? "la casella è piena" : "la casella non riceve"
    if (p[1] === "4") return "il dominio non risponde"
    if (p[1] === "7") return "rifiutata da chi riceve"
    return "non consegnata"
  }
  // Il codice in tre: l'indirizzo che non esiste (5.1), la casella che non riceve (5.2), il resto.
  function bounceKind(status) {
    const p = String(status || "").split(".")
    if (p[0] !== "5" || p.length !== 3) return "other"
    return p[1] === "1" ? "address" : p[1] === "2" ? "mailbox" : "other"
  }
  // Cosa fare: l'indirizzo che non esiste si corregge, e solo questo conta fra «da guardare»; con la casella che non
  // riceve l'indirizzo esiste, e si scrive al socio; il resto si controlla. Le ultime due non spariscono correggendo
  // «Soci», e terrebbero «Oggi» acceso per una settimana. [frase, colore, forma, da correggere]
  const BOUNCE_ACTIONS = {
    address: ["Correggi l'indirizzo in «Soci».", "bad", "tri", true],
    mailbox: ["L'indirizzo esiste: scrivi al socio su WhatsApp.", "warn", "tri", false],
    other: ["Controlla l'indirizzo in «Soci»; se è giusto, scrivi al socio su WhatsApp.", "warn", "tri", false],
  }
  function bounceAction(status) {
    return BOUNCE_ACTIONS[bounceKind(status)]
  }
  // «oggi», «ieri», «il 21/11».
  function bouncedDayText(day, today) {
    const n = daysFrom(day, today)
    return n === 0 ? "oggi" : n === 1 ? "ieri" : "il " + dmShort(day)
  }
  // Sotto il socio: «Tornata oggi · l'indirizzo non esiste»; senza codice, il giorno e basta.
  function bouncedDetailsText(mail, today) {
    const reason = bounceReasonText(mail.status)
    return "Tornata " + bouncedDayText(mail.day, today) + (reason ? " · " + reason : "")
  }
  // L'ora del motore, «23/11/2026 10:40», a parole: «oggi alle 10:40», «il 22/11 alle 23:40».
  function atText(stamp, today) {
    const parts = String(stamp || "").split(" ")
    if (parts.length !== 2) return String(stamp || "")
    return (parts[0] === dmy(today) ? "oggi" : "il " + parts[0].slice(0, 5)) + " alle " + parts[1]
  }
  // Una mail tornata a posto: di soci che in «Soci» non hanno più quell'indirizzo.
  function bouncedFixed(m) {
    return m.members.length > 0 && m.members.every((x) => x.corrected)
  }
  // Sotto la mail tornata a posto: l'indirizzo nuovo, o la cella vuota, che non chiede niente qui. [frase, colore, forma]
  function bouncedFixedText(m) {
    return m.members.every((x) => x.noEmail) ? ["Indirizzo tolto da «Soci»", "muto", "linea"] : ["Indirizzo già corretto", "ok", "dot pieno"]
  }
  // La mail tornata di nessun socio: l'indirizzo che non è in «Soci» non chiede niente; quello che il rimbalzo non dice
  // potrebbe essere di un socio. [chi, cosa fare, colore, forma]; senza colore, una riga piccola.
  function bouncedNoMemberText(m) {
    if (m.noAddress) return ["Indirizzo non riconosciuto", "Guardala nella posta della segreteria: se era di un socio, correggi l'indirizzo in «Soci».", "warn", "tri"]
    return ["Indirizzo che non è in «Soci»", "Non serve fare niente.", "", ""]
  }
  // Le mail tornate da correggere: l'indirizzo non esiste, ed è ancora quello di un socio in «Soci».
  function bouncedToFix(b) {
    return missing(b) ? [] : b.mails.filter((m) => m.members.some((x) => !x.corrected) && bounceAction(m.status)[3])
  }
  // In cima quelle da correggere, poi quelle da guardare (da scrivere al socio, o senza indirizzo riconosciuto), poi di
  // nessun socio, in fondo le corrette; dentro, l'ordine del motore, dalla più recente.
  function bouncedOrder(mails) {
    const rank = (m) => (!m.members.length ? (m.noAddress ? 1 : 2) : bouncedFixed(m) ? 3 : bounceAction(m.status)[3] ? 0 : 1)
    return mails.map((m, i) => [rank(m), i, m]).sort((a, b) => a[0] - b[0] || a[1] - b[1]).map((x) => x[2])
  }
  // Sotto l'elenco, se c'è da fare: il nome si tocca; e, se c'è un indirizzo da guardare, che la riga cambia da sola.
  function bouncedHintText(b) {
    const open = b.mails.filter((m) => m.members.some((x) => !x.corrected))
    if (!open.length) return ""
    return "Tocca il nome per aprire la scheda." + (open.some((m) => bounceKind(m.status) !== "mailbox") ? " Quando l'indirizzo è corretto, la riga lo segnala da sola." : "")
  }
  // Sotto l'elenco: quando è stato l'ultimo controllo riuscito.
  function bouncedCheckedText(b, today) {
    if (!b.checkedAt) return ""
    return (b.failedAt ? "Ultimo controllo riuscito: " : "Ultimo controllo: ") + atText(b.checkedAt, today) + "." + (b.capped ? " Le mail tornate sono così tante che l'elenco può non essere intero." : "")
  }
  // L'avviso sopra: il controllo fermo da più di tre ore, o l'ultimo non riuscito. [frase, colore, forma]; null se va.
  function bouncedWarning(b, today) {
    if (b.stale) return ["Il controllo delle mail tornate indietro è fermo da più di tre ore. Avvisa " + KEEPER + ".", "warn", "tri"]
    if (b.failedAt) return [(b.checkedAt ? "Il controllo di " + atText(b.failedAt, today) + " non è riuscito" : "Il controllo non è ancora riuscito") + ": riprova da solo fra un'ora.", "warn", "tri"]
    return null
  }
  function importedText(r) {
    const parts = [r.added + " " + plural(r.added, "riga nuova", "righe nuove")]
    if (r.matched) parts.push(r.matched + " " + plural(r.matched, "abbinata", "abbinate"))
    if (r.ignored) parts.push(r.ignored + " " + plural(r.ignored, "ignorata", "ignorate"))
    if (r.alreadyPasted) parts.push(r.alreadyPasted + " già " + plural(r.alreadyPasted, "incollata, scartata", "incollate, scartate"))
    return "Estratto conto importato: " + parts.join(", ") + "."
  }

  // I link personali (T9), nella scheda del socio: le parole del flusso A.
  const RETIRE_WARNING = "Il socio non entra più finché non riceve un link nuovo."
  const LINK_UNSURE = "Non siamo sicuri che il link sia partito. Riprova: parte un link nuovo, e quello di prima resta valido."
  const COPY_BY_HAND = "Non sono riuscito a copiarlo: tieni premuto sul testo e scegli «Copia»."
  function linkSentText(email) {
    return "Link mandato a " + email + "."
  }
  function noEmailLinkText(firstName) {
    return firstName + " non ha una mail: per il link usa il messaggio per WhatsApp."
  }
  function linksRetiredText(name) {
    return "Link di " + name + " ritirati: non entra più finché non riceve un link nuovo."
  }

  // --- «Scrivi ai soci» (T5): le parole del flusso E. I tipi nell'ordine del modulo.
  const SEND_KINDS = ["reminder", "notice", "message", "opening"]
  const SEND_KIND = { reminder: "Sollecito della quota", notice: "Convocazione dell'Assemblea", message: "Comunicazione ai soci", opening: "Apertura della Bussola" }
  const SEND_AUDIENCE = { reminder: "A chi è da rinnovare", notice: "A tutti i soci in regola", message: "A tutti i soci in regola", opening: "A chi può entrare" }
  // I limiti del motore (outbox.ts): la pagina li dice prima di chiedere l'anteprima.
  const SUBJECT_MAX = 150
  const BODY_MAX = 4000
  // «17/1/2027» e «18/11», senza zeri davanti: come la cella «Assemblea del 17/1/2027» di «Invii».
  function dShort(date) {
    const p = String(date || "").split("-").map(Number)
    return p.length === 3 ? p[2] + "/" + p[1] + "/" + p[0] : ""
  }
  function dmShort(date) {
    const p = String(date || "").split("-").map(Number)
    return p.length === 3 ? p[2] + "/" + p[1] : ""
  }
  function thousands(n) {
    return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ".")
  }
  function people(n) {
    return n === 1 ? "1 persona" : n + " persone"
  }
  // La riga di un tipo nel modulo: a chi va, coi numeri; lo zero a parole.
  function recipientsText(kind, counts) {
    const mail = counts ? counts.mail : 0
    const whatsApp = counts ? counts.whatsApp : 0
    if (!mail && !whatsApp) return SEND_AUDIENCE[kind] + ": nessuno."
    const text = SEND_AUDIENCE[kind] + ": " + (mail ? mail + " con la mail" : "nessuno con la mail") + ", " + (whatsApp ? whatsApp + " senza" : "nessuno senza") + "."
    return kind === "opening" ? text + " Ognuno riceve il suo link." : text
  }
  // Ciò che il motore aggiunge da sé a ogni mail: chi scrive non lo ripete.
  function writeAddedText(kind) {
    if (kind === "reminder") return "Le mail partono con «Ciao [nome],» in testa. Sotto il tuo testo mettiamo noi «Come pagare», con importo, IBAN e causale, e la firma. Non scriverli."
    if (kind === "opening") return "Le mail partono con «Ciao [nome],» in testa. Sotto il tuo testo mettiamo noi il tasto con il link di ciascuno, e la firma. Non scrivere il link."
    return "Le mail partono con «Ciao [nome],» in testa e con la firma in fondo. Non scriverli."
  }
  // Il giorno dal selettore («AAAA-MM-GG») o scritto a mano dove il telefono non ha il selettore («gg/mm/aaaa»).
  function isoDate(text) {
    const value = String(text || "").trim()
    if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value
    const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(value)
    if (!m || Number(m[1]) < 1 || Number(m[1]) > 31 || Number(m[2]) < 1 || Number(m[2]) > 12) return ""
    return m[3] + "-" + m[2].padStart(2, "0") + "-" + m[1].padStart(2, "0")
  }
  // Il primo campo che non va, nell'ordine del modulo; null se si può chiedere l'anteprima. Il segnaposto
  // [DA SCRIVERE] lo ferma il motore, con l'errore sul campo.
  function writeProblem(d, today) {
    if (!d.sendKind) return { field: "sendKind", message: "Scegli a chi scrivere." }
    if (d.sendKind === "notice") {
      if (!d.assemblyDate) return { field: "assemblyDate", message: "Scegli il giorno dell'Assemblea." }
      if (d.assemblyDate < today) return { field: "assemblyDate", message: "Scegli un giorno che non sia già passato." }
    }
    const subject = String(d.subject).trim()
    const body = String(d.body).trim()
    if (!subject) return { field: "subject", message: "Scrivi l'oggetto." }
    if (subject.length > SUBJECT_MAX) return { field: "subject", message: "L'oggetto è troppo lungo: al massimo " + SUBJECT_MAX + " caratteri, ora sono " + thousands(subject.length) + "." }
    if (!body) return { field: "body", message: "Scrivi il testo della mail." }
    if (body.length > BODY_MAX) return { field: "body", message: "Il testo è troppo lungo: al massimo " + thousands(BODY_MAX) + " caratteri, ora sono " + thousands(body.length) + "." }
    return null
  }
  function writeTitle(pv) {
    return pv.count ? "Stai per scrivere a " + people(pv.count) : "Nessuna mail da mandare"
  }
  function firstThreeText(recipients) {
    const names = recipients.map((r) => r.name)
    if (!names.length) return ""
    if (names.length > 3) return "Le prime tre: " + names.slice(0, 3).join(", ") + "."
    return "A chi scrivi: " + (names.length === 1 ? names[0] : names.slice(0, -1).join(", ") + " e " + names[names.length - 1]) + "."
  }
  // «Prima di mandare»: solo le righe che servono, prima le rosse. La chiave dice alla pagina dove va la casella.
  function previewLines(pv) {
    const red = []
    const rest = []
    const line = (list, key, text, color, shape) => list.push({ key, text, color, shape })
    if (pv.sendKind === "reminder" && pv.missingIban)
      line(red, "iban", "Manca l'IBAN: la mail non dice come pagare. Scrivilo in «Impostazioni della segreteria» e rifai l'anteprima.", "bad", "tri")
    if (!missing(pv.recent)) {
      const what = pv.sendKind === "opening" ? "Un invio dei link" : "Un invio come questo"
      line(red, "recent", what + " è già partito il " + dmShort(pv.recent.date) + ", a " + people(pv.recent.count) + ". Se lo mandi di nuovo, queste persone lo ricevono due volte.", "bad", "tri")
    }
    const a = pv.assembly
    if (!missing(a)) {
      if (a.tooSoon) {
        const left = a.daysLeft === 1 ? "Manca solo 1 giorno" : "Mancano solo " + a.daysLeft + " giorni"
        line(red, "assembly", left + " all'Assemblea (" + dShort(a.date) + "). Lo statuto chiede almeno 15 giorni (art. 7).", "bad", "tri")
      } else line(rest, "assembly", "L'Assemblea è il " + dShort(a.date) + ", fra " + days(a.daysLeft) + ".", "ok", "dot pieno")
    }
    if (pv.sendKind === "notice") {
      const dl = pv.deadline
      if (missing(dl))
        line(rest, "deadline", "Non c'è una scadenza «Convocazione dell'Assemblea» da segnare. Se serve, aggiungila nella scheda «Scadenze» del Foglio «Bussola · contenuti».", "warn", "dot")
      else if (!pv.count) line(rest, "deadline", "Non parte nessuna mail: la scadenza «" + dl.what + "» del " + dmShort(dl.date) + " non si segna fatta.", "warn", "dot")
      else line(rest, "deadline", "Quando l'ultima mail è partita, la scadenza «" + dl.what + "» del " + dmShort(dl.date) + " si segna fatta.", "ok", "dot pieno")
    }
    if (!missing(pv.todayLimit))
      line(rest, "limit", "Oggi partono solo " + pv.todayLimit + " mail: Google ne lascia mandare un certo numero al giorno. Le altre partono da sole nei giorni dopo.", "warn", "dot mezzo")
    const w = (pv.whatsApp || []).length
    if (w)
      line(rest, "whatsApp", w === 1
        ? "1 persona non ha una mail: dopo l'invio la trovi in «Da sentire su WhatsApp»."
        : w + " persone non hanno una mail: dopo l'invio le trovi in «Da sentire su WhatsApp».", "warn", "dot mezzo")
    return red.concat(rest)
  }
  // Il tasto che manda: dopo una riga rossa è il secondario, «Manda lo stesso»; vuoto se non c'è nessuno.
  function sendLabel(pv, red) {
    const w = (pv.whatsApp || []).length
    if (!pv.count) return w ? "Prepara l'elenco per WhatsApp (" + w + ")" : ""
    if (red) return "Manda lo stesso"
    return (pv.sendKind === "opening" ? "Manda i link a " : "Manda a ") + people(pv.count)
  }

  // --- L'ultimo invio, in «Scrivi ai soci» e in «Oggi».
  function sentProgress(s) {
    return s.sent + " di " + s.total + (s.sendKind === "opening" ? " link mandati." : " mail mandate.")
  }
  const SITE_DOWN = "Il sito dei soci non risponde: riprovo da solo ogni 10 minuti. Se dura, avvisa " + KEEPER + "."
  // [parola, colore, forma, frase]: la parola sta nello stato, la frase sotto.
  function sendingLine(s) {
    const progress = sentProgress(s)
    if (s.state === "sending") return ["In corso", "ok", "dot pieno", progress + " Le altre partono da sole, ogni 10 minuti. Non devi fare niente: puoi chiudere la pagina."]
    if (s.state === "paused") {
      if (s.pausedBecause === "publication")
        return ["In pausa", "warn", "dot mezzo", s.sent ? progress + " " + SITE_DOWN : "Non ho mandato nessun link: il sito dei soci non risponde. Riprovo da solo ogni 10 minuti. Se dura, avvisa " + KEEPER + "."]
      return ["In pausa", "warn", "dot mezzo", progress + " Google non ne lascia mandare altre oggi: ripartono da sole appena può, di solito domani."]
    }
    if (s.state === "stopped") return ["Fermato", "warn", "dot", progress + " Le altre non sono partite e non partiranno."]
    if (!s.total) return ["Fatto. Nessuna mail da mandare.", "ok", "dot pieno", ""]
    const wrote = s.sendKind === "opening" ? "Hai mandato il link a " : "Hai scritto a "
    // «Fatto.» col cerchio pieno vale solo se sono partite tutte: con mail non partite il cerchio è vuoto, come «Fermato».
    if ((s.failed || []).length) return ["Finito. " + wrote + people(s.sent) + " su " + s.total + ".", "warn", "dot", ""]
    return ["Fatto. " + wrote + people(s.sent) + ".", "ok", "dot pieno", ""]
  }
  // L'esito della convocazione, subito dopo la conferma: la scadenza è segnata, o lo sarà con l'ultima mail. Senza
  // nessuna mail partita non si segna (deciso il 22/11).
  function deadlineAfterText(pv, s, today) {
    if (pv.sendKind !== "notice" || missing(pv.deadline) || !pv.count || missing(s)) return ""
    return s.state === "done"
      ? "La scadenza «" + pv.deadline.what + "» è segnata fatta il " + dShort(today) + "."
      : "La scadenza si segna fatta quando parte l'ultima."
  }
  function failedLead(n) {
    return n === 1 ? "1 mail non è partita" : n + " mail non sono partite"
  }
  // Le due metà della frase di coda: sopra l'elenco dei nomi la prima, sotto la seconda.
  function failedRetryText(n) {
    return n === 1 ? "Non si riprova da sola." : "Non si riprovano da sole."
  }
  const FAILED_CHECK = "Controlla la mail nella scheda del socio, poi scrivi su WhatsApp o a mano."
  function failedTail(n) {
    return failedRetryText(n) + " " + FAILED_CHECK
  }
  // Il numero grande della scheda: «40 di 80 mail mandate», la frase di sentProgress senza il punto.
  function sentCountText(s) {
    return sentProgress(s).replace(/\.$/, "")
  }
  function startedText(s) {
    return "Cominciato il " + dmShort(s.startedOn) + (s.sender ? " · da " + s.sender : "")
  }
  // Aperto: ha ancora mail da mandare, mail non partite o persone da sentire. Allora la pagina si apre lì.
  function sendingOpen(s) {
    if (missing(s)) return false
    return s.state === "sending" || s.state === "paused" || (s.failed || []).length > 0 || (s.whatsApp || []).length > 0
  }
  // Le righe di «Invii» in «Oggi», come [frase, colore, forma]. Un invio fermato o finito bene non ha riga.
  // «noFailed»: le mail non partite le scrive la pagina a parte, in un riquadro coi nomi da aprire.
  function oggiSendingLines(s, noFailed) {
    if (missing(s)) return []
    const kind = SEND_KIND[s.sendKind] || ""
    const lines = []
    if (s.state === "sending") lines.push(["In corso · " + kind + ": " + sentProgress(s) + " Le altre partono da sole, ogni 10 minuti.", "ok", "dot pieno"])
    if (s.state === "paused")
      lines.push(["In pausa · " + kind + ": " + sentProgress(s) + (s.pausedBecause === "publication"
        ? " Il sito dei soci non risponde: riprovo ogni 10 minuti. Se dura, avvisa " + KEEPER + "."
        : " Google non ne lascia mandare altre oggi: ripartono da sole appena può."), "warn", "dot mezzo"])
    const failed = s.failed || []
    if (failed.length && !noFailed) lines.push([failedLead(failed.length) + " · " + kind + ": " + failed.map((r) => r.name + " (n. " + r.number + ")").join(", ") + ".", "bad", "tri"])
    const w = (s.whatsApp || []).length
    if (w) lines.push([people(w) + " senza mail ancora da sentire su WhatsApp.", "warn", "dot"])
    return lines
  }
  // Fra le cose da guardare di «Oggi»: l'invio in pausa e le mail non partite; chi è da sentire su WhatsApp no.
  function sendingAttention(s) {
    if (missing(s)) return 0
    return (s.state === "paused" ? 1 : 0) + ((s.failed || []).length ? 1 : 0)
  }
  // Chi è uscito dall'elenco dopo la conferma: lo dice l'ultimo invio, sotto la frase, e non è da guardare.
  function skippedText(n) {
    return n === 1
      ? "1 persona non la riceve: dopo la conferma è uscita dall'elenco (un recesso o una quota pagata)."
      : n + " persone non la ricevono: dopo la conferma sono uscite dall'elenco (un recesso o una quota pagata)."
  }
  function whatsAppLeftText(n) {
    return n === 1
      ? "Questa persona non ha una mail. Scrivile su WhatsApp, poi tocca «Segna come scritto». Resta 1."
      : "Queste persone non hanno una mail. Scrivi a ognuna su WhatsApp, poi tocca «Segna come scritto». Restano " + n + "."
  }
  function markedText(name) {
    return "Fatto: " + name + " non è più in elenco."
  }
  function stopText(s) {
    const rest = s.total - s.sent
    const whom = rest === 1 ? "questa persona" : "queste " + rest
    const list = "L'elenco di WhatsApp resta com'è."
    if (!s.sent) return (rest === 1 ? "La mail non partirà. " : "Le " + rest + " mail non partiranno. ") + list + " Se poi vuoi scrivere a " + whom + ", devi preparare un nuovo invio."
    const sent = s.sent === 1 ? "La mail già partita resta partita." : "Le " + s.sent + " mail già partite restano partite."
    const left = rest === 1 ? "L'altra non partirà." : "Le altre " + rest + " non partiranno."
    return sent + " " + left + " " + list + " Se poi vuoi scrivere a " + whom + ", devi preparare un nuovo invio, e il nuovo invio scrive a tutti, anche a chi ha già ricevuto questa mail."
  }
  function stoppedText(s) {
    const what = !s.sent ? "non è partita nessuna delle " + s.total + " mail" : s.sent === 1 ? "è partita 1 mail su " + s.total : "sono partite " + s.sent + " mail su " + s.total
    return "Fatto. L'invio è fermato: " + what + "."
  }

  // --- «Messaggi» (T5): le parole del flusso F.
  function channelLine(c) {
    return c.person ? ["Lo segue " + c.person, "ok", "dot pieno"] : ["Nessuno lo segue", "bad", "tri"]
  }
  function substituteText(c) {
    if (c.substitute) return "Sostituto: " + c.substitute
    return c.person ? "Nessun sostituto" : ""
  }
  function missingSheetText(name) {
    return "Manca la scheda «" + name + "» nel Foglio soci. Avvisa " + KEEPER + ": deve crearla."
  }
  function missingAnswerText(button) {
    return "Per «" + button + "» non c'è ancora una riga in «Risposte pronte». Aggiungila nel Foglio soci: il nome del tasto, il testo, a chi passare e come."
  }
  const ANSWER_HINT = {
    "Iscrizione": "Vuole iscriversi",
    "Informazioni": "Chiede informazioni",
    "Collaborazioni": "Propone di lavorare insieme",
    "Stampa": "Giornalista o testata",
    "Coordinamento o GdL": "Riguarda il Coordinamento o un gruppo",
  }
  const EMPTY_ANSWER = {
    passTo: "Non è scritto a chi passarlo. Scrivilo nella scheda «Risposte pronte».",
    how: "Non è scritto come passarlo. Scrivilo nella scheda «Risposte pronte».",
    text: "Non c'è il testo della risposta. Scrivilo nella scheda «Risposte pronte».",
  }
  // Il campo della risposta alto quanto il testo, perché non si scorra dentro: un a capo è una riga, e una riga
  // lunga ne prende una ogni 35 segni (il telefono più stretto). Dove c'è, «field-sizing» del CSS fa meglio.
  function answerRows(text) {
    return String(text).split("\n").reduce((n, line) => n + Math.max(1, Math.ceil(line.length / 35)), 0) + 1
  }
`

// Il JS del browser. Ogni chiamata al motore passa da `call`, che spegne il tasto, scrive l'attesa e mette il failure
// handler: c'è un solo `google.script.run`. I testi a schermo sono quelli di docs/design/flussi-critici.md, flusso D.
const SCRIPT =
  String.raw`
(() => {
  "use strict"
  const KEY = "bussola.segreteria.chiSei"
  const OFFLINE = "Non c'è connessione. Controlla il Wi-Fi o i dati del telefono, poi tocca «Riprova»."
  const NOT_SAVED = "Non siamo sicuri che sia stato salvato. Riprova: se c'era già, non si duplica."
  const SLOW = "Ci mette più del solito. Non toccare di nuovo."
  const $main = document.getElementById("main")
  const $piede = document.getElementById("piede")
  const $sei = document.getElementById("sei")

  // «write» è «Scrivi ai soci»: ciò che si è scritto, per tipo, resta finché la pagina è aperta, anche fra una vista e l'altra.
  // «memberBack»: dove torna «Indietro» della scheda del socio, se non è Soci (le mail non partite di «Oggi» e di
  // «Scrivi ai soci»). Vale finché la scheda resta aperta, anche dopo i suoi cambi.
  // groups: i gruppi di «Oggi» e di «Pagamenti» aperti o chiusi a mano (TSd), finché la pagina resta aperta.
  const state = { person: savedPerson(), view: null, keys: [], soci: null, filter: "all", query: "", draft: null, busy: false, write: null, memberBack: null, groups: {} }

  // Il nome resta sul dispositivo, non sull'account: se la cornice di Google non lo lascia, si chiede ogni volta.
  function savedPerson() {
    try { return localStorage.getItem(KEY) || "" } catch (e) { return "" }
  }
  function savePerson(name) {
    try { localStorage.setItem(KEY, name) } catch (e) { /* si chiede alla prossima apertura */ }
  }

  // Un elemento del DOM. Il testo entra sempre come testo, mai come HTML: i nomi vengono dal Foglio.
  function h(tag, attrs, ...children) {
    const el = document.createElement(tag)
    for (const name in attrs || {}) {
      const value = attrs[name]
      if (value == null || value === false) continue
      if (name === "class") el.className = value
      else if (name.startsWith("on")) el.addEventListener(name.slice(2), value)
      else el.setAttribute(name, value === true ? "" : String(value))
    }
    for (const child of children.flat(Infinity)) if (child != null && child !== false) el.append(child)
    return el
  }

` +
  OFFICE_PAGE_WORDS +
  String.raw`
  function stato(tag, color, shape, word) {
    return h(tag, { class: "stato " + color }, h("span", { class: shape, "aria-hidden": "true" }), word)
  }
  // Una frase lunga di avviso: la parola-chiave in grassetto e a colori, col suo segno; il resto a peso normale.
  function statoLead(tag, color, shape, lead, rest) {
    return h(tag, { class: "stato lungo " + color }, h("span", { class: shape, "aria-hidden": "true" }),
      h("span", null, lead, rest ? h("span", { class: "resto" }, rest) : null))
  }
  // «lead»: dove finisce la parola-chiave, come espressione regolare sull'inizio della frase.
  function statoLungo(tag, color, shape, text, lead) {
    const m = lead.exec(text)
    const head = m ? m[0] : text
    return statoLead(tag, color, shape, head, text.slice(head.length))
  }
  // Dove finisce la parola-chiave di ogni riga di «Prima di mandare» (le chiavi sono quelle di previewLines).
  const PREVIEW_LEAD = {
    iban: /^[^:]+/,
    recent: /^[^.]+/,
    assembly: /^(?:Manca(?:no)? solo \d+ giorn[io]|[^,]+)/,
    deadline: /^[^,.:]+/,
    limit: /^[^:]+/,
    whatsApp: /^[^:]+/,
  }
  const SENDING_LEAD = /^[^:.]+/
  // L'indirizzo in un testo lungo si spezza dopo una barra, non a metà di una parola: un «wbr» dopo ogni barra sola.
  function breakable(text) {
    return text.split(/(https?:\/\/\S+)/).map((part, i) => {
      if (i % 2 === 0) return part
      const out = []
      let chunk = ""
      for (let k = 0; k < part.length; k++) {
        chunk += part[k]
        if (part[k] === "/" && part[k - 1] !== "/" && part[k + 1] !== "/" && k + 1 < part.length) {
          out.push(chunk, h("wbr"))
          chunk = ""
        }
      }
      out.push(chunk)
      return out
    })
  }
  function memberStato(member, tag) {
    const [word, color, shape] = STATUS[member.status] || STATUS.notInGoodStanding
    return stato(tag || "span", color, shape, member.status === "paidAhead" ? word + (state.view.year + 1) : word)
  }
  function fullName(member) {
    return (member.firstName + " " + member.lastName).trim()
  }
  function norm(text) {
    return String(text).normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase()
  }
  function tokens(text) {
    return norm(text).split(/\s+/).filter(Boolean)
  }
  function capital(text) {
    return text.charAt(0).toUpperCase() + text.slice(1)
  }
  function newKey() {
    const bytes = new Uint8Array(16)
    crypto.getRandomValues(bytes)
    return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("")
  }
  function lastQuota(member) {
    const p = member.payments.find((payment) => payment.status !== "cancelled")
    if (!p) return "Nessuna quota registrata"
    const how = p.method === "register" ? METHOD.register : METHOD[p.method] + (p.date ? " del " + dmy(p.date) : "")
    return "Vale per " + p.validYear + " · " + how + (p.status === "pendingTreasurer" ? " · in attesa del tesoriere" : "")
  }

  // --- Le chiamate al motore, con l'attesa: sotto 1 secondo niente, poi il tasto spento, oltre 8 secondi l'avviso.
  // Il secondo tocco non parte mai, nemmeno prima del secondo: lo ferma «busy».
  function isOffline(error) {
    return navigator.onLine === false || /network|connection|HTTP 0|failed to fetch/i.test(String((error && error.message) || error))
  }
  function call(name, arg, opts) {
    if (state.busy) return
    const run = window.google && window.google.script && window.google.script.run
    if (navigator.onLine === false || !run) return opts.fail({ offline: navigator.onLine === false })
    state.busy = true
    const button = opts.button
    const label = button && button.textContent
    const t1 = setTimeout(() => {
      if (!button) return
      button.disabled = true
      button.textContent = opts.wait || "Un attimo…"
    }, 1000)
    const t8 = setTimeout(() => { if (opts.slot) opts.slot.textContent = opts.slow || SLOW }, 8000)
    const done = () => {
      clearTimeout(t1)
      clearTimeout(t8)
      state.busy = false
      if (button) { button.disabled = false; button.textContent = label }
      if (opts.slot) opts.slot.textContent = ""
    }
    run
      .withSuccessHandler((result) => {
        done()
        if (result && result.kind === "noAccess") return showNoAccess(result.email)
        opts.ok(result || {})
      })
      .withFailureHandler((error) => {
        done()
        opts.fail({ offline: isOffline(error) })
      })[name](arg)
  }
  function slowSlot() {
    return h("p", { class: "small", "aria-live": "polite" })
  }
  function errorSlot(id) {
    return h("p", { class: "errore", id, "aria-live": "polite" })
  }

  // --- Lo schermo
  function show(nodes, focus) {
    $main.replaceChildren(...nodes.flat(Infinity).filter(Boolean))
    $piede.hidden = !state.view || !$piede.childElementCount
    $sei.hidden = true
    window.scrollTo(0, 0)
    if (focus) {
      // «status»: la riga dell'esito appena scritta, cercata dopo la ricostruzione; cercata prima, era quella vecchia,
      // fuori dalla pagina, e il fuoco finiva nel vuoto (trovato con la revisione di TSd).
      const target = focus === true ? $main.querySelector("h1") : focus === "status" ? $main.querySelector('[role="status"]') : focus
      if (!target) return
      if (!/^(INPUT|TEXTAREA|SELECT|BUTTON|A)$/.test(target.tagName)) target.setAttribute("tabindex", "-1")
      target.focus()
    }
  }
  function back(onclick) {
    return h("button", { type: "button", class: "indietro", onclick }, "‹ Indietro")
  }
  // Ciò che in «Oggi» è in rosso: le condivisioni fuori dall'elenco, gli adempimenti in ritardo, le registrazioni
  // ferme, i numeri che non arrivano alla Riservata, la copia del libro soci non riuscita; da T5 l'invio in pausa e
  // le mail non partite; da T11a le mail tornate indietro da correggere.
  function attentionCount(v) {
    const d = v.dashboard
    let n = d.access ? d.access.sharing.length : 0
    n += lateDeadlines(d.deadlines).length
    if (d.lastRecording && d.lastRecording.daysAgo > LAST_RECORDING_DAYS) n++
    if (publicationWarning(d.publication)) n++
    if (registerWarning(d.register)) n++
    if (bouncedToFix(d.bounced).length) n++
    return n + sendingAttention(v.sending)
  }
  function tabs(current) {
    if (!state.view) return null
    const tab = (name, label, open, extra) =>
      h("button", { type: "button", "aria-current": current === name ? "page" : null, onclick: () => open(true) }, label, extra)
    // Ciò che è da guardare si vede anche da Soci: parola e forma, non solo il colore.
    const n = attentionCount(state.view)
    // Su una riga sua, sotto «Oggi»: il punto lo legge solo il lettore di schermo, così a capo non resta appeso.
    const todo = n ? [h("span", { class: "vh" }, " · "), stato("span", "warn", "tri", n + " da guardare")] : null
    // Da TSd «Oggi» per prima: la pagina si apre lì.
    return h("nav", { class: "sezioni", "aria-label": "Sezioni della segreteria" }, tab("oggi", "Oggi", showOggi, todo), tab("soci", "Soci", showSoci), tab("pagamenti", "Pagamenti", showPagamenti), tab("messaggi", "Messaggi", showMessaggi))
  }
  // «Sei [nome] · Cambia» e «Registri come [nome] · Cambia»: il punto va col tasto, così a capo non resta appeso al nome.
  function changeWho(onclick) {
    return h("span", { class: "cambia" }, h("span", { "aria-hidden": "true" }, "·"), h("button", { type: "button", class: "collegamento", onclick }, "Cambia"))
  }
  // Sull'account condiviso, sotto il marchio di Soci e di Oggi.
  function showSei(then) {
    const names = state.view.names
    if (names.length < 2) return
    $sei.replaceChildren("Sei " + state.person, changeWho(() => showWho(names, then, then)))
    $sei.hidden = false
  }
  function dati(rows) {
    return h("dl", { class: "dati" }, rows.map(([term, value]) => [h("dt", null, term), h("dd", null, value)]))
  }

  function setView(view) {
    state.view = view
    state.person = view.person
    state.keys = view.members.map((m) => norm(m.lastName + " " + m.firstName + " " + m.number))
    state.soci = null
    const url = /^https:\/\//.test(view.instructionsUrl) ? view.instructionsUrl : ""
    $piede.replaceChildren(...(url ? [h("a", { href: url, target: "_blank", rel: "noopener" }, "Istruzioni della segreteria")] : []))
  }
  function matches(index, query) {
    return query.every((t) => state.keys[index].includes(t))
  }

  // --- L'apertura
  function showLoading() {
    show([h("h1", null, "Segreteria"), h("p", { class: "sub", role: "status" }, "Sto aprendo la segreteria…"), h("div", { class: "scheletro", "aria-hidden": "true" }, h("i"), h("i"), h("i"))])
  }
  function open(then) {
    call("officeOpen", state.person, {
      ok: (r) => {
        if (r.kind === "whoAreYou") return showWho(r.names, then)
        if (r.kind !== "ok") return showOpenError(r.message || "La segreteria non si è aperta. Tocca «Riprova».", then)
        setView(r.view)
        if (then) then()
        else showOggi(false)
      },
      fail: (e) => showOpenError(e.offline ? OFFLINE : "La segreteria non si è aperta: Google non ha risposto. Tocca «Riprova».", then),
    })
  }
  function showOpenError(message, then) {
    const retry = h("button", { type: "button", class: "btn", onclick: () => { showLoading(); open(then) } }, "Riprova")
    show([h("h1", null, "Segreteria"), stato("p", "bad", "tri", message), retry, h("p", { class: "small" }, "Se non si apre nemmeno al secondo tentativo, scrivi a " + KEEPER + ".")], true)
  }
  function showNoAccess(email) {
    state.view = null
    state.draft = null
    show([h("h1", null, "Non hai accesso a quest'area."), h("p", null, noAccessText(email || ""))], true)
  }
  function showWho(names, then, onBack) {
    const choose = (name) => () => {
      // Un'altra persona è un altro arrivo (TSd): i gruppi ripartono chiusi, e «In attesa del tesoriere» si apre solo a
      // chi può confermare, non perché era aperto alla persona di prima.
      if (name !== state.person) state.groups = {}
      savePerson(name)
      state.person = name
      showLoading()
      open(then)
    }
    show([
      onBack ? back(onBack) : null,
      h("h1", null, "Chi sei?"),
      h("p", { class: "sub" }, "L'account è condiviso: il tuo nome va in «registrato da».", h("span", { class: "small sotto" }, "Me lo ricordo su questo telefono. Se non ci riesco, te lo chiedo di nuovo.")),
      names.map((name) => h("button", { type: "button", class: "btn sec", onclick: choose(name) }, name)),
    ], true)
  }

  // I quattro numeri e il totale: in Soci e in «Oggi», uguali.
  function countsBlock(v) {
    const c = v.counts
    const number = (n, color, label) => h("div", { class: "card" }, h("b", { class: color }, String(n)), label)
    return [
      h("div", { class: "numeri" },
        number(c.inGoodStanding, "ok", "In regola"),
        number(c.dueForRenewal, "warn", "Da rinnovare"),
        number(c.notInGoodStanding, "bad", "Non in regola"),
        number(c.paidAhead, "ok", "Già in regola per il " + (v.year + 1))),
      h("p", { class: "totale" }, "Soci non receduti: " + c.members + " · receduti: " + c.left),
    ]
  }

  // --- Soci: l'elenco si costruisce una volta per vista; la ricerca e i filtri accendono e spengono le righe.
  function buildSoci() {
    const v = state.view
    const items = v.members.map((m) => h("li", null,
      h("button", { type: "button", class: "socio", "data-numero": m.number, onclick: () => { state.memberBack = null; showMember(m.number) } },
        h("span", { class: "socio-testa" }, h("span", { class: "socio-nome" }, fullName(m) + " · n. " + m.number), memberStato(m)),
        h("span", { class: "socio-dati" }, lastQuota(m)))))
    const count = (status) => v.members.filter((m) => m.status === status).length
    const filters = [["all", "Tutti", v.members.length], ["inGoodStanding", "In regola", count("inGoodStanding")], ["dueForRenewal", "Da rinnovare", count("dueForRenewal")]]
    const empty = h("p", { hidden: true })
    const found = h("p", { class: "vh", "aria-live": "polite" })
    const search = h("input", { type: "search", id: "cerca", autocomplete: "off", enterkeyhint: "search", "aria-describedby": "cerca-aiuto", value: state.query })
    const chips = filters.map(([filter, label, n]) => {
      const chip = h("button", { type: "button", "aria-pressed": String(state.filter === filter) }, label + " (" + n + ")")
      chip.addEventListener("click", () => {
        state.filter = filter
        for (const other of chips) other.setAttribute("aria-pressed", String(other === chip))
        apply()
      })
      return chip
    })
    function apply() {
      const query = tokens(state.query)
      let shown = 0
      items.forEach((li, i) => {
        const visible = (state.filter === "all" || v.members[i].status === state.filter) && matches(i, query)
        li.hidden = !visible
        if (visible) shown++
      })
      const text = state.query.trim()
      empty.hidden = shown > 0
      const filter = filters.find((f) => f[0] === state.filter)
      empty.textContent = emptySearchText(text, state.filter === "all" || !filter ? "" : filter[1])
      found.textContent = shown === 1 ? "1 socio" : shown + " soci"
    }
    search.addEventListener("input", () => { state.query = search.value; apply() })
    const nodes = [
      h("h1", null, "Soci"),
      countsBlock(v),
      h("p", { class: "small" }, "Chi è in regola si calcola dai pagamenti registrati: nessuno lo scrive a mano."),
      h("button", { type: "button", class: "btn", onclick: () => startDraft(null, () => showSoci(true)) }, "Registra un pagamento"),
      // Si usa poche volte l'anno: secondario, sotto l'unico tasto pieno (flusso E, punto 0).
      h("button", { type: "button", class: "btn sec", onclick: () => showScrivi({ from: "soci" }) }, "Scrivi ai soci"),
      h("div", { class: "campo" },
        h("label", { for: "cerca" }, "Cerca un socio"),
        h("p", { class: "hint", id: "cerca-aiuto" }, "Per cognome, nome o numero socio"),
        search),
      h("div", { class: "filtri", role: "group", "aria-label": "Quali soci" }, chips),
      found,
      h("ul", { class: "elenco" }, items),
      empty,
    ]
    apply()
    return nodes
  }
  function showSoci(focus) {
    if (!state.soci) state.soci = buildSoci()
    show([tabs("soci"), ...state.soci], focus)
    showSei(() => showSoci(true))
  }

  // --- La scheda del socio
  function showMember(number, message) {
    const v = state.view
    const m = v.members.find((x) => x.number === number)
    if (!m) return showSoci(true)
    const type = { producer: "Professionista", supporter: "Sostenitore" }[m.type] || "Non indicato"
    const rows = [["Numero", m.number], ["Mail", m.email || "Nessuna"], ["Telefono", m.phone || "Nessuno"], ["Tipo", type], ["Ammesso il", dmy(m.admittedOn) || "Non indicato"]]
    if (m.leftOn) rows.push(["Receduto il", dmy(m.leftOn)])
    const note = h("p", { class: "stato ok", role: "status" }, message ? [h("span", { class: "dot pieno", "aria-hidden": "true" }), message] : null)
    show([
      back(() => {
        const elsewhere = state.memberBack
        state.memberBack = null
        if (elsewhere) return elsewhere()
        showSoci(false)
        const card = $main.querySelector('[data-numero="' + CSS.escape(number) + '"]')
        if (card) { card.scrollIntoView({ block: "center" }); card.focus() }
      }),
      h("h1", null, fullName(m)),
      memberStato(m, "p"),
      dati(rows),
      message ? note : null,
      h("button", { type: "button", class: "btn", onclick: () => startDraft(m, () => showMember(number)) }, "Registra un pagamento per " + m.firstName),
      linkSection(m),
      h("h2", null, "Pagamenti"),
      m.payments.length ? m.payments.map((p) => paymentCard(p, m)) : h("p", null, "Nessun pagamento registrato."),
    ], message ? note : true)
  }
  // --- I link personali (T9): tre tasti nella scheda del socio. Ogni volta il link è nuovo, perché in chiaro non si
  // conserva: passa di qui solo nel messaggio per WhatsApp, e resta sullo schermo finché non si esce dalla scheda.
  function linkSection(m) {
    const err = errorSlot("errore-link")
    const slot = slowSlot()
    const out = h("div", { class: "messaggio-link" })
    const input = { person: state.person, memberNumber: m.number }
    const failed = (e) => fieldError(err, null, e.offline ? OFFLINE : LINK_UNSURE)
    const refused = (r) => fieldError(err, null, r.message || "Non è andata: riprova fra un momento.")
    const actions = []
    const left = m.status === "left"
    if (!left && m.email)
      actions.push(h("button", { type: "button", class: "btn sec", "aria-describedby": "titolo-link", onclick: (e) => {
        err.textContent = ""
        call("officeSendLink", input, {
          button: e.currentTarget, slot, wait: "Mando…",
          ok: (r) => {
            if (r.kind !== "done") return refused(r)
            setView(r.view)
            showMember(m.number, linkSentText(m.email))
          },
          fail: failed,
        })
      } }, "Manda il link"))
    if (!left)
      actions.push(h("button", { type: "button", class: "btn sec", "aria-describedby": "titolo-link", onclick: (e) => {
        err.textContent = ""
        call("officeWhatsAppLink", input, {
          button: e.currentTarget, slot, wait: "Preparo…",
          ok: (r) => {
            if (r.kind !== "message") return refused(r)
            setView(r.view)
            showWhatsAppText(out, m, r.text)
          },
          fail: failed,
        })
      } }, "Copia il messaggio per WhatsApp"))
    actions.push(h("button", { type: "button", class: "btn sec stacco", "aria-describedby": "titolo-link", onclick: () => showRetireLinks(m) }, "Ritira i link"))
    return h("section", { class: "link", "aria-labelledby": "titolo-link" },
      h("h2", { id: "titolo-link" }, "Link per la Bussola"),
      left ? h("p", { class: "small" }, "Non è più fra i soci: il link non si manda.") : null,
      !left && !m.email ? h("p", { class: "small" }, noEmailLinkText(m.firstName)) : null,
      h("div", { class: "azioni" }, actions),
      err, slot, out)
  }
  // Il messaggio compare in un campo che si seleziona. La copia si prova subito, ma dopo una chiamata al motore il
  // browser può rifiutarla: il testo resta lì, con «Copia». «opts»: il suffisso degli id, quando i messaggi sono più
  // d'uno sulla stessa schermata («Da sentire su WhatsApp»), e la frase sotto.
  function showWhatsAppText(out, m, text, opts) {
    const o = opts || {}
    const id = "messaggio-whatsapp" + (o.suffix || "")
    const statusId = "esito-copia" + (o.suffix || "")
    const area = h("textarea", { id, readonly: true, rows: "12", "aria-describedby": statusId })
    area.value = text
    // L'esito della copia e a chi mandarlo sono ciò che conta dopo il tocco: testo pieno, non una nota.
    const status = h("p", { id: statusId, role: "status" })
    const copy = h("button", { type: "button", class: o.mini ? "btn mini" : "btn", onclick: () => copyText(area, copy, status, false) }, "Copia")
    out.replaceChildren(
      h("div", { class: "campo" }, h("label", { for: id }, "Il messaggio per " + m.firstName), area),
      copy, status,
      h("p", null, o.after || "Mandalo a " + m.firstName + " in privato, su WhatsApp. Il link è solo suo, e vale da adesso."))
    copyText(area, copy, status, true)
  }
  // «quiet»: il tentativo fatto da sé, subito dopo la chiamata; se non riesce non è un errore, c'è il tasto «Copia».
  // «copied»: la frase quando riesce; di partenza quella di WhatsApp.
  function copyText(area, button, status, quiet, copied) {
    const say = (text, color, shape) => {
      status.className = color ? "stato " + color : ""
      status.replaceChildren(...(shape ? [h("span", { class: shape, "aria-hidden": "true" })] : []), text)
    }
    const done = () => {
      button.textContent = "Copiato"
      button.setAttribute("data-state", "copied")
      say(copied || "Messaggio copiato: incollalo in WhatsApp.", "ok", "dot pieno")
      setTimeout(() => { button.textContent = "Copia"; button.removeAttribute("data-state") }, 2000)
    }
    const byHand = () => {
      if (quiet) { say("Tocca «Copia», poi incollalo in WhatsApp."); return }
      area.focus()
      area.select()
      say(COPY_BY_HAND, "warn", "tri")
    }
    // Dentro la cornice di Google gli appunti possono essere chiusi: allora si prova col comando di una volta.
    const oldWay = () => {
      if (quiet) return byHand()
      let ok = false
      area.focus()
      area.select()
      try { ok = document.execCommand("copy") } catch (e) { ok = false }
      if (ok) done()
      else byHand()
    }
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(area.value).then(done, oldWay)
      else oldWay()
    } catch (e) { oldWay() }
  }
  function showRetireLinks(m) {
    const general = errorSlot("errore-generale")
    const slot = slowSlot()
    const button = h("button", { type: "button", class: "btn", onclick: () => {
      general.textContent = ""
      call("officeRetireLinks", { person: state.person, memberNumber: m.number }, {
        button, slot, wait: "Ritiro…",
        ok: (r) => {
          if (r.kind !== "done") return fieldError(general, null, r.message || "Non è andata: riprova fra un momento.")
          setView(r.view)
          showMember(m.number, linksRetiredText(fullName(m)))
        },
        fail: changeFailed(general, "ritirato"),
      })
    } }, "Sì, ritira i link")
    show([
      back(() => showMember(m.number)),
      h("h1", null, "Vuoi ritirare i link di " + fullName(m) + "?"),
      h("p", null, RETIRE_WARNING),
      h("p", { class: "small" }, "Smettono di valere tutti i link che ha ricevuto, e i telefoni che si ricordavano del socio non entrano più. Usalo se un link è finito a qualcun altro."),
      general, button, slot,
      h("button", { type: "button", class: "btn sec", onclick: () => showMember(m.number) }, "No, torna alla scheda"),
    ], true)
  }
  function paymentCard(p, m) {
    const id = "pagamento-" + p.id
    const rows = [["Vale per", "il " + p.validYear], ["Importo", euro(p.amount)], ["Data", dmy(p.date) || "Senza data"], ["Modo", METHOD_NAME[p.method] || p.method]]
    if (p.method === "transfer") rows.push(["Riferimento", p.reference || "Nessuno"])
    if (p.method === "cash") rows.push(["Chi incassa", p.collectedBy || "Non indicato"])
    const by = p.recordedBy ? "Registrato da " + p.recordedBy + (p.recordedOn ? " il " + dmy(p.recordedOn) : "") : p.recordedOn ? "Registrato il " + dmy(p.recordedOn) : ""
    const canAct = state.view.canRecord && p.status !== "cancelled"
    const after = (message) => (r) => {
      if (r.kind === "done") { setView(r.view); return showMember(m.number, message(r)) }
      showMember(m.number)
      fieldError($main.querySelector("#errore-generale") || errorSlot("errore-generale"), null, r.message || "Non è andata: riprova fra un momento.")
    }
    const actions = [...confirmActions(p, m ? fullName(m) : "", after)]
    if (canAct) actions.push(
      h("button", { type: "button", class: "btn mini sec", "aria-describedby": id, onclick: () => showCancel(m, p) }, "Annulla il pagamento"),
      h("button", { type: "button", class: "btn mini sec", "aria-describedby": id, onclick: () => showChangeYear(m, p) }, "Cambia l'anno"))
    return h("article", { class: "card", "aria-labelledby": id },
      h("h3", { id }, p.id),
      p.status === "cancelled" ? stato("p", "muto", "linea", "Annullato") : null,
      p.status === "pendingTreasurer" ? stato("p", "warn", "dot mezzo", "In attesa del tesoriere") : null,
      cashStato(p),
      dati(rows),
      by ? h("p", { class: "small" }, by) : null,
      p.note ? h("p", { class: "nota" }, p.note) : null,
      actions.length ? h("div", { class: "azioni" }, actions) : null)
  }
  // I contanti: ricevuti, o ancora da consegnare a chi può confermare.
  function cashStato(p) {
    if (p.method !== "cash" || p.status === "cancelled") return null
    return p.cashReceivedOn ? stato("p", "ok", "dot pieno", "Contanti ricevuti il " + dmy(p.cashReceivedOn)) : stato("p", "warn", "dot", "Contanti da consegnare")
  }
  // «Conferma» e «Ricevuti»: solo con «può confermare pagamenti»; «Conferma» mai su un pagamento registrato da sé.
  // «after(message)» dà il gestore dell'esito, con la frase da mostrare.
  function confirmActions(p, name, after, prefix) {
    const v = state.view
    const actions = []
    if (!v.canConfirm || p.status === "cancelled") return actions
    const id = (prefix || "pagamento-") + p.id
    const label = p.id + (name ? " di " + name : "")
    if (p.status === "pendingTreasurer" && p.recordedBy !== state.person)
      actions.push(h("button", { type: "button", class: "btn mini", "aria-describedby": id, onclick: (e) => {
        call("officeConfirmPayment", { person: state.person, paymentId: p.id }, {
          button: e.currentTarget, wait: "Confermo…",
          ok: after(() => "Pagamento " + label + " confermato: conta da adesso."),
          fail: changeFailedTo(after, "confermato"),
        })
      } }, "Conferma"))
    if (p.method === "cash" && !p.cashReceivedOn)
      actions.push(h("button", { type: "button", class: "btn mini sec", "aria-describedby": id, onclick: (e) => {
        call("officeCashReceived", { person: state.person, paymentId: p.id }, {
          button: e.currentTarget, wait: "Segno…",
          ok: after(() => "Contanti di " + label + " ricevuti."),
          fail: changeFailedTo(after, "segnato"),
        })
      } }, "Ricevuti"))
    return actions
  }
  function changeFailedTo(after, what) {
    return (e) => after(() => "")({ kind: "failed", message: e.offline ? OFFLINE : "Non siamo sicuri che sia stato " + what + ". Riprova: se è già fatto, non cambia niente." })
  }
  function paymentLine(p, m) {
    return p.id + " · " + fullName(m) + " · " + euro(p.amount) + " per il " + p.validYear + (p.date ? " · " + METHOD[p.method] + " del " + dmy(p.date) : "")
  }
  function reasonField(err) {
    return h("textarea", { id: "motivo", rows: "3", required: true, "aria-describedby": err.id })
  }
  function fieldError(err, input, message) {
    err.textContent = message
    if (input) { input.setAttribute("aria-invalid", "true"); input.focus() }
  }
  // L'esito di «Annulla» e di «Cambia l'anno»: la vista si aggiorna e si torna alla scheda.
  function changed(m, inputs, general, message) {
    return (r) => {
      if (r.kind === "done") { setView(r.view); return showMember(m.number, message(r)) }
      if (r.kind === "invalid" && inputs[r.field]) return fieldError(inputs[r.field][1], inputs[r.field][0], r.message)
      fieldError(general, null, r.message || "Non è andata: riprova fra un momento.")
    }
  }
  function changeFailed(general, what) {
    return (e) => fieldError(general, null, e.offline ? OFFLINE : "Non siamo sicuri che sia stato " + what + ". Riprova: se è già fatto, non cambia niente.")
  }
  function showCancel(m, p) {
    const err = errorSlot("errore-motivo")
    const general = errorSlot("errore-generale")
    const reason = reasonField(err)
    const slot = slowSlot()
    const button = h("button", { type: "submit", class: "btn" }, "Sì, annulla questo pagamento")
    const form = h("form", { novalidate: true, onsubmit: (e) => {
      e.preventDefault()
      err.textContent = general.textContent = ""
      const text = reason.value.trim()
      if (!text) return fieldError(err, reason, "Scrivi il motivo: resta nel registro accanto al pagamento.")
      call("officeCancelPayment", { person: state.person, paymentId: p.id, reason: text }, {
        button, slot,
        ok: changed(m, { reason: [reason, err] }, general, () => "Pagamento " + p.id + " annullato."),
        fail: changeFailed(general, "annullato"),
      })
    } },
      h("div", { class: "campo" }, h("label", { for: "motivo" }, "Motivo (obbligatorio)"), reason, err),
      general, button, slot,
      h("button", { type: "button", class: "btn sec", onclick: () => showMember(m.number) }, "No, torna alla scheda"))
    show([back(() => showMember(m.number)), h("h1", null, "Vuoi annullare questo pagamento?"), h("p", null, paymentLine(p, m)), h("p", { class: "small" }, "Resta nel registro, segnato come annullato, e non conta più."), form], true)
  }
  function showChangeYear(m, p) {
    const v = state.view
    const years = []
    for (let y = v.year - 1; y <= v.year + 2; y++) years.push(y)
    if (!years.includes(p.validYear)) years.unshift(p.validYear)
    const errYear = errorSlot("errore-anno")
    const err = errorSlot("errore-motivo")
    const general = errorSlot("errore-generale")
    const year = h("select", { id: "anno", "aria-describedby": errYear.id }, years.map((y) => h("option", { value: y, selected: y === p.validYear }, String(y))))
    const reason = reasonField(err)
    const slot = slowSlot()
    const button = h("button", { type: "submit", class: "btn" }, "Cambia l'anno")
    const form = h("form", { novalidate: true, onsubmit: (e) => {
      e.preventDefault()
      errYear.textContent = err.textContent = general.textContent = ""
      const chosen = Number(year.value)
      if (chosen === p.validYear) return fieldError(errYear, year, "Scegli un anno diverso dal " + p.validYear + ".")
      const text = reason.value.trim()
      if (!text) return fieldError(err, reason, "Scrivi il motivo: resta nel registro accanto al pagamento.")
      call("officeChangeYear", { person: state.person, paymentId: p.id, validYear: chosen, reason: text }, {
        button, slot,
        ok: changed(m, { reason: [reason, err], validYear: [year, errYear] }, general, () => "Ora il pagamento " + p.id + " vale per il " + chosen + "."),
        fail: changeFailed(general, "cambiato"),
      })
    } },
      h("div", { class: "campo" }, h("label", { for: "anno" }, "Vale per l'anno"), year, errYear),
      h("div", { class: "campo" }, h("label", { for: "motivo" }, "Motivo (obbligatorio)"), reason, err),
      general, button, slot)
    show([back(() => showMember(m.number)), h("h1", null, "Cambia l'anno"), h("p", null, paymentLine(p, m)), form], true)
  }

  // --- Registra un pagamento: una schermata, sei campi. Ciò che si scrive resta in «draft» finché non è registrato.
  // «prefill»: da una riga della banca in «Da abbinare», importo, data e riferimento già scritti.
  function startDraft(member, onBack, prefill) {
    const v = state.view
    const pre = prefill || {}
    state.draft = {
      requestKey: "",
      keyFor: "",
      member: member ? { number: member.number, name: fullName(member) } : null,
      noMember: false,
      search: "",
      amount: pre.amount !== undefined ? String(pre.amount) : String(v.amount),
      method: "transfer",
      date: pre.date || v.today,
      reference: pre.reference || "",
      collectedBy: v.person,
      note: "",
      back: onBack,
    }
    showForm()
  }
  // La chiave vale per i dati della bozza: «Riprova» con gli stessi dati non duplica; dati cambiati sono un pagamento
  // nuovo, che se il primo è entrato si ferma al possibile doppione. Con la stessa chiave il motore non li accetta.
  function paymentInput(d) {
    const input = {
      requestKey: "",
      person: state.person,
      memberNumber: d.member ? d.member.number : "",
      amount: d.amount.trim(),
      method: d.method,
      date: d.date,
      reference: d.method === "transfer" ? d.reference.trim() : "",
      collectedBy: d.method === "cash" ? d.collectedBy.trim() : "",
      note: d.note.trim(),
      notADuplicate: false,
    }
    const data = JSON.stringify(input)
    if (data !== d.keyFor) {
      d.requestKey = newKey()
      d.keyFor = data
    }
    input.requestKey = d.requestKey
    return input
  }
  function offlinePayment(d) {
    return d.method === "cash"
      ? "Qui non c'è connessione. Scrivi una ricevuta di carta (numero socio, importo, data, chi ha incassato) e consegnala al tesoriere, che la registra."
      : "Non c'è connessione. Il pagamento non è stato registrato. Tienilo da parte e riprova."
  }
  function showForm(invalid) {
    const d = state.draft
    const v = state.view
    const errs = {}
    const err = (name) => (errs[name] = errorSlot("errore-" + name))
    const inputs = {}
    const bind = (name, input, key) => {
      inputs[name] = input
      input.addEventListener("input", () => { d[key] = input.value; input.removeAttribute("aria-invalid"); errs[name].textContent = "" })
      return input
    }
    err("member"); err("amount"); err("date"); err("reference"); err("collectedBy"); err("note"); err("payment")

    // Il socio: si cerca per cognome o numero e si sceglie; oppure «Registra senza socio».
    const socio = h("div", { class: "campo" })
    function renderSocio(focusAfter) {
      if (d.member || d.noMember) {
        const change = h("button", { type: "button", class: "btn mini sec", onclick: () => { d.member = null; d.noMember = false; renderSocio(true) } }, d.member ? "Cambia socio" : "Cambia")
        socio.replaceChildren(
          h("p", { class: "etichetta" }, "Socio"),
          h("p", { class: "scelto" }, d.member ? d.member.name + " · numero " + d.member.number : "Senza socio: va in «Da abbinare»."),
          change, errs.member)
        inputs.member = change
        if (focusAfter) change.focus()
        return
      }
      const search = h("input", { type: "search", id: "socio", autocomplete: "off", "aria-describedby": "socio-aiuto errore-member", value: d.search })
      const list = h("ul", { class: "proposte" })
      const none = h("p", { "aria-live": "polite" })
      const noMember = h("button", { type: "button", class: "btn mini sec", hidden: true, onclick: () => { d.noMember = true; errs.member.textContent = ""; renderSocio(true) } }, "Registra senza socio")
      const update = () => {
        const query = tokens(d.search)
        const found = query.length ? v.members.filter((m, i) => matches(i, query)).slice(0, 8) : []
        list.replaceChildren(...found.map((m) => h("li", null, h("button", { type: "button", class: "proposta", onclick: () => {
          d.member = { number: m.number, name: fullName(m) }
          d.search = ""
          errs.member.textContent = ""
          renderSocio(true)
        } }, fullName(m) + " · numero " + m.number))))
        const nobody = query.length > 0 && found.length === 0
        none.textContent = nobody ? "Nessun socio con «" + d.search.trim() + "». Prova col numero socio o solo col cognome. Se non è un socio, registra senza socio." : ""
        noMember.hidden = !nobody
      }
      search.addEventListener("input", () => { d.search = search.value; search.removeAttribute("aria-invalid"); errs.member.textContent = ""; update() })
      socio.replaceChildren(
        h("label", { for: "socio" }, "Socio"),
        h("p", { class: "hint", id: "socio-aiuto" }, "Cerca per cognome o numero socio, poi sceglilo dall'elenco."),
        search, list, none, noMember, errs.member)
      inputs.member = search
      update()
      if (focusAfter) search.focus()
    }
    renderSocio(false)

    const amount = bind("amount", h("input", { type: "text", id: "importo", inputmode: "decimal", autocomplete: "off", "aria-describedby": "errore-amount", value: d.amount }), "amount")
    const date = bind("date", h("input", { type: "date", id: "data", "aria-describedby": "data-aiuto errore-date", value: d.date }), "date")
    // La data che si sbaglia di più è quella di oggi al posto di quella della contabile.
    const dateHelp = (m) => (m === "cash" ? "Il giorno in cui hai incassato." : "Quella scritta sulla contabile, non quella di oggi.")
    const dateHint = h("p", { class: "hint", id: "data-aiuto" }, dateHelp(d.method))
    const reference = bind("reference", h("input", { type: "text", id: "riferimento", autocomplete: "off", "aria-describedby": "riferimento-aiuto errore-reference", value: d.reference }), "reference")
    const collectedBy = bind("collectedBy", h("input", { type: "text", id: "incassa", autocomplete: "off", "aria-describedby": "incassa-aiuto errore-collectedBy", value: d.collectedBy }), "collectedBy")
    const note = bind("note", h("textarea", { id: "note", rows: "2", "aria-describedby": "errore-note" }, d.note), "note")
    const referenceBox = h("div", { class: "campo", hidden: d.method !== "transfer" },
      h("label", { for: "riferimento" }, "Riferimento del bonifico"), h("p", { class: "hint", id: "riferimento-aiuto" }, "ad esempio 8841"), reference, errs.reference)
    const cashBox = h("div", { class: "campo", hidden: d.method !== "cash" },
      h("label", { for: "incassa" }, "Chi incassa"),
      h("p", { class: "hint", id: "incassa-aiuto" }, "Contanti a un raduno: chi incassa e non è della segreteria scrive una ricevuta di carta (numero socio, importo, data, chi ha incassato) e la dà al tesoriere, che la registra."),
      collectedBy, errs.collectedBy)
    const method = (value, label) => h("label", { class: "scelta" },
      h("input", { type: "radio", name: "metodo", value, checked: d.method === value, onchange: () => {
        d.method = value
        referenceBox.hidden = value !== "transfer"
        cashBox.hidden = value !== "cash"
        dateHint.textContent = dateHelp(value)
        errs.payment.textContent = ""
      } }), label)

    const slot = slowSlot()
    const button = h("button", { type: "submit", class: "btn" }, "Continua")
    const setError = (field, message) => {
      const name = errs[field] && field !== "payment" ? field : "payment"
      fieldError(errs[name], name === "payment" ? null : inputs[name], message)
    }
    const form = h("form", { novalidate: true, onsubmit: (e) => {
      e.preventDefault()
      for (const name in errs) errs[name].textContent = ""
      if (!d.member && !d.noMember) return setError("member", "Scegli il socio dall'elenco: cerca per cognome o numero socio. Se non è un socio, registra senza socio.")
      call("officePreview", paymentInput(d), {
        button, slot,
        ok: (r) => {
          if (r.kind === "preview") return showSummary(r)
          if (r.kind === "invalid") return setError(r.field, r.message)
          setError("payment", r.message || "Non è andata: riprova fra un momento.")
        },
        fail: (e) => setError("payment", e.offline ? offlinePayment(d) : "Google non ha risposto: non è stato registrato niente. Tocca di nuovo «Continua»."),
      })
    } },
      socio,
      h("div", { class: "campo" }, h("label", { for: "importo" }, "Importo"), h("div", { class: "euro" }, amount, h("span", { "aria-hidden": "true" }, "€")), errs.amount),
      h("fieldset", { class: "scelte" }, h("legend", null, "Come ha pagato"), method("transfer", "Bonifico"), method("cash", "Contanti")),
      h("div", { class: "campo" }, h("label", { for: "data" }, "Data"), dateHint, date, errs.date),
      referenceBox,
      cashBox,
      h("div", { class: "campo" }, h("label", { for: "note" }, "Note (facoltativa)"), note, errs.note),
      errs.payment, button, slot)
    show([back(() => { state.draft = null; d.back() }), h("h1", null, "Registra un pagamento"), form], true)
    if (invalid) setError(invalid.field, invalid.message)
  }

  // --- Il riepilogo, prima di salvare: al socio parte una mail.
  function showSummary(pv) {
    const d = state.draft
    const amount = euro(d.amount)
    const how = d.method === "transfer"
      ? "bonifico del " + dm(d.date) + (d.reference.trim() ? ", rif. " + d.reference.trim() : "")
      : "contanti del " + dm(d.date) + ", incassati da " + d.collectedBy.trim()
    let text
    if (!d.member) text = "Stai per registrare " + amount + " senza socio, " + how + ". Va in «Da abbinare»."
    else {
      text = "Stai per registrare " + amount + " da " + (pv.memberName || d.member.name) + ", " + how + ". Vale per il " + pv.validYear + ". "
      text += pv.pending ? "Il pagamento va in attesa del tesoriere: conta quando lo conferma." : pv.hasEmail ? "Al socio arriva una mail." : "Il socio non ha una mail: non parte niente."
    }
    const mail = !!d.member && !pv.pending && pv.hasEmail
    const general = errorSlot("errore-generale")
    const slot = slowSlot()
    const button = h("button", { type: "button", class: "btn", onclick: () => {
      general.textContent = ""
      record(paymentInput(d), button, slot, general, (field, message) => showForm({ field, message }))
    } }, mail ? "Registra e manda la mail" : "Registra")
    const names = state.view.names
    // Il nome va in «registrato da»: si legge prima di toccare «Registra».
    const as = names.length > 1 ? h("p", { class: "chi" }, "Registri come " + state.person, changeWho(() => showWho(names, () => {
      if (d.collectedBy === d.person) d.collectedBy = state.person
      showForm()
    }, () => showSummary(pv)))) : null
    show([
      h("h1", null, "Prima di registrare"),
      h("p", null, text),
      d.member && pv.leftOn ? stato("p", "warn", "tri", (pv.memberName || d.member.name) + " ha lasciato RAMI il " + dmy(pv.leftOn) + ".") : null,
      as,
      general, button, slot,
      h("button", { type: "button", class: "btn sec", onclick: () => showForm() }, "Torna indietro"),
    ], true)
    d.person = state.person
  }
  function record(input, button, slot, general, invalidField) {
    const d = state.draft
    call("officeRecordPayment", input, {
      button, slot, wait: "Sto registrando…",
      ok: (r) => {
        if (r.kind === "recorded") { setView(r.view); state.draft = null; return showOutcome(r) }
        if (r.kind === "duplicate") return showDuplicate(r)
        if (r.kind === "invalid") return invalidField(r.field, r.message)
        fieldError(general, null, r.message || NOT_SAVED)
      },
      fail: (e) => {
        fieldError(general, null, e.offline ? offlinePayment(d) : NOT_SAVED)
        button.textContent = "Riprova"
      },
    })
  }
  function showOutcome(r) {
    const [text, color, shape] = outcomeLine(r)
    const line = stato("p", color, shape, text)
    const member = r.view.members.find((m) => m.number === r.payment.memberNumber)
    const sent = member && member.email ? h("p", null, "Ho mandato la ricevuta a " + member.email + ".") : null
    const mail = { sent, noEmail: h("p", null, "Il socio non ha una mail: diglielo tu."), failed: stato("p", "bad", "tri", "La mail non è partita: avvisalo tu.") }[r.mail]
    show([
      h("h1", null, "Pagamento registrato"),
      line,
      mail,
      h("button", { type: "button", class: "btn", onclick: () => startDraft(null, () => showSoci(true)) }, "Registra un altro"),
      h("button", { type: "button", class: "btn sec", onclick: () => showSoci(true) }, "Torna ai soci"),
    ], true)
  }

  // --- Il possibile doppione: si ferma qui, e «È un altro pagamento» chiede una nota.
  function showDuplicate(r) {
    const d = state.draft
    const ex = r.existing
    const when = ex.recordedOn ? " il " + dm(ex.recordedOn) : ""
    const what = ex.method === "transfer" && ex.reference ? euro(ex.amount) + ", rif. " + ex.reference : euro(ex.amount) + " per il " + ex.validYear
    const text = "Questo pagamento sembra già registrato: " + r.memberName + ", " + what + ", registrato " + r.recordedByText + when + ". Non lo registro due volte."
    const leave = (cls) => h("button", { type: "button", class: cls, onclick: () => { state.draft = null; showSoci(true) } }, "Non registrare")
    const another = () => {
      const key = newKey()
      const err = errorSlot("errore-note")
      const general = errorSlot("errore-generale")
      const note = h("textarea", { id: "nota", rows: "2", "aria-describedby": "nota-aiuto errore-note" })
      const slot = slowSlot()
      const button = h("button", { type: "submit", class: "btn" }, "Registra")
      const form = h("form", { novalidate: true, onsubmit: (e) => {
        e.preventDefault()
        err.textContent = general.textContent = ""
        const text = note.value.trim()
        if (!text) return fieldError(err, note, "Scrivi una nota: perché è un altro pagamento.")
        const input = Object.assign(paymentInput(d), { requestKey: key, note: [d.note.trim(), text].filter(Boolean).join("\n"), notADuplicate: true })
        record(input, button, slot, general, (field, message) => (field === "note" ? fieldError(err, note, message) : showForm({ field, message })))
      } },
        h("p", null, "Lo registro per il " + r.yearIfAnother + "."),
        h("div", { class: "campo" }, h("label", { for: "nota" }, "Nota (obbligatoria)"), h("p", { class: "hint", id: "nota-aiuto" }, "ad esempio «quota di due anni»"), note, err),
        general, button, slot)
      show([h("h1", null, "Possibile doppione"), h("p", null, text), form, leave("btn sec")], note)
    }
    show([
      h("h1", null, "Possibile doppione"),
      h("p", { class: "avviso" }, h("strong", null, "Possibile doppione."), " " + text),
      leave("btn"),
      h("button", { type: "button", class: "btn sec", onclick: another }, "È un altro pagamento"),
    ], true)
  }

  // --- Un messaggio di esito in cima a una schermata, letto dal lettore di schermo.
  function statusLine(message) {
    return message ? h("p", { class: "stato ok", role: "status" }, h("span", { class: "dot pieno", "aria-hidden": "true" }), message) : null
  }
  function nameOf(number) {
    const m = state.view.members.find((x) => x.number === number)
    return m ? fullName(m) : ""
  }

  // --- Le scadenze: cosa, tipo e data, il ritardo a parole, chi la segue, «Fatta».
  function deadlineRow(d, then) {
    const id = "scadenza-" + d.id
    const [text, color, shape] = deadlineLine(d)
    const done = h("button", { type: "button", class: "btn mini sec", "aria-describedby": id, onclick: (e) => {
      if (d.measureObjective) return showMeasure(d, then)
      call("officeDeadlineDone", { person: state.person, deadlineId: d.id }, {
        button: e.currentTarget, wait: "Segno…",
        ok: (r) => {
          if (r.kind === "done") { setView(r.view); return then("«" + d.what + "» segnata fatta il " + dmy(state.view.today) + ".") }
          then("", r.message || "Non è andata: riprova fra un momento.")
        },
        fail: (e) => then("", e.offline ? OFFLINE : "Non siamo sicuri che sia stata segnata. Riprova: se è già fatta, non cambia niente."),
      })
    } }, "Fatta")
    return h("div", { class: "riga" },
      h("p", { class: "etichetta", id }, d.what),
      h("p", { class: "small" }, deadlineWhen(d)),
      stato("p", color, shape, text),
      d.ownerRole ? h("p", null, ownerText(d.ownerRole)) : stato("p", "bad", "tri", ownerText("")),
      h("div", { class: "azioni" }, done))
  }
  // La misura del mese: il numero, poi «Fatta».
  function showMeasure(d, then) {
    const err = errorSlot("errore-misura")
    const general = errorSlot("errore-generale")
    const input = h("input", { type: "text", id: "misura", inputmode: "numeric", autocomplete: "off", "aria-describedby": "misura-aiuto errore-misura" })
    const slot = slowSlot()
    const button = h("button", { type: "submit", class: "btn" }, "Segna fatta")
    const form = h("form", { novalidate: true, onsubmit: (e) => {
      e.preventDefault()
      err.textContent = general.textContent = ""
      const value = input.value.trim()
      if (!/^\d+$/.test(value)) return fieldError(err, input, "Scrivi un numero intero, anche 0.")
      call("officeDeadlineDone", { person: state.person, deadlineId: d.id, measure: value }, {
        button, slot,
        ok: (r) => {
          if (r.kind === "done") { setView(r.view); return then("«" + d.what + "» segnata fatta: " + value + " nella scheda «Misure».") }
          if (r.kind === "invalid") return fieldError(err, input, r.message)
          fieldError(general, null, r.message || "Non è andata: riprova fra un momento.")
        },
        fail: (e) => fieldError(general, null, e.offline ? OFFLINE : "Non siamo sicuri che sia stata segnata. Riprova: se è già fatta, non cambia niente."),
      })
    } },
      h("div", { class: "campo" },
        h("label", { for: "misura" }, "Quanti messaggi sono senza risposta da più di 5 giorni?"),
        h("p", { class: "hint", id: "misura-aiuto" }, "Mail della segreteria e Instagram insieme. Il numero va nella scheda «Misure», riga " + d.measureObjective + "."),
        input, err),
      general, button, slot,
      h("button", { type: "button", class: "btn sec", onclick: () => then("") }, "Torna indietro"))
    show([back(() => then("")), h("h1", null, d.what), h("p", { class: "sub" }, deadlineWhen(d)), form], true)
  }

  // --- Oggi: i numeri, i pagamenti da seguire, le scadenze, gli impegni da scrivere (T6) e presi (T10), «Da controllare», «Salute», il libro soci, la pulizia (T8), gli accessi.
  // --- I gruppi che si aprono (TSd), come nella Riservata: le parti di «Oggi» e di «Pagamenti». Sul titolo il nome, il
  // numero quando la parte è un elenco e, sotto, col triangolo, ciò che dentro chiede di agire (in rosso) o è da
  // guardare (a inchiostro). Chiusi all'arrivo, salvo quelli aperti da o.open; un gruppo aperto o chiuso, col tocco, da
  // tastiera, dalla ricerca nella pagina o da o.open, resta così dopo ogni azione e tornando alla schermata, finché la
  // pagina resta aperta: si chiude solo toccandolo. Invio e Spazio sul titolo arrivano come un clic.
  function group(id, title, count, alerts, children, o) {
    const opts = o || {}
    // Aperto da o.open (al tesoriere, con qualcosa da confermare): dopo «Conferma» resta aperto e dice «Nessun pagamento…».
    if (state.groups[id] === undefined && opts.open) state.groups[id] = true
    let details = null
    // Fra il numero e le parole, e fra una parola e l'altra, una virgola per il lettore di schermo: «12, 4 in ritardo».
    const words = [alerts].flat(Infinity).filter(Boolean).map((w) => [h("span", { class: "vh" }, ", "), w])
    // «· 12» va a capo tutto insieme, come nella Riservata; lo spazio prima sta fuori, perché col testo al 200% il numero
    // possa andare a capo da solo invece di dividere l'ultima parola («scaden-ze · 12»).
    const summary = h("summary", { onclick: () => { state.groups[id] = !details.open } },
      h(opts.level || "h2", { class: "testa", id: opts.titleId }, title, count == null ? null : [" ", h("span", { class: "conto" }, "· " + count)]),
      words)
    // Il tocco si ricorda subito; ogni altra apertura, come quella della ricerca nella pagina, quando arriva «toggle».
    details = h("details", { class: "sezione", id, open: !!state.groups[id], ontoggle: () => { state.groups[id] = details.open } }, summary, children)
    return details
  }
  // Le parole sotto il titolo di un gruppo: «4 in ritardo» in rosso, «1 da guardare» a inchiostro; niente a zero.
  function redAlert(n, one, many) {
    return n ? stato("span", "bad", "tri", n + " " + (n === 1 ? one : many)) : null
  }
  function lookAlert(n) {
    return n ? stato("span", "warn", "tri", n + " da guardare") : null
  }
  // Quante righe di un segno ci sono dentro dei nodi non ancora nella pagina: il titolo dice ciò che c'è dentro.
  function countIn(nodes, selector) {
    return [nodes].flat(Infinity).reduce((n, el) => (el && el.nodeType === 1 ? n + (el.matches(selector) ? 1 : 0) + el.querySelectorAll(selector).length : n), 0)
  }

  function showOggi(focus, message, problem) {
    const v = state.view
    const d = v.dashboard
    const then = (text, error) => showOggi(true, text, error)
    const general = errorSlot("errore-generale")
    if (problem) general.textContent = problem
    const [lastText, lastColor, lastShape] = lastRecordingLine(d.lastRecording)
    const late = d.deadlines.filter((x) => x.daysLeft < 0)
    const upcoming = d.deadlines.filter((x) => x.daysLeft >= 0)
    const next = upcoming.slice(0, 3)
    const rest = upcoming.slice(3)
    const publication = publicationWarning(d.publication)
    const registerProblem = registerWarning(d.register)
    const saveButton = h("button", { type: "button", class: "btn mini sec", onclick: (e) => {
      call("officeSaveRegister", { person: state.person }, {
        button: e.currentTarget, wait: "Salvo…",
        ok: (r) => {
          if (r.kind === "done") { setView(r.view); return then("Libro soci salvato nel Drive: «Libro soci al " + state.view.today + "».") }
          then("", r.message || "Non è andata: riprova fra un momento.")
        },
        fail: (e) => then("", e.offline ? OFFLINE : "Non siamo sicuri che sia stato salvato. Guarda la cartella «Libro soci» prima di riprovare."),
      })
    } }, "Salva nel Drive")
    const toPayments = (label) => h("button", { type: "button", class: "collegamento", onclick: () => showPagamenti(true) }, label)
    // Gli invii di «Scrivi ai soci» (T5): solo se c'è qualcosa da dire, con un solo collegamento in fondo. Con mail non
    // partite (il rosso) la sezione sale sopra «Pagamenti da seguire», che il rosso non ce l'ha.
    const sending = v.sending
    const sendLines = oggiSendingLines(sending, true)
    const failedHere = missing(sending) ? null : failedBox(sending, SEND_KIND[sending.sendKind] || "", () => showOggi(true))
    // Da TSd un gruppo che si apre: sul titolo le mail non partite, in rosso, e l'invio in pausa, col suo segno.
    const sends = sendLines.length || failedHere ? group("gruppo-invii", "Invii", null,
      [redAlert((sending.failed || []).length, "non partita", "non partite"), sending.state === "paused" ? stato("span", "warn", "dot mezzo", "in pausa") : null],
      h("div", { class: "card" },
        sendLines.map(([text, color, shape]) => h("div", { class: "riga" }, statoLungo("p", color, shape, text, SENDING_LEAD))),
        failedHere,
        h("div", { class: "azioni" },
          h("button", { type: "button", class: "collegamento", "aria-describedby": "titolo-invii", onclick: () => showScrivi({ from: "oggi" }) }, "Vai a Scrivi ai soci"))),
      { titleId: "titolo-invii" }) : null
    // Le mail tornate indietro (T11a), dal controllo di ogni ora: i soci si aprono nella scheda, e «Indietro» torna qui.
    // Con un indirizzo da correggere la sezione sale sopra «Pagamenti da seguire», come gli invii con mail non partite.
    const b = d.bounced
    const bouncedUp = bouncedToFix(b).length > 0
    let bounced = h("p", null, BOUNCED_NOT_YET)
    if (!missing(b)) {
      const warning = bouncedWarning(b, v.today)
      const checked = bouncedCheckedText(b, v.today)
      // Il socio da toccare su una riga sua, come le mail non partite; sotto, il giorno e il motivo, poi cosa fare.
      const who = (x) => {
        const m = v.members.find((y) => y.number === x.number)
        if (!m) return h("p", null, "n. " + x.number)
        return h("div", null, h("button", { type: "button", class: "collegamento a-filo", onclick: () => { state.memberBack = () => showOggi(true); showMember(x.number) } }, fullName(m) + " · n. " + x.number))
      }
      const item = (mail) => {
        const details = h("p", { class: "small" }, bouncedDetailsText(mail, v.today))
        if (!mail.members.length) {
          const [title, todo, color, shape] = bouncedNoMemberText(mail)
          return h("li", null, h("p", null, title), details, color ? stato("p", color, shape, todo) : h("p", { class: "small" }, todo))
        }
        const [action, color, shape] = bouncedFixed(mail) ? bouncedFixedText(mail) : bounceAction(mail.status)
        return h("li", null, mail.members.map(who), details, stato("p", color, shape, action))
      }
      const hint = bouncedHintText(b)
      bounced = [
        warning ? statoLungo("p", warning[1], warning[2], warning[0], /^.*?(riuscito|fermo)/) : null,
        b.checkedAt ? h("p", null, bouncedCountText(b.mails.length, b.stale)) : null,
        b.mails.length ? h("div", { class: "card" }, h("ul", { class: "nonpartite" }, bouncedOrder(b.mails).map(item))) : null,
        hint ? h("p", { class: "small" }, hint) : null,
        checked ? h("p", { class: "small" }, checked) : null,
      ]
    }
    // Da TSd un gruppo che si apre: sul titolo le mail dell'elenco, quando il controllo ha girato (prima non si sa quante
    // sono), in rosso quelle da correggere, e ciò che è da guardare.
    const bouncedSection = group("gruppo-rimbalzi", "Mail tornate indietro", missing(b) || !b.checkedAt ? null : b.mails.length,
      [redAlert(bouncedToFix(b).length, "da correggere", "da correggere"), lookAlert(countIn(bounced, ".stato.warn > .tri"))],
      h("div", { class: "rimbalzi" }, bounced))
    // La pulizia dei dati scaduti (T8): quanto ha tolto, o toglierebbe, e da dove; le righe in dubbio stanno in «Da controllare».
    const c = d.cleanup
    const cleanup = missing(c) ? null : [
      h("p", null, c.text),
      c.parts.length ? h("ul", { id: "pulizia-dove", class: "lista" }, c.parts.map((x) => h("li", null, x))) : null,
      cleanupWarning(c) ? [
        statoLungo("p", "warn", "tri", cleanupWarning(c), /^[^:]+/),
        h("ul", { id: "pulizia-problemi", class: "lista" }, c.problems.map((x) => h("li", null, x))),
      ] : null,
    ]
    let access = null
    if (d.access) {
      const t = d.access
      const changes = t.accessChanges.length
        ? h("div", { class: "card" }, t.accessChanges.map((c) => h("p", { class: "riga" }, accessChangeText(c))))
        : h("p", null, "Nessun cambio negli ultimi 30 giorni.")
      const warning = sharingWarning(t.sharingCheckedOn, v.today)
      let sharing = null
      if (t.sharing.length) sharing = [
        h("div", { class: "card" }, t.sharing.map((s) => h("div", { class: "riga" },
          h("p", { class: "etichetta" }, capital(s.where)),
          h("p", null, s.account),
          stato("p", "bad", "tri", s.access === "modifica" ? "Fuori dall'elenco, può modificare" : "Fuori dall'elenco, può leggere"),
          h("p", null, revokeAdvice(s))))),
        h("p", { class: "small" }, "Ultimo controllo: " + dmy(t.sharingCheckedOn) + "."),
      ]
      else if (t.sharingCheckedOn) sharing = h("p", null, "Nessuna condivisione fuori dall'elenco. Ultimo controllo: " + dmy(t.sharingCheckedOn) + ".")
      access = { changes, sharing: [warning ? stato("p", "warn", "tri", warning) : null, sharing] }
    }
    // Da TSd ogni parte è un gruppo che si apre, nell'ordine di prima; in cima restano i numeri e la riga dei rinnovi.
    // Il numero di «Pagamenti da seguire» è la somma dei tre che ci sono dentro.
    const stale = d.lastRecording && d.lastRecording.daysAgo > LAST_RECORDING_DAYS
    const payments = group("gruppo-pagamenti", "Pagamenti da seguire", d.toMatch.length + d.pendingTreasurer.length + d.cashToDeliver.payments.length,
      [stale ? stato("span", "bad", "tri", "nessuna registrazione da " + days(d.lastRecording.daysAgo)) : null],
      h("div", { class: "card" },
        h("p", { class: "riga" }, toMatchCountText(d.toMatch.length), d.toMatch.length ? [" · ", toPayments("Vai a Pagamenti")] : null),
        h("p", { class: "riga" }, pendingCountText(d.pendingTreasurer.length), d.pendingTreasurer.length ? [" · ", toPayments("Vai a Pagamenti")] : null),
        h("p", { class: "riga" }, cashTotalText(d.cashToDeliver), d.cashToDeliver.payments.length ? [" · ", toPayments("Vai a Pagamenti")] : null),
        stato("p", lastColor, lastShape, lastText)))
    const deadlinesBody = [
      d.contentProblem ? stato("p", "warn", "tri", d.contentProblem) : null,
      h("div", { class: "card" },
        late.length ? [h("p", { class: "etichetta" }, "In ritardo"), late.map((x) => deadlineRow(x, then))] : null,
        late.length && next.length ? h("p", { class: "etichetta" }, "Le prossime") : null,
        next.length ? next.map((x) => deadlineRow(x, then)) : (late.length ? null : h("p", null, EMPTY.deadlines)),
        rest.length ? h("details", { class: "altre" }, h("summary", null, "Altre " + rest.length + " nei prossimi 30 giorni"), rest.map((x) => deadlineRow(x, then))) : null),
    ]
    // «In ritardo» e «senza nessuno» come nella Riservata: le righe col rosso «In ritardo di…» e quelle senza chi segue.
    const deadlines = group("gruppo-scadenze", "Prossime scadenze", d.deadlines.length,
      [redAlert(lateDeadlines(d.deadlines).length, "in ritardo", "in ritardo"), redAlert(d.deadlines.filter((x) => !x.ownerRole).length, "senza nessuno", "senza nessuno"), lookAlert(countIn(deadlinesBody, ".stato.warn > .tri"))],
      deadlinesBody)
    const commitmentsBody = missing(d.commitmentsToWrite) ? null : [
      h("p", null, commitmentsToWriteText(d.commitmentsToWrite)),
      h("p", { class: "small" }, COMMITMENTS_HINT),
      // Gli impegni presi (T10), solo se ce n'è uno: per ognuno il titolo, poi l'incaricato e il sostituto.
      (d.commitmentsTaken || []).length ? [
        h("h3", null, "Impegni presi"),
        h("div", { class: "card" }, d.commitmentsTaken.map((c) => h("div", { class: "riga" },
          h("p", { class: "etichetta" }, takenTitleText(c)),
          takenLines(c).map(([text, color, shape]) => (color ? stato("p", color, shape, text) : h("p", null, text))))))] : null]
    // Sul titolo il numero degli impegni presi, quando c'è il loro elenco: «Impegni · 0» direbbe vuoto un gruppo che dice
    // quanti impegni sono da scrivere.
    const commitments = commitmentsBody ? group("gruppo-impegni", "Impegni", (d.commitmentsTaken || []).length || null, [lookAlert(countIn(commitmentsBody, ".stato.warn > .tri"))], commitmentsBody) : null
    const checks = group("gruppo-controllare", "Da controllare", d.toCheck.length, [],
      d.toCheck.length ? h("ul", { class: "lista" }, d.toCheck.map((x) => h("li", null, x))) : h("p", null, EMPTY.toCheck))
    // Le cinque parti di controllo, ognuna col suo gruppo, dentro «Come sta la Bussola»: sul titolo di fuori la somma
    // dei rossi e di ciò che è da guardare dei gruppi dentro.
    const controls = [
      ["gruppo-salute", "Salute", d.health.length, "da sistemare", [
        publication ? stato("p", "bad", "tri", publication) : null,
        d.health.length ? h("div", { class: "card" }, d.health.map((x) => {
          const [color, shape] = healthMark(x.status)
          return h("div", { class: "riga" },
            h("p", { class: "etichetta" }, x.piece),
            stato("p", color, shape, x.status || "senza stato"),
            healthWhen(x) ? h("p", { class: "small" }, healthWhen(x)) : null,
            x.note ? h("p", { class: "nota" }, x.note) : null)
        })) : h("p", null, d.contentProblem ? d.contentProblem : EMPTY.health)]],
      ["gruppo-libro", "Libro soci nel Drive", null, "da sistemare", [
        h("p", null, registerText(d.register)),
        registerProblem ? stato("p", "bad", "tri", registerProblem) : null,
        h("div", { class: "azioni" }, saveButton, d.register.url ? h("a", { class: "btn mini sec", href: d.register.url, target: "_blank", rel: "noopener" }, "Apri l'ultimo") : null)]],
      cleanup ? ["gruppo-pulizia", "Pulizia dei dati scaduti", null, "da sistemare", cleanup] : null,
      access ? ["gruppo-accessi", "Cambi in «Accessi» negli ultimi 30 giorni", d.access.accessChanges.length, "da sistemare", access.changes] : null,
      access ? ["gruppo-condivisioni", "Condivisioni fuori dall'elenco", d.access.sharing.length, "da togliere", access.sharing] : null,
    ].filter(Boolean).map(([id, title, count, word, body]) => ({ id, title, count, word, body, bad: countIn(body, ".stato.bad"), look: countIn(body, ".stato.warn > .tri") }))
    const sum = (key) => controls.reduce((n, x) => n + x[key], 0)
    const bussola = group("gruppo-bussola", "Come sta la Bussola", null, [redAlert(sum("bad"), "da sistemare", "da sistemare"), lookAlert(sum("look"))],
      controls.map((x) => group(x.id, x.title, x.count, [redAlert(x.bad, x.word, x.word), lookAlert(x.look)], x.body, { level: "h3" })))
    show([
      tabs("oggi"),
      h("h1", null, "Oggi"),
      statusLine(message),
      general,
      countsBlock(v),
      d.renewals ? stato("p", renewalsLine(d.renewals, d.renewalsLabel)[1], renewalsLine(d.renewals, d.renewalsLabel)[2], d.renewalsLabel) : null,
      failedHere ? sends : null,
      bouncedUp ? bouncedSection : null,
      payments,
      failedHere ? null : sends,
      deadlines,
      commitments,
      checks,
      bouncedUp ? null : bouncedSection,
      bussola,
    ], message || problem ? (message ? "status" : general) : focus)
    showSei(() => showOggi(true))
  }

  // --- Pagamenti: da abbinare, in attesa del tesoriere, contanti da consegnare, l'estratto conto.
  function showPagamenti(focus, message, problem) {
    const v = state.view
    const d = v.dashboard
    const then = (text, error) => showPagamenti(true, text, error)
    const general = errorSlot("errore-generale")
    if (problem) general.textContent = problem
    const after = (label) => (r) => {
      if (r.kind === "done") { setView(r.view); return then(label(r)) }
      then("", r.message || "Non è andata: riprova fra un momento.")
    }
    // Lo stesso pagamento può stare in due elenchi (in attesa e in contanti): ogni elenco ha i suoi id.
    const card = (prefix) => (p) => {
      const id = prefix + p.id
      const rows = [["Socio", p.memberName ? p.memberName + " · n. " + p.memberNumber : "Senza socio"], ["Vale per", "il " + p.validYear], ["Importo", euro(p.amount)], ["Data", dmy(p.date) || "Senza data"], ["Modo", METHOD_NAME[p.method] || p.method]]
      if (p.method === "cash") rows.push(["Chi incassa", p.collectedBy || "Non indicato"])
      const by = p.recordedBy ? "Registrato da " + p.recordedBy + (p.recordedOn ? " il " + dmy(p.recordedOn) : "") : ""
      const actions = confirmActions(p, p.memberName, after, prefix)
      return h("article", { class: "card", "aria-labelledby": id },
        h("h3", { id }, p.id),
        p.status === "pendingTreasurer" ? stato("p", "warn", "dot mezzo", "In attesa del tesoriere") : null,
        cashStato(p),
        dati(rows),
        by ? h("p", { class: "small" }, by) : null,
        actions.length ? h("div", { class: "azioni" }, actions) : null)
    }
    const toMatchRow = (item, i) => {
      // Il testo della riga dà il contesto ai tasti: senza, chi non vede la riga sente tasti tutti uguali.
      const id = "da-abbinare-" + i
      let action = null
      if (item.kind === "bankWithoutPayment") {
        const m = item.memberNumber ? v.members.find((x) => x.number === item.memberNumber) : null
        action = [h("button", { type: "button", class: "btn mini sec", "aria-describedby": id, onclick: () => startDraft(m || null, () => showPagamenti(true), { amount: item.line.amount, date: item.line.date, reference: item.line.reference }) }, "Registra questo bonifico")]
        // Raduno pagato insieme ad altro, donazioni, magliette, bandi: spetta a chi importa l'estratto conto.
        if (v.canRecord) action.push(h("button", { type: "button", class: "btn mini sec", "aria-describedby": id, onclick: () => showNotDues(item) }, "Non è una quota"))
      } else if (item.kind === "paymentWithoutMember")
        action = h("button", { type: "button", class: "btn mini sec", "aria-describedby": id, onclick: () => showAssign(item.payment) }, "Abbina a un socio")
      return h("div", { class: "riga" }, h("p", { id }, toMatchText(item)), action ? h("div", { class: "azioni" }, action) : null)
    }
    // Le righe messe da parte, ognuna col suo conteggio: sono già sistemate, quindi chiuse; si aprono se serve. Il
    // Raduno senza motivo (è il titolo), le altre col motivo.
    const setAside = (kind, items) => items.length ? h("details", { class: "altre" },
      h("summary", null, setAsideCountText(kind, items.length)),
      h("p", { class: "small" }, setAsideNoteText(kind)),
      h("div", { class: "card" }, items.map((item) => h("div", { class: "riga" }, h("p", null, setAsideText(item, kind === "notDues")))))) : null
    const importBox = v.canRecord ? importForm(then) : h("p", { class: "small" }, "L'estratto conto lo importa chi può registrare pagamenti.")
    // Da TSd le quattro parti sono gruppi che si aprono. A chi può confermare, «In attesa del tesoriere» si apre da solo
    // quando c'è un «Conferma»: così il suo tasto più usato resta a due tocchi dall'apertura (Pagamenti, Conferma).
    const toConfirm = v.canConfirm && d.pendingTreasurer.some((p) => p.status === "pendingTreasurer" && p.recordedBy !== state.person)
    show([
      tabs("pagamenti"),
      h("h1", null, "Pagamenti"),
      statusLine(message),
      general,
      h("button", { type: "button", class: "btn", onclick: () => startDraft(null, () => showPagamenti(true)) }, "Registra un pagamento"),
      group("gruppo-abbinare", "Da abbinare", d.toMatch.length, [],
        d.toMatch.length ? h("div", { class: "card" }, d.toMatch.map(toMatchRow)) : h("p", null, EMPTY.toMatch)),
      group("gruppo-attesa", "In attesa del tesoriere", d.pendingTreasurer.length, [],
        d.pendingTreasurer.length ? d.pendingTreasurer.map(card("attesa-")) : h("p", null, EMPTY.pending), { open: toConfirm }),
      group("gruppo-contanti", "Contanti da consegnare", d.cashToDeliver.payments.length, [],
        [h("p", { class: "totale" }, cashTotalText(d.cashToDeliver)), d.cashToDeliver.payments.map(card("contanti-"))]),
      group("gruppo-estratto", "Estratto conto", null, [], [
        h("p", null, bankSummaryText(d.bank, d.matchedLines)),
        // Il modulo prima degli elenchi: con molte iscrizioni al Raduno finirebbe in fondo a una pagina lunghissima.
        importBox,
        setAside("raduno", d.bank.raduno),
        setAside("notDues", d.bank.notDues)]),
    ], message || problem ? (message ? "status" : general) : focus)
    showSei(() => showPagamenti(true))
  }
  // Le righe della banca: incollate, o dal file CSV scelto, che si legge sul telefono e si manda come testo.
  function importForm(then) {
    const err = errorSlot("errore-banca")
    const general = errorSlot("errore-importa")
    const area = h("textarea", { id: "banca", rows: "5", "aria-describedby": "banca-aiuto errore-banca" })
    const file = h("input", { type: "file", id: "banca-file", accept: ".csv,.txt,text/csv,text/plain", "aria-describedby": "banca-file-aiuto" })
    file.addEventListener("change", () => {
      const chosen = file.files && file.files[0]
      if (!chosen) return
      const reader = new FileReader()
      reader.onload = () => { area.value = String(reader.result || ""); err.textContent = "" }
      reader.onerror = () => fieldError(err, area, "Il file non si legge: incolla le righe qui sotto.")
      reader.readAsText(chosen)
    })
    const slot = slowSlot()
    const button = h("button", { type: "submit", class: "btn sec" }, "Importa")
    return h("form", { class: "importa", novalidate: true, onsubmit: (e) => {
      e.preventDefault()
      err.textContent = general.textContent = ""
      if (!area.value.trim()) return fieldError(err, area, "Incolla le righe della banca, o scegli il file CSV.")
      call("officeImportBank", { person: state.person, text: area.value }, {
        button, slot, wait: "Importo…",
        ok: (r) => {
          if (r.kind === "imported") { setView(r.view); return then(importedText(r)) }
          if (r.kind === "invalid") return fieldError(err, area, r.message)
          fieldError(general, null, r.message || "Non è andata: riprova fra un momento.")
        },
        fail: (e) => fieldError(general, null, e.offline ? OFFLINE : "Non siamo sicuri che sia stato importato. Riprova: le righe già entrate si scartano."),
      })
    } },
      h("div", { class: "campo" },
        h("label", { for: "banca-file" }, "Il CSV della banca"),
        h("p", { class: "hint", id: "banca-file-aiuto" }, "Scegli il file scaricato dalla banca: le righe finiscono qui sotto."),
        file),
      h("div", { class: "campo" },
        h("label", { for: "banca" }, "Oppure incolla le righe"),
        h("p", { class: "hint", id: "banca-aiuto" }, "Data, importo, causale e riferimento, come le copi dal foglio o dal CSV. Le righe già incollate si scartano."),
        area, err),
      general, button, slot)
  }
  // «Non è una quota»: la riga della banca va fra quelle che non sono quote, col motivo, e non si abbina più.
  function showNotDues(item) {
    const l = item.line
    const err = errorSlot("errore-motivo")
    const general = errorSlot("errore-generale")
    // Senza maxlength: il browser taglierebbe in silenzio; il limite lo dice l'aiuto, e l'errore se si supera.
    const reason = h("input", { type: "text", id: "motivo", autocomplete: "off", required: true, "aria-describedby": "motivo-aiuto errore-motivo" })
    reason.addEventListener("input", () => { reason.removeAttribute("aria-invalid"); err.textContent = "" })
    const slot = slowSlot()
    const button = h("button", { type: "submit", class: "btn" }, "Sì, non è una quota")
    const form = h("form", { novalidate: true, onsubmit: (e) => {
      e.preventDefault()
      err.textContent = general.textContent = ""
      const text = reason.value.trim()
      if (!text) return fieldError(err, reason, "Scrivi il motivo, per esempio «donazione» o «magliette».")
      call("officeIgnoreBankLine", { person: state.person, line: { index: l.index, date: l.date, amount: l.amount, reason: l.reason, reference: l.reference }, reason: text }, {
        button, slot,
        ok: (r) => {
          if (r.kind === "done") { setView(r.view); return showPagamenti(true, notDuesDoneText(l, text)) }
          if (r.kind === "invalid" && r.field === "reason") return fieldError(err, reason, r.message)
          fieldError(general, null, r.message || "Non è andata: riprova fra un momento.")
        },
        fail: changeFailed(general, "segnato"),
      })
    } },
      h("div", { class: "campo" },
        h("label", { for: "motivo" }, "Motivo (obbligatorio)"),
        h("p", { class: "hint", id: "motivo-aiuto" }, "Poche parole, al massimo 100 segni: per esempio «donazione», «magliette», «bando»."),
        reason, err),
      general, button, slot,
      h("button", { type: "button", class: "btn sec", onclick: () => showPagamenti(true) }, "No, torna a Pagamenti"))
    show([
      back(() => showPagamenti(true)),
      h("h1", null, "Non è una quota?"),
      h("p", null, toMatchText(item)),
      h("p", { class: "small" }, "La riga resta nell'estratto conto, fra quelle che non sono quote, col motivo. Non si abbina più a un pagamento: se ti sbagli, nel Foglio soci apri la scheda «Estratto conto» e cancella la cella della colonna «ignorato perché» di quella riga. La riga torna in «Da abbinare» alla prossima apertura della Bussola."),
      form,
    ], true)
  }
  // «Abbina a un socio»: si cerca il socio come nel modulo, e il pagamento prende il suo numero.
  function showAssign(p) {
    const v = state.view
    const err = errorSlot("errore-member")
    const general = errorSlot("errore-generale")
    const search = h("input", { type: "search", id: "socio", autocomplete: "off", "aria-describedby": "socio-aiuto errore-member" })
    const list = h("ul", { class: "proposte" })
    const none = h("p", { "aria-live": "polite" })
    const slot = slowSlot()
    const choose = (m) => (e) => {
      err.textContent = general.textContent = ""
      call("officeAssignMember", { person: state.person, paymentId: p.id, memberNumber: m.number }, {
        button: e.currentTarget, slot, wait: "Abbino…",
        ok: (r) => {
          if (r.kind === "done") { setView(r.view); return showPagamenti(true, p.id + " abbinato a " + fullName(m) + (r.mail === "sent" ? ". Ho mandato la ricevuta." : "")) }
          fieldError(r.kind === "invalid" && r.field === "member" ? err : general, null, r.message || "Non è andata: riprova fra un momento.")
        },
        fail: (e) => fieldError(general, null, e.offline ? OFFLINE : "Non siamo sicuri che sia stato abbinato. Riprova: se è già fatto, non cambia niente."),
      })
    }
    const update = () => {
      const query = tokens(search.value)
      const found = query.length ? v.members.filter((m, i) => matches(i, query)).slice(0, 8) : []
      list.replaceChildren(...found.map((m) => h("li", null, h("button", { type: "button", class: "proposta", onclick: choose(m) }, fullName(m) + " · numero " + m.number))))
      none.textContent = query.length && !found.length ? "Nessun socio con «" + search.value.trim() + "». Prova col numero socio o solo col cognome." : ""
    }
    search.addEventListener("input", () => { err.textContent = ""; update() })
    show([
      back(() => showPagamenti(true)),
      h("h1", null, "Abbina a un socio"),
      h("p", null, toMatchText({ kind: "paymentWithoutMember", payment: p })),
      h("p", { class: "small" }, "Conta subito solo se chi l'ha registrato e tu avete «può registrare pagamenti»; se no va in attesa del tesoriere."),
      h("div", { class: "campo" },
        h("label", { for: "socio" }, "Socio"),
        h("p", { class: "hint", id: "socio-aiuto" }, "Cerca per cognome o numero socio, poi toccalo nell'elenco."),
        search, list, none, err),
      general, slot,
    ], search)
  }

  // --- «Scrivi ai soci» (T5, flusso E). Le schermate non hanno le sezioni: «Indietro» torna da dove si è venuti.
  const PREVIEW_FAILED = "Non siamo riusciti a preparare l'anteprima. Riprova fra un momento. Quello che hai scritto è ancora qui."
  const SEND_OFFLINE = "Non c'è connessione. Non è partito niente. Quello che hai scritto è ancora qui: riprova."
  const SEND_UNSURE = "Non siamo sicuri che sia partito. Guarda «Oggi» prima di riprovare. Se ripeti la stessa conferma non si manda due volte."
  const STALE = "I dati sono cambiati dall'anteprima. Rifai l'anteprima prima di mandare."
  // «Oggi» non ha la riga di un invio fermato: lo dice «L'ultimo invio».
  const STOP_UNSURE = "Non siamo sicuri che si sia fermato. Guarda «Scrivi ai soci»: se l'ultimo invio dice «Fermato», è fermo. Se non lo dice, riprova."
  const OPENING_LINK_NOTE = "Il link è solo suo, e vale da adesso. Se lo copi un'altra volta ne nasce un altro: quello di prima resta valido."
  const WHATSAPP_DONE = "Nessuno da sentire su WhatsApp."
  function writeState() {
    if (!state.write) state.write = { sendKind: "", texts: {}, assemblyDate: "", from: "soci", open: false, key: "", sentDraft: null }
    return state.write
  }
  function writeDraft(w) {
    const t = w.texts[w.sendKind] || { subject: "", body: "" }
    return { person: state.person, sendKind: w.sendKind, subject: t.subject, body: t.body, assemblyDate: w.sendKind === "notice" ? isoDate(w.assemblyDate) : "" }
  }
  function writeBack() {
    return writeState().from === "oggi" ? showOggi(true) : showSoci(true)
  }
  function currentSending() {
    return missing(state.view.sending) ? null : state.view.sending
  }
  // «opts»: from (soci o oggi), message (l'esito in cima), invalid (l'errore del motore su un campo), marked (chi è
  // appena uscito da «Da sentire su WhatsApp») con index (la sua posizione, per il fuoco), focusSending.
  function showScrivi(opts) {
    const o = opts || {}
    const w = writeState()
    if (o.from) w.from = o.from
    const s = currentSending()
    // Un invio con mail ancora da mandare blocca il modulo (D5); uno aperto per altro lo mette sotto, chiuso.
    const busy = !!s && (s.state === "sending" || s.state === "paused")
    const form = busy ? null : writeForm()
    const status = statusLine(o.message)
    const nodes = [back(writeBack), h("h1", null, "Scrivi ai soci"), status]
    if (sendingOpen(s)) {
      nodes.push(sendingCard(s), whatsAppSection(s, o))
      if (busy) nodes.push(h("h2", null, "Prepara un nuovo invio"), h("p", null, "Finché questo invio non finisce non puoi prepararne un altro. Se vuoi, fermalo."))
      else {
        const more = h("details", { class: "altre", open: w.open || !!o.invalid }, h("summary", null, "Prepara un nuovo invio"), form.node)
        more.addEventListener("toggle", () => { w.open = more.open })
        nodes.push(more)
      }
    } else {
      nodes.push(form.node)
      if (s) nodes.push(sendingCard(s), whatsAppSection(s, o))
    }
    nodes.push(h("button", { type: "button", class: "btn sec", onclick: writeBack }, w.from === "oggi" ? "Torna a Oggi" : "Torna ai soci"))
    show(nodes, o.message ? status : !o.focusSending && !o.marked)
    if (o.focusSending && !o.message) { const line = $main.querySelector("#stato-invio"); if (line) { line.setAttribute("tabindex", "-1"); line.focus() } }
    if (o.marked) {
      // La riga letta da aria-live arriva dopo: la zona deve già stare nella pagina, se no il lettore non la legge.
      const said = $main.querySelector("#esito-sentire")
      if (said) setTimeout(() => {
        said.className = "stato ok"
        said.replaceChildren(h("span", { class: "dot pieno", "aria-hidden": "true" }), markedText(o.marked))
      }, 100)
      const cards = $main.querySelectorAll(".da-sentire article")
      const target = cards[Math.min(o.index || 0, cards.length - 1)] || $main.querySelector("#da-sentire") || $main.querySelector("#sentire-finito")
      if (target) { target.setAttribute("tabindex", "-1"); target.focus() }
    }
    if (o.invalid && form) form.setError(o.invalid.field, o.invalid.message)
  }

  // Il modulo: i tipi, poi, dopo la scelta, il giorno (solo la convocazione), oggetto e testo.
  function writeForm() {
    const w = writeState()
    const v = state.view
    const write = v.write
    const errs = { sendKind: errorSlot("errore-tipo"), assemblyDate: errorSlot("errore-assemblea"), subject: errorSlot("errore-oggetto"), body: errorSlot("errore-testo"), general: errorSlot("errore-anteprima") }
    const radios = []
    // L'apertura si sceglie solo quando il titolare l'ha accesa (T11a): prima la riga non c'è.
    const kinds = SEND_KINDS.filter((kind) => kind !== "opening" || write.openingEnabled)
    if (w.sendKind && kinds.indexOf(w.sendKind) < 0) w.sendKind = ""
    const choice = (kind) => {
      const input = h("input", { type: "radio", name: "tipo", value: kind, checked: w.sendKind === kind, onchange: () => choose(kind) })
      radios.push(input)
      return h("label", { class: "scelta" }, input, h("span", null, h("span", { class: "etichetta" }, SEND_KIND[kind]), h("span", { class: "small sotto" }, recipientsText(kind, write.recipients[kind]))))
    }
    const choices = kinds.map(choice)
    const dateInput = h("input", { type: "date", id: "assemblea", "aria-describedby": "assemblea-aiuto errore-assemblea" })
    // Dove il telefono non ha il selettore il campo è di testo: l'etichetta dice come scrivere il giorno.
    const picker = dateInput.type === "date"
    dateInput.value = picker ? isoDate(w.assemblyDate) : w.assemblyDate
    // L'oggetto va a capo invece di scorrere: a 320 px con lo zoom un campo di una riga ne mostrerebbe solo l'inizio.
    // Resta una riga sola: niente a capo dentro.
    const subject = h("textarea", { id: "oggetto", class: "oggetto", rows: "2", autocomplete: "off", "aria-describedby": "errore-oggetto" })
    subject.addEventListener("keydown", (e) => { if (e.key === "Enter") e.preventDefault() })
    const body = h("textarea", { id: "testo", class: "cresce", rows: "10", "aria-describedby": "testo-aiuto errore-testo" })
    const added = h("p", { class: "hint", id: "testo-aiuto" })
    const inputs = { sendKind: null, assemblyDate: dateInput, subject, body }
    const clear = (name) => { errs[name].textContent = ""; if (inputs[name]) inputs[name].removeAttribute("aria-invalid") }
    dateInput.addEventListener("input", () => { w.assemblyDate = dateInput.value; clear("assemblyDate") })
    subject.addEventListener("input", () => {
      if (/[\r\n]/.test(subject.value)) subject.value = subject.value.replace(/\s*[\r\n]+\s*/g, " ")
      w.texts[w.sendKind].subject = subject.value
      clear("subject")
    })
    body.addEventListener("input", () => { w.texts[w.sendKind].body = body.value; clear("body") })
    const dateBox = h("div", { class: "campo" },
      h("label", { for: "assemblea" }, "Giorno dell'Assemblea" + (picker ? "" : " (gg/mm/aaaa)")),
      h("p", { class: "hint", id: "assemblea-aiuto" }, "È il giorno della prima convocazione. Da lì si contano i 15 giorni dello statuto."),
      dateInput, errs.assemblyDate)
    const reset = h("button", { type: "button", class: "collegamento a-filo", onclick: () => {
      const start = write.drafts[w.sendKind] || { subject: "", body: "" }
      w.texts[w.sendKind] = { subject: start.subject, body: start.body }
      fill()
    } }, "Torna al testo di partenza")
    const slot = slowSlot()
    const button = h("button", { type: "submit", class: "btn" }, "Vedi l'anteprima")
    const fields = h("div", null,
      dateBox,
      h("div", { class: "campo" }, h("label", { for: "oggetto" }, "Oggetto"), subject, errs.subject),
      h("div", { class: "campo" }, h("label", { for: "testo" }, "Testo"), body, added, errs.body),
      reset,
      errs.general, button,
      h("p", { class: "small" }, "Questo tocco non manda niente."),
      slot)
    function fill() {
      fields.hidden = !w.sendKind
      if (!w.sendKind) return
      const t = w.texts[w.sendKind]
      subject.value = t.subject
      body.value = t.body
      dateBox.hidden = w.sendKind !== "notice"
      added.textContent = writeAddedText(w.sendKind)
      clear("subject")
      clear("body")
    }
    // Ogni tipo parte dal suo testo, e ricorda ciò che hai scritto se torni a sceglierlo.
    function choose(kind) {
      w.sendKind = kind
      if (!w.texts[kind]) {
        const start = write.drafts[kind] || { subject: "", body: "" }
        w.texts[kind] = { subject: start.subject, body: start.body }
      }
      clear("sendKind")
      errs.general.textContent = ""
      fill()
    }
    inputs.sendKind = radios[0] || null
    const setError = (field, message) => {
      if (field === "assemblyDate" && w.sendKind !== "notice") field = "general"
      fieldError(errs[field] || errs.general, errs[field] && field !== "general" ? inputs[field] : null, message)
    }
    const node = h("form", { class: "scrivi", novalidate: true, onsubmit: (e) => {
      e.preventDefault()
      for (const name in errs) errs[name].textContent = ""
      const d = writeDraft(w)
      const problem = writeProblem(d, v.today)
      if (problem) return setError(problem.field, problem.message)
      previewWrite(d, button, slot, setError)
    } },
      h("p", { class: "sub" }, "Prima di mandare vedi a chi scrivi e come leggono il messaggio. Per ora non parte niente."),
      h("fieldset", { class: "scelte tipi" }, h("legend", null, "A chi scrivi?"), choices, errs.sendKind),
      fields)
    fill()
    return { node, setError }
  }
  // L'anteprima non scrive niente; la chiave nasce qui, una per anteprima, e la conferma la rimanda col «check».
  function previewWrite(d, button, slot, setError) {
    const w = writeState()
    call("officeWritePreview", d, {
      button, slot, wait: "Preparo l'anteprima…", slow: "Ci mette più del solito. Aspetta ancora un momento.",
      ok: (r) => {
        if (r.kind === "preview") {
          w.key = newKey()
          w.sentDraft = d
          w.open = true
          return showWritePreview(r)
        }
        if (r.kind === "invalid") return setError(r.field, r.message)
        setError("general", r.message || PREVIEW_FAILED)
      },
      fail: (e) => setError("general", e.offline ? OFFLINE : PREVIEW_FAILED),
    })
  }
  function showWritePreview(pv) {
    const w = writeState()
    const recipients = pv.recipients || []
    const whatsApp = pv.whatsApp || []
    const lines = previewLines(pv)
    const red = lines.some((line) => line.color === "bad")
    const general = errorSlot("errore-generale")
    const slot = slowSlot()
    const toForm = () => showScrivi({})
    // La conferma in più: un invio dello stesso tipo è partito negli ultimi 7 giorni.
    const again = missing(pv.recent) ? null : h("input", { type: "checkbox", id: "di-nuovo" })
    const redo = h("button", { type: "button", class: "btn", hidden: true, onclick: () => {
      general.textContent = ""
      previewWrite(w.sentDraft, redo, slot, (field, message) => (field === "general" ? fieldError(general, null, message) : showScrivi({ invalid: { field, message } })))
    } }, "Rifai l'anteprima")
    const label = sendLabel(pv, red)
    const send = label ? h("button", { type: "button", class: red ? "btn sec" : "btn", onclick: () => {
      general.textContent = ""
      redo.hidden = true
      if (again && !again.checked) return fieldError(general, again, "Spunta la casella per mandarlo di nuovo.")
      call("officeWriteSend", Object.assign({}, w.sentDraft, { key: w.key, again: !!(again && again.checked), check: pv.check }), {
        button: send, slot, wait: "Sto mandando…",
        ok: (r) => {
          if (r.kind === "done") {
            setView(r.view)
            w.open = false
            return showScrivi({ message: deadlineAfterText(pv, currentSending(), state.view.today), focusSending: true })
          }
          if (r.kind === "stale") {
            fieldError(general, null, r.message || STALE)
            redo.hidden = false
            return
          }
          if (r.kind === "invalid") return showScrivi({ invalid: r })
          fieldError(general, null, r.message || SEND_UNSURE)
        },
        fail: (e) => fieldError(general, null, e.offline ? SEND_OFFLINE : SEND_UNSURE),
      })
    } }, label) : null
    const backButton = h("button", { type: "button", class: red || !label ? "btn" : "btn sec", onclick: toForm }, "Torna indietro")
    const names = state.view.names
    // Il nome va in «da» di ogni riga di «Invii»: si legge prima di mandare.
    const as = names.length > 1 && label ? h("p", { class: "chi small" }, "Mandi come " + state.person, changeWho(() => showWho(names, () => showScrivi({}), () => showWritePreview(pv)))) : null
    const lineNode = (line) => {
      const node = statoLungo("p", line.color, line.shape, line.text, PREVIEW_LEAD[line.key] || /^[^:.]+/)
      if (line.key === "recent") return [node, h("label", { class: "scelta conferma" }, again, h("span", null, "Lo so, voglio mandarlo di nuovo."))]
      if (line.key === "whatsApp")
        return [node, h("details", { class: "altre" }, h("summary", null, "Vedi chi sono (" + whatsApp.length + ")"),
          h("ul", { class: "lista" }, whatsApp.map((r) => h("li", null, r.name + " · n. " + r.number))))]
      return node
    }
    const first = recipients[0]
    show([
      back(toForm),
      h("h1", null, writeTitle(pv)),
      h("p", { class: "sub" }, SEND_KIND[pv.sendKind] || ""),
      recipients.length ? h("p", null, firstThreeText(recipients)) : null,
      recipients.length > 3 ? h("details", { class: "altre" }, h("summary", null, "Vedi l'elenco intero (" + recipients.length + ")"),
        h("ul", { class: "lista" }, recipients.map((r) => h("li", null, r.name + " · n. " + r.number)))) : null,
      // Gli avvisi prima del testo: sono ciò che può far cambiare idea, e il testo è lungo (700 px a 393 di larghezza).
      lines.length ? [h("h2", null, "Prima di mandare"), lines.map(lineNode)] : null,
      pv.count && first ? h("section", { class: "card", "aria-labelledby": "campione" },
        h("h2", { id: "campione" }, "Così lo riceve " + first.name),
        h("p", null, h("span", { class: "etichetta" }, "Oggetto: "), pv.subject),
        h("p", { class: "campione" }, breakable(pv.sample))) : null,
      label ? null : h("p", null, "Non c'è nessuno a cui scrivere."),
      as, general,
      red ? [backButton, send] : [send, backButton],
      redo, slot,
    ], true)
  }

  // Le mail non partite: un riquadro rosso suo, con la frase sopra, una riga per persona (il nome apre la scheda) e
  // sotto che fare. «kind» c'è dove l'invio non è già nominato dalla scheda («Oggi»). «back»: dove torna la scheda.
  function failedBox(s, kind, back) {
    const failed = s.failed || []
    if (!failed.length) return null
    return h("div", { class: "avviso rosso" },
      statoLead("p", "bad", "tri", failedLead(failed.length) + (kind ? " · " + kind : "") + ".", " " + failedRetryText(failed.length)),
      h("ul", { class: "nonpartite" }, failed.map((r) =>
        h("li", null, h("button", { type: "button", class: "collegamento a-filo", onclick: () => { state.memberBack = back || null; showMember(r.number) } }, r.name + " · n. " + r.number)))),
      h("p", null, FAILED_CHECK))
  }
  // L'ultimo invio, dall'alto: il tipo, lo stato con parola e forma, il numero in grande (con la barra, se c'è ancora
  // da mandare), la frase che spiega, le mail non partite, chi e quando, e «Ferma l'invio» piccolo.
  function sendingCard(s) {
    const [word, color, shape, text] = sendingLine(s)
    const line = stato("p", color, shape, word)
    line.id = "stato-invio"
    const canStop = s.state === "sending" || s.state === "paused"
    // La frase non ripete i numeri: sono nel numero grande.
    const progress = sentProgress(s)
    const note = text.indexOf(progress) === 0 ? text.slice(progress.length).trim() : text
    const counting = s.state !== "done" && s.total > 0
    return h("section", { class: "card", "aria-labelledby": "ultimo-invio" },
      h("h2", { id: "ultimo-invio" }, "L'ultimo invio"),
      h("p", { class: "small" }, SEND_KIND[s.sendKind] || ""),
      line,
      (s.skipped || []).length ? h("p", { class: "small" }, skippedText(s.skipped.length)) : null,
      counting ? [
        h("p", { class: "grande" }, sentCountText(s)),
        h("progress", { class: "barra " + color, max: String(s.total), value: String(s.sent), "aria-hidden": "true" }),
      ] : null,
      note ? h("p", null, note) : null,
      failedBox(s, "", () => showScrivi({})),
      h("p", { class: "small" }, startedText(s)),
      s.subject ? h("p", { class: "small" }, h("span", { class: "etichetta" }, "Oggetto: "), s.subject) : null,
      canStop ? h("button", { type: "button", class: "btn mini sec stop", onclick: () => showStop(s) }, "Ferma l'invio") : null)
  }
  // «Da sentire su WhatsApp»: i senza mail dell'ultimo invio, una scheda per persona, finché non sono segnati.
  function whatsAppSection(s, o) {
    const list = s.whatsApp || []
    // Senza la classe finché è vuota: uno stato senza parole non c'è.
    const said = h("p", { id: "esito-sentire", role: "status" })
    if (!list.length) {
      if (!o.marked) return null
      const doneLine = stato("p", "ok", "dot pieno", WHATSAPP_DONE)
      doneLine.id = "sentire-finito"
      return [said, doneLine]
    }
    return h("section", { class: "da-sentire", "aria-labelledby": "da-sentire" },
      h("h2", { id: "da-sentire" }, "Da sentire su WhatsApp"),
      h("p", null, whatsAppLeftText(list.length)),
      said,
      list.map((r, i) => whatsAppCard(r, i, s)),
      h("p", { class: "small" }, "«Segna come scritto» scrive una riga in «Invii». Se tocchi per sbaglio, la togli dal Foglio soci."))
  }
  function whatsAppCard(r, i, s) {
    const id = "sentire-" + r.number
    const err = errorSlot("errore-sentire-" + r.number)
    const slot = slowSlot()
    const out = h("div", { class: "messaggio-link" })
    const input = { person: state.person, memberNumber: r.number }
    const member = state.view.members.find((m) => m.number === r.number)
    const firstName = member && member.firstName ? member.firstName : r.name
    const refused = (res) => fieldError(err, null, res.message || "Non è andata: riprova fra un momento.")
    const copy = h("button", { type: "button", class: "btn mini", "aria-describedby": id, onclick: (e) => {
      err.textContent = ""
      call("officeWriteWhatsApp", input, {
        button: e.currentTarget, slot, wait: s.sendKind === "opening" ? "Preparo il link…" : "Preparo…",
        ok: (res) => {
          if (res.kind !== "message") return refused(res)
          setView(res.view)
          // Il tasto lascia il posto al messaggio e al suo «Copia»; «Segna come scritto» resta, per ultimo.
          copy.hidden = true
          showWhatsAppText(out, { firstName }, res.text, {
            suffix: "-" + r.number,
            mini: true,
            after: s.sendKind === "opening" ? OPENING_LINK_NOTE : "Mandalo a " + firstName + " in privato, su WhatsApp.",
          })
          const next = out.querySelector("button")
          if (next) next.focus()
        },
        fail: (e) => fieldError(err, null, e.offline ? OFFLINE : "Non sono riuscito a preparare il messaggio. Riprova fra un momento."),
      })
    } }, "Copia il messaggio per WhatsApp")
    const mark = h("button", { type: "button", class: "btn mini sec", "aria-describedby": id, onclick: (e) => {
      err.textContent = ""
      call("officeWriteMarked", input, {
        button: e.currentTarget, slot, wait: "Segno…",
        ok: (res) => {
          if (res.kind !== "done") return refused(res)
          setView(res.view)
          showScrivi({ marked: r.name, index: i })
        },
        fail: (e) => fieldError(err, null, e.offline ? OFFLINE : "Non siamo sicuri che sia stata segnata. Riprova: se è già fatta, non cambia niente."),
      })
    } }, "Segna come scritto")
    return h("article", { class: "card", "aria-labelledby": id },
      h("h3", { id }, r.name + " · n. " + r.number),
      r.phone ? h("p", null, "Telefono " + r.phone) : stato("p", "bad", "tri", "Manca il numero di telefono: guarda la scheda del socio."),
      out,
      h("div", { class: "azioni" }, copy, mark),
      err, slot)
  }
  // «Ferma l'invio» non si disfa: una schermata sua, con ciò che resta e ciò che no.
  function showStop(s) {
    const general = errorSlot("errore-generale")
    const slot = slowSlot()
    const button = h("button", { type: "button", class: "btn sec", onclick: () => {
      general.textContent = ""
      call("officeWriteStop", { person: state.person }, {
        button, slot, wait: "Fermo…",
        ok: (r) => {
          if (r.kind !== "done") return fieldError(general, null, r.message || "Non è andata: riprova fra un momento.")
          setView(r.view)
          showScrivi({ message: stoppedText(currentSending() || s) })
        },
        fail: (e) => fieldError(general, null, e.offline ? OFFLINE : STOP_UNSURE),
      })
    } }, "Sì, ferma l'invio")
    // Fermare non si disfa: la scelta sicura è quella grande e viene prima, quella che ferma è la seconda.
    show([
      back(() => showScrivi({})),
      h("h1", null, "Vuoi fermare l'invio?"),
      h("p", { class: "a-capo" }, stopText(s).replace(/\. /g, ".\n")),
      s.sendKind === "notice" ? h("p", { class: "small" }, "La scadenza dell'Assemblea non si segna fatta.") : null,
      general,
      h("button", { type: "button", class: "btn", onclick: () => showScrivi({}) }, "No, lascia andare"),
      button, slot,
    ], true)
  }

  // --- «Messaggi» (T5, flusso F): chi segue cosa, i cinque tasti, la risposta da copiare. Niente rete: «Copia» e basta.
  const COPIED_MESSAGE = "Copiato. Incollalo in Gmail o su Instagram."
  function messagesOf(v) {
    const m = v.messages || {}
    return { channels: m.channels || [], answers: m.answers || [], missing: m.missing || [] }
  }
  function showMessaggi(focus, at) {
    const m = messagesOf(state.view)
    const lacks = (name) => m.missing.indexOf(name) >= 0
    let who
    if (lacks("Canali")) who = stato("p", "bad", "tri", missingSheetText("Canali"))
    else if (!m.channels.length) who = h("p", null, "Nessun canale scritto in «Canali». Aggiungi una riga per ogni canale.")
    else who = h("div", { class: "card" }, m.channels.map((c) => {
      const [text, color, shape] = channelLine(c)
      const sub = substituteText(c)
      return h("div", { class: "riga" }, h("p", { class: "etichetta" }, c.channel), stato("p", color, shape, text), sub ? h("p", { class: "small" }, sub) : null)
    }))
    const noSheet = lacks("Risposte pronte")
    const rows = m.answers.map((a) => h("li", null,
      h("button", { type: "button", class: "voce", "data-tasto": a.button, onclick: () => showAnswer(a, noSheet) },
        h("span", { class: "voce-testo" },
          h("span", { class: "voce-nome" }, a.button),
          h("span", { class: "socio-dati" }, ANSWER_HINT[a.button] || ""),
          !a.found && !noSheet ? h("span", { class: "sotto" }, stato("span", "bad", "tri", "Manca la riga in «Risposte pronte».")) : null))))
    show([
      tabs("messaggi"),
      h("h1", null, "Messaggi"),
      h("h2", null, "Chi segue cosa"),
      who,
      h("h2", null, "Che messaggio è?"),
      noSheet ? stato("p", "bad", "tri", missingSheetText("Risposte pronte")) : null,
      h("ul", { class: "elenco" }, rows),
    ], at ? false : focus)
    if (at) {
      const row = $main.querySelector('[data-tasto="' + CSS.escape(at) + '"]')
      if (row) { row.scrollIntoView({ block: "center" }); row.focus() }
    }
    showSei(() => showMessaggi(true))
  }
  function showAnswer(a, noSheet) {
    const content = []
    if (noSheet) content.push(stato("p", "bad", "tri", missingSheetText("Risposte pronte")))
    else if (!a.found) content.push(stato("p", "bad", "tri", missingAnswerText(a.button)))
    else if (a.kind === "ready") content.push(h("p", null, "Risposta pronta. Copiala e incollala in Gmail o su Instagram."), copyBlock(a.text))
    else content.push(
      h("h2", null, "A chi passarlo"),
      a.passTo ? h("p", null, h("strong", null, a.passTo)) : stato("p", "bad", "tri", EMPTY_ANSWER.passTo),
      h("h2", null, "Come passarlo"),
      a.how ? h("p", { class: "nota" }, a.how) : stato("p", "bad", "tri", EMPTY_ANSWER.how),
      h("h2", null, "Cosa rispondere subito"),
      a.text ? copyBlock(a.text) : stato("p", "bad", "tri", EMPTY_ANSWER.text))
    if (!noSheet && a.found) content.push(h("p", { class: "small" }, "Per cambiare il testo, modificalo nel Foglio soci, scheda «Risposte pronte»."))
    show([back(() => showMessaggi(false, a.button)), h("h1", null, a.button), content], true)
  }
  // «Copia» sopra il testo: si tocca prima di leggere. Il testo resta in un campo che si seleziona con un dito.
  function copyBlock(text) {
    const area = h("textarea", { id: "risposta", class: "pronta", readonly: true, rows: String(answerRows(text)), "aria-describedby": "esito-risposta" })
    area.value = text
    const status = h("p", { id: "esito-risposta", role: "status" })
    const copy = h("button", { type: "button", class: "btn", onclick: () => copyText(area, copy, status, false, COPIED_MESSAGE) }, "Copia")
    return [copy, status, h("div", { class: "campo" }, h("label", { for: "risposta" }, "Il testo da copiare"), area)]
  }

  open()
})()
`

/**
 * La pagina intera. Il motore la passa a HtmlService con titolo e riga viewport (HtmlService toglie i meta tag). La
 * fascia sta nell'header con la testata, come nella Riservata: chi si muove fra i landmark la incontra.
 */
export function officePageHtml(): string {
  return `<!doctype html>
<html lang="it">
<head>
<meta charset="utf-8">
<title>Segreteria · Bussola</title>
<style>${CSS}</style>
</head>
<body>
<header><div class="testata"><p class="marchio"><svg ${ICON}><circle cx="12" cy="12" r="10"/><path d="M15.5 8.5l-2 5-5 2 2-5z" fill="currentColor"/></svg>Bussola · RAMI</p><p id="sei" class="sei" hidden></p></div>
<div class="stanza"><svg ${ICON}><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>Solo segretario, segreteria part-time e tesoriere</div></header>
<main id="main">
<h1>Segreteria</h1>
<p class="sub" role="status">Sto aprendo la segreteria…</p>
<div class="scheletro" aria-hidden="true"><i></i><i></i><i></i></div>
</main>
<footer id="piede" class="piede" hidden></footer>
<script>${SCRIPT}</script>
</body>
</html>
`
}
