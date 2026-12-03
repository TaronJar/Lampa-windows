# Lampa Desktop (Electron)

## Development

```bash
npm install
npm run dev:desktop
```

Gulp serves the existing Lampa web build at http://localhost:3000. Electron opens that local development server.

## Build the Windows installer

```bash
npm install
npm run dist:win
```

The Gulp desktop task creates the local application bundle in `build/github/lampa`. electron-builder packages it into a Windows x64 NSIS installer in `release`.

The Electron renderer runs with context isolation enabled and Node.js integration disabled. External HTTP(S) windows are handed to the operating system browser.
