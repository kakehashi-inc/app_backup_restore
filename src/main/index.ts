import path from 'path';
import { app, BrowserWindow, nativeTheme, ipcMain } from 'electron';
import { registerIpcHandlers } from './ipc/index';
import { ensureAppDirectories, loadConfig, saveConfig, toAppLanguage } from './services/config';
import { setupConsoleBridge, setMainWindow } from './utils/console-bridge';
import { fixPathOnMacOS } from './utils/exec';
import { initializeUpdater, scheduleStartupCheck, isUpdateInstalling } from './services/updater';

let mainWindow: BrowserWindow | null = null;

const isDev = process.env.NODE_ENV === 'development' || process.argv.includes('--dev');

function createWindow() {
    mainWindow = new BrowserWindow({
        width: 1200,
        height: 800,
        frame: false,
        titleBarStyle: 'hidden',
        webPreferences: {
            preload: path.join(__dirname, '../preload/index.js'),
        },
        show: false,
    });

    // Set main window for console bridge
    setMainWindow(mainWindow);

    if (isDev) {
        mainWindow.loadURL('http://localhost:3001');
        // Ensure DevTools are visible in development
        try {
            mainWindow.webContents.openDevTools({ mode: 'detach' });
        } catch {}
        // Keyboard shortcuts to toggle DevTools without menu
        mainWindow.webContents.on('before-input-event', (event, input) => {
            const isToggleCombo =
                (input.key?.toLowerCase?.() === 'i' && (input.control || input.meta) && input.shift) ||
                input.key === 'F12';
            if (isToggleCombo) {
                event.preventDefault();
                if (mainWindow && !mainWindow.isDestroyed()) {
                    mainWindow.webContents.toggleDevTools();
                }
            }
        });
    } else {
        mainWindow.loadFile(path.join(__dirname, '../renderer/index.html'));
    }

    mainWindow.on('ready-to-show', () => mainWindow?.show());
    mainWindow.on('closed', () => {
        setMainWindow(null);
        mainWindow = null;
    });
}

app.whenReady().then(async () => {
    // Fix PATH on macOS
    if (process.platform === 'darwin') {
        await fixPathOnMacOS();
    }

    // Setup console bridge to send main process logs to DevTools
    setupConsoleBridge();

    ensureAppDirectories();
    const initialConfig = loadConfig();
    nativeTheme.themeSource = initialConfig.darkMode ? 'dark' : 'light';
    registerIpcHandlers();
    // App info & window control IPCs
    ipcMain.handle('app:getInfo', async () => {
        // eslint-disable-next-line @typescript-eslint/no-var-requires
        const pkg = require('../../package.json');
        return {
            name: app.getName() || pkg.name || 'App Backup Restore',
            version: pkg.version || app.getVersion(),
            language: toAppLanguage(loadConfig().language),
            theme: nativeTheme.shouldUseDarkColors ? 'dark' : 'light',
            os: process.platform as 'win32' | 'darwin' | 'linux',
        };
    });

    ipcMain.handle('app:setTheme', (_e, theme: 'light' | 'dark' | 'system') => {
        nativeTheme.themeSource = theme;
        saveConfig({ ...loadConfig(), darkMode: nativeTheme.shouldUseDarkColors });
        return { theme };
    });

    ipcMain.handle('app:setLanguage', (_e, lang: 'ja' | 'en') => {
        const language = toAppLanguage(lang);
        saveConfig({ ...loadConfig(), language });
        return { language };
    });

    ipcMain.handle('window:minimize', () => {
        mainWindow?.minimize();
    });
    ipcMain.handle('window:maximizeOrRestore', () => {
        if (!mainWindow) return false;
        if (mainWindow.isMaximized()) {
            mainWindow.unmaximize();
            return false;
        }
        mainWindow.maximize();
        return true;
    });
    ipcMain.handle('window:isMaximized', () => mainWindow?.isMaximized() ?? false);
    ipcMain.handle('window:close', () => {
        mainWindow?.close();
    });

    initializeUpdater();
    createWindow();
    if (mainWindow) {
        scheduleStartupCheck(mainWindow);
    }
});

app.on('window-all-closed', () => {
    // While an update is installing, the updater owns the quit/relaunch sequence.
    // Calling app.quit() here would race it and can abort the macOS install.
    if (isUpdateInstalling()) return;
    app.quit();
});

app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
});
