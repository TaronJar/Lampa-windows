const { spawn } = require('node:child_process')
const path = require('node:path')
const waitOn = require('wait-on')
const electronPath = require('electron')

const root = path.resolve(__dirname, '..')
const children = new Set()
let shuttingDown = false

function launch(command, args, name) {
    const child = spawn(command, args, {
        cwd: root,
        stdio: 'inherit',
        windowsHide: true
    })

    children.add(child)
    child.once('exit', () => children.delete(child))
    child.once('error', error => {
        console.error(`[${name}] ${error.message}`)
    })

    return child
}

function stopChildren() {
    if (shuttingDown) return
    shuttingDown = true

    for (const child of children) {
        if (!child.killed) child.kill()
    }
}

process.once('SIGINT', () => {
    stopChildren()
    process.exitCode = 130
})

process.once('SIGTERM', () => {
    stopChildren()
    process.exitCode = 143
})

async function main() {
    launch(process.execPath, [require.resolve('gulp/bin/gulp.js')], 'gulp')
    launch(process.execPath, [path.join(root, 'scripts/download-torrserver.cjs')], 'TorrServer download')

    try {
        await waitOn({
            resources: ['http://localhost:3000', 'file:build/web/app.js'],
            timeout: 120000
        })
    } catch (error) {
        console.error(`Не удалось дождаться запуска Lampa: ${error.message}`)
        stopChildren()
        process.exitCode = 1
        return
    }

    if (shuttingDown) return

    const app = launch(electronPath, ['.'], 'Electron')
    app.once('exit', (code, signal) => {
        stopChildren()
        if (signal) {
            console.log(`Electron завершён сигналом ${signal}`)
        }
        process.exitCode = code ?? 1
    })
}

main().catch(error => {
    console.error(error)
    stopChildren()
    process.exitCode = 1
})
