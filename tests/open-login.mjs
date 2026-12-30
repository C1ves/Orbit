import assert from 'node:assert/strict'

// A fresh tab first loads the SPA, resolves its route, checks /me and then
// checks /auth/step. Page load alone does not mean the form is ready.
export async function openLogin(page, url) {
  const { origin } = new URL(url)
  const events = []
  const start = performance.now()
  const timeout = 20_000
  const record = (kind, status) => events.push([Math.round(performance.now() - start), kind, status])
  const response = (res) => {
    const path = new URL(res.url()).pathname
    if (path === '/api/me' || path === '/api/auth/step') record(path, res.status())
    else if (res.request().isNavigationRequest() || res.status() >= 400)
      record(res.request().resourceType(), res.status())
  }
  const failed = (req) => record(req.resourceType(), req.failure()?.errorText)
  const crashed = (error) => record('page error', error.name)
  page.on('response', response)
  page.on('requestfailed', failed)
  page.on('pageerror', crashed)
  try {
    const [identity, step, document] = await Promise.all([
      page.waitForResponse(origin + '/api/me', { timeout }),
      page.waitForResponse(origin + '/api/auth/step', { timeout }),
      page.goto(url, { timeout }),
    ])
    assert.equal(document.status(), 200, 'Application page failed to load')
    assert.equal(identity.status(), 401, 'Expected an unauthenticated tab')
    assert.equal(step.status(), 200, 'Login state check failed')
    await page.getByRole('heading', { name: '登录', exact: true }).waitFor()
    return document
  } catch (error) {
    // Never log the entry URL, invite, device code, response body or cookies.
    console.error('Login startup (ms, resource, result)', events)
    throw error
  } finally {
    page.off('response', response)
    page.off('requestfailed', failed)
    page.off('pageerror', crashed)
  }
}
