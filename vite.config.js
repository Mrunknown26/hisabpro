import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { createHash } from 'node:crypto';
import { readFile, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

function offlineShell() {
  return {
    name: 'hisabpro-offline-shell',
    apply: 'build',
    async closeBundle() {
      const assets = (await readdir('dist/assets')).sort().map(name => '/assets/' + name);
      const shell = ['/','/manifest.webmanifest','/icon-192.png','/icon-512.png','/icon-maskable.png',...assets];
      const revision = createHash('sha256');
      for (const asset of shell) revision.update(await readFile(path.join('dist',asset === '/' ? 'index.html' : asset)));
      const worker = await readFile('public/sw.js','utf8');
      await writeFile('dist/sw.js',worker.replace('__HP_REVISION__',revision.digest('hex').slice(0,16)).replace('/*__HP_SHELL__*/ []',JSON.stringify(shell)));
    },
  };
}

export default defineConfig({
  plugins: [react(), offlineShell()],
  server: {
    strictPort: true,
    proxy: {
      '/api': 'http://127.0.0.1:3000',
      '/socket.io': { target:'http://127.0.0.1:3000', ws:true },
    },
  },
});
