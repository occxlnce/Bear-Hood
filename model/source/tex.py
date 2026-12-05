import numpy as np
from PIL import Image
import os
OUT = '/tmp/w/tex'
os.makedirs(OUT, exist_ok=True)
rng = np.random.default_rng(7)

def normal_from_height(h, strength):
    # h: rows top->bottom. tangent-space OpenGL (+Y up in UV)
    dx = (np.roll(h, -1, 1) - np.roll(h, 1, 1)) * 0.5
    dr = (np.roll(h, -1, 0) - np.roll(h, 1, 0)) * 0.5
    nx = -dx * strength
    ny = dr * strength  # dv = -dr
    nz = np.ones_like(h)
    l = np.sqrt(nx**2 + ny**2 + nz**2)
    n = np.stack([nx / l, ny / l, nz / l], -1)
    return ((n * 0.5 + 0.5) * 255).clip(0, 255).astype(np.uint8)

def tile_noise(N, cells, seed):
    r = np.random.default_rng(seed)
    g = r.random((cells, cells))
    # bicubic-ish upsample with wrap via FFT
    F = np.fft.fft2(g)
    big = np.zeros((N, N), complex)
    c = cells // 2
    big[:c, :c] = F[:c, :c]; big[:c, -c:] = F[:c, -c:]
    big[-c:, :c] = F[-c:, :c]; big[-c:, -c:] = F[-c:, -c:]
    out = np.real(np.fft.ifft2(big))
    out = (out - out.min()) / (out.max() - out.min())
    return out

# ---------------- KNIT (stockinette) ----------------
def knit(N=1024, cols=8, rows=8, seed=1):
    yy, xx = np.mgrid[0:N, 0:N].astype(np.float64)
    cw = N / cols; ch = N / rows
    u = xx / cw; v = yy / ch           # v down
    H = np.zeros((N, N)); F = np.zeros((N, N))
    jit = np.random.default_rng(seed)
    for dj in (-1, 0, 1):
        for di in (-1, 0, 1):
            ci = np.floor(u) + di
            rj = np.floor(v) + dj
            lx = u - (ci + 0.5)
            ly = v - (rj)
            for side in (-1, 1):
                # leg: from top outer to bottom center
                cx = side * 0.215; cy = 0.55
                ang = np.deg2rad(17) * (-side)
                ca, sa = np.cos(ang), np.sin(ang)
                px = lx - cx; py = ly - cy
                s = px * sa + py * ca      # along leg (down)
                t = px * ca - py * sa      # across
                L, W = 0.68, 0.225
                q = 1 - (s / L) ** 2 - (t / W) ** 2
                prof = np.sqrt(np.clip(q, 0, None))
                # twisted ply striations
                ply = 0.82 + 0.18 * np.cos(2 * np.pi * (s * 3.2 + t * 6.5 * side))
                hh = prof * ply * (0.92 + 0.08 * np.clip(-s / L, -1, 1))
                # legs dip under the stitch below (top part lower)
                hh = hh * (0.75 + 0.25 * np.clip(0.5 + s / L, 0, 1))
                m = hh > H
                H = np.where(m, hh, H)
                F = np.where(m, prof, F)
    fuzz = tile_noise(N, 128, seed + 3) - 0.5
    fuzz2 = tile_noise(N, 512, seed + 4) - 0.5
    H2 = H + fuzz * 0.06 + fuzz2 * 0.05
    nrm = normal_from_height(H2, 9.0)
    # color: dark gaps, slightly lighter yarn tops, faint variation
    var = tile_noise(N, 16, seed + 9)
    ao = np.clip(H, 0, 1) ** 0.6
    base = 0.003 + 0.02 * ao + 0.008 * (var - 0.5) + 0.006 * fuzz2
    base = np.clip(base, 0, 1)
    srgb = np.where(base <= 0.0031308, base * 12.92, 1.055 * base ** (1 / 2.4) - 0.055)
    col = (np.stack([srgb] * 3, -1) * 255).astype(np.uint8)
    rough = (np.clip(0.62 + 0.3 * (1 - ao), 0, 1) * 255).astype(np.uint8)
    return col, nrm, rough, H

col, nrm, rough, H = knit()
Image.fromarray(col).save(f'{OUT}/knit_color.png')
Image.fromarray(nrm).save(f'{OUT}/knit_normal.png')
Image.fromarray(rough).save(f'{OUT}/knit_rough.png')
Image.fromarray((H.clip(0, 1) * 255).astype(np.uint8)).save(f'{OUT}/knit_height.png')

# ---------------- LEATHER GRAIN (skin) ----------------
def leather(N=1024, cells=90, seed=5):
    r = np.random.default_rng(seed)
    pts = (np.arange(cells)[:, None, None] * 0 + 0)
    jit = r.random((cells, cells, 2))
    yy, xx = np.mgrid[0:N, 0:N] / N * cells
    gi = np.floor(xx).astype(int); gj = np.floor(yy).astype(int)
    F1 = np.full((N, N), 9.0); F2 = np.full((N, N), 9.0)
    for dj in (-1, 0, 1):
        for di in (-1, 0, 1):
            ci = (gi + di); cj = (gj + dj)
            p = jit[cj % cells, ci % cells]
            px = ci + p[..., 0]; py = cj + p[..., 1]
            d = np.sqrt((xx - px) ** 2 + (yy - py) ** 2)
            m = d < F1
            F2 = np.where(m, F1, np.minimum(F2, d))
            F1 = np.where(m, d, F1)
    edge = np.clip((F2 - F1) / 0.35, 0, 1)
    h = edge ** 0.5 * 0.7 + (1 - F1) * 0.3
    h += (tile_noise(N, 256, seed + 1) - 0.5) * 0.25
    nrm = normal_from_height(h, 2.2)
    return nrm, h

nrm, h = leather()
Image.fromarray(nrm).save(f'{OUT}/skin_normal.png')
print('ok')
