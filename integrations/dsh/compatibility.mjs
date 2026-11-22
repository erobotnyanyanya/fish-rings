import {readFileSync} from 'node:fs';

export const supportedDshVersions = Object.freeze(['0.2.2-rc.3', '0.2.2-rc.5']);

// Resolve from the actual loop entry so Desktop's bundled host and standalone
// Web report the version each loaded, including in the restricted child.
export function loopVersion(entryUrl) {
  const manifest = JSON.parse(readFileSync(new URL('../package.json', entryUrl), 'utf8'));
  if (manifest.name !== '@deepseek-ai/dsh-agent-loop') throw Error('dsh_loop_package_invalid');
  return manifest.version;
}
