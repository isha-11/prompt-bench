import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const PROJECT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export const DATASETS = ['agnews', 'banking77', 'goemotions'];
// Article text of these datasets is not redistributed: it stays out of git, and runs refer to rows by ID.
export const TEXT_NOT_COMMITTED = new Set(['agnews']);
export const SPLITS = ['dev', 'test'];

export function resolvePaths(root = PROJECT_ROOT, overrides = {}) {
  return {
    root,
    dataDir: overrides.dataDir ?? path.join(root, 'data'),
    runsDir: overrides.runsDir ?? path.join(root, 'runs'),
    cacheDir: overrides.cacheDir ?? path.join(root, 'cache'),
    configPath: overrides.configPath ?? path.join(root, 'config', 'model.json'),
    decodingPath: overrides.decodingPath ?? path.join(root, 'config', 'decoding.json'),
    envPath: overrides.envPath ?? path.join(root, '.env'),
  };
}
