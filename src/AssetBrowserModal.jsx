import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';

const ASSET_FOLDER_KEY = 'srknotes_v3_asset_folder';
const RECENT_ASSETS_KEY = 'srknotes_v3_recent_assets';
const HANDLE_DB_NAME = 'srknotes_v3_handles_db';
const HANDLE_STORE_NAME = 'file_handles';
const DIR_HANDLE_KEY = 'asset_browser_dir_handle';
const SUPPORTED_EXT_RE = /\.(png|jpe?g|gif|webp|bmp|svg|pdf|obj|glb)$/i;

const getTauriApi = () => (typeof window !== 'undefined' && window.__TAURI__ ? window.__TAURI__ : null);

function guessMime(ext) {
  const e = String(ext || '').toLowerCase();
  if (e === 'pdf') return 'application/pdf';
  if (e === 'png') return 'image/png';
  if (e === 'jpg' || e === 'jpeg') return 'image/jpeg';
  if (e === 'webp') return 'image/webp';
  if (e === 'gif') return 'image/gif';
  if (e === 'svg') return 'image/svg+xml';
  if (e === 'glb') return 'model/gltf-binary';
  return 'application/octet-stream';
}

function getBadgeLabel(ext) {
  const e = String(ext || '').toLowerCase();
  if (e === 'obj' || e === 'glb') return '3D';
  if (e === 'pdf') return 'PDF';
  return 'IMG';
}

function getBadgeClass(ext, isDark) {
  const e = String(ext || '').toLowerCase();
  if (e === 'obj' || e === 'glb') return isDark ? 'bg-amber-500/20 text-amber-300' : 'bg-amber-500/15 text-amber-700';
  if (e === 'pdf') return isDark ? 'bg-rose-500/20 text-rose-300' : 'bg-rose-500/15 text-rose-700';
  return isDark ? 'bg-sky-500/20 text-sky-300' : 'bg-sky-500/15 text-sky-700';
}

async function idbGetDirHandle() {
  try {
    const db = await new Promise((res, rej) => {
      const r = indexedDB.open(HANDLE_DB_NAME, 1);
      r.onupgradeneeded = () => {
        if (!r.result.objectStoreNames.contains(HANDLE_STORE_NAME)) r.result.createObjectStore(HANDLE_STORE_NAME);
      };
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
    return await new Promise((res) => {
      const tx = db.transaction(HANDLE_STORE_NAME, 'readonly');
      const req = tx.objectStore(HANDLE_STORE_NAME).get(DIR_HANDLE_KEY);
      req.onsuccess = () => res(req.result || null);
      req.onerror = () => res(null);
    });
  } catch {
    return null;
  }
}

async function idbPutDirHandle(handle) {
  try {
    const db = await new Promise((res, rej) => {
      const r = indexedDB.open(HANDLE_DB_NAME, 1);
      r.onupgradeneeded = () => {
        if (!r.result.objectStoreNames.contains(HANDLE_STORE_NAME)) r.result.createObjectStore(HANDLE_STORE_NAME);
      };
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
    await new Promise((res) => {
      const tx = db.transaction(HANDLE_STORE_NAME, 'readwrite');
      tx.objectStore(HANDLE_STORE_NAME).put(handle, DIR_HANDLE_KEY);
      tx.oncomplete = res;
      tx.onerror = res;
    });
  } catch {}
}

function loadRecentAssets() {
  try {
    const raw = JSON.parse(localStorage.getItem(RECENT_ASSETS_KEY) || '[]');
    return Array.isArray(raw) ? raw.slice(0, 24) : [];
  } catch {
    return [];
  }
}

function saveRecentAssets(list) {
  const trimmed = list.slice(0, 24);
  try {
    localStorage.setItem(RECENT_ASSETS_KEY, JSON.stringify(trimmed));
  } catch {}
  return trimmed;
}

export default function AssetBrowserModal({ open, isDark, onClose, onImportFiles }) {
  const searchInputRef = useRef(null);
  const webFileHandlesRef = useRef(new Map());
  const [query, setQuery] = useState('');
  const [linkedFolder, setLinkedFolder] = useState(() => {
    try { return localStorage.getItem(ASSET_FOLDER_KEY) || ''; } catch { return ''; }
  });
  const [assets, setAssets] = useState([]);
  const [recentAssets, setRecentAssets] = useState(() => loadRecentAssets());
  const [loading, setLoading] = useState(false);
  const [pinOpen, setPinOpen] = useState(false);
  const [needsWebReconnect, setNeedsWebReconnect] = useState(false);
  const [statusMsg, setStatusMsg] = useState('');

  const scanTauriFolder = useCallback(async (folderPath) => {
    const tauri = getTauriApi();
    const inv = tauri?.core?.invoke || tauri?.tauri?.invoke;
    if (!folderPath || !inv) return;
    setLoading(true);
    setStatusMsg('');
    try {
      const list = await inv('scan_asset_folder', { rootPath: folderPath });
      setAssets(Array.isArray(list) ? list : []);
    } catch {
      setStatusMsg('Could not read linked folder');
      setAssets([]);
    } finally {
      setLoading(false);
    }
  }, []);

  const scanWebDirHandle = useCallback(async (dirHandle, requestPerm = false) => {
    if (!dirHandle) return;
    setLoading(true);
    setStatusMsg('');
    try {
      if (dirHandle.queryPermission) {
        let perm = await dirHandle.queryPermission({ mode: 'read' });
        if (perm !== 'granted' && requestPerm && dirHandle.requestPermission) {
          perm = await dirHandle.requestPermission({ mode: 'read' });
        }
        if (perm !== 'granted') {
          setNeedsWebReconnect(true);
          setLoading(false);
          return;
        }
      }
      setNeedsWebReconnect(false);
      const out = [];
      webFileHandlesRef.current.clear();
      const walk = async (handle, prefix, depth) => {
        if (depth > 8 || out.length >= 2500) return;
        for await (const [name, entry] of handle.entries()) {
          if (out.length >= 2500) break;
          const relPath = prefix ? `${prefix}/${name}` : name;
          if (entry.kind === 'directory') {
            await walk(entry, relPath, depth + 1);
          } else if (entry.kind === 'file' && SUPPORTED_EXT_RE.test(name)) {
            const ext = (name.split('.').pop() || '').toLowerCase();
            const key = `web:${relPath}`;
            webFileHandlesRef.current.set(key, entry);
            out.push({ name, path: key, relPath, ext });
          }
        }
      };
      await walk(dirHandle, '', 0);
      out.sort((a, b) => a.name.localeCompare(b.name));
      setAssets(out);
    } catch {
      setStatusMsg('Could not read folder');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    setRecentAssets(loadRecentAssets());
    const raf = requestAnimationFrame(() => searchInputRef.current?.focus());
    const tauri = getTauriApi();
    if (tauri && linkedFolder) {
      scanTauriFolder(linkedFolder);
    } else if (!tauri && typeof window !== 'undefined' && window.showDirectoryPicker) {
      idbGetDirHandle().then((h) => {
        if (h) {
          setLinkedFolder(h.name || 'Linked Folder');
          scanWebDirHandle(h, false);
        }
      });
    }
    return () => cancelAnimationFrame(raf);
  }, [open, linkedFolder, scanTauriFolder, scanWebDirHandle]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose?.();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [open, onClose]);

  const handleLinkFolder = async () => {
    const tauri = getTauriApi();
    if (tauri?.dialog?.open) {
      try {
        const dir = await tauri.dialog.open({ directory: true, multiple: false, title: 'Select Assets Folder' });
        if (!dir || Array.isArray(dir)) return;
        try { localStorage.setItem(ASSET_FOLDER_KEY, dir); } catch {}
        setLinkedFolder(dir);
        scanTauriFolder(dir);
      } catch {}
      return;
    }
    if (typeof window !== 'undefined' && window.showDirectoryPicker) {
      try {
        const dirHandle = await window.showDirectoryPicker({ mode: 'read' });
        await idbPutDirHandle(dirHandle);
        setLinkedFolder(dirHandle.name || 'Linked Folder');
        scanWebDirHandle(dirHandle, true);
      } catch {}
      return;
    }
    setStatusMsg('Folder linking works on Desktop (.exe) or Chrome/Edge');
  };

  const handleReconnectWeb = async () => {
    const h = await idbGetDirHandle();
    if (h) scanWebDirHandle(h, true);
  };

  const handlePickAsset = async (item) => {
    const tauri = getTauriApi();
    const inv = tauri?.core?.invoke || tauri?.tauri?.invoke;
    let file = null;
    try {
      if (item.path?.startsWith('web:')) {
        let fh = webFileHandlesRef.current.get(item.path);
        if (!fh) {
          const dirH = await idbGetDirHandle();
          if (dirH) {
            const parts = (item.relPath || item.name).split('/');
            let cur = dirH;
            for (let i = 0; i < parts.length - 1; i++) cur = await cur.getDirectoryHandle(parts[i]);
            fh = await cur.getFileHandle(parts[parts.length - 1]);
          }
        }
        if (fh) file = await fh.getFile();
      } else if (inv && item.path) {
        const bytes = await inv('read_file_bytes', { path: item.path });
        file = new File([new Uint8Array(bytes)], item.name, { type: guessMime(item.ext) });
      }
    } catch {
      setStatusMsg('File not found or unreadable');
      return;
    }
    if (!file) {
      setStatusMsg('Reconnect folder to load file');
      return;
    }
    const updatedRecent = saveRecentAssets([
      { name: item.name, path: item.path, relPath: item.relPath || item.name, ext: item.ext, usedAt: Date.now() },
      ...loadRecentAssets().filter((r) => r.path !== item.path),
    ]);
    setRecentAssets(updatedRecent);
    onImportFiles?.([file]);
    if (!pinOpen) onClose?.();
  };

  const q = query.trim().toLowerCase();
  const filteredRecent = useMemo(
    () => (q ? recentAssets.filter((a) => `${a.name} ${a.relPath}`.toLowerCase().includes(q)) : recentAssets),
    [q, recentAssets]
  );
  const filteredAssets = useMemo(
    () => (q ? assets.filter((a) => `${a.name} ${a.relPath}`.toLowerCase().includes(q)) : assets).slice(0, 180),
    [q, assets]
  );

  if (!open) return null;

  return (
    <div
      onClick={() => onClose?.()}
      className="fixed inset-0 z-50 flex items-center justify-center p-3"
      style={{ backgroundColor: isDark ? 'rgba(0,0,0,0.42)' : 'rgba(15,23,42,0.18)', backdropFilter: 'blur(3px)' }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        onPointerDown={(e) => e.stopPropagation()}
        className={`rounded-2xl border p-3.5 backdrop-blur-2xl backdrop-saturate-150 flex flex-col gap-2.5 ${
          isDark ? 'bg-[#1c1c1e]/75 border-white/20 text-white' : 'bg-white/78 border-white/80 text-slate-900'
        }`}
        style={{
          width: 'min(94vw, 600px)',
          height: 'min(76vh, 520px)',
          boxShadow: isDark
            ? 'inset 0 1px 0 rgba(255,255,255,0.18), 0 24px 64px rgba(0,0,0,0.72)'
            : 'inset 0 1px 0 rgba(255,255,255,0.9), 0 24px 64px rgba(15,23,42,0.2)',
        }}
      >
        <div className="flex items-center gap-2">
          <div className={`flex-1 flex items-center gap-2 px-2.5 py-1.5 rounded-xl border ${isDark ? 'bg-black/35 border-white/14' : 'bg-white/75 border-slate-900/12'}`}>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" className="w-3.5 h-3.5 opacity-60 shrink-0"><circle cx="11" cy="11" r="7" /><path d="M21 21l-4.35-4.35" /></svg>
            <input
              ref={searchInputRef}
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search assets across folders (e.g. grid, cube, resistor)..."
              className="flex-1 min-w-0 bg-transparent text-xs outline-none placeholder:opacity-50"
            />
            {query && <button type="button" onClick={() => setQuery('')} className="text-[10px] opacity-60 hover:opacity-100 cursor-pointer px-1">✕</button>}
          </div>
          <button
            type="button"
            onClick={handleLinkFolder}
            className="px-2.5 py-1.5 rounded-xl text-[11px] font-semibold bg-sky-500 hover:bg-sky-400 text-white cursor-pointer whitespace-nowrap"
          >
            {linkedFolder ? 'Change Folder' : 'Link Folder'}
          </button>
          <button
            type="button"
            onClick={() => setPinOpen((p) => !p)}
            title="Keep Asset Browser open after clicking an item"
            className={`px-2 py-1.5 rounded-xl text-[11px] font-semibold border cursor-pointer ${
              pinOpen
                ? 'border-amber-400 text-amber-400 bg-amber-500/15'
                : isDark ? 'border-white/14 text-white/70 hover:bg-white/10' : 'border-slate-900/12 text-slate-600 hover:bg-slate-200/60'
            }`}
          >
            Pin
          </button>
          <button type="button" onClick={onClose} className={`px-2 py-1.5 rounded-xl text-xs cursor-pointer ${isDark ? 'hover:bg-white/12 text-white/75' : 'hover:bg-slate-200/70 text-slate-600'}`}>✕</button>
        </div>

        <div className="flex items-center justify-between text-[10px] opacity-65 px-0.5">
          <span className="truncate">{linkedFolder ? `Folder: ${linkedFolder}` : 'No folder linked yet — click Link Folder'}</span>
          <span>{loading ? 'Scanning...' : `${assets.length} file(s)`}</span>
        </div>

        {needsWebReconnect && (
          <button type="button" onClick={handleReconnectWeb} className="w-full py-1.5 rounded-xl text-xs font-semibold bg-amber-500/20 border border-amber-400/50 text-amber-300 cursor-pointer">
            Click to Reconnect Linked Folder Permission
          </button>
        )}

        {statusMsg && <div className="text-[11px] text-amber-400 px-1">{statusMsg}</div>}

        <div className="flex-1 overflow-y-auto pr-0.5 space-y-3">
          {filteredRecent.length > 0 && (
            <div>
              <div className="text-[10px] font-semibold uppercase tracking-wider opacity-60 mb-1.5 px-0.5">Recently Used</div>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
                {filteredRecent.map((it) => (
                  <button
                    key={`rec_${it.path}`}
                    type="button"
                    onClick={() => handlePickAsset(it)}
                    title={it.relPath || it.name}
                    className={`flex items-center gap-2 p-2 rounded-xl border text-left transition-colors cursor-pointer ${
                      isDark ? 'border-white/12 bg-white/[0.06] hover:border-sky-400/60 hover:bg-white/12' : 'border-slate-900/10 bg-white/60 hover:border-sky-600/60 hover:bg-white'
                    }`}
                  >
                    <span className={`px-1.5 py-0.5 rounded text-[9px] font-bold shrink-0 ${getBadgeClass(it.ext, isDark)}`}>{getBadgeLabel(it.ext)}</span>
                    <div className="min-w-0 flex-1">
                      <div className="text-[11px] font-medium truncate">{it.name}</div>
                      <div className="text-[9px] opacity-50 truncate">{it.relPath}</div>
                    </div>
                  </button>
                ))}
              </div>
            </div>
          )}

          <div>
            <div className="text-[10px] font-semibold uppercase tracking-wider opacity-60 mb-1.5 px-0.5">Folder Assets</div>
            {filteredAssets.length > 0 ? (
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
                {filteredAssets.map((it) => (
                  <button
                    key={it.path}
                    type="button"
                    onClick={() => handlePickAsset(it)}
                    title={it.relPath || it.name}
                    className={`flex items-center gap-2 p-2 rounded-xl border text-left transition-colors cursor-pointer ${
                      isDark ? 'border-white/12 bg-white/[0.04] hover:border-sky-400/60 hover:bg-white/10' : 'border-slate-900/10 bg-white/50 hover:border-sky-600/60 hover:bg-white'
                    }`}
                  >
                    <span className={`px-1.5 py-0.5 rounded text-[9px] font-bold shrink-0 ${getBadgeClass(it.ext, isDark)}`}>{getBadgeLabel(it.ext)}</span>
                    <div className="min-w-0 flex-1">
                      <div className="text-[11px] font-medium truncate">{it.name}</div>
                      <div className="text-[9px] opacity-50 truncate">{it.relPath}</div>
                    </div>
                  </button>
                ))}
              </div>
            ) : (
              <div className="text-xs opacity-50 text-center py-8">
                {linkedFolder ? (loading ? 'Scanning subfolders...' : 'No matching images, PDFs, or 3D models') : 'Link a folder with your lecture images, PDFs, or 3D models'}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
