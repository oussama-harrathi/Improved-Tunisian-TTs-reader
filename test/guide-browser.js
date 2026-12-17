import assert from 'node:assert/strict';
import { launch } from '../scripts/off-air.js';

export async function guideBrowser(browser) {
  const calls = [];
  const instance = await launch({ OPENAI_API_KEY: 'mock', ELEVENLABS_API_KEY: 'mock',
    MAX_TEXT_USD_PER_CALL: '0.05', MAX_SPEECH_USD_PER_1K: '1' }, null, {
    async conversionRequest(url, req) {
      const { message, pronunciations } = JSON.parse(JSON.parse(req.body).input);
      assert.match(message, /ahla bik ya bro, 3andi \d+ diamonds/);
      assert.equal(pronunciations.bro, 'برو');
      calls.push('conversion');
      return Response.json({ status: 'completed', model: 'gpt-5.4-mini', id: 'resp_off_air',
        usage: { input_tokens: 110, output_tokens: 30, total_tokens: 140 },
        output: [{ type: 'message', content: [{ type: 'output_text', text: '{"reading":"أهلا بيك يا برو"}' }] }] });
    },
    async speak(owner, model, settings, reading, metrics, signal, push) {
      calls.push(model);
      const frame = Buffer.alloc(417);
      frame.set([255, 251, 144, 0]);
      push(Buffer.concat(Array(36).fill(frame)));
    }
  });
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  context.setDefaultTimeout(10000);
  const errors = [];
  context.on('page', p => p.on('pageerror', e => errors.push(e.message)));
  try {
    const page = await context.newPage();
    await page.goto(instance.origin);
    await page.click('[data-demo="Makki"]');
    await page.locator('#guide').waitFor();
    await page.evaluate(() => {
      Object.defineProperty(navigator, 'clipboard', { value: { writeText: async link => { window.link = link; } } });
    });
    await page.click('#copy');
    await page.waitForFunction(() => !!window.link);
    await page.click('#generateSample');
    const approve = page.locator('#lastDelivery').getByRole('button', { name: 'Approve & play on OBS' });
    await approve.waitFor();
    assert.ok(await approve.isDisabled());
    const overlay = await context.newPage();
    await overlay.addInitScript(() => {
      const play = HTMLMediaElement.prototype.play;
      HTMLMediaElement.prototype.play = function () {
        HTMLMediaElement.prototype.play = play;
        return Promise.reject(new DOMException('Gesture required', 'NotAllowedError'));
      };
    });
    await overlay.goto(await page.evaluate(() => window.link));
    await page.locator('#status').getByText('Audio blocked').waitFor();
    assert.ok(await approve.isDisabled());
    await overlay.click('#unlock');
    await overlay.getByText('Audio ready').waitFor();
    await page.locator('#status').getByText('Overlay ready').waitFor();
    await page.screenshot({ path: 'test-results/off-air.png', fullPage: true });
    page.once('dialog', d => d.dismiss());
    await approve.click();
    assert.deepEqual(calls, []);
    page.once('dialog', d => d.accept());
    await approve.click();
    await page.locator('#guideState').filter({ hasText: 'Completed' }).waitFor();
    assert.match(await page.innerText('#guideProviders'), /140 tokens.*Est. token cost.*v4 Turbo.*audio received.*Budget reserved/);
    await page.click('#guideReload');
    await page.getByText(/No replay after refresh/).waitFor();
    assert.match(await page.innerText('#guideAudit'), /Overlay sends 1.*No delivery to Gouba/);
    assert.equal(await approve.count(), 0);
    await page.click('#heardIssue');
    await page.getByText(/Check the OBS mixer/).waitFor();
    assert.deepEqual(calls, ['conversion', 'eleven_v4_turbo']);
    await page.setViewportSize({ width: 390, height: 844 });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390);
    page.once('dialog', d => d.accept());
    await page.click('#endTest');
    await page.getByText(/Off-air test ended/).waitFor();
    assert.deepEqual(errors, []);
    console.log('Edge passed · isolated launcher, blocked audio, unlock, consent, speech, refresh, room audit and exit');
  } finally {
    await context.close();
    await instance.close();
  }
}
