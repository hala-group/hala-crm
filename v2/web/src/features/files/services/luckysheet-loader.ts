declare global {
  interface Window {
    luckysheet?: {
      create: (config: Record<string, unknown>) => void;
      destroy?: () => void;
      exitEditMode?: (options?: Record<string, unknown>) => void;
      getAllSheets: () => unknown[];
      getluckysheet_select_save?: () => Array<{
        row?: [number, number];
        column?: [number, number];
        row_focus?: number;
        column_focus?: number;
      }>;
      getCellValue: (row: number, col: number) => unknown;
    };
    LuckyExcel?: {
      transformExcelToLucky: (
        file: File,
        callback: (exportJson: { sheets?: unknown[] }) => void,
        errorHandler: (err: unknown) => void,
      ) => void;
    };
  }
}

const CSS_URLS = [
  'https://cdn.jsdelivr.net/npm/luckysheet/dist/plugins/css/pluginsCss.css',
  'https://cdn.jsdelivr.net/npm/luckysheet/dist/plugins/plugins.css',
  'https://cdn.jsdelivr.net/npm/luckysheet/dist/css/luckysheet.css',
  'https://cdn.jsdelivr.net/npm/luckysheet/dist/assets/iconfont/iconfont.css',
];

const SCRIPT_URLS = [
  'https://cdn.jsdelivr.net/npm/luckysheet/dist/plugins/js/plugin.js',
  'https://cdn.jsdelivr.net/npm/luckysheet/dist/luckysheet.umd.js',
  'https://cdn.jsdelivr.net/npm/luckyexcel/dist/luckyexcel.umd.js',
];

let loadPromise: Promise<void> | null = null;

function loadScript(src: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const existing = document.querySelector(`script[src="${src}"]`) as HTMLScriptElement | null;
    if (existing) {
      if (existing.dataset.loaded === '1') {
        resolve();
        return;
      }
      existing.addEventListener('load', () => resolve(), { once: true });
      existing.addEventListener(
        'error',
        () => reject(new Error(`فشل تحميل مكتبة Luckysheet من: ${src}`)),
        { once: true },
      );
      return;
    }

    const script = document.createElement('script');
    script.src = src;
    script.async = false;
    script.onload = () => {
      script.dataset.loaded = '1';
      resolve();
    };
    script.onerror = () => reject(new Error(`فشل تحميل مكتبة Luckysheet من: ${src}`));
    document.body.appendChild(script);
  });
}

/**
 * Lazily injects Luckysheet & LuckyExcel CSS/JS assets once per session.
 */
export function loadLuckysheetAssets(): Promise<void> {
  if (window.luckysheet && window.LuckyExcel) {
    return Promise.resolve();
  }
  if (loadPromise) {
    return loadPromise;
  }

  for (const url of CSS_URLS) {
    if (!document.querySelector(`link[href="${url}"]`)) {
      const link = document.createElement('link');
      link.rel = 'stylesheet';
      link.href = url;
      document.head.appendChild(link);
    }
  }

  loadPromise = SCRIPT_URLS.reduce(
    (chain, src) => chain.then(() => loadScript(src)),
    Promise.resolve(),
  ).catch((err) => {
    loadPromise = null;
    throw err;
  });

  return loadPromise;
}
