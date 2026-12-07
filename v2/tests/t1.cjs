const { chromium } = require('playwright')
const fs = require('fs')
const D = __dirname
const PAGE = 'file://' + D + '/../../flowbuild2.html'
const project = {
  id: 'ptest', name: 'Expense sampling', createdAt: 1, updatedAt: 1,
  blocks: [
    { id: 'b1', kind: 'data', title: 'Population', words: 'Upload the invoice listing.', x: 0, y: 0 },
    { id: 'b2', kind: 'person', title: 'Sampling parameters', words: 'Enter sample size and seed; pick columns to show.', x: 0, y: 160 },
    { id: 'b3', kind: 'rule', title: 'Select sample', words: 'Random sample of the given size.', x: 0, y: 320 },
    { id: 'b4', kind: 'foreach', title: 'Each selection', words: 'For each selected invoice.', x: -100, y: 480, w: 760, h: 420 },
    { id: 'b5', kind: 'claude', title: 'Check description', words: 'Rate the risk from the description.', x: 30, y: 70, parent: 'b4' },
    { id: 'b6', kind: 'branch', title: 'High value?', words: 'If amount over 5,000 go High.', x: 30, y: 230, parent: 'b4' },
    { id: 'b7', kind: 'rule', title: 'Flag for testing', words: 'Flag it.', x: 400, y: 230, parent: 'b4' },
    { id: 'b8', kind: 'review', title: 'Review sample', words: 'I tick each and sign off.', x: 0, y: 960 },
    { id: 'b9', kind: 'output', title: 'Sampling workpaper', words: 'A Word workpaper.', x: 0, y: 1120 },
  ],
  edges: [
    { id: 'e1', from: 'b1', to: 'b2' }, { id: 'e2', from: 'b2', to: 'b3' }, { id: 'e3', from: 'b3', to: 'b4' },
    { id: 'e4', from: 'b5', to: 'b6' }, { id: 'e5', from: 'b6', to: 'b7' },
    { id: 'e6', from: 'b4', to: 'b8' }, { id: 'e7', from: 'b8', to: 'b9' },
  ],
}
;(async () => {
  const b = await chromium.launch()
  const ctx = await b.newContext({ viewport: { width: 1440, height: 900 } })
  const p = await ctx.newPage()
  const errors = []
  p.on('pageerror', (e) => errors.push('pageerror ' + e.message))
  p.on('console', (m) => m.type() === 'error' && errors.push('console ' + m.text().slice(0, 200)))
  await p.addInitScript({ path: D + '/fake.js' })
  const log = (...a) => console.log(...a)
  const wait = (ms) => new Promise((r) => setTimeout(r, ms))
  await p.goto(PAGE)
  await p.evaluate(() => { localStorage.clear(); localStorage.setItem('fb2.example', '1') })
  await p.reload()
  await p.waitForSelector('[data-kind="data"]')

  // 1. Add a block from the palette, name and describe it, build it
  await p.click('[data-kind="data"]')
  await p.waitForSelector('.react-flow__node')
  await p.locator('[data-testid="panel"] input').first().fill('Population')
  await p.fill('[data-testid="words"]', 'Upload the invoice listing.')
  await wait(600)
  log('1 node on canvas:', await p.locator('.react-flow__node').count(), '| title shown:', (await p.locator('.react-flow__node').first().innerText()).includes('Population'))
  await p.click('[data-testid="build-block"]')
  await p.waitForSelector('[data-testid="summary"]')
  log('1 understanding:', await p.locator('[data-testid="summary"]').innerText())

  // 2. A whole flowchart, built
  await p.evaluate((pr) => { localStorage.setItem('fb2.p.ptest', JSON.stringify(pr)); localStorage.setItem('fb2.projects', JSON.stringify({ list: [{ id: 'ptest', name: pr.name, updatedAt: 1 }], activeId: 'ptest' })) }, project)
  await p.reload()
  await p.waitForSelector('.react-flow__node')
  log('2 nodes:', await p.locator('.react-flow__node').count(), '| build button:', await p.locator('[data-testid="build"]').innerText())
  await p.click('[data-testid="build"]')
  await p.waitForFunction(() => document.querySelector('[data-testid="build"]')?.textContent?.includes('Built'), null, { timeout: 20000 })
  log('2 built; edge label:', await p.locator('.react-flow__edge-text').allTextContents())
  await p.locator('.react-flow__node', { hasText: 'Select sample' }).click()
  await p.click('text=Exactly what the app follows')
  log('2 code shown:', (await p.locator('[data-testid="panel"]').innerText()).includes('lib.randomSample'))
  await p.screenshot({ path: D + '/s1-design.png' })

  // 3. Change the words: the block is out of date, rebuilding shows what changed
  await p.fill('[data-testid="words"]', 'Random sample of the given size. Stratify: take every invoice over 10,000 first.')
  await wait(700)
  log('3 stale:', (await p.locator('[data-testid="panel"]').innerText()).includes('Changed since built'), '| build says', await p.locator('[data-testid="build"]').innerText())
  await p.click('[data-testid="build-block"]')
  await p.waitForSelector('[data-testid="diff"]')
  log('3 diff:', (await p.locator('[data-testid="diff"]').innerText()).replace(/\n/g, ' | '))
  await p.screenshot({ path: D + '/s2-diff.png' })

  // 4. Run it
  await p.click('[data-tab="app"]')
  if (await p.locator('[data-testid="design-app"]').count()) await p.click('[data-testid="design-app"]')
  else if (await p.locator('[data-testid="redesign"]:not([disabled])').count()) await p.click('[data-testid="redesign"]')
  await p.waitForSelector('[data-testid="app-name"]')
  await p.waitForFunction(() => !document.querySelector('[data-testid="redesign"]')?.textContent?.includes('…'))
  log('4 screens:', (await p.locator('[data-nav]').allInnerTexts()).map((x) => x.replace(/\s+/g, ' ').trim()).join(' / '))
  await p.click('[data-testid="new-run"]')
  await p.waitForSelector('[data-testid="pending"]')
  await p.setInputFiles('[data-testid="upload"]', D + '/population.csv')
  await p.click('[data-testid="pending"] button:has-text("Continue")')
  await p.waitForSelector('[data-testid="pending"] input[type=number]')
  log('4 waiting on:', (await p.locator('[data-testid="pending"]').innerText()).split('\n')[0])
  await p.locator('[data-testid="pending"] input[type=number]').first().fill('6')
  await p.click('[data-testid="pending"] button:has-text("Vendor")')
  await p.click('[data-testid="pending"] button:has-text("Amount")')
  await p.click('[data-testid="pending"] button:has-text("Continue")')
  try { await p.waitForSelector('[data-testid="pending"] button:has-text("Sign off")', { timeout: 20000 }) } catch (e) { await p.screenshot({ path: D + '/fail.png' }); console.log((await p.locator('main').innerText()).slice(0, 3000)); console.log(errors.join('\n')); process.exit(1) }
  log('4 review on screen:', await p.locator('[data-testid="screen-title"]').innerText())
  await p.screenshot({ path: D + '/s3-review.png', fullPage: false })
  await p.click('[data-testid="pending"] button:has-text("Mark the rest")')
  await p.fill('[data-testid="pending"] input[placeholder^="Your name"]', 'A. Auditor')
  await p.click('[data-testid="pending"] button:has-text("Sign off")')
  await p.waitForSelector('text=Finished', { timeout: 20000 })
  log('4 output written:', await p.locator('button:has-text("Download")').innerText())
  const out = await p.evaluate(() => window.__output || '')
  log('4 workpaper sees tickmarks + sign-off:', out.includes('"tickmark"') && out.includes('A. Auditor') ? 'yes' : out.slice(0, 300))
  // what the box made
  log('5 results screen:', await p.locator('[data-testid="screen-title"]').innerText())
  const rows = await p.locator('[data-section="table"] tbody tr').count()
  const flagged = await p.evaluate(() => [...document.querySelectorAll('[data-section="table"] tbody tr')].map((tr) => tr.innerText.replace(/\s+/g, ' ')))
  log('5 box rows:', rows, '\n  ' + flagged.join('\n  '))
  await p.click('button:has-text("Download")')
  await wait(300)
  log('5 downloaded:', await p.evaluate(() => window.__saved))
  await p.screenshot({ path: D + '/s4-done.png' })

  // 6. Persisted
  await p.reload()
  await p.click('[data-tab="app"]')
  await p.click('text=Run 1')
  await p.waitForSelector('text=Finished')
  log('6 after reload: finished run is there')

  // 7. Change an answer: later steps and the review are redone
  await p.click('[data-nav="Sampling parameters"]')
  await p.locator('[data-section="action"] button:has-text("Change")').first().click()
  await p.waitForSelector('[data-testid="pending"] input[type=number]')
  await p.locator('[data-testid="pending"] input[type=number]').first().fill('3')
  await p.click('[data-testid="pending"] button:has-text("Continue")')
  await p.waitForSelector('[data-testid="pending"] button:has-text("Sign off")', { timeout: 20000 })
  log('7 review asked again; rows:', await p.locator('[data-testid="pending"] tbody tr').count())
  log(errors.length ? errors.join('\n') : 'no page errors')
  await b.close()
})()
