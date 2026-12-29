import test from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import { probeHttpTarget, probeProxyEndpoint } from '../src/host/probes.js'

test('probeProxyEndpoint accepts a loopback TCP listener and rejects closed ports', async () => {
  const server = http.createServer()
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  const port = server.address().port
  try {
    await probeProxyEndpoint({ url: `http://127.0.0.1:${port}`, timeoutMs: 1000 })
  } finally {
    await new Promise(resolve => server.close(resolve))
  }
  await assert.rejects(
    probeProxyEndpoint({ url: `http://127.0.0.1:${port}`, timeoutMs: 500 }),
    error => error.code === 'ECONNREFUSED' || /ECONNREFUSED/.test(String(error.message)),
  )
  await assert.rejects(probeProxyEndpoint({ url: 'socks5://127.0.0.1:7890', timeoutMs: 500 }))
})

test('probeHttpTarget sends one deadline-bound HEAD request and drains the body', async () => {
  const calls = []
  let drained = 0
  const dispatcher = {
    async request(input) {
      calls.push(input)
      return {
        statusCode: 405,
        body: { async dump() { drained++ } },
      }
    },
  }
  const response = await probeHttpTarget({
    dispatcher,
    url: 'https://example.test/models?x=1',
    timeoutMs: 2000,
  })
  assert.deepEqual(response, { statusCode: 405 })
  assert.equal(drained, 1)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].origin, 'https://example.test')
  assert.equal(calls[0].path, '/models')
  await assert.rejects(probeHttpTarget({ dispatcher, url: 'https://demo:pw@example.test/', timeoutMs: 1000 }), /credentials/)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].method, 'HEAD')
  assert.equal(calls[0].headers['user-agent'], 'dsh-proxy-diagnostics/1.0')
  assert.equal(calls[0].signal instanceof AbortSignal, true)
})

test('probeHttpTarget propagates transport errors for classification', async () => {
  const dispatcher = {
    async request() {
      throw Object.assign(new Error('connect ETIMEDOUT'), { code: 'ETIMEDOUT' })
    },
  }
  await assert.rejects(
    probeHttpTarget({ dispatcher, url: 'https://example.test/', timeoutMs: 1000 }),
    error => error.code === 'ETIMEDOUT',
  )
})
