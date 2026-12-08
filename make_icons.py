"""產生 App 圖示（純 Python，不需要額外套件）：深藍底、白色麥克風、紅色錄音燈。"""
import math, struct, zlib, os

BG = (16, 21, 34)
WHITE = (238, 241, 248)
RED = (229, 56, 59)

def coverage(x, y, s):
    """回傳此點的顏色（以 0..1 座標計算）。"""
    u, v = x / s, y / s
    # 紅色錄音燈（右上）
    if (u - 0.74) ** 2 + (v - 0.26) ** 2 < 0.075 ** 2:
        return RED
    # 麥克風頭：圓角膠囊
    cx, top, bot, r = 0.5, 0.24, 0.50, 0.12
    if top <= v <= bot and abs(u - cx) <= r:
        return WHITE
    if (u - cx) ** 2 + (v - top) ** 2 <= r * r or (u - cx) ** 2 + (v - bot) ** 2 <= r * r:
        return WHITE
    # U 形支架
    d = math.hypot(u - cx, v - 0.50)
    if v >= 0.50 and 0.175 <= d <= 0.215:
        return WHITE
    # 桿子與底座
    if abs(u - cx) <= 0.02 and 0.70 <= v <= 0.80:
        return WHITE
    if abs(u - cx) <= 0.13 and 0.78 <= v <= 0.82:
        return WHITE
    return BG

def make(size, path):
    ss = 3  # 超取樣抗鋸齒
    rows = []
    for y in range(size):
        row = bytearray([0])
        for x in range(size):
            acc = [0, 0, 0]
            for j in range(ss):
                for i in range(ss):
                    c = coverage(x + (i + 0.5) / ss, y + (j + 0.5) / ss, size)
                    acc[0] += c[0]; acc[1] += c[1]; acc[2] += c[2]
            row += bytes(int(a / (ss * ss)) for a in acc)
        rows.append(bytes(row))
    raw = b''.join(rows)
    def chunk(t, d):
        return struct.pack('>I', len(d)) + t + d + struct.pack('>I', zlib.crc32(t + d) & 0xffffffff)
    png = b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', size, size, 8, 2, 0, 0, 0)) + chunk(b'IDAT', zlib.compress(raw, 9)) + chunk(b'IEND', b'')
    with open(path, 'wb') as f:
        f.write(png)

here = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'icons')
os.makedirs(here, exist_ok=True)
for n in (180, 192, 512):
    make(n, os.path.join(here, f'icon-{n}.png'))
print('ok')
