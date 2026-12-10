import { describe, expect, it } from 'vitest'
import { receiptMail } from './receipt.ts'

const transfer = {
  firstName: 'Rossana',
  email: 'rossana@example.org',
  payment: {
    id: 'P-2026-0042',
    amount: 30,
    validYear: 2027,
    date: '2026-10-16',
    method: 'transfer',
    reference: '8841',
  },
  cashReceipt: true,
  inGoodStanding: true,
} as const

describe('receiptMail', () => {
  it('per un bonifico dice importo, anno, data, riferimento e numero del pagamento', () => {
    expect(receiptMail(transfer)).toEqual({
      to: 'rossana@example.org',
      name: 'Segreteria RAMI',
      replyTo: 'segreteria@retemicrofarm.it',
      subject: 'Quota ricevuta, sei in regola',
      body:
        'Ciao Rossana,\n\nabbiamo ricevuto la tua quota di 30 € per il 2027: bonifico del 16/10/2026, rif. 8841.\n' +
        'Numero del pagamento: P-2026-0042.\n\nGrazie,\nla segreteria di RAMI\n\n' +
        'Come usiamo i tuoi dati: https://bussola.retemicrofarm.it/privacy',
    })
  })

  it('dice «sei in regola» solo se il socio lo è dopo il pagamento', () => {
    expect(receiptMail({ ...transfer, inGoodStanding: false })).toMatchObject({
      subject: 'Quota ricevuta',
      body: receiptMail(transfer).body,
    })
  })

  it('per i contanti niente riferimento, e la mail vale come ricevuta se le impostazioni dicono sì', () => {
    const cash = { ...transfer, payment: { ...transfer.payment, method: 'cash', reference: '', amount: 30.5 } } as const
    expect(receiptMail(cash).body).toBe(
      'Ciao Rossana,\n\nabbiamo ricevuto la tua quota di 30,50 € per il 2027: contanti del 16/10/2026.\n' +
        'Numero del pagamento: P-2026-0042.\nQuesta mail vale come ricevuta.\n\nGrazie,\nla segreteria di RAMI\n\n' +
        'Come usiamo i tuoi dati: https://bussola.retemicrofarm.it/privacy',
    )
    expect(receiptMail({ ...cash, cashReceipt: false }).body).not.toContain('ricevuta.')
  })

  describe('col link personale', () => {
    const URL = 'https://bussola-soci.pages.dev/entra#t=' + 'c'.repeat(32)
    const mail = receiptMail({ ...transfer, url: URL })

    it('prima di «Grazie,» il paragrafo del link, e il link su una riga sua dopo «Apri la Bussola:»', () => {
      expect(mail.body).toBe(
        'Ciao Rossana,\n\nabbiamo ricevuto la tua quota di 30 € per il 2027: bonifico del 16/10/2026, rif. 8841.\n' +
          'Numero del pagamento: P-2026-0042.\n\n' +
          'Ecco il tuo link personale per la Bussola di RAMI. Tocca «Apri la Bussola», poi «Entra nella Bussola». ' +
          'Non serve nessuna password. Il link è solo tuo: non inoltrarlo.\n\n' +
          `Apri la Bussola:\n${URL}\n\n` +
          'Grazie,\nla segreteria di RAMI\n\n' +
          'Come usiamo i tuoi dati: https://bussola.retemicrofarm.it/privacy',
      )
      expect(mail).toMatchObject({ subject: 'Quota ricevuta, sei in regola', replyTo: 'segreteria@retemicrofarm.it' })
    })

    it('in HTML le stesse parole e un solo tasto, «Apri la Bussola», che porta al link', () => {
      const html = mail.htmlBody ?? ''
      expect(html).toContain('<p>Ciao Rossana,</p>')
      expect(html).toContain('Numero del pagamento: P-2026-0042.')
      expect(html).toContain('Ecco il tuo link personale per la Bussola di RAMI.')
      expect(html).toContain('la segreteria di RAMI')
      const anchors = [...html.matchAll(/<a\b[^>]*href="([^"]*)"[^>]*>([^<]*)<\/a>/g)].map((match) => [
        match[1],
        match[2],
      ])
      expect(anchors).toEqual([
        [URL, 'Apri la Bussola'],
        ['https://bussola.retemicrofarm.it/privacy', 'https://bussola.retemicrofarm.it/privacy'],
      ])
      expect(html.indexOf('Apri la Bussola</a>')).toBeLessThan(html.indexOf('Grazie,'))
    })

    it('un nome o un riferimento con dei segni dell’HTML restano testo', () => {
      const odd = receiptMail({
        ...transfer,
        firstName: 'Lia <b>',
        payment: { ...transfer.payment, reference: '<i>88</i>' },
        url: URL,
      })
      expect(odd.htmlBody).toContain('Ciao Lia &lt;b&gt;,')
      expect(odd.htmlBody).toContain('rif. &lt;i&gt;88&lt;/i&gt;')
      expect(odd.htmlBody).not.toMatch(/<b>|<i>/)
    })

    it('senza link la mail resta di solo testo', () => {
      expect(receiptMail(transfer).htmlBody).toBeUndefined()
    })
  })
})
