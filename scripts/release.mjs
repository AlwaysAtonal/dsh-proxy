import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import manifest from '../package.json' with { type: 'json' }

const root = fileURLToPath(new URL('../', import.meta.url))
const expected = [
  'LICENSE', 'README.md', 'README.zh-CN.md', 'client.js', 'cordis.patch.yml', 'icon.svg',
  'index.js', 'locale/en.json', 'locale/zh.json', 'package.json', 'src/core/config.js',
  'src/core/diagnostics.js', 'src/core/proxy-controller.js', 'src/host/probes.js', 'src/host/targets.js',
]

export function validateRelease(pkg, tag) {
  assert.equal(pkg.name, 'dsh-plugin-local-proxy')
  assert.match(pkg.version, /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/)
  if (tag !== undefined) assert.equal(tag, `v${pkg.version}`, 'Tag must match the package version')
  assert.ok(!pkg.private)
  assert.equal(pkg.publishConfig.access, 'public')
  assert.equal(pkg.publishConfig.registry, 'https://registry.npmjs.org/')
  assert.equal(pkg.repository.url, 'git+https://github.com/AlwaysAtonal/dsh-proxy.git')
  for (const name of ['preinstall', 'install', 'postinstall', 'prepare', 'prepack']) {
    assert.ok(!pkg.scripts?.[name], `Unexpected lifecycle hook: ${name}`)
  }
}

function pack(tag) {
  validateRelease(manifest, tag)
  const dir = join(root, 'dist')
  mkdirSync(dir, { recursive: true })
  const stage = mkdtempSync(join(realpathSync(dir), '.stage-'))
  const filename = `${manifest.name}-${manifest.version}.tgz`
  try {
    // Normalize file modes on copies so the workstation and CI pack identical bytes.
    for (const name of expected) {
      const path = join(stage, name)
      mkdirSync(dirname(path), { recursive: true })
      copyFileSync(join(root, name), path)
      chmodSync(path, 0o644)
    }
    const [result] = JSON.parse(execFileSync('npm', ['pack', '--ignore-scripts', '--json', '--pack-destination', dir], {
      cwd: stage, encoding: 'utf8',
    }))
    assert.equal(result.filename, filename)
    assert.deepEqual(result.files.map(file => file.path).sort(), expected.slice().sort(), 'Check the package file list')
  } finally {
    assert.equal(realpathSync(stage), stage)
    assert.equal(dirname(stage), realpathSync(dir))
    assert.match(basename(stage), /^\.stage-[a-zA-Z0-9]{6}$/)
    rmSync(stage, { recursive: true })
  }
  const archive = readFileSync(join(dir, filename))
  const sha256 = createHash('sha256').update(archive).digest('hex')
  const sums = `${sha256}  ${filename}\n`
  writeFileSync(join(dir, 'SHA256SUMS'), sums)
  process.stdout.write(sums)
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  assert.equal(process.argv[2], 'pack', 'Usage: node scripts/release.mjs pack [vX.Y.Z]')
  pack(process.argv[3])
}
