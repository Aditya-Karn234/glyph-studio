#!/usr/bin/env python3
"""glyph.py - render photos and videos as glyph art, offline and frame-perfect.

Same engine as Glyph Studio (index.html), ported to numpy. Use it when you want
  * full-quality video: every frame rendered, original sound kept, any size;
  * a whole folder of photos/videos processed with one look.

Examples
  python glyph.py photo.jpg
  python glyph.py clip.mp4 --mode braille --size 3840
  python glyph.py D:/Camera -o out --settings glyph-settings.json
  python glyph.py clip.mp4 --look night --mode word --word LOVE --cols 160

Needs: Python 3.9+, numpy, opencv-python, Pillow; ffmpeg + ffprobe on PATH for video.
"""
import argparse, json, math, os, shutil, subprocess, sys, time
from pathlib import Path

import numpy as np
import cv2
from PIL import Image, ImageDraw, ImageFont, ImageOps

HERE = Path(__file__).resolve().parent
CELL_AR = 0.6
IMG_EXT = {'.jpg', '.jpeg', '.png', '.webp', '.bmp', '.tif', '.tiff'}
VID_EXT = {'.mp4', '.mov', '.m4v', '.webm', '.mkv', '.avi', '.3gp'}

LOOKS = {
    'natural': dict(autoLv=True, autoExp=True, exposure=0, shadows=15, highlights=20, local=25, sharpen=20, contrast=10, sat=115, lift=45, edge=20, glow=18),
    'punchy':  dict(autoLv=True, autoExp=True, exposure=0, shadows=20, highlights=30, local=45, sharpen=35, contrast=30, sat=150, lift=60, edge=35, glow=24),
    'night':   dict(autoLv=True, autoExp=True, exposure=15, shadows=45, highlights=60, local=55, sharpen=15, contrast=5, sat=125, lift=65, edge=20, glow=28),
    'soft':    dict(autoLv=True, autoExp=True, exposure=0, shadows=10, highlights=15, local=10, sharpen=5, contrast=-10, sat=100, lift=40, edge=5, glow=32),
}
DEFAULTS = dict(mode='vword', chars='shape', custom=' .oO@', word='HELLO', colorMode='full', tint='#ff4f9a', bg='dark',
                look='natural', **LOOKS['natural'], cols=None, dither='auto', stabilise=True)
MODES = ('ascii', 'word', 'vword', 'braille')
FLAT = " .:-=+*o%#@"
RAMPS = {'smooth': " .,:;i1tfLCG08@", 'simple': " .:-=+*#%@", 'blocks': " ░▒▓█"}
TINTS = {'green': (61, 255, 140), 'amber': (255, 184, 60), 'mono': (240, 240, 240)}
SHADES = {'░': .25, '▒': .5, '▓': .75, '█': 1.0}
ASCII = [chr(c) for c in range(32, 127)]


def _bayer8():
    M = np.array([[0]])
    for _ in range(3):
        n = M.shape[0]
        M = np.block([[4 * M + 0, 4 * M + 2], [4 * M + 3, 4 * M + 1]])
    return ((M + .5) / 64).astype(np.float32)


BAYER = _bayer8()
jsround = lambda x: np.floor(np.asarray(x) + .5)


# ---------------------------------------------------------------- font + atlas
def find_font():
    for p in [HERE / 'fonts' / 'JetBrainsMono-Bold.ttf', Path(os.environ.get('WINDIR', 'C:/Windows')) / 'Fonts' / 'consolab.ttf',
              Path('/usr/share/fonts/truetype/dejavu/DejaVuSansMono-Bold.ttf'), Path('/System/Library/Fonts/Menlo.ttc')]:
        if p.exists():
            return str(p)
    sys.exit('No monospace font found. Put JetBrainsMono-Bold.ttf in a "fonts" folder next to glyph.py.')


class Atlas:
    """Glyph bitmaps at 32x54 (for measuring ink, same as the web app) plus tiles at any cell size."""
    CW, CH = 32, 54

    def __init__(self, extra=''):
        self.font_path = find_font()
        chars = list(dict.fromkeys(ASCII + list(SHADES) + [c for c in extra if c.strip()]))
        self.chars, self.slot = chars, {c: i for i, c in enumerate(chars)}
        big = [self._glyph(c, self.CW, self.CH) for c in chars]
        self.hi = np.stack(big)                                   # (n, CH, CW) 0..1
        reg = np.zeros((len(chars), 6), np.float32)
        ys = np.minimum(2, (np.arange(self.CH) * 3 // self.CH))
        xs = (np.arange(self.CW) * 2 >= self.CW).astype(int)
        for k in range(6):
            mask = (ys[:, None] == k // 2) & (xs[None, :] == k % 2)
            reg[:, k] = self.hi[:, mask].mean(axis=1)
        self.vec, self.cov = reg, reg.mean(axis=1)
        self.cov_max = float(self.cov[:95].max())
        self._lut = None
        self._ramps = {}

    def _glyph(self, c, cw, ch, scale=4):
        if c in SHADES:
            return np.full((ch, cw), SHADES[c], np.float32)
        W, H = cw * scale, ch * scale
        im = Image.new('L', (W, H), 0)
        f = ImageFont.truetype(self.font_path, int(round(W / 0.6)))
        ImageDraw.Draw(im).text((W / 2, H / 2), c, font=f, fill=255, anchor='mm')
        a = np.asarray(im, np.float32) / 255
        return cv2.resize(a, (cw, ch), interpolation=cv2.INTER_AREA)

    def tiles(self, cw, ch):
        return np.stack([self._glyph(c, cw, ch) for c in self.chars]).astype(np.float32)

    def shape_lut(self):
        """For every quantised 2x3 brightness layout (8 levels each), the nearest glyph."""
        if self._lut is None:
            keys = np.arange(1 << 18)
            t = np.stack([((keys >> (3 * k)) & 7) / 7 for k in range(6)], 1).astype(np.float32)
            tm = t.mean(1)
            vn = self.vec[:95] / np.maximum(self.vec[:95].max(0), 1e-6)
            best = np.zeros(len(keys), np.int16)
            bd = np.full(len(keys), 1e9, np.float32)
            for i in range(95):
                d = ((t - vn[i]) ** 2).sum(1) + (tm - vn[i].mean()) ** 2 * 3
                upd = d < bd
                bd[upd], best[upd] = d[upd], i
            self._lut = best
        return self._lut

    def ramp(self, s):
        if s not in self._ramps:
            ch = [c for c in dict.fromkeys(s) if c in self.slot] or [' ', '@']
            it = sorted(((self.cov[self.slot[c]], self.slot[c]) for c in ch))
            lo, hi = it[0][0], it[-1][0] or 1
            covs = np.array([c for c, _ in it]); slots = np.array([s_ for _, s_ in it])
            v = lo + (hi - lo) * np.arange(256) / 255
            self._ramps[s] = (slots[np.abs(covs[None, :] - v[:, None]).argmin(1)], len(it))
        return self._ramps[s]


def dot_tiles(cw, ch, fill=.82, ss=4):
    W, H = cw * ss, ch * ss
    yy, xx = np.mgrid[0:H, 0:W].astype(np.float32) + .5
    r = min(W / 2, H / 4) * fill / 2
    bits = [(0, 0, 1), (0, 1, 2), (0, 2, 4), (1, 0, 8), (1, 1, 16), (1, 2, 32), (0, 3, 64), (1, 3, 128)]
    dots = {}
    for dx, dy, bit in bits:
        cx, cy = (dx + .5) * W / 2, (dy + .5) * H / 4
        dots[bit] = (np.hypot(xx - cx, yy - cy) <= r).astype(np.float32)  # supersampled disk, area-downscaled below
    out = np.zeros((256, ch, cw), np.float32)
    for m in range(1, 256):
        a = np.zeros((H, W), np.float32)
        for bit, d in dots.items():
            if m & bit:
                a = np.maximum(a, d)
        out[m] = cv2.resize(a, (cw, ch), interpolation=cv2.INTER_AREA)
    return out


# ---------------------------------------------------------------- engine
class Engine:
    def __init__(self, S, atlas):
        self.S, self.A = S, atlas
        self.ST = None
        self.prevL = None

    def reset(self):
        self.ST, self.prevL = None, None

    @staticmethod
    def dims(mode, cols, rows):
        return (cols * 2, rows * 4) if mode == 'braille' else (cols * 2, rows * 3)

    @staticmethod
    def clahe(V, clip, div=40):
        h, w = V.shape
        tx = int(max(2, min(8, jsround(w / div)))); ty = int(max(2, min(8, jsround(h / div))))
        BINS, st = 64, (2 if w * h > 120000 else 1)
        tw, th = w / tx, h / ty
        maps = np.zeros((ty, tx, BINS), np.float32)
        for j in range(ty):
            for i in range(tx):
                x0, x1, y0, y1 = math.floor(i * tw), math.floor((i + 1) * tw), math.floor(j * th), math.floor((j + 1) * th)
                tile = V[y0:y1:st, x0:x1:st]
                hist = np.bincount(np.minimum(BINS - 1, (tile * BINS).astype(int)).ravel(), minlength=BINS).astype(np.float32)
                cnt = tile.size
                lim = max(1, clip * cnt / BINS)
                ex = np.maximum(hist - lim, 0).sum()
                hist = np.minimum(hist, lim)
                maps[j, i] = np.cumsum(hist + ex / BINS) / max(1, cnt)

        def axis(n, t, cnt):
            g = (np.arange(n) + .5) / t - .5
            i0 = np.floor(g).astype(int); f = g - i0
            f = np.where(i0 < 0, 0, f); i0 = np.maximum(i0, 0)
            f = np.where(i0 >= cnt - 1, 1, f); i0 = np.minimum(i0, cnt - 2)
            return i0, f.astype(np.float32)
        j0, fy = axis(h, th, ty); i0, fx = axis(w, tw, tx)
        b = np.clip((V * BINS).astype(int), 0, BINS - 1)
        J, I = j0[:, None], i0[None, :]
        a, c, d, e = maps[J, I, b], maps[J, I + 1, b], maps[J + 1, I, b], maps[J + 1, I + 1, b]
        FX, FY = fx[None, :], fy[:, None]
        return (a * (1 - FX) + c * FX) * (1 - FY) + (d * (1 - FX) + e * FX) * FY

    def stats(self, Y0):
        """Raw black point, white point and exposure gamma for one frame."""
        S = self.S
        n = Y0.size
        cum = np.cumsum(np.bincount((Y0 * 255 + .5).astype(int).ravel(), minlength=256))
        pct = lambda q: int(np.searchsorted(cum, q * n)) / 255
        lo, hi, g = 0., 1., 1.
        if S['autoLv']:
            lo = min(pct(.005), .25) * .9; hi = max(pct(.995), .6)
            if hi - lo < .1: lo, hi = 0., 1.
        if S['autoExp']:
            m = min(.98, max(.02, (pct(.5) - lo) / (hi - lo)))
            if m < .36: g = 1 - (1 - max(.45, math.log(.42) / math.log(m))) * .85
            elif m > .64: g = 1 + (min(1.6, math.log(.55) / math.log(m)) - 1) * .6
        return lo, hi, g

    def smooth(self, raw, video):
        """Ease exposure between video frames so brightness never jumps."""
        lo, hi, g = raw
        if video and self.S['stabilise'] and self.ST:
            a = .12; L0, H0, G0 = self.ST
            lo, hi, g = L0 + (lo - L0) * a, H0 + (hi - H0) * a, G0 + (g - G0) * a
        self.ST = (lo, hi, g)
        return self.ST

    # ---- Vivid word: the original Glyph Studio colour pipeline, one sample per cell
    def _classic_levels(self, C, lo, hi):
        S = self.S
        sat = 1.4 * S['sat'] / 115; cf = ((max(-90, 20 + S['contrast'] - 10) + 100) / 100) ** 2; br = S['exposure'] / 200
        c = (C - lo) / (hi - lo)
        l = c @ np.array([.299, .587, .114], np.float32)
        c = np.clip((l[..., None] + (c - l[..., None]) * sat - .5) * cf + .5 + br, 0, 1)
        return c, c @ np.array([.299, .587, .114], np.float32)

    def classic_stats(self, C):
        """Black point, white point and exposure gamma, as the original computed them (C: rows x cols x 3, 0..1)."""
        S = self.S; n = C.shape[0] * C.shape[1]
        lo, hi = 0., 1.
        if S['autoLv']:
            hist = np.bincount(np.minimum(255, (C @ np.array([.299, .587, .114], np.float32) * 255).astype(int)).ravel(), minlength=256)
            lo = int(np.argmax(np.cumsum(hist) > n * .01)) / 255
            hi = (255 - int(np.argmax(np.cumsum(hist[::-1]) > n * .01))) / 255
            if hi - lo < .05: lo, hi = 0., 1.
        g = 1.
        if S['autoExp']:
            _, L = self._classic_levels(C, lo, hi)
            cum = np.cumsum(np.bincount(np.minimum(255, (L * 255).astype(int)).ravel(), minlength=256))
            med = max(int(np.argmax(cum >= n / 2)), 1) / 255
            if med < .42: g = max(.35, math.log(.45) / math.log(med))
        return lo, hi, g

    def classic(self, rgb8, cols, rows, video, tone=None):
        S = self.S
        C = rgb8.reshape(rows, 3, cols, 2, 3).astype(np.float32).mean((1, 3)) / 255
        lo, hi, g = tone if tone else self.smooth(self.classic_stats(C), video)
        c, L = self._classic_levels(C, lo, hi)
        T = L ** g if g != 1 else L.copy()
        sh = min(1, max(0, .25 + (S['shadows'] - 15) / 100))
        if sh > 0: T = np.minimum(1, T + sh * 2.6 * T * (1 - T) * (1 - T))
        k = min(1, max(0, .45 + (S['local'] - 25) / 100))
        if k > 0 and cols >= 8 and rows >= 8: T = T * (1 - k) + self.clahe(T.astype(np.float32), 2 + k * 6, 24) * k
        f = np.where(L < .004, 0, T / np.maximum(L, 1e-6))[..., None]
        c = np.where((L < .004)[..., None], T[..., None], np.minimum(1, c * f))
        return c.astype(np.float32), T.astype(np.float32)

    def classic_colour(self, c, L, light):
        S = self.S
        if S['colorMode'] == 'full':
            if light:
                out = c * .85
            else:
                lf = min(1, max(0, .35 + (S['lift'] - 45) / 100)); m = c.max(-1, keepdims=True)
                out = np.where(m < .002, lf * .35, np.minimum(1, c * (lf * .6 + (1 - lf * .6) * m) / np.maximum(m, 1e-6)))
        else:
            t = np.array(hex_rgb(S['tint']) if S['colorMode'] == 'custom' else ((20, 20, 20) if light and S['colorMode'] == 'mono' else TINTS[S['colorMode']]), np.float32)
            out = t * ((.35 + .65 * (1 - L)) if light else (.25 + .75 * L))[..., None] / 255
        return np.clip(out * 255, 0, 255).astype(np.uint8)

    def prep(self, rgb8, video, tone=None):
        S = self.S
        rgb = rgb8.astype(np.float32) / 255
        Y0 = rgb @ np.array([.2126, .7152, .0722], np.float32)
        lo, hi, g = tone if tone else self.smooth(self.stats(Y0), video)
        ex = 2 ** (S['exposure'] / 100 * 1.5 / 2.2); sh = S['shadows'] / 100; hl = S['highlights'] / 100; knee = 1 - .5 * hl
        t = np.clip((np.arange(1025) / 1024 - lo) / (hi - lo), 0, 1)
        if g != 1: t = t ** g
        t = t * ex
        if sh > 0: t = t + sh * 1.5 * t * (1 - t) ** 2
        if hl > 0:
            t = np.where(t > knee, knee + (1 - knee) * np.tanh((t - knee) / (1 - knee)), t)
            t = t - hl * .22 * t ** 4
        LUT = np.clip(t, 0, 1).astype(np.float32)
        T = np.interp(Y0, np.arange(1025, dtype=np.float32) / 1024, LUT).astype(np.float32)
        k, sp, c = S['local'] / 100, S['sharpen'] / 100, S['contrast'] / 100 * 1.4
        h, w = T.shape
        if (k > 0 or sp > 0) and w >= 8 and h >= 8:
            Bl = cv2.blur(T, (3, 3), borderType=cv2.BORDER_REPLICATE)
            add = sp * 1.6 * (T - Bl)
            if k > 0: add = add + k * (self.clahe(Bl, 1.2 + k * 2.8) - Bl)
            T = np.clip(T + add, 0, 1)
        if c:
            T = np.clip(T + c * (T * T * (3 - 2 * T) - T), 0, 1)
        if video and tone is None and S['stabilise'] and self.prevL is not None and self.prevL.shape == T.shape:
            e = T - self.prevL
            T = np.where(np.abs(e) < .08, self.prevL + e * .5, T).astype(np.float32)
        self.prevL = T if video else None
        rs = np.sqrt(np.minimum(3, (T + np.float32(.03)) / (Y0 + np.float32(.03)))).astype(np.float32)
        kk = S['sat'] / 100 * rs * np.sqrt(rs)
        C = (rgb - Y0[..., None]) * kk[..., None]
        yn = T[..., None]
        # only the strongest and weakest channel can leave the gamut; scale chroma so both fit (keeps hue and brightness)
        cmax, cmin = C.max(-1), C.min(-1)
        s = np.ones_like(T)
        with np.errstate(divide='ignore', invalid='ignore'):
            o = T + cmax > 1; s[o] = np.minimum(s[o], (1 - T[o]) / cmax[o])
            u = T + cmin < 0; s[u] = np.minimum(s[u], T[u] / -cmin[u])
        np.clip(s, 0, 1, out=s)
        C *= s[..., None]; C += yn
        return np.clip(C, 0, 1, out=C), T

    def paint(self, rgb, v, light, dim=1.0):
        S = self.S
        r, g, b = rgb[..., 0], rgb[..., 1], rgb[..., 2]
        if S['colorMode'] == 'full':
            m = rgb.max(-1); lf = S['lift'] / 100
            if not light:
                V = m + (1 - m) * lf * .8; mx = np.minimum(1, m * 3.5)
                sc = np.where(m > 1e-3, V / np.maximum(m, 1e-6), 0)
                out = V[..., None] + (rgb * sc[..., None] - V[..., None]) * mx[..., None]
            else:
                cap = .72 - lf * .2; sc = np.where(m > cap, cap / np.maximum(m, 1e-6), 1)
                out = rgb * sc[..., None]
        else:
            t = np.array(hex_rgb(S['tint']) if S['colorMode'] == 'custom' else TINTS[S['colorMode']], np.float32)
            if light:
                out = np.broadcast_to(np.array([20, 20, 20], np.float32) / 255 if S['colorMode'] == 'mono' else t / 340, rgb.shape).copy()
            else:
                out = t[None, None, :] / 255 * (.35 + .65 * v)[..., None]
        dim = np.asarray(dim, np.float32)
        if dim.ndim: dim = dim[..., None]
        out = 1 - (1 - out) * dim if light else out * dim
        return np.clip(out * 255, 0, 255).astype(np.uint8)

    def build(self, rgb8, cols, rows, video=False, tone=None):
        S, A = self.S, self.A
        mode = S['mode']; light = S['bg'] == 'light'; es = S['edge'] / 100
        G = dict(cols=cols, rows=rows, kind=0, bg=None, back=None)
        if mode == 'vword':
            c, T = self.classic(rgb8, cols, rows, video, tone)
            word = [A.slot.get(ch_, A.slot['?']) for ch_ in (S.get('word') or 'A').replace(' ', '')] or [A.slot['A']]
            fg = self.classic_colour(c, T, light)
            G.update(idx=np.array(word, np.int32)[np.arange(rows * cols).reshape(rows, cols) % len(word)], fg=fg, back=fg, blocky=True)
            return G
        P, L = self.prep(rgb8, video, tone)
        if mode == 'braille':
            H, W = L.shape
            v = (1 - L if light else L).astype(np.float32)
            if es > 0:
                v = v + es * 1.5 * (v - cv2.blur(v, (3, 3), borderType=cv2.BORDER_REPLICATE))
            dm = S['dither'] if S['dither'] != 'auto' else ('ordered' if video else 'diffuse')
            if dm == 'ordered':
                th = np.tile(BAYER, (H // 8 + 1, W // 8 + 1))[:H, :W]
                v = (v > th).astype(np.float32)
            elif dm == 'diffuse':
                v = floyd(v)
            else:
                v = (v > .5).astype(np.float32)
            bits = [(0, 0, 1), (0, 1, 2), (0, 2, 4), (1, 0, 8), (1, 1, 16), (1, 2, 32), (0, 3, 64), (1, 3, 128)]
            idx = np.zeros((rows, cols), np.int32)
            for dx, dy, bit in bits:
                idx |= (v[dy::4, dx::2][:rows, :cols] > .5).astype(np.int32) * bit
            cell = P.reshape(rows, 4, cols, 2, 3).mean((1, 3)); lc = L.reshape(rows, 4, cols, 2).mean((1, 3))
            G.update(kind=1, idx=idx, fg=self.paint(cell, lc, light), back=(cell * 255).astype(np.uint8))
            return G
        # glyph modes: 2x3 samples per cell
        Lc = L.reshape(rows, 3, cols, 2).transpose(0, 2, 1, 3).reshape(rows, cols, 6)
        v = (1 - Lc if light else Lc) ** .8
        cell = P.reshape(rows, 3, cols, 2, 3).mean((1, 3))
        mt = v.mean(-1)
        yy, xx = np.mgrid[0:rows, 0:cols]
        bay = BAYER[yy & 7, xx & 7]
        dim = 1.0
        if mode == 'word':
            word = [A.slot.get(c, A.slot['?']) for c in (S.get('word') or 'A').replace(' ', '')] or [A.slot['A']]
            idx = np.array(word)[np.arange(rows * cols).reshape(rows, cols) % len(word)]
            dim = .1 + .9 * mt
        elif S['chars'] != 'shape':
            T, levels = A.ramp((S.get('custom') or ' .@') if S['chars'] == 'custom' else RAMPS[S['chars']])
            m = np.clip(mt + (bay - .5) / max(4, levels), 0, 1)
            idx = T[np.clip(jsround(m * 255), 0, 255).astype(int)]
        else:
            T, levels = A.ramp(FLAT)
            m = np.clip(mt + (bay - .5) / levels, 0, 1)
            flat = T[np.clip(jsround(m * 255), 0, 255).astype(int)]
            vv = np.clip(mt[..., None] + (v - mt[..., None]) * (1 + es * 1.5), 0, 1)
            idx = np.where(v.max(-1) - v.min(-1) < .16 - es * .08, flat, self._shape(vv))
        fg = self.paint(cell, 1 - mt if light else mt, light, dim)
        G.update(kind=0, idx=idx.astype(np.int32), fg=fg, back=(cell * 255).astype(np.uint8))
        return G

    def _shape(self, v):
        q = np.clip(jsround(v * 7), 0, 7).astype(np.int32)
        key = sum(q[..., k] << (3 * k) for k in range(6))
        return self.A.shape_lut()[key]


def floyd(v):
    """Serpentine Floyd-Steinberg, same as the web app (row loop, numpy inside where it can be)."""
    v = v.astype(np.float64).copy(); H, W = v.shape
    for y in range(H):
        row = v[y]; nxt = v[y + 1] if y + 1 < H else None
        rng = range(W) if y % 2 == 0 else range(W - 1, -1, -1); d = 1 if y % 2 == 0 else -1
        for x in rng:
            o = 1.0 if row[x] > .5 else 0.0; e = row[x] - o; row[x] = o
            xn, xp = x + d, x - d
            if 0 <= xn < W: row[xn] += e * 7 / 16
            if nxt is not None:
                if 0 <= xp < W: nxt[xp] += e * 3 / 16
                nxt[x] += e * 5 / 16
                if 0 <= xn < W: nxt[xn] += e / 16
    return v.astype(np.float32)


def hex_rgb(h):
    h = h.lstrip('#'); return tuple(int(h[i:i + 2], 16) for i in (0, 2, 4))


# ---------------------------------------------------------------- compositing
class Renderer:
    def __init__(self, atlas, S):
        self.A, self.S, self.cache = atlas, S, {}

    def tiles(self, kind, cw, ch):
        key = (kind, cw, ch)
        if key not in self.cache:
            self.cache[key] = self.A.tiles(cw, ch) if kind == 0 else dot_tiles(cw, ch)
        return self.cache[key]

    def draw(self, G, cw, ch):
        rows, cols, kind = G['rows'], G['cols'], G['kind']
        Wp, Hp = cols * cw, rows * ch
        T = self.tiles(kind, cw, ch)
        light = self.S['bg'] == 'light'
        up = lambda c: cv2.resize(np.ascontiguousarray(c), (Wp, Hp), interpolation=cv2.INTER_NEAREST)
        a = T[G['idx']].transpose(0, 2, 1, 3).reshape(Hp, Wp)          # glyph ink per output pixel
        fg = up(G['fg'])
        base = np.array([255, 255, 255] if light else [11, 10, 14], np.uint8)
        blocky = G.get('blocky')
        gl = self.S['glow'] / 100 * ((.6 if light else 1) if blocky else (.35 if light else .45))
        if gl > 0:
            bg = cv2.addWeighted(cv2.resize(G['back'], (Wp, Hp), interpolation=cv2.INTER_NEAREST if blocky else cv2.INTER_LINEAR), gl,
                                 np.broadcast_to(base, (Hp, Wp, 3)).copy(), 1 - gl, 0)
        else:
            bg = np.broadcast_to(base, (Hp, Wp, 3)).copy()
        a = np.ascontiguousarray(a, np.float32)
        return cv2.blendLinear(fg, bg, a, 1 - a)


def plan(S, src_w, src_h, size, cols):
    """Grid and cell size so the output is about `size` px on the long side with whole-pixel cells."""
    ar = src_h / src_w
    W = size if ar <= 1 else size / ar
    if not cols:
        cell = 5 if S['mode'] == 'braille' else 11 if S['mode'] == 'vword' else 8
        cols = int(max(40, min(900, round(W / cell))))
    cw = max(2, int(round(W / cols)))
    ch = max(2, int(round(cw / CELL_AR)))
    rows = max(1, int(round(cols * ar * cw / ch)))
    if (cols * cw) % 2: cols += 1
    if (rows * ch) % 2: rows += 1 if ch % 2 else 0
    return cols, rows, cw, ch


# ---------------------------------------------------------------- jobs
def load_settings(args):
    S = dict(DEFAULTS)
    if args.settings:
        S.update(json.loads(Path(args.settings).read_text(encoding='utf-8')))
    if args.look:
        S.update(LOOKS[args.look]); S['look'] = args.look
    for k in ('mode', 'bg', 'chars', 'word', 'dither'):
        if getattr(args, k, None) is not None: S[k] = getattr(args, k)
    if args.color: S['colorMode'] = args.color
    if args.cols: S['cols'] = args.cols
    if S['mode'] not in MODES:
        print(f"style '{S['mode']}' is no longer available - using vword"); S['mode'] = 'vword'
    return S


def do_image(path, outdir, S, args, atlas):
    im = ImageOps.exif_transpose(Image.open(path)).convert('RGB')
    cols, rows, cw, ch = plan(S, im.width, im.height, args.size, S.get('cols') if args.cols or args.settings_cols else None)
    w, h = Engine.dims(S['mode'], cols, rows)
    small = np.asarray(im.resize((w, h), Image.LANCZOS, reducing_gap=3.0))
    eng = Engine(S, atlas)
    G = eng.build(small, cols, rows)
    img = Renderer(atlas, S).draw(G, cw, ch)
    out = outdir / f'{path.stem}_{S["mode"]}.png'
    Image.fromarray(img).save(out, optimize=False)
    if args.txt:
        (outdir / f'{path.stem}_{S["mode"]}.txt').write_text(as_text(G, atlas), encoding='utf-8')
    return out, f'{cols}x{rows} cells, {img.shape[1]}x{img.shape[0]} px'


def as_text(G, atlas):
    idx = G['idx']
    conv = (lambda v: atlas.chars[v]) if G['kind'] == 0 else (lambda v: chr(0x2800 + v))
    return '\n'.join(''.join(conv(v) for v in row) for row in idx) + '\n'


def probe(path):
    r = subprocess.run(['ffprobe', '-v', 'error', '-select_streams', 'v:0', '-show_entries',
                        'stream=width,height,r_frame_rate,nb_frames:stream_side_data=rotation:stream_tags=rotate:format=duration',
                        '-of', 'json', str(path)], capture_output=True, text=True, check=True)
    j = json.loads(r.stdout); s = j['streams'][0]
    rot = 0
    for sd in s.get('side_data_list', []) or []:
        if 'rotation' in sd: rot = int(sd['rotation'])
    rot = rot or int((s.get('tags') or {}).get('rotate', 0))
    w, h = s['width'], s['height']
    if abs(rot) % 180 == 90: w, h = h, w
    num, den = map(int, s['r_frame_rate'].split('/'))
    has_audio = bool(json.loads(subprocess.run(['ffprobe', '-v', 'error', '-select_streams', 'a', '-show_entries', 'stream=index',
                                                '-of', 'json', str(path)], capture_output=True, text=True).stdout or '{}').get('streams'))
    dur = float(j.get('format', {}).get('duration', 0) or 0)
    return w, h, f'{num}/{den}', num / max(den, 1), has_audio, dur


def do_video(path, outdir, S, args, atlas):
    if not shutil.which('ffmpeg') or not shutil.which('ffprobe'):
        sys.exit('ffmpeg and ffprobe are needed for video. Install ffmpeg and make sure it is on PATH.')
    sw, sh, rate, fps, has_audio, dur = probe(path)
    cols, rows, cw, ch = plan(S, sw, sh, args.size, S.get('cols') if args.cols or args.settings_cols else None)
    w, h = Engine.dims(S['mode'], cols, rows)
    Wp, Hp = cols * cw, rows * ch
    out = outdir / f'{path.stem}_{S["mode"]}.mp4'
    dec = subprocess.Popen(['ffmpeg', '-v', 'error', '-threads', '2', '-i', str(path), '-vf', f'scale={w}:{h}:flags=area', '-f', 'rawvideo',
                            '-pix_fmt', 'rgb24', '-'], stdout=subprocess.PIPE)
    enc_cmd = ['ffmpeg', '-v', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', f'{Wp}x{Hp}', '-r', rate, '-i', '-']
    if has_audio and not args.mute:
        enc_cmd += ['-i', str(path), '-map', '0:v', '-map', '1:a:0', '-c:a', 'aac', '-b:a', '192k', '-shortest']
    enc_cmd += ['-c:v', 'libx264', '-threads', '4', '-x264-params', 'rc-lookahead=20', '-preset', args.preset, '-crf', str(args.crf), '-pix_fmt', 'yuv420p', '-movflags', '+faststart', str(out)]
    enc = subprocess.Popen(enc_cmd, stdin=subprocess.PIPE)
    eng = Engine(S, atlas)
    fsz = w * h * 3; total = int(dur * fps) or 0; i = 0; t0 = time.time()
    lum = np.array([.2126, .7152, .0722], np.float32) / 255

    import threading
    gate = threading.BoundedSemaphore(32)

    def frames():
        while True:
            gate.acquire()   # keep only a few decoded frames in memory
            buf = dec.stdout.read(fsz)
            if len(buf) < fsz: return
            y = np.frombuffer(buf, np.uint8).reshape(h, w, 3)[::2, ::2].astype(np.float32) @ lum
            if S['mode'] == 'vword':
                C = cv2.resize(np.frombuffer(buf, np.uint8).reshape(h, w, 3), (cols, rows), interpolation=cv2.INTER_AREA).astype(np.float32) / 255
                yield buf, eng.smooth(eng.classic_stats(C), True)
            else:
                yield buf, eng.smooth(eng.stats(y), True)   # exposure eased here, in frame order, so all workers agree

    def report():
        if i % 10 == 0 or i == total:
            print(f'\r  frame {i}/{total or "?"}  {i / (time.time() - t0):.1f} fps   ', end='', flush=True)

    # threads share one atlas and one set of tiles; numpy/OpenCV release the GIL, so frames still run in parallel
    nthr = args.jobs or auto_jobs(Wp * Hp + w * h * 12)
    gate = threading.BoundedSemaphore(nthr * 2 + 1)
    _winit(S, (S.get('word') or '') + (S.get('custom') or ''), cols, rows, w, h, cw, ch)
    _W['eng'].A.shape_lut(); _W['ren'].tiles(1 if S['mode'] == 'braille' else 0, cw, ch)  # warm shared caches
    cv2.setNumThreads(max(1, (os.cpu_count() or 2) // max(1, nthr)))
    from concurrent.futures import ThreadPoolExecutor
    from collections import deque
    try:
        with ThreadPoolExecutor(nthr) as ex:
            q = deque()
            for job in frames():
                q.append(ex.submit(_wframe, job))
                while q and (q[0].done() or len(q) > nthr * 2):
                    enc.stdin.write(q.popleft().result()); gate.release(); i += 1; report()
            while q:
                enc.stdin.write(q.popleft().result()); gate.release(); i += 1; report()
    finally:
        enc.stdin.close(); enc.wait(); dec.stdout.close(); dec.wait()
    print('\r', end='')
    return out, f'{cols}x{rows} cells, {Wp}x{Hp} px, {i} frames{", with sound" if has_audio and not args.mute else ""}'


def free_memory_mb():
    try:
        if os.name == 'nt':
            import ctypes

            class MS(ctypes.Structure):
                _fields_ = [('l', ctypes.c_ulong), ('load', ctypes.c_ulong), ('total', ctypes.c_ulonglong), ('avail', ctypes.c_ulonglong),
                            ('tp', ctypes.c_ulonglong), ('ap', ctypes.c_ulonglong), ('tv', ctypes.c_ulonglong), ('av', ctypes.c_ulonglong), ('x', ctypes.c_ulonglong)]
            m = MS(); m.l = ctypes.sizeof(MS); ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(m))
            return m.avail / 2 ** 20
        for line in open('/proc/meminfo'):
            if line.startswith('MemAvailable'):
                return int(line.split()[1]) / 1024
    except Exception:
        pass
    return 2048


def auto_jobs(px):
    """Parallel workers, limited by CPU cores and by free memory (each worker holds a few full frames)."""
    per = 20 + px * 4 * 6 / 2 ** 20          # threads share the atlas, so each only holds its own frame buffers
    return int(max(1, min((os.cpu_count() or 2) - 1, (free_memory_mb() - 250) // per, 8)))


_W = {}


def _winit(S, extra, cols, rows, w, h, cw, ch):
    a = Atlas(extra)
    _W.update(eng=Engine(S, a), ren=Renderer(a, S), dims=(cols, rows, w, h, cw, ch))


def _wframe(job):
    buf, tone = job
    cols, rows, w, h, cw, ch = _W['dims']
    fr = np.frombuffer(buf, np.uint8).reshape(h, w, 3)
    for attempt in range(6):   # a busy machine can refuse memory for a moment; wait and retry instead of failing
        try:
            return _W['ren'].draw(_W['eng'].build(fr, cols, rows, video=True, tone=tone), cw, ch).tobytes()
        except (MemoryError, cv2.error) as e:
            if isinstance(e, cv2.error) and 'memory' not in str(e).lower(): raise
            import gc; gc.collect(); time.sleep(.5 * (attempt + 1))
    raise MemoryError('not enough free memory - close some apps or use a smaller --size')


def main():
    ap = argparse.ArgumentParser(description='Render photos and videos as glyph art (Glyph Studio engine).')
    ap.add_argument('inputs', nargs='+', help='photos, videos or folders')
    ap.add_argument('-o', '--out', default='glyph-out', help='output folder (default: glyph-out)')
    ap.add_argument('--settings', help='glyph-settings.json saved from Glyph Studio')
    ap.add_argument('--mode', choices=MODES)
    ap.add_argument('--look', choices=list(LOOKS))
    ap.add_argument('--chars', choices=['shape', 'smooth', 'simple', 'blocks', 'custom'])
    ap.add_argument('--word'); ap.add_argument('--bg', choices=['dark', 'light'])
    ap.add_argument('--color', choices=['full', 'green', 'amber', 'mono', 'custom'])
    ap.add_argument('--dither', choices=['auto', 'diffuse', 'ordered', 'off'])
    ap.add_argument('--cols', type=int, help='columns (default: picked from the output size)')
    ap.add_argument('--size', type=int, default=1920, help='long side in pixels (default 1920; 3840 for 4K)')
    ap.add_argument('--txt', action='store_true', help='also save plain text (ASCII and braille)')
    ap.add_argument('--mute', action='store_true', help='drop the sound from videos')
    ap.add_argument('--crf', type=int, default=18, help='video quality, lower is better (default 18)')
    ap.add_argument('--preset', default='medium', help='x264 preset (default medium)')
    ap.add_argument('--debug', action='store_true', help='print full error details')
    ap.add_argument('--jobs', type=int, help='parallel processes for video (default: picked from cores and free memory)')
    ap.add_argument('--skip-existing', action='store_true', help='skip files whose output already exists (resume a batch)')
    args = ap.parse_args()
    S = load_settings(args)
    args.settings_cols = bool(args.settings and S.get('cols'))
    files = []
    for p in map(Path, args.inputs):
        if p.is_dir():
            files += sorted(f for f in p.rglob('*') if f.suffix.lower() in IMG_EXT | VID_EXT)
        elif p.exists():
            files.append(p)
        else:
            print(f'skipping {p}: not found')
    if not files: sys.exit('Nothing to do.')
    outdir = Path(args.out); outdir.mkdir(parents=True, exist_ok=True)
    atlas = Atlas((S.get('word') or '') + (S.get('custom') or ''))
    print(f'{len(files)} file(s) -> {outdir}  |  mode {S["mode"]}, look {S.get("look")}, {args.size}px long side')
    done = skipped = 0
    for n, f in enumerate(files, 1):
        if args.skip_existing and any(outdir.glob(f'{f.stem}_{S["mode"]}.*')):
            skipped += 1
            continue
        t = time.time()
        print(f'[{n}/{len(files)}]', end='')
        try:
            res, info = (do_video if f.suffix.lower() in VID_EXT else do_image)(f, outdir, S, args, atlas)
            print(f'  {f.name} -> {res.name}  ({info}, {time.time() - t:.1f}s)', flush=True)
            done += 1
        except Exception as e:
            print(f'  {f.name}: failed - {e}')
            if args.debug:
                import traceback; traceback.print_exc()
    print(f'Done: {done} converted' + (f', {skipped} already there' if skipped else ''))


if __name__ == '__main__':
    main()
