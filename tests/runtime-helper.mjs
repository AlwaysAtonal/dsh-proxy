import { createRequire } from 'node:module'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

export const installDir = process.env.DSH_INSTALL_DIR || fileURLToPath(new URL('../ci/', import.meta.url))

/** Desktop's Electron runtime can read ASAR. CI loads the same packages from npm. */
export async function loadInstalledPackage(name) {
  if (installDir.includes('app.asar') && !process.versions.electron) {
    throw new Error('Run integration tests with ELECTRON_RUN_AS_NODE=1 and DSH_NODE_EXECUTABLE')
  }
  const require = createRequire(join(installDir, 'package.json'))
  const resolved = require.resolve(name, { paths: [installDir] })
  return await import(pathToFileURL(resolved).href)
}
