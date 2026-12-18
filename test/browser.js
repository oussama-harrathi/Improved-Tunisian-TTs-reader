import { chromium } from 'playwright-core';
import { guideBrowser } from './guide-browser.js';
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { config } from '../src/config.js';
import { createReader } from '../src/server.js';
import { cue } from '../src/simulation.js';
import { setTimeout as delay } from 'node:timers/promises';

// No network providers. Send silent MPEG-1 Layer III frames with zeroed side information.
const conversions = [], streams = [];
const reader = await createReader({
  ...config({ APP_KEY: randomBytes(32).toString('hex') }), file: ':memory:', port: 0,
  live: true, eleven: 'mock', openai: 'mock', textRate: 0.05, speechRate: 1
}, {
  async conversionRequest(url, req) {
    conversions.push(JSON.parse(JSON.parse(req.body).input).message);
    return Response.json({
      status: 'completed', id: 'resp_test_only', model: 'gpt-5.4-mini-2026-03-17',
      usage: { input_tokens: 1000, input_tokens_details: { cached_tokens: 200 }, output_tokens: 100, total_tokens: 1100 },
      output: [{ type: 'message', content: [{ type: 'output_text', text: '{"reading":"هاذي أحلى حاجة"}' }] }]
    }, { headers: { 'x-request-id': 'req_test_only' } });
  },
  async speak(owner, model, settings, text, metrics, signal, push) {
    if (model === 'cue') return push(cue());
    streams.push({ model, voice: settings.voice, text });
    const frame = Buffer.alloc(417);
    frame.set([255, 251, 144, 0]);
    for (let i = 0; i < 5; i++) {
      push(Buffer.concat(Array(8).fill(frame)));
      await delay(50);
    }
  }
});
const origin = await reader.listen();
const errors = [];
let browser;
try {
  browser = await chromium.launch({ channel: 'msedge', headless: true, args: ['--autoplay-policy=user-gesture-required'] });
  const context = await browser.newContext({ viewport: { width: 1400, height: 920 } });
  context.setDefaultTimeout(7500);
  context.on('page', p => {
    p.on('pageerror', e => errors.push(e.message));
    p.on('console', msg => { if (msg.type() === 'error') errors.push(msg.text().split('#')[0]); });
  });
  const page = await context.newPage();
  mkdirSync('test-results', { recursive: true });
  await guideBrowser(browser);
  await page.goto(origin + '/ba9chich');
  await page.locator('#demos').waitFor();
  await page.screenshot({ path: 'test-results/login.png' });
  await page.click('[data-demo="Gouba"]');
  await page.locator('#studio').waitFor();
  await page.screenshot({ path: 'test-results/studio.png', fullPage: true });
  await page.click('[data-page="settings"]');
  assert.equal(await page.inputValue('[name="volume"]'), '0.8');
  await page.fill('input[name="minimum"]', '12');
  await page.selectOption('#donationConverter', 'groq');
  await page.selectOption('#donationSpeech', 'eleven_flash_v2_5');
  await page.fill('input[name="voice"]', 'browserVoiceID');
  await page.click('#settings button');
  await page.getByText('Settings saved for Gouba').waitFor();
  await page.reload();
  await page.getByText('Minimum 12 diamonds').waitFor();
  await page.click('[data-page="settings"]');
  assert.equal(await page.inputValue('#donationConverter'), 'groq');
  assert.equal(await page.inputValue('#donationSpeech'), 'eleven_flash_v2_5');
  assert.equal(await page.inputValue('[name="voice"]'), 'browserVoiceID');
  await page.selectOption('#donationConverter', 'openai');
  await page.selectOption('#donationSpeech', 'eleven_v4_turbo');
  await page.click('#settings button');
  await page.getByText('Settings saved for Gouba').waitFor();
  await page.click('[data-page="studio"]');
  await page.click('#send');
  await page.getByText('Below minimum', { exact: true }).last().waitFor();
  const popup = page.waitForEvent('popup');
  await page.click('#open');
  const overlay = await popup;
  await overlay.waitForLoadState();
  await overlay.waitForFunction(() => document.getElementById('overlayStatus')?.textContent !== 'Connecting…');
  if (await overlay.isVisible('#unlock')) await overlay.click('#unlock');
  await page.getByText('Overlay ready').waitFor();
  await page.fill('#amount', '12');
  await page.click('#send');
  await overlay.locator('#alert').waitFor();
  await page.locator('.played').first().waitFor();
  assert.ok(!(await overlay.evaluate(() => sessionStorage.getItem('dashboard'))));
  await page.fill('#reading', 'عسلامة');
  await page.click('#preview');
  await page.locator('.played').nth(1).waitFor();
  await page.click('#save');
  await page.getByText(/Private phrase saved/).waitFor();
  await page.fill('#reading', '');
  await page.click('#preview');
  await page.locator('.played').nth(2).waitFor();
  assert.match(await page.locator('.entry').first().innerText(), /عسلامة/);
  await page.selectOption('#speech', 'eleven_v4_turbo');
  await page.check('#paid');
  await page.click('#preview');
  await page.locator('.played').nth(3).waitFor();
  await page.click('#example');
  await page.selectOption('#speech', 'cue');
  await page.selectOption('#converter', 'openai');
  for (const index of [4, 5]) {
    await page.check('#paid');
    await page.click('#preview');
    await page.locator('.played').nth(index).waitFor();
  }
  const makki = await context.newPage();
  await makki.goto(origin);
  await makki.click('[data-demo="Makki"]');
  await makki.getByText('Minimum 2 diamonds').waitFor();
  assert.equal(await makki.locator('.entry').count(), 0);
  await makki.setViewportSize({ width: 390, height: 844 });
  await makki.screenshot({ path: 'test-results/mobile.png', fullPage: true });
  assert.equal(await makki.evaluate(() => document.documentElement.scrollWidth), 390);
  await page.click('[data-page="stats"]');
  await page.locator('#reports article').first().waitFor();
  await page.locator('#conversions').getByText('req_test_only').waitFor();
  const measurements = await page.locator('#conversions').innerText();
  for (const value of ['OpenAI API call', 'gpt-5.4-mini-2026-03-17', '1000', '1100', '$0.001065',
    'resp_test_only', 'Cache hit', 'Simulation', 'Saved correction', 'Edited reading', 'Reserved $0.05']) {
    assert.ok(measurements.includes(value), value);
  }
  assert.equal(await page.locator('#conversions').getByText('resp_test_only').count(), 1);
  await page.screenshot({ path: 'test-results/measurements.png' });
  await page.setViewportSize({ width: 390, height: 844 });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390);
  await page.setViewportSize({ width: 1400, height: 920 });
  await page.click('[data-page="studio"]');
  // Capture the test-only clipboard in this tab without touching the actual Windows clipboard.
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: async url => { window.testLink = url; } } });
  });
  await page.click('#connect');
  await page.click('#createHook');
  await page.locator('#linkState').filter({ hasText: 'URL created' }).waitFor();
  await page.click('#copyHook');
  await page.waitForFunction(() => !!window.testLink);
  const hook = await page.evaluate(() => window.testLink);
  assert.ok(hook.startsWith('http://127.0.0.1:' + reader.webhook.address().port + '/webhooks/ba9chich/'));
  assert.ok(!(await page.locator('body').innerText()).includes(hook));
  const deliver = async (paymentID, amount, message, asset = 'DiamondsTND') => (await fetch(hook, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Test-Signature': 'ab'.repeat(32),
      'X-Test-Timestamp': 'private-time-marker' },
    body: JSON.stringify({ paymentID, amount, message, asset, donor: { username: 'test_user' } })
  })).status;
  await page.click('#watchHook');
  await page.getByText(/Waiting for the next delivery/).waitFor();
  assert.equal(await deliver(-2, 1, 'One diamond', { name: 'Diamond' }), 200);
  await page.getByText(/New delivery received/).waitFor();
  await page.locator('#webhookInbox').getByText(/Skipped · Below minimum/).waitFor();
  await page.locator('#webhookInbox').getByText(/Sender authentication not verified/).waitFor();
  await page.locator('#webhookInbox summary').first().click();
  const inbox = await page.locator('#webhookInbox').innerText();
  assert.match(inbox, /Payment -2/);
  assert.match(inbox, /X-Test-Signature · Apparent encoding hex/i);
  assert.match(inbox, /Timestamp header present/);
  assert.ok(!inbox.includes('ab'.repeat(32)) && !inbox.includes('private-time-marker'));
  assert.equal(await page.locator('#webhookInbox .asset-name').textContent(), 'Diamond');
  assert.equal(await page.locator('#lastDelivery .asset-name').textContent(), 'Diamond');
  assert.equal(await deliver(-2, 1, 'Retry'), 200);
  await page.locator('#webhookInbox').getByText(/Duplicated · Below minimum/).waitFor();
  assert.equal(await deliver(-71004, 1, 'Other asset', { name: 'PointsTND' }), 200);
  await page.locator('#webhookInbox').getByText(/Skipped · Unsupported asset/).waitFor();
  assert.equal(await page.locator('#lastDelivery .asset-name').textContent(), 'PointsTND');
  assert.equal(await deliver(71001, 12, 'Private review'), 200);
  await page.locator('#webhookInbox').getByText('Pending approval').waitFor();
  await page.screenshot({ path: 'test-results/webhook.png' });
  await makki.click('#connect');
  await makki.getByText('No deliveries received yet.').waitFor();
  await makki.click('#dismiss');
  page.once('dialog', d => d.accept());
  await page.locator('#webhookInbox').getByText('Confirm & play private cue').click();
  await page.locator('#webhookInbox').getByText('Private cue · played').waitFor();
  const approve = page.locator('#webhookInbox').getByRole('button', { name: 'Approve & play' });
  const before = [conversions.length, streams.length];
  page.once('dialog', d => d.dismiss());
  await approve.click();
  assert.deepEqual([conversions.length, streams.length], before);
  page.once('dialog', d => d.accept());
  await approve.click();
  await page.locator('#webhookInbox').getByText('Playing', { exact: true }).waitFor();
  await overlay.locator('#alert').getByText(/Ba9chich/).waitFor();
  await page.locator('#webhookInbox').getByText('Completed', { exact: true }).waitFor();
  assert.equal(conversions.at(-1), 'Private review');
  assert.deepEqual(streams.at(-1), { model: 'eleven_v4_turbo', voice: 'browserVoiceID', text: 'هاذي أحلى حاجة' });
  await page.reload();
  await page.locator('#lastDelivery').getByText('Completed').waitFor();
  await page.locator('#history').getByText(/Ba9chich · Payment 71001 · Player/).waitFor();
  await page.locator('#history').getByText(/Manual test/).first().waitFor();
  await page.click('[data-page="stats"]');
  await page.locator('#conversions').getByText(/Ba9chich · Payment 71001 · Player/).waitFor();
  await page.click('[data-page="studio"]');
  await page.click('#connect');
  assert.equal(await deliver(71001, 12, 'Different text'), 200);
  await page.locator('#webhookInbox').getByText('Duplicated', { exact: true }).waitFor();
  assert.equal(await page.locator('#webhookInbox button').count(), 0);
  assert.deepEqual([conversions.length, streams.length], before.map(n => n + 1));
  assert.equal(await deliver(71002, 12, '<b>literal</b>'), 200);
  await page.locator('#webhookInbox').getByText('<b>literal</b>').waitFor();
  assert.equal(await page.locator('#webhookInbox b').count(), 0);
  for (let i = 0; i < 20; i++) assert.equal(await deliver(72000 + i, 1, 'Below minimum'), 200);
  await page.locator('#lastDelivery').getByText(/Payment 72019/).waitFor();
  await page.click('#olderDeliveries');
  await page.locator('#webhookInbox').getByText('Completed', { exact: true }).waitFor();
  await page.locator('#lastDelivery').getByText(/Payment 72019/).waitFor();
  await page.click('#newestDeliveries');
  await page.locator('#webhookInbox').getByText(/Payment 72019/).waitFor();
  await page.click('#toggleHook');
  await page.getByText('Enable in Sout', { exact: true }).waitFor();
  assert.equal(await deliver(71003, 1, null), 404);
  await page.click('#toggleHook');
  await page.getByText('Disable in Sout', { exact: true }).waitFor();
  page.once('dialog', d => d.accept());
  await page.click('#rotateHook');
  await page.getByText(/URL replaced/).waitFor();
  assert.equal(await deliver(71003, 1, null), 404);
  page.once('dialog', d => d.accept());
  await page.click('#disconnect');
  await page.locator('#createHook').waitFor();
  await page.click('#dismiss');
  assert.equal(await page.locator('#history .played').count(), 8);
  page.once('dialog', d => d.accept());
  await page.click('#rotate');
  await overlay.getByText(/Access revoked/).waitFor();
  assert.deepEqual(errors, []);
  console.log('Edge passed · studio, two accounts, audio, measurements, webhook inbox, private cue, approval, OBS, reload, rotation, mobile');
} finally {
  if (errors.length) console.error(errors);
  await browser?.close();
  await reader.close();
}
