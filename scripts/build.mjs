import fs from 'node:fs';
import path from 'node:path';
import { build } from 'vite';
import react from '@vitejs/plugin-react';

const rootDir = process.cwd();
const distDir = path.resolve(rootDir, 'dist');

function cleanDir(dir) {
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
}

function copyDir(src, dest) {
  if (!fs.existsSync(src)) return;
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const srcPath = path.join(src, entry.name);
    const destPath = path.join(dest, entry.name);
    if (entry.isDirectory()) {
      copyDir(srcPath, destPath);
    } else {
      fs.copyFileSync(srcPath, destPath);
    }
  }
}

async function runBuild() {
  cleanDir(distDir);

  // 1. Build multi-page HTML entry points (popup, vault, offscreen)
  await build({
    root: rootDir,
    base: './',
    plugins: [react()],
    build: {
      outDir: 'dist',
      emptyOutDir: false,
      sourcemap: false,
      minify: 'esbuild',
      rollupOptions: {
        input: {
          popup: path.resolve(rootDir, 'popup.html'),
          vault: path.resolve(rootDir, 'vault.html'),
          scanner: path.resolve(rootDir, 'scanner.html'),
          offscreen: path.resolve(rootDir, 'offscreen.html'),
        },
        output: {
          entryFileNames: 'assets/[name]-[hash].js',
          chunkFileNames: 'assets/[name]-[hash].js',
          assetFileNames: 'assets/[name]-[hash][extname]',
        },
      },
    },
  });

  // 2. Build background service worker as a single ES module file
  await build({
    root: rootDir,
    configFile: false,
    build: {
      outDir: 'dist',
      emptyOutDir: false,
      sourcemap: false,
      minify: 'esbuild',
      lib: {
        entry: path.resolve(rootDir, 'src/background/index.ts'),
        formats: ['es'],
        fileName: () => 'background.js',
      },
      rollupOptions: {
        output: {
          inlineDynamicImports: true,
        },
      },
    },
  });

  // 3. Build content script as a single self-contained IIFE
  await build({
    root: rootDir,
    configFile: false,
    build: {
      outDir: 'dist',
      emptyOutDir: false,
      sourcemap: false,
      minify: 'esbuild',
      lib: {
        entry: path.resolve(rootDir, 'src/content/index.ts'),
        name: 'VaultKeyContent',
        formats: ['iife'],
        fileName: () => 'content.js',
      },
      rollupOptions: {
        output: {
          inlineDynamicImports: true,
        },
      },
    },
  });

  // 4. Build screen QR scanner overlay script as a single self-contained IIFE
  await build({
    root: rootDir,
    configFile: false,
    build: {
      outDir: 'dist',
      emptyOutDir: false,
      sourcemap: false,
      minify: 'esbuild',
      lib: {
        entry: path.resolve(rootDir, 'src/scanner/overlay.ts'),
        name: 'VaultKeyScannerOverlay',
        formats: ['iife'],
        fileName: () => 'scanner-overlay.js',
      },
      rollupOptions: {
        output: {
          inlineDynamicImports: true,
        },
      },
    },
  });

  // 5. Copy public assets (manifest.json, icons)
  copyDir(path.resolve(rootDir, 'public'), distDir);

  console.log('Extension built successfully to dist/');
}

runBuild().catch((err) => {
  console.error(err);
  process.exit(1);
});
