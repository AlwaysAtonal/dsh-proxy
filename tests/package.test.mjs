import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { PACKAGE_NAME } from '../src/core/config.js'
import { validateRelease } from '../scripts/release.mjs'

const root = fileURLToPath(new URL('..', import.meta.url))

test('GitHub packaging rejects mismatched tags, unsafe hooks and registry publishing', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'))
  validateRelease(pkg, `v${pkg.version}`)
  for (const tag of ['v1.0.2', 'v1.1.0-rc.1', 'master', '']) {
    assert.throws(() => validateRelease(pkg, tag))
  }
  assert.throws(() => validateRelease({ ...pkg, private: false }))
  assert.throws(() => validateRelease({ ...pkg, scripts: { prepare: 'build' } }))
  assert.throws(() => validateRelease({ ...pkg, publishConfig: { access: 'public' } }))
})

test('bundle manifest exports its runtime, locale, icon and metadata files', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'))
  assert.equal(pkg.name, 'dsh-proxy')
  assert.equal(pkg.name, PACKAGE_NAME)
  assert.equal(pkg.private, true)
  assert.equal(pkg.publishConfig, undefined)
  assert.match(pkg.version, /^\d+\.\d+\.\d+$/)
  assert.equal(pkg.type, 'module')
  assert.equal(pkg.dsh.bundle.patch, './cordis.patch.yml')
  assert.equal(pkg.dsh.client.platform, 'web')
  assert.equal(pkg.exports['.'], './index.js')
  assert.equal(pkg.exports['./client'], './client.js')
  assert.equal(pkg.exports['./package.json'], './package.json')
  assert.equal(pkg.exports['./icon'], './icon.svg')
  for (const locale of ['en', 'zh']) {
    const data = JSON.parse(fs.readFileSync(path.join(root, `locale/${locale}.json`), 'utf8'))
    assert.equal(typeof data.meta.title, 'string')
    assert.equal(typeof data.meta.description, 'string')
    assert.ok(data.meta.title.length > 0 && data.meta.description.length > 20)
    assert.equal(data.meta.detail, undefined)
  }
  for (const file of pkg.files) {
    if (file.includes('*')) continue
    assert.equal(fs.existsSync(path.join(root, file)), true, `missing listed file ${file}`)
  }
  const patch = fs.readFileSync(path.join(root, 'cordis.patch.yml'), 'utf8')
  assert.match(patch, /id: dsh-proxy/)
  assert.match(patch, /name: dsh-proxy$/m)
  const icon = fs.readFileSync(path.join(root, 'icon.svg'), 'utf8')
  assert.match(icon, /viewBox="0 0 36 36"/)
  assert.equal(/<script|<style|<text|<image|foreignObject/i.test(icon), false)
  assert.ok(Buffer.byteLength(icon) < 256 * 1024)
})
