import {defineConfig, transformWithEsbuild, type Plugin} from 'vite'
import react from '@vitejs/plugin-react'
import {createHash} from 'node:crypto'
import {readdirSync, readFileSync, writeFileSync} from 'node:fs'
import {join, relative, resolve, sep} from 'node:path'
import {buildPrecache, injectPrecache, type BuiltFile} from './src/utils/precache.ts'

// ak-kw2c: after the build, write the app-shell precache list into dist/sw.js
// (public/sw.js is copied as-is first). No dependency: the list is the built
// files filtered by src/utils/precache.ts.
function precacheServiceWorker(): Plugin {
    let outDir = 'dist'
    return {
        name: 'akk-precache-sw',
        apply: 'build',
        configResolved(config) {
            outDir = resolve(config.root, config.build.outDir)
        },
        closeBundle() {
            const files: BuiltFile[] = []
            const walk = (dir: string) => {
                for (const ent of readdirSync(dir, {withFileTypes: true})) {
                    const full = join(dir, ent.name)
                    if (ent.isDirectory()) walk(full)
                    else files.push({
                        path: relative(outDir, full).split(sep).join('/'),
                        hash: createHash('sha256').update(readFileSync(full)).digest('hex').slice(0, 16),
                    })
                }
            }
            walk(outDir)
            const swPath = join(outDir, 'sw.js')
            const manifest = buildPrecache(files)
            writeFileSync(swPath, injectPrecache(readFileSync(swPath, 'utf8'), manifest))
            this.info?.(`sw.js precache: ${manifest.entries.length} files, version ${manifest.version}`)
        },
    }
}

export default defineConfig({
    plugins: [
        {
            name: 'treat-js-files-as-jsx',
            async transform(code, id) {
                if (!id.match(/src\/.*\.js$/)) return null

                // Use the exposed transform from vite, instead of directly
                // transforming with esbuild
                return transformWithEsbuild(code, id, {
                    loader: 'jsx',
                    jsx: 'automatic',
                })
            },
        },
        react(),
        precacheServiceWorker(),
    ],

    server: {
        host: '127.0.0.1',
    },

    optimizeDeps: {
        force: true,
        esbuildOptions: {
            loader: {
                '.js': 'jsx',
            },
        },
    },
})