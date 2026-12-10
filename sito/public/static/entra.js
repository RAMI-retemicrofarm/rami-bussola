/* global document, window, location, history, navigator, setTimeout, clearTimeout */
// /entra (T9, ADR 0003): la chiave del link personale sta dopo il `#`, e al server non arriva. Questo script la legge,
// mostra il tasto «Entra nella Bussola» e al tocco la manda con la POST normale del modulo, dopo aver ripulito
// l'indirizzo. Sta in testa alla pagina: segna subito che c'è, e «Questo browser non riesce ad aprire il link» si
// nasconde prima di essere disegnato; se lo script non parte, o non si carica, quel testo resta.
// Serve anche «Mandami un nuovo link», su /entra, su «Questo link non funziona più» e su /nuovo-link: controlla la `@`
// prima dell'invio e accompagna l'attesa. Ogni pagina ha solo alcuni pezzi: ciò che manca, lo script lo salta.
document.documentElement.className = 'js'
document.addEventListener('DOMContentLoaded', function () {
  // Il testo si riscrive perché chi usa lo screen reader senta la riga quando compare.
  function show(line) {
    var text = line.textContent
    line.hidden = false
    line.textContent = text
  }

  // L'attesa dopo il tocco di un tasto che manda un modulo (flussi-critici, «Regole comuni»): un secondo tocco non
  // rimanda; sotto 1 secondo niente; oltre, «Un attimo…»; oltre 8, la riga `slow`. Senza rete, o se dopo 20 secondi la
  // pagina è ancora qui, la richiesta non è andata: il tasto torna «Riprova» con la riga `offline`. `check` può
  // fermare l'invio prima di tutto; `leave` gira quando la richiesta parte davvero. Restituisce `rest`, che rimette il
  // tasto com'era.
  function patient(form, slow, offline, check, leave) {
    var button = form && form.querySelector('button')
    if (!button || !slow || !offline) return null
    var label = button.textContent
    var sent = false
    var timers = []
    function rest() {
      timers.forEach(clearTimeout)
      timers = []
      sent = false
      button.removeAttribute('aria-disabled')
      button.textContent = label
      slow.hidden = true
      offline.hidden = true
    }
    function fail() {
      rest()
      show(offline)
      button.textContent = 'Riprova'
    }
    form.addEventListener('submit', function (event) {
      if (sent || (check && !check())) {
        event.preventDefault()
        return
      }
      if (navigator.onLine === false) {
        event.preventDefault()
        fail()
        return
      }
      sent = true
      offline.hidden = true
      button.textContent = label
      if (leave) leave()
      timers.push(
        setTimeout(function () {
          button.setAttribute('aria-disabled', 'true')
          button.textContent = 'Un attimo…'
        }, 1000),
        setTimeout(function () {
          show(slow)
        }, 8000),
        setTimeout(fail, 20000),
      )
    })
    // La rete cade mentre la richiesta è in viaggio.
    window.addEventListener('offline', function () {
      if (sent) fail()
    })
    // La rete è tornata da sola: la riga non serve più, e il tasto torna a dire cosa fa.
    window.addEventListener('online', function () {
      if (!sent) rest()
    })
    // La pagina che torna da «indietro» torna com'era.
    window.addEventListener('pageshow', function (event) {
      if (event.persisted) rest()
    })
    return rest
  }

  // «Mandami un nuovo link». Il modulo va anche senza script; qui si ferma solo la mail senza `@`, col testo che il
  // server ha scritto nella riga d'errore, e il fuoco torna sul campo.
  var linkForm = document.getElementById('nuovo-link')
  var field = document.getElementById('nuovo-link-mail')
  var error = document.getElementById('nuovo-link-errore')
  if (linkForm && field && error)
    patient(
      linkForm,
      document.getElementById('nuovo-link-lento'),
      document.getElementById('nuovo-link-senza-rete'),
      function () {
        if (field.value.indexOf('@') >= 0) return true
        error.textContent = error.getAttribute('data-manca')
        show(error)
        field.setAttribute('aria-invalid', 'true')
        field.setAttribute('aria-describedby', error.id)
        field.focus()
        return false
      },
    )

  // La `@` è arrivata: l'errore messo dallo script, o scritto dal server, non dice più il vero e non deve restare mentre
  // si scrive. Vale solo per quello: gli altri due messaggi (troppe richieste, richiesta non partita) non toccano
  // `aria-invalid`, e restano.
  if (field && error)
    field.addEventListener('input', function () {
      if (field.getAttribute('aria-invalid') !== 'true' || field.value.indexOf('@') < 0) return
      error.hidden = true
      field.removeAttribute('aria-invalid')
      field.removeAttribute('aria-describedby')
    })

  // «Entra nella Bussola», solo su /entra.
  var withKey = document.getElementById('entra-chiave')
  var broken = document.getElementById('entra-chiave-rotta')
  var withoutKey = document.getElementById('entra-senza-chiave')
  var form = document.getElementById('entra')
  if (!withKey || !broken || !withoutKey || !form) return
  function read() {
    // Le prime 32 cifre dopo `t=`, e nient'altro: se un'app si porta dietro nel link il punto o la parentesi che lo
    // seguono nel messaggio, la chiave non va persa. Al server arriva solo la chiave pulita. Un link che ha `t=` ma
    // non la chiave intera (troncato, rovinato) lo dice subito, senza tasto: «Il link non è arrivato intero». Con la
    // chiave intera conta solo il tasto: «Mandami un nuovo link» si nasconde.
    var hash = location.hash
    var key = /(?:^#|&)t=([0-9a-f]{32})(?![0-9a-f])/.exec(hash)
    var cut = !key && /(?:^#|&)t=/.test(hash)
    form.elements.t.value = key ? key[1] : ''
    withKey.hidden = !key
    broken.hidden = !cut
    withoutKey.hidden = !!key || cut
    if (linkForm) linkForm.hidden = !!key
  }
  // Senza rete la richiesta non parte e la chiave resta nell'indirizzo: basta ritoccare quando la rete torna. Quando
  // parte, la chiave non resta nell'indirizzo né nella cronologia; se il browser non lo lascia cambiare, la POST parte
  // lo stesso. La chiave è ancora nel modulo: dopo un «Riprova» il tocco la rimanda.
  var rest = patient(
    form,
    document.getElementById('entra-lento'),
    document.getElementById('entra-senza-rete'),
    null,
    function () {
      history.replaceState(null, '', location.pathname)
    },
  )
  if (!rest) return
  // Il link toccato di nuovo con la pagina già aperta cambia solo la parte dopo il `#`, e il browser non ricarica;
  // la pagina che torna da «indietro» rilegge la chiave.
  window.addEventListener('hashchange', function () {
    rest()
    read()
  })
  window.addEventListener('pageshow', function (event) {
    if (event.persisted) read()
  })
  read()
})
