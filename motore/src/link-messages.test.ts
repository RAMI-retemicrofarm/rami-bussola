import { describe, expect, it } from 'vitest'
import { MEMBERS_URL } from './form.ts'
import { linkMail, linksMail, memberLink, whatsAppLinkText } from './link-messages.ts'

const KEY = 'a'.repeat(30) + '01'
const URL = 'https://bussola-soci.pages.dev/entra#t=' + KEY

describe('il link del socio', () => {
  it('porta all’indirizzo dei soci, con la chiave dopo il #', () => {
    expect(MEMBERS_URL).toBe('https://bussola-soci.pages.dev')
    expect(memberLink(KEY)).toBe(URL)
  })
})

describe('la mail «Il tuo link per la Bussola di RAMI»', () => {
  const mail = linkMail({ firstName: 'Lucia', email: 'lucia.abate@example.org', url: URL })

  it('parte dalla segreteria, con le parole del flusso A e il link su una riga sua', () => {
    expect(mail).toMatchObject({
      to: 'lucia.abate@example.org',
      name: 'Segreteria RAMI',
      replyTo: 'segreteria@retemicrofarm.it',
      subject: 'Il tuo link per la Bussola di RAMI',
      body:
        'Ciao Lucia,\n\n' +
        'ecco il tuo link personale per la Bussola. Tocca «Apri la Bussola», poi «Entra nella Bussola». ' +
        'Non serve nessuna password. Il link è solo tuo: non inoltrarlo. Se non si apre, rispondi a questa mail.\n\n' +
        'Apri la Bussola:\n' +
        `${URL}\n\n` +
        'Come usiamo i tuoi dati: https://bussola.retemicrofarm.it/privacy',
    })
  })

  it('in HTML ha le stesse parole e un solo tasto, «Apri la Bussola», che porta al link', () => {
    const html = mail.htmlBody ?? ''
    expect(html).toContain('Ciao Lucia,')
    expect(html).toContain(
      'ecco il tuo link personale per la Bussola. Tocca «Apri la Bussola», poi «Entra nella Bussola». ' +
        'Non serve nessuna password. Il link è solo tuo: non inoltrarlo. Se non si apre, rispondi a questa mail.',
    )
    const anchors = [...html.matchAll(/<a\b[^>]*href="([^"]*)"[^>]*>([^<]*)<\/a>/g)].map((match) => [
      match[1],
      match[2],
    ])
    expect(anchors).toEqual([
      [URL, 'Apri la Bussola'],
      ['https://bussola.retemicrofarm.it/privacy', 'https://bussola.retemicrofarm.it/privacy'],
    ])
    // Il link compare una volta sola: nel tasto.
    expect(html.split(KEY)).toHaveLength(2)
    expect(html).not.toMatch(/<script|<img|<style/)
  })

  it('ha lo stile di casa, come la vetrina: il tasto pisello col contorno, l’inchiostro, il carattere del telefono', () => {
    const html = linkMail({ firstName: 'Lucia', email: 'lucia@example.org', url: URL }).htmlBody
    expect(html).toContain(
      'style="display:inline-block;padding:14px 30px;background:#bfd8a5;color:#4a3428;border:2px solid #4a3428;' +
        'box-shadow:3px 3px 0 0 #4a3428;font-size:18px;font-weight:bold;text-decoration:none;border-radius:6px"',
    )
    expect(html).toContain(
      `<div style="font-family:-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:16px;` +
        'line-height:1.5;color:#4a3428">',
    )
    expect(html).toContain('<p style="font-size:13px;color:#725c4e">Come usiamo i tuoi dati: ')
    // I colori di prima (TSc): il verde scuro del tasto, l'inchiostro e il grigio del piede della vecchia segreteria.
    expect(html).not.toMatch(/#2d4a36|#2a2620|#5e564a|#ffffff/i)
  })

  it('un nome con dei segni dell’HTML resta testo', () => {
    const odd = linkMail({ firstName: 'Lia <b>&"co"', email: 'lia@example.org', url: URL })
    expect(odd.htmlBody).toContain('Ciao Lia &lt;b&gt;&amp;&quot;co&quot;,')
    expect(odd.htmlBody).not.toContain('<b>')
    expect(odd.body).toContain('Ciao Lia <b>&"co",')
  })
})

describe('la mail con più link, per più soci con la stessa mail', () => {
  const OTHER = 'https://bussola-soci.pages.dev/entra#t=' + 'b'.repeat(30) + '02'
  const mail = linksMail({
    email: 'famiglia@example.org',
    people: [
      { name: 'Lucia', url: URL },
      { name: 'Ivo', url: OTHER },
    ],
  })

  it('stesso oggetto, mittente e «rispondi a» della mail del link; un link per persona, ognuno su una riga sua', () => {
    expect(mail).toMatchObject({
      to: 'famiglia@example.org',
      name: 'Segreteria RAMI',
      replyTo: 'segreteria@retemicrofarm.it',
      subject: 'Il tuo link per la Bussola di RAMI',
      body:
        'Ciao,\n\n' +
        'a questa mail risultano iscritte più persone: ecco un link personale per ciascuna. ' +
        'Tocca il tasto col tuo nome, poi «Entra nella Bussola». Non serve nessuna password. ' +
        'Ogni link è personale: non inoltrarlo. Se non si apre, rispondi a questa mail.\n\n' +
        `Entra come Lucia:\n${URL}\n\n` +
        `Entra come Ivo:\n${OTHER}\n\n` +
        'Come usiamo i tuoi dati: https://bussola.retemicrofarm.it/privacy',
    })
  })

  it('in HTML un tasto per persona, «Entra come …», ognuno col suo link', () => {
    const html = mail.htmlBody ?? ''
    expect(html).toContain('a questa mail risultano iscritte più persone: ecco un link personale per ciascuna.')
    const anchors = [...html.matchAll(/<a\b[^>]*href="([^"]*)"[^>]*>([^<]*)<\/a>/g)].map((match) => [
      match[1],
      match[2],
    ])
    expect(anchors).toEqual([
      [URL, 'Entra come Lucia'],
      [OTHER, 'Entra come Ivo'],
      ['https://bussola.retemicrofarm.it/privacy', 'https://bussola.retemicrofarm.it/privacy'],
    ])
    // Ogni tasto ha lo stile di casa (TSc): prima era il verde scuro #2d4a36 col testo bianco.
    const houseButton = 'style="display:inline-block;padding:14px 30px;background:#bfd8a5;color:#4a3428;'
    expect(html.split(houseButton)).toHaveLength(3)
  })

  it('un nome con dei segni dell’HTML resta testo', () => {
    const odd = linksMail({
      email: 'x@example.org',
      people: [
        { name: 'Lia <b>', url: URL },
        { name: 'Ivo', url: OTHER },
      ],
    })
    expect(odd.htmlBody).toContain('Entra come Lia &lt;b&gt;')
    expect(odd.htmlBody).not.toContain('<b>')
  })
})

describe('il messaggio per WhatsApp', () => {
  it('ha le parole del flusso A, col link', () => {
    expect(whatsAppLinkText({ firstName: 'Ivo', url: URL })).toBe(
      `Ciao Ivo, sono della segreteria di RAMI. Ecco il tuo link personale per la Bussola:\n${URL}\n` +
        'Toccalo e poi tocca «Entra nella Bussola». Non serve nessuna password. ' +
        'Il link è solo tuo, non girarlo ad altri. Se non si apre, rispondimi qui.',
    )
  })

  it('tiene il link su una riga sua: un punto attaccato finirebbe dentro il link e ne rovinerebbe la chiave', () => {
    const lines = whatsAppLinkText({ firstName: 'Ivo', url: URL }).split('\n')
    expect(lines).toHaveLength(3)
    expect(lines[1]).toBe(URL)
  })
})
