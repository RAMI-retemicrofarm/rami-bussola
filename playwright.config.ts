import { defineConfig, devices } from '@playwright/test'
import { FAKE_DOOR_SECRET, FAKE_DOOR_URL } from './sito/e2e/porta-finta.ts'
import { BETA_FEEDBACK_URL } from './sito/e2e/riscontri.ts'

// Il segreto che firma il cookie dei soci (T9) nell'anteprima locale: una frase inventata, che vale solo qui. Quello
// vero è un segreto di Pages, e lo mette il titolare.
const SESSION_SECRET = 'segreto-inventato-per-le-prove-in-locale'

// Le E2E girano sulla vetrina unita come su Pages (`wrangler pages dev`), col KV locale scritto dal motore. Accanto,
// la porta di servizio finta (sito/e2e/porta-finta.ts), dove «Mandami un nuovo link» manda le sue richieste.
export default defineConfig({
  testDir: 'sito/e2e',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: 'http://localhost:8788',
    trace: 'on-first-retry',
  },
  projects: [
    { name: 'iphone', use: { ...devices['iPhone 15'] }, testIgnore: /soci\.spec\.ts/ },
    { name: 'android', use: { ...devices['Pixel 7'] }, testIgnore: /soci\.spec\.ts/ },
    // I numeri dei soci cambiano nel KV locale durante la prova: gira da sola, dopo le altre, che li leggono.
    { name: 'soci', use: { ...devices['Pixel 7'] }, testMatch: /soci\.spec\.ts/, dependencies: ['iphone', 'android'] },
  ],
  webServer: [
    {
      command: 'node sito/e2e/porta-finta.ts',
      url: `${FAKE_DOOR_URL}/richieste`,
      reuseExistingServer: !process.env.CI,
      timeout: 20_000,
    },
    {
      command:
        'npm run seed:local -w motore && npm run build -w sito && ' +
        `npm run preview -w sito -- --binding BETA_FEEDBACK_URL=${BETA_FEEDBACK_URL}` +
        ` --binding SESSION_SECRET=${SESSION_SECRET}` +
        ` --binding PORTA_URL=${FAKE_DOOR_URL}/ --binding PORTA_SECRET=${FAKE_DOOR_SECRET}`,
      url: 'http://localhost:8788',
      reuseExistingServer: !process.env.CI,
      timeout: 120_000,
    },
  ],
})
