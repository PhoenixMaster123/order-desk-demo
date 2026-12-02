/* Serve the existing prototype API inside the browser for the static demo. */
importScripts('./runtime/pyodide.js', './runtime/pyodide.asm.js')

const root = new URL(self.registration.scope)
const apiPrefix = new URL('api/', root).pathname
let runtime
let queue = Promise.resolve()

self.addEventListener('install', event => event.waitUntil(self.skipWaiting()))
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()))

function syncDatabase(pyodide, load) {
  return new Promise((resolve, reject) => {
    pyodide.FS.syncfs(load, error => { if (error) reject(error); else resolve() })
  })
}

async function startRuntime() {
  const pyodide = await loadPyodide({ indexURL: new URL('runtime/', root).href })
  await pyodide.loadPackage(['fastapi', 'sqlite3', 'pyyaml'])
  const archive = await fetch(new URL('scenario-engine.zip', root))
  if (!archive.ok) throw new Error('The scenario engine could not be loaded.')
  pyodide.unpackArchive(await archive.arrayBuffer(), 'zip', { extractDir: '/orderdesk' })
  pyodide.FS.mkdir('/order-desk-demo')
  pyodide.FS.mount(pyodide.FS.filesystems.IDBFS, {}, '/order-desk-demo')
  await syncDatabase(pyodide, true)
  await pyodide.runPythonAsync("import sys\nsys.path.insert(0, '/orderdesk')\nfrom pages_bridge import respond")
  return { pyodide, respond: pyodide.globals.get('respond') }
}

async function serve(request, url) {
  const { pyodide, respond } = await (runtime ??= startRuntime().catch(error => {
    runtime = undefined
    throw error
  }))
  const path = url.pathname.slice(root.pathname.length - 1)
  const input = {
    method: request.method,
    path,
    query: url.search.slice(1),
    headers: [...request.headers.entries()],
    body: request.method === 'POST' ? await request.text() : '',
  }
  const { status, headers, body } = JSON.parse(await respond(JSON.stringify(input)))
  if (request.method === 'POST' && status < 400) await syncDatabase(pyodide, false)
  return new Response(status === 204 ? null : body, { status, headers })
}

self.addEventListener('fetch', event => {
  const url = new URL(event.request.url)
  if (url.origin !== root.origin || !url.pathname.startsWith(apiPrefix)) return
  const result = queue.then(() => serve(event.request, url))
  queue = result.catch(() => {})
  event.respondWith(result.catch(error => {
    console.error('Order Desk demo API', error)
    return Response.json({
      error: 'demo-unavailable',
      message: url.searchParams.get('lang') === 'en'
        ? 'The browser demo could not open its local session. Please reload and try again.'
        : 'Die Browser-Demo konnte die lokale Sitzung nicht öffnen. Bitte laden Sie die Seite neu.',
    }, { status: 503 })
  }))
})

