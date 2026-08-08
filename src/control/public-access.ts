import type { ControlState } from './state'

export const ACCESS_REQUEST_PATH = '/__bun-single-compile/access-requests'

export async function handleAccessRequestSubmission(
  request: Request,
  address: string,
  state: ControlState
): Promise<Response> {
  if (request.method !== 'POST') return methodNotAllowed('POST')
  const declaredLength = Number(request.headers.get('content-length') ?? '0')
  if (declaredLength > 8_192) return new Response('Request is too large.', { status: 413 })

  try {
    const input = await readRequestInput(request)
    const label = readText(input.label, 'Device or user name', 80, true)
    const reason = readText(input.reason, 'Reason', 500, false)
    state.requestAccess(address, label, reason || null)
    return accessRequestedResponse(label)
  } catch (error) {
    return accessPageResponse(
      address,
      error instanceof Error ? error.message : 'Unable to submit the request.',
      400
    )
  }
}

export function accessPageResponse(
  address: string,
  error?: string,
  status = 403
): Response {
  return htmlResponse(
    `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>Access required</title>
    <style>${pageStyles}</style>
  </head>
  <body>
    <main>
      <section>
        <div class="eyebrow">Internal application</div>
        <h1>Access approval required</h1>
        <p>This device is currently blocked by the application's network policy.</p>
        ${error ? `<div class="error">${escapeHtml(error)}</div>` : ''}
        <form method="post" action="${ACCESS_REQUEST_PATH}">
          <label>Device or user name<input name="label" maxlength="80" required autocomplete="name" /></label>
          <label>Reason <span>(optional)</span><textarea name="reason" maxlength="500" rows="3"></textarea></label>
          <button type="submit">Request access</button>
        </form>
        <footer>Requesting address <code>${escapeHtml(address)}</code></footer>
      </section>
    </main>
  </body>
</html>`,
    status
  )
}

function accessRequestedResponse(label: string): Response {
  return htmlResponse(`<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>Access requested</title>
    <style>${pageStyles}</style>
  </head>
  <body>
    <main>
      <section>
        <div class="eyebrow">Request submitted</div>
        <h1>Waiting for approval</h1>
        <p>The administrator can now approve <strong>${escapeHtml(label)}</strong> from the local control panel.</p>
        <button type="button" onclick="location.href='/'">Check access</button>
      </section>
    </main>
  </body>
</html>`)
}

async function readRequestInput(request: Request): Promise<Record<string, unknown>> {
  const contentType = request.headers.get('content-type') ?? ''
  if (contentType.includes('application/json')) {
    const value: unknown = await request.json()
    if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
      return value as Record<string, unknown>
    }
    throw new Error('Request body must be an object.')
  }

  const form = await request.formData()
  return Object.fromEntries(form.entries())
}

function readText(
  value: unknown,
  label: string,
  maximumLength: number,
  required: boolean
): string {
  if (typeof value !== 'string') {
    if (!required) return ''
    throw new Error(`${label} is required.`)
  }
  const normalized = value.trim()
  if (required && !normalized) throw new Error(`${label} is required.`)
  if (normalized.length > maximumLength) {
    throw new Error(`${label} must be ${String(maximumLength)} characters or fewer.`)
  }
  return normalized
}

function htmlResponse(body: string, status = 200): Response {
  return new Response(body, {
    status,
    headers: {
      'Cache-Control': 'no-store',
      'Content-Security-Policy':
        "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
      'Content-Type': 'text/html; charset=utf-8',
      'Referrer-Policy': 'no-referrer',
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY',
    },
  })
}

function methodNotAllowed(allow: string): Response {
  return new Response('Method Not Allowed', { status: 405, headers: { Allow: allow } })
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>'"]/g, (character) => {
    switch (character) {
      case '&':
        return '&amp;'
      case '<':
        return '&lt;'
      case '>':
        return '&gt;'
      case "'":
        return '&#39;'
      default:
        return '&quot;'
    }
  })
}

const pageStyles = `
:root { color-scheme: light dark; font-family: ui-sans-serif, system-ui, sans-serif; }
* { box-sizing: border-box; }
body { margin: 0; background: #f5f5f5; color: #171717; }
main { min-height: 100vh; display: grid; place-items: center; padding: 24px; }
section { width: min(100%, 440px); border: 1px solid #dedede; border-radius: 12px; background: white; padding: 28px; box-shadow: 0 16px 50px rgb(0 0 0 / 8%); }
.eyebrow { color: #737373; font-size: 12px; font-weight: 600; letter-spacing: .08em; text-transform: uppercase; }
h1 { margin: 8px 0; font-size: 24px; letter-spacing: -.025em; }
p { margin: 0 0 22px; color: #525252; line-height: 1.55; }
form { display: grid; gap: 16px; }
label { display: grid; gap: 6px; font-size: 13px; font-weight: 600; }
label span, footer { color: #737373; font-weight: 400; }
input, textarea { width: 100%; border: 1px solid #d4d4d4; border-radius: 7px; background: transparent; color: inherit; padding: 9px 10px; font: inherit; }
button { border: 0; border-radius: 7px; background: #171717; color: white; padding: 10px 14px; font: inherit; font-weight: 600; cursor: pointer; }
footer { margin-top: 22px; font-size: 12px; }
code { font-family: ui-monospace, monospace; }
.error { margin-bottom: 16px; border-radius: 7px; background: #fef2f2; color: #991b1b; padding: 10px; font-size: 13px; }
@media (prefers-color-scheme: dark) {
  body { background: #090909; color: #fafafa; }
  section { border-color: #262626; background: #171717; }
  p, .eyebrow, label span, footer { color: #a3a3a3; }
  input, textarea { border-color: #404040; }
  button { background: #fafafa; color: #171717; }
  .error { background: #450a0a; color: #fecaca; }
}
`
