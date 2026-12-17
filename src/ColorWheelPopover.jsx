import React, { useEffect, useRef, useState } from 'react';

const WHEEL_SIZE = 148;
const QUICK_PRESETS = [
  '#e03131',
  '#ff922b',
  '#38bdf8',
  '#3b82f6',
  '#a855f7',
  '#22d3ee',
  '#84cc16',
  '#f472b6',
];

function clamp(n, min, max) {
  return Math.max(min, Math.min(max, n));
}

function hexToRgb(hex) {
  const clean = String(hex || '#e03131').replace('#', '').trim();
  const full =
    clean.length === 3
      ? clean.split('').map((c) => c + c).join('')
      : clean.padEnd(6, '0').slice(0, 6);
  const num = parseInt(full, 16);
  if (Number.isNaN(num)) return { r: 224, g: 49, b: 49 };
  return { r: (num >> 16) & 255, g: (num >> 8) & 255, b: num & 255 };
}

function rgbToHex(r, g, b) {
  const toHex = (v) => clamp(Math.round(v), 0, 255).toString(16).padStart(2, '0');
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

function hsvToRgb(h, s, v) {
  const c = v * s;
  const hh = (((h % 360) + 360) % 360) / 60;
  const x = c * (1 - Math.abs((hh % 2) - 1));
  const m = v - c;
  let r1 = 0, g1 = 0, b1 = 0;
  if (hh < 1) { r1 = c; g1 = x; }
  else if (hh < 2) { r1 = x; g1 = c; }
  else if (hh < 3) { g1 = c; b1 = x; }
  else if (hh < 4) { g1 = x; b1 = c; }
  else if (hh < 5) { r1 = x; b1 = c; }
  else { r1 = c; b1 = x; }
  return { r: (r1 + m) * 255, g: (g1 + m) * 255, b: (b1 + m) * 255 };
}

function rgbToHsv(r, g, b) {
  const rn = r / 255, gn = g / 255, bn = b / 255;
  const max = Math.max(rn, gn, bn), min = Math.min(rn, gn, bn), d = max - min;
  let h = 0;
  if (d !== 0) {
    if (max === rn) h = 60 * (((gn - bn) / d) % 6);
    else if (max === gn) h = 60 * ((bn - rn) / d + 2);
    else h = 60 * ((rn - gn) / d + 4);
  }
  if (h < 0) h += 360;
  return { h, s: max === 0 ? 0 : d / max, v: max };
}

function hexToHsv(hex) {
  const { r, g, b } = hexToRgb(hex);
  return rgbToHsv(r, g, b);
}

function hsvToHex(h, s, v) {
  const { r, g, b } = hsvToRgb(h, s, v);
  return rgbToHex(r, g, b);
}

export default function ColorWheelPopover({
  open,
  anchorRect,
  dockPosition = 'top',
  colorHex = '#e03131',
  defaultHex = null,
  isDark = true,
  onChange,
  onReset,
  onClose,
}) {
  const wheelCanvasRef = useRef(null);
  const draggingRef = useRef(false);
  const [hsv, setHsv] = useState(() => hexToHsv(colorHex));

  useEffect(() => {
    if (draggingRef.current) return;
    const next = hexToHsv(colorHex);
    setHsv((prev) => {
      if (next.s < 0.001 || next.v < 0.001) {
        return { h: prev.h, s: next.s, v: next.v };
      }
      return next;
    });
  }, [colorHex, open]);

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

  useEffect(() => {
    if (!open) return;
    const canvas = wheelCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    const size = WHEEL_SIZE;
    canvas.width = size;
    canvas.height = size;

    const img = ctx.createImageData(size, size);
    const data = img.data;
    const radius = size * 0.5;
    const v = hsv.v;

    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const dx = x + 0.5 - radius;
        const dy = y + 0.5 - radius;
        const dist = Math.hypot(dx, dy);
        const idx = (y * size + x) * 4;
        if (dist <= radius) {
          const sat = clamp(dist / radius, 0, 1);
          let hue = (Math.atan2(dy, dx) * 180) / Math.PI;
          if (hue < 0) hue += 360;
          const { r, g, b } = hsvToRgb(hue, sat, v);
          const edgeAlpha = dist > radius - 1.2 ? clamp((radius - dist) / 1.2, 0, 1) : 1;
          data[idx] = Math.round(r);
          data[idx + 1] = Math.round(g);
          data[idx + 2] = Math.round(b);
          data[idx + 3] = Math.round(edgeAlpha * 255);
        } else {
          data[idx + 3] = 0;
        }
      }
    }
    ctx.putImageData(img, 0, 0);
  }, [open, hsv.v]);

  if (!open) return null;

  const pickFromClientPoint = (clientX, clientY) => {
    const canvas = wheelCanvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const cx = rect.left + rect.width * 0.5;
    const cy = rect.top + rect.height * 0.5;
    const radius = rect.width * 0.5;
    const dx = clientX - cx;
    const dy = clientY - cy;
    let hue = (Math.atan2(dy, dx) * 180) / Math.PI;
    if (hue < 0) hue += 360;
    const sat = clamp(Math.hypot(dx, dy) / radius, 0, 1);
    const nextHsv = { h: hue, s: sat, v: hsv.v < 0.05 ? 1 : hsv.v };
    setHsv(nextHsv);
    onChange?.(hsvToHex(nextHsv.h, nextHsv.s, nextHsv.v));
  };

  const handleWheelPointerDown = (e) => {
    e.stopPropagation();
    draggingRef.current = true;
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch {}
    pickFromClientPoint(e.clientX, e.clientY);
  };

  const handleWheelPointerMove = (e) => {
    if (!draggingRef.current) return;
    e.stopPropagation();
    pickFromClientPoint(e.clientX, e.clientY);
  };

  const handleWheelPointerUp = (e) => {
    if (!draggingRef.current) return;
    e.stopPropagation();
    draggingRef.current = false;
  };

  const handleValueChange = (nextV) => {
    const clampedV = clamp(nextV, 0, 1);
    const nextHsv = { ...hsv, v: clampedV };
    setHsv(nextHsv);
    onChange?.(hsvToHex(nextHsv.h, nextHsv.s, nextHsv.v));
  };

  const handlePresetClick = (hex) => {
    setHsv(hexToHsv(hex));
    onChange?.(hex);
  };

  const rad = (hsv.h * Math.PI) / 180;
  const handleR = hsv.s * (WHEEL_SIZE * 0.5 - 2);
  const handleX = WHEEL_SIZE * 0.5 + Math.cos(rad) * handleR;
  const handleY = WHEEL_SIZE * 0.5 + Math.sin(rad) * handleR;
  const fullBrightHex = hsvToHex(hsv.h, hsv.s, 1);
  const activeHex = hsvToHex(hsv.h, hsv.s, hsv.v);
  const isAlreadyDefault = defaultHex && activeHex.toLowerCase() === defaultHex.toLowerCase();

  const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
  const vh = typeof window !== 'undefined' ? window.innerHeight : 800;
  const panelW = 196;
  const panelH = 266;
  const a = anchorRect || { left: vw * 0.5 - 12, right: vw * 0.5 + 12, top: 12, bottom: 38 };
  const centerX = (a.left + a.right) * 0.5;
  const centerY = (a.top + a.bottom) * 0.5;

  let panelStyle;
  if (dockPosition === 'bottom') {
    panelStyle = {
      left: `${clamp(centerX - panelW * 0.5, 12, vw - panelW - 12)}px`,
      bottom: `${clamp(vh - a.top + 12, 12, vh - panelH - 12)}px`,
    };
  } else if (dockPosition === 'left') {
    panelStyle = {
      left: `${clamp(a.right + 12, 12, vw - panelW - 12)}px`,
      top: `${clamp(centerY - panelH * 0.5, 12, vh - panelH - 12)}px`,
    };
  } else if (dockPosition === 'right') {
    panelStyle = {
      right: `${clamp(vw - a.left + 12, 12, vw - panelW - 12)}px`,
      top: `${clamp(centerY - panelH * 0.5, 12, vh - panelH - 12)}px`,
    };
  } else {
    panelStyle = {
      left: `${clamp(centerX - panelW * 0.5, 12, vw - panelW - 12)}px`,
      top: `${clamp(a.bottom + 12, 12, vh - panelH - 12)}px`,
    };
  }

  return (
    <>
      <div
        className="fixed inset-0 z-[35]"
        onPointerDown={(e) => {
          e.stopPropagation();
          onClose?.();
        }}
      />

      <div
        onPointerDown={(e) => e.stopPropagation()}
        style={{
          ...panelStyle,
          width: `${panelW}px`,
          boxShadow: isDark
            ? '0 18px 46px rgba(0,0,0,0.68)'
            : '0 18px 46px rgba(15,23,42,0.18)',
        }}
        className={`fixed z-40 rounded-xl border p-3 backdrop-blur-md flex flex-col items-center gap-2.5 select-none ${
          isDark
            ? 'bg-[#1c1c1e]/95 border-white/14 text-white'
            : 'bg-white/95 border-slate-900/14 text-slate-900'
        }`}
      >
        <div className="w-full flex items-center justify-between gap-1.5">
          <div className="flex items-center gap-1.5 min-w-0">
            <span
              className="w-4 h-4 rounded-full border border-white/30 shrink-0"
              style={{ backgroundColor: activeHex }}
            />
            <span className="text-[11px] font-semibold tracking-wide uppercase tabular-nums opacity-85">
              {activeHex}
            </span>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            {onReset && (
              <button
                type="button"
                onClick={() => {
                  if (defaultHex) setHsv(hexToHsv(defaultHex));
                  onReset?.();
                }}
                disabled={Boolean(isAlreadyDefault)}
                title={defaultHex ? `Reset to default (${defaultHex})` : 'Reset to default'}
                className={`px-1.5 py-0.5 rounded text-[11px] font-semibold cursor-pointer transition-colors ${
                  isAlreadyDefault
                    ? 'opacity-30 cursor-default'
                    : isDark
                    ? 'hover:bg-white/14 text-sky-300'
                    : 'hover:bg-slate-200 text-sky-700'
                }`}
              >
                ↺
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className={`px-1.5 py-0.5 rounded text-[10px] cursor-pointer ${
                isDark
                  ? 'hover:bg-white/12 text-white/70'
                  : 'hover:bg-slate-200 text-slate-600'
              }`}
              title="Close Color Wheel"
            >
              ✕
            </button>
          </div>
        </div>

        <div
          className="relative touch-none cursor-crosshair"
          style={{ width: `${WHEEL_SIZE}px`, height: `${WHEEL_SIZE}px` }}
          onPointerDown={handleWheelPointerDown}
          onPointerMove={handleWheelPointerMove}
          onPointerUp={handleWheelPointerUp}
          onPointerCancel={handleWheelPointerUp}
        >
          <canvas
            ref={wheelCanvasRef}
            width={WHEEL_SIZE}
            height={WHEEL_SIZE}
            className="w-full h-full block rounded-full"
          />
          <span
            className="pointer-events-none absolute w-3.5 h-3.5 rounded-full border-2 border-white -translate-x-1/2 -translate-y-1/2"
            style={{
              left: `${handleX}px`,
              top: `${handleY}px`,
              backgroundColor: activeHex,
              boxShadow: '0 0 0 1px rgba(0,0,0,0.65), 0 2px 6px rgba(0,0,0,0.5)',
            }}
          />
        </div>

        <div className="w-full flex items-center gap-2">
          <span className="text-[9px] font-semibold opacity-60">B</span>
          <div
            className="relative flex-1 h-2.5 rounded-full overflow-hidden border border-white/15"
            style={{
              background: `linear-gradient(to right, #000000, ${fullBrightHex})`,
            }}
          >
            <input
              type="range"
              min={0.08}
              max={1}
              step={0.01}
              value={hsv.v}
              onChange={(e) => handleValueChange(parseFloat(e.target.value))}
              className="w-full h-full opacity-0 cursor-pointer absolute inset-0 m-0"
              title="Brightness"
            />
            <span
              className="pointer-events-none absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-2.5 h-2.5 rounded-full border border-white"
              style={{
                left: `${((hsv.v - 0.08) / 0.92) * 100}%`,
                backgroundColor: activeHex,
                boxShadow: '0 0 0 1px rgba(0,0,0,0.6)',
              }}
            />
          </div>
        </div>

        <div className="w-full grid grid-cols-8 gap-1.5 pt-0.5">
          {QUICK_PRESETS.map((preset) => {
            const isSel = activeHex.toLowerCase() === preset.toLowerCase();
            return (
              <button
                key={preset}
                type="button"
                onClick={() => handlePresetClick(preset)}
                title={preset}
                className="w-4 h-4 rounded-full cursor-pointer transition-transform hover:scale-110"
                style={{
                  backgroundColor: preset,
                  boxShadow: isSel
                    ? `0 0 0 1.5px ${isDark ? '#1c1c1e' : '#ffffff'}, 0 0 0 3px ${preset}`
                    : 'inset 0 0 0 1px rgba(255,255,255,0.2)',
                }}
              />
            );
          })}
        </div>
      </div>
    </>
  );
}
