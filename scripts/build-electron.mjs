import esbuild from 'esbuild';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');

await Promise.all([
  esbuild.build({
    entryPoints: [path.join(root, 'src/main/main.ts')],
    bundle: true,
    platform: 'node',
    target: 'node20',
    format: 'cjs',
    outfile: path.join(root, 'dist-electron/main.cjs'),
    // Only keep Electron runtime and native C++ addons external; bundle pure-JS
    // Node dependencies so electron-builder cannot drop/mis-hoist transitive deps
    // (e.g. archiver -> zip-stream -> archiver-utils).
    external: ['electron', 'better-sqlite3'],
    sourcemap: true,
    alias: {
      '@shared': path.join(root, 'src/shared'),
      '@main': path.join(root, 'src/main'),
    },
  }),
  esbuild.build({
    entryPoints: [path.join(root, 'src/main/preload.ts')],
    bundle: true,
    platform: 'node',
    target: 'node20',
    format: 'cjs',
    outfile: path.join(root, 'dist-electron/preload.cjs'),
    external: ['electron'],
    sourcemap: true,
    alias: {
      '@shared': path.join(root, 'src/shared'),
    },
  }),
]);

console.log('Built Electron main & preload bundles.');
