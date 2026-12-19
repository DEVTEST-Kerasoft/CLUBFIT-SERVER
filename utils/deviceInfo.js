/**
 * Turns a browser's User-Agent string into something a person can read: "Windows PC · Chrome".
 * Pure function, no dependencies, no database. Used for staff login sessions (Security → Devices) and
 * the small device label beside each audit-log entry.
 *
 * A User-Agent is only a hint (browsers hide details on purpose; iPhones never reveal the model), so the
 * names are best-effort: an Android phone shows its model code when the browser sends one.
 */

const clean = (s, n = 60) => String(s ?? '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, n)

export function parseUserAgent(uaRaw) {
  const ua = clean(uaRaw, 400)
  const pick = (re) => { const m = ua.match(re); return m ? m[1] : null }
  let v

  // ── Browser (order matters: Edge/Opera/Samsung also say "Chrome"; Chrome also says "Safari") ──
  let browser = 'Browser'
  let version = ''
  if ((v = pick(/(?:Edg|EdgA|EdgiOS)\/([\d.]+)/)))      { browser = 'Edge'; version = v }
  else if ((v = pick(/(?:OPR|OPT)\/([\d.]+)/)))         { browser = 'Opera'; version = v }
  else if ((v = pick(/SamsungBrowser\/([\d.]+)/)))      { browser = 'Samsung Internet'; version = v }
  else if ((v = pick(/(?:Firefox|FxiOS)\/([\d.]+)/)))   { browser = 'Firefox'; version = v }
  else if ((v = pick(/(?:Chrome|CriOS)\/([\d.]+)/)))    { browser = 'Chrome'; version = v }
  else if (/Safari\//.test(ua))                         { browser = 'Safari'; version = pick(/Version\/([\d.]+)/) || '' }
  version = version.split('.')[0]

  // ── Operating system ──
  let os = 'Unknown'
  let osVersion = ''
  if (/Windows NT/.test(ua)) {
    os = 'Windows'
    osVersion = { '10.0': '10/11', '6.3': '8.1', '6.2': '8', '6.1': '7' }[pick(/Windows NT ([\d.]+)/)] || ''
  } else if (/Android/.test(ua)) {
    os = 'Android'; osVersion = (pick(/Android ([\d.]+)/) || '').split('.')[0]
  } else if (/iPhone|iPad|iPod/.test(ua)) {
    os = /iPad/.test(ua) ? 'iPadOS' : 'iOS'
    osVersion = (pick(/OS ([\d_]+) like Mac/) || '').split('_').slice(0, 2).join('.')
  } else if (/CrOS/.test(ua)) os = 'ChromeOS'
  else if (/Mac OS X|Macintosh/.test(ua)) os = 'macOS'
  else if (/Linux|X11/.test(ua)) os = 'Linux'

  // ── Phone / tablet / computer ──
  const tablet = /iPad|Tablet/.test(ua) || (/Android/.test(ua) && !/Mobile/.test(ua))
  const mobile = /iPhone|iPod|Mobi/.test(ua) || (/Android/.test(ua) && /Mobile/.test(ua))
  const deviceType = tablet ? 'tablet' : mobile ? 'mobile' : 'desktop'

  // ── Device name ──
  let deviceName
  if (/iPhone|iPod/.test(ua)) deviceName = 'iPhone'
  else if (/iPad/.test(ua)) deviceName = 'iPad'
  else if (os === 'Android') {
    let model = (pick(/Android [\d.]+;\s*([^;)]+)/) || '').replace(/\s*Build\/.*$/i, '').trim()
    if (/^(K|U|wv|Mobile|Linux)$/i.test(model)) model = '' // Chrome's "reduced" UA hides the model
    if (/^(SM|GT)-/i.test(model)) model = `Samsung ${model}`
    else if (/^Pixel/i.test(model)) model = `Google ${model}`
    deviceName = model ? clean(model, 40) : (tablet ? 'Android tablet' : 'Android phone')
  }
  else if (os === 'macOS') deviceName = 'Mac'
  else if (os === 'Windows') deviceName = 'Windows PC'
  else if (os === 'ChromeOS') deviceName = 'Chromebook'
  else if (os === 'Linux') deviceName = 'Linux PC'
  else deviceName = 'Unknown device'

  const browserFull = `${browser}${version ? ` ${version}` : ''}`
  const osFull = `${os}${osVersion ? ` ${osVersion}` : ''}`
  return {
    deviceName,                                   // "Windows PC", "iPhone", "Samsung SM-G991B"
    browser: browserFull,                         // "Chrome 120"
    os: osFull,                                   // "Windows 10/11"
    deviceType,                                   // 'desktop' | 'mobile' | 'tablet'
    label: `${deviceName} · ${browser}`,          // short form, for the audit log: "Windows PC · Chrome"
  }
}

/** Longer one-line description built from a stored session / audit row: "Windows PC — Chrome 120 on Windows 10/11". */
export const deviceDetail = (s) => (s?.deviceName ? `${s.deviceName} — ${s.browser || 'Browser'}${s.os ? ` on ${s.os}` : ''}` : '')
