// Staff device sessions: User-Agent parsing, device ids, refresh-token matching. No database needed.
//   npm run test:sessions
import assert from 'node:assert/strict'
import { parseUserAgent, deviceDetail } from '../utils/deviceInfo.js'
import { hashToken, cleanDeviceId, refreshMatches, sessionEndedMessage, REFRESH_GRACE_MS } from '../utils/sessionTokens.js'

let passed = 0
const test = (name, fn) => { fn(); passed++; console.log('  ✓', name) }

const UA = {
  winChrome:  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
  winEdge:    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36 Edg/120.0.2210.91',
  macSafari:  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.1 Safari/605.1.15',
  macFirefox: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:121.0) Gecko/20100101 Firefox/121.0',
  iphone:     'Mozilla/5.0 (iPhone; CPU iPhone OS 17_1_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.1.2 Mobile/15E148 Safari/604.1',
  iphoneChrome: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/120.0.6099.119 Mobile/15E148 Safari/604.1',
  ipad:       'Mozilla/5.0 (iPad; CPU OS 16_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.6 Mobile/15E148 Safari/604.1',
  samsung:    'Mozilla/5.0 (Linux; Android 13; SM-G991B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36',
  pixel:      'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36',
  androidReduced: 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36',
  samsungBrowser: 'Mozilla/5.0 (Linux; Android 13; SM-S918B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/23.0 Chrome/115.0.0.0 Mobile Safari/537.36',
  androidTablet: 'Mozilla/5.0 (Linux; Android 12; SM-X700) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
  linux:      'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
  chromeos:   'Mozilla/5.0 (X11; CrOS x86_64 14541.0.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
}

console.log('User-Agent parsing')
test('Windows + Chrome', () => {
  const r = parseUserAgent(UA.winChrome)
  assert.equal(r.label, 'Windows PC · Chrome'); assert.equal(r.browser, 'Chrome 120'); assert.equal(r.os, 'Windows 10/11'); assert.equal(r.deviceType, 'desktop')
})
test('Edge is not mistaken for Chrome', () => assert.equal(parseUserAgent(UA.winEdge).label, 'Windows PC · Edge'))
test('Mac + Safari / Firefox', () => {
  assert.equal(parseUserAgent(UA.macSafari).label, 'Mac · Safari'); assert.equal(parseUserAgent(UA.macSafari).browser, 'Safari 17')
  assert.equal(parseUserAgent(UA.macFirefox).label, 'Mac · Firefox')
})
test('iPhone (Safari and Chrome) and iPad', () => {
  const a = parseUserAgent(UA.iphone); assert.equal(a.label, 'iPhone · Safari'); assert.equal(a.os, 'iOS 17.1'); assert.equal(a.deviceType, 'mobile')
  assert.equal(parseUserAgent(UA.iphoneChrome).label, 'iPhone · Chrome')
  const b = parseUserAgent(UA.ipad); assert.equal(b.label, 'iPad · Safari'); assert.equal(b.deviceType, 'tablet'); assert.equal(b.os, 'iPadOS 16.6')
})
test('Android shows the model when the browser sends it', () => {
  assert.equal(parseUserAgent(UA.samsung).label, 'Samsung SM-G991B · Chrome'); assert.equal(parseUserAgent(UA.samsung).os, 'Android 13')
  assert.equal(parseUserAgent(UA.pixel).deviceName, 'Google Pixel 7')
  assert.equal(parseUserAgent(UA.samsungBrowser).label, 'Samsung SM-S918B · Samsung Internet')
})
test('Android with a hidden model falls back to a plain name; tablets are detected', () => {
  assert.equal(parseUserAgent(UA.androidReduced).deviceName, 'Android phone')
  const t = parseUserAgent(UA.androidTablet); assert.equal(t.deviceType, 'tablet')
})
test('Linux and ChromeOS', () => {
  assert.equal(parseUserAgent(UA.linux).deviceName, 'Linux PC'); assert.equal(parseUserAgent(UA.chromeos).deviceName, 'Chromebook')
})
test('empty / junk User-Agent never throws', () => {
  for (const u of [undefined, null, '', 'curl/8.0', '<script>alert(1)</script>', 'x'.repeat(5000)]) {
    const r = parseUserAgent(u); assert.equal(typeof r.label, 'string'); assert.ok(r.label.length <= 130); assert.ok(!/[<>]/.test(r.label))
  }
})
test('deviceDetail builds a one-line description', () => {
  assert.equal(deviceDetail({ deviceName: 'Windows PC', browser: 'Chrome 120', os: 'Windows 10/11' }), 'Windows PC — Chrome 120 on Windows 10/11')
  assert.equal(deviceDetail(null), '')
})

console.log('Device ids')
test('accepts a UUID, rejects junk', () => {
  assert.equal(cleanDeviceId('3b241101-e2bb-4255-8caf-4136c566a962'), '3b241101-e2bb-4255-8caf-4136c566a962')
  for (const bad of [undefined, null, 42, '', 'short', 'has space in it 123456', '../../etc/passwd/aaaaaaaa', 'x'.repeat(65), { $ne: 1 }]) assert.equal(cleanDeviceId(bad), null)
})

console.log('Refresh tokens')
test('current token matches, wrong one does not', () => {
  const s = { refreshHash: hashToken('T2') }
  assert.equal(refreshMatches(s, 'T2'), true); assert.equal(refreshMatches(s, 'nope'), false); assert.equal(refreshMatches(s, ''), false); assert.equal(refreshMatches(null, 'T2'), false)
})
test('the previous token works only inside the grace period', () => {
  const now = Date.now()
  const s = { refreshHash: hashToken('T2'), prevRefreshHash: hashToken('T1'), prevValidUntil: new Date(now + REFRESH_GRACE_MS) }
  assert.equal(refreshMatches(s, 'T1', now), true)
  assert.equal(refreshMatches(s, 'T1', now + REFRESH_GRACE_MS + 1), false)
  assert.equal(refreshMatches({ refreshHash: hashToken('T2'), prevRefreshHash: hashToken('T1') }, 'T1', now), false) // no expiry stored → not accepted
})
test('messages for ended sessions', () => {
  assert.match(sessionEndedMessage('blocked'), /blocked/); assert.match(sessionEndedMessage('owner'), /signed out/)
  assert.match(sessionEndedMessage(undefined), /expired/)
})

console.log(`\n${passed} checks passed`)
