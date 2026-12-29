import { createRequire } from 'node:module'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

export const installDir = process.env.DSH_INSTALL_DIR

/** Load a package from the running DSH installation (requires the DSH Electron Node runtime). */
export async function loadInstalledPackage(name) {
  if (!installDir) throw new Error('DSH_INSTALL_DIR is not set')
  if (!process.versions.electron) {
    throw new Error('Run integration tests with ELECTRON_RUN_AS_NODE=1 and DSH_NODE_EXECUTABLE')
  }
  const require = createRequire(join(installDir, 'package.json'))
  const resolved = require.resolve(name, { paths: [installDir] })
  return await import(pathToFileURL(resolved).href)
}
