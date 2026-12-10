/* global document, navigator, setTimeout, clearTimeout */
// «Copia» (T9): i tasti con `data-copia` copiano quel testo, e per 2 secondi dicono «Copiato». Di partenza sono
// nascosti: compaiono solo se il browser sa copiare. Senza questo script il testo resta lì, da leggere e selezionare.
// L'esito va anche nella riga accanto (`role="status"`), per chi ascolta la pagina: «Copiato.» si sente e non si
// vede, perché lo dice già il tasto; se non si riesce a copiare, la riga si vede.
document.addEventListener('DOMContentLoaded', function () {
  if (!navigator.clipboard || !navigator.clipboard.writeText) return
  Array.prototype.forEach.call(document.querySelectorAll('button[data-copia]'), function (button) {
    var status = button.parentNode.querySelector('[role="status"]')
    var label = button.getAttribute('aria-label')
    if (!status || !label) return
    var back
    function say(word, name, heard, shown) {
      button.textContent = word
      button.setAttribute('aria-label', name)
      status.className = shown ? 'small' : 'vh'
      status.textContent = heard
    }
    button.hidden = false
    button.addEventListener('click', function () {
      clearTimeout(back)
      navigator.clipboard.writeText(button.getAttribute('data-copia')).then(
        function () {
          say('Copiato', 'Copiato', 'Copiato.', false)
          back = setTimeout(function () {
            say('Copia', label, '', false)
          }, 2000)
        },
        function () {
          say('Copia', label, 'Non riesco a copiare: tieni premuto sul testo e scegli «Copia».', true)
        },
      )
    })
  })
})
