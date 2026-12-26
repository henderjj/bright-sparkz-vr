"""Bake the players' hands (docs/hands.md).

From right.glb, the generic hand of the WebXR input profiles (MIT, see
LICENSE.md here), this makes:

- src/scene-assets/hand-model.ts: the mesh, its weights on the 16 bones the
  game poses, and where those bones are;
- public/textures/hand-skin.jpg and hand-normal.png: painted here, since the model
  comes in plain grey: nails, creases, knuckles, veins and pores.

Run from the repository root: python3 scripts/hand-model/bake.py
(needs numpy and Pillow).
"""

import base64
import json
import struct
from pathlib import Path

import numpy as np
from PIL import Image, ImageFilter

HERE = Path(__file__).parent
ROOT = HERE.parent.parent
SIZE = 1024
rng = np.random.default_rng(7)

# --- The model -----------------------------------------------------------------

data = (HERE / "right.glb").read_bytes()
json_length = struct.unpack("<I", data[12:16])[0]
gltf = json.loads(data[20 : 20 + json_length])
binary = data[28 + json_length :]
TYPES = {5121: np.uint8, 5123: np.uint16, 5125: np.uint32, 5126: np.float32}
WIDTHS = {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4, "MAT4": 16}


def accessor(i):
    a = gltf["accessors"][i]
    view = gltf["bufferViews"][a["bufferView"]]
    start = view.get("byteOffset", 0) + a.get("byteOffset", 0)
    width = WIDTHS[a["type"]]
    return np.frombuffer(binary, TYPES[a["componentType"]], a["count"] * width, start).reshape(a["count"], width)


primitive = gltf["meshes"][0]["primitives"][0]
attributes = primitive["attributes"]
skin = gltf["skins"][0]
names = [gltf["nodes"][i]["name"] for i in skin["joints"]]
joints = np.linalg.inv(accessor(skin["inverseBindMatrices"]).reshape(-1, 4, 4).transpose(0, 2, 1).astype(float))
by_name = dict(zip(names, joints))

# Into the wrist's frame: fingers along -Z, the back of the hand +Y, the thumb on the -X side.
wrist = by_name["wrist"][:3, 3]
turn = np.array([[0, 0, 1], [1, 0, 0], [0, 1, 0]], float)
position = (accessor(attributes["POSITION"]) - wrist) @ turn.T
normal = accessor(attributes["NORMAL"]) @ turn.T
normal /= np.linalg.norm(normal, axis=1, keepdims=True)
uv = accessor(attributes["TEXCOORD_0"]).astype(float)
triangles = accessor(primitive["indices"]).reshape(-1, 3).astype(int)

FINGERS = ["index-finger", "middle-finger", "ring-finger", "pinky-finger"]
SEGMENTS = ["phalanx-proximal", "phalanx-intermediate", "phalanx-distal"]
BONES = ["wrist"] + [f"{f}-{s}" for f in FINGERS for s in SEGMENTS]
BONES += ["thumb-metacarpal", "thumb-phalanx-proximal", "thumb-phalanx-distal"]


def bone_of(name):
    """The palm's own bones don't bend, and a fingertip goes with its last joint."""
    if name.endswith("tip"):
        name = name.replace("tip", "phalanx-distal")
    return BONES.index(name) if name in BONES else 0


weights = np.zeros((len(position), len(BONES)))
for j, w in zip(accessor(attributes["JOINTS_0"]).T, accessor(attributes["WEIGHTS_0"]).T):
    for v in range(len(position)):
        weights[v, bone_of(names[j[v]])] += w[v]
order = np.argsort(-weights, axis=1)[:, :4]
kept = np.take_along_axis(weights, order, 1)
kept = np.round(kept / kept.sum(1, keepdims=True) * 255).astype(int)
kept[:, 0] += 255 - kept.sum(1)
order[kept == 0] = 0


def quaternion(m):
    w = np.sqrt(max(0, 1 + m[0, 0] + m[1, 1] + m[2, 2])) / 2
    x = np.copysign(np.sqrt(max(0, 1 + m[0, 0] - m[1, 1] - m[2, 2])) / 2, m[2, 1] - m[1, 2])
    y = np.copysign(np.sqrt(max(0, 1 - m[0, 0] + m[1, 1] - m[2, 2])) / 2, m[0, 2] - m[2, 0])
    z = np.copysign(np.sqrt(max(0, 1 - m[0, 0] - m[1, 1] + m[2, 2])) / 2, m[1, 0] - m[0, 1])
    q = np.array([x, y, z, w])
    return q / np.linalg.norm(q)


rests, frames = [], {}
for name in names:
    m = by_name[name]
    r = turn @ m[:3, :3]
    r /= np.linalg.norm(r, axis=0)
    frames[name] = (turn @ (m[:3, 3] - wrist), r)
for name in BONES:
    p, r = frames[name] if name != "wrist" else (np.zeros(3), np.eye(3))
    rests.append([round(float(v), 5) for v in (*p, *quaternion(r))])

SCALE = 0.2  # The most any coordinate reaches, m: the short integers' full range.
encode = lambda a: base64.b64encode(a.tobytes()).decode()
fields = {
    "position": encode(np.round(position / SCALE * 32767).astype("<i2")),
    "normal": encode(np.round(normal * 127).astype(np.int8)),
    "uv": encode(np.round(np.clip(uv, 0, 1) * 65535).astype("<u2")),
    "skinIndex": encode(order.astype(np.uint8)),
    "skinWeight": encode(kept.astype(np.uint8)),
    "index": encode(triangles.astype("<u2")),
}
lines = [
    "// Made by scripts/hand-model/bake.py: change that, not this.",
    "// The generic hand of the WebXR input profiles, copyright (c) 2019 Amazon, MIT licence (scripts/hand-model/LICENSE.md).",
    "",
    "/** A right hand in its wrist's frame (fingers -Z, back +Y, thumb -X), as little-endian numbers in base64. */",
    "export const HAND_MODEL = {",
    "  /** What a full-scale position is, m. */",
    f"  scale: {SCALE},",
    *[f"  {k}: '{v}'," for k, v in fields.items()],
    "} as const;",
    "",
    "/** The open hand's bones: where each is (m) and its turn as a quaternion. Each bends about its own X. */",
    "export const HAND_RESTS: readonly (readonly [number, number, number, number, number, number, number])[] = [",
    *[f"  [{', '.join(map(str, r))}]," for r in rests],
    "];",
    "",
]
(ROOT / "src/scene-assets/hand-model.ts").write_text("\n".join(lines))

# --- Where each texel is on the hand ---------------------------------------------

P = np.zeros((SIZE, SIZE, 3))
N = np.zeros((SIZE, SIZE, 3))
inside = np.zeros((SIZE, SIZE), bool)
part = np.zeros((SIZE, SIZE, len(BONES)))
px = uv * SIZE - 0.5
for t in triangles:
    a, b, c = px[t]
    lo = np.maximum(np.floor(px[t].min(0)).astype(int) - 1, 0)
    hi = np.minimum(np.ceil(px[t].max(0)).astype(int) + 2, SIZE)
    x, y = np.meshgrid(np.arange(lo[0], hi[0]), np.arange(lo[1], hi[1]))
    area = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])
    if abs(area) < 1e-9:
        continue
    u = ((b[0] - x) * (c[1] - y) - (b[1] - y) * (c[0] - x)) / area
    v = ((c[0] - x) * (a[1] - y) - (c[1] - y) * (a[0] - x)) / area
    w = 1 - u - v
    hit = (u >= -1e-3) & (v >= -1e-3) & (w >= -1e-3)
    bary = np.stack([u[hit], v[hit], w[hit]], 1)
    P[y[hit], x[hit]] = bary @ position[t]
    N[y[hit], x[hit]] = bary @ normal[t]
    part[y[hit], x[hit]] = bary @ weights[t]
    inside[y[hit], x[hit]] = True
N /= np.maximum(np.linalg.norm(N, axis=2, keepdims=True), 1e-9)

# --- Painting --------------------------------------------------------------------


def noise(cell, seed):
    """Smooth value noise over the surface, about -1 to 1, `cell` m across."""
    r = np.random.default_rng(seed)
    table = r.uniform(-1, 1, (64, 64, 64))
    q = P / cell + 32.5
    i = np.floor(q).astype(int)
    f = q - i
    f = f * f * (3 - 2 * f)
    total = 0
    for dx in (0, 1):
        for dy in (0, 1):
            for dz in (0, 1):
                k = (i + [dx, dy, dz]) % 64
                part_w = np.abs(1 - dx - f[..., 0]) * np.abs(1 - dy - f[..., 1]) * np.abs(1 - dz - f[..., 2])
                total = total + part_w * table[k[..., 0], k[..., 1], k[..., 2]]
    return total


def smooth(lo, hi, v):
    t = np.clip((v - lo) / (hi - lo), 0, 1)
    return t * t * (3 - 2 * t)


def bump(v, width):
    return np.exp(-((v / width) ** 2))


def near_curve(points, width):
    """How near a texel is to a curve through `points` (x, z) on the palm or the back, 0 to 1."""
    points = np.array(points, float)
    t = np.linspace(0, 1, 60)
    k = np.linspace(0, 1, len(points))
    curve = np.stack([np.polyval(np.polyfit(k, points[:, i], min(3, len(points) - 1)), t) for i in (0, 1)], 1)
    d = np.full((SIZE, SIZE), 1.0)
    along = np.zeros((SIZE, SIZE))
    flat = P[..., (0, 2)]
    for a, b, s in zip(curve[:-1], curve[1:], t):
        ab = b - a
        h = np.clip(((flat - a) @ ab) / (ab @ ab), 0, 1)
        e = np.linalg.norm(flat - a - h[..., None] * ab, axis=2)
        closer = e < d
        d = np.where(closer, e, d)
        along = np.where(closer, s, along)
    # Lines fade out towards their ends.
    return bump(d, width) * smooth(0, 0.08, along) * smooth(1, 0.85, along)


back = smooth(-0.1, 0.45, N[..., 1])
palm = smooth(-0.1, -0.45, N[..., 1]) * part[..., 0:1].sum(2)
fine, mid, broad = noise(0.0011, 1), noise(0.004, 2), noise(0.016, 3)

height = np.zeros((SIZE, SIZE))  # m
tint = np.ones((SIZE, SIZE, 3))  # what the skin tone is multiplied by


def stain(mask, rgb):
    global tint
    tint = tint * (1 + mask[..., None] * (np.array(rgb) - 1))


# Mottled skin, redder on the palm and the finger ends; paler inside the hand.
stain(smooth(-1, 1, broad), [1.03, 0.95, 0.93])
stain(smooth(0.1, 0.9, mid), [0.985, 0.95, 0.94])
palmar = smooth(0.15, -0.5, N[..., 1])
stain(palmar, [1.08, 1.0, 0.99])
stain(palmar * smooth(-0.3, 0.8, noise(0.009, 4)), [1.0, 0.88, 0.87])
# Pores and the skin's fine net of lines, coarser on the back.
net = np.abs(noise(0.0017, 5)) + 0.6 * np.abs(noise(0.0009, 6))
height += (0.00005 * back + 0.00002) * np.minimum(net, 0.6)
height += 0.000012 * fine

for finger in FINGERS + ["thumb"]:
    thumb = finger == "thumb"
    segments = ["phalanx-proximal", "phalanx-distal"] if thumb else SEGMENTS
    own = sum(part[..., BONES.index(f"{finger}-{s}")] for s in segments)
    if thumb:
        own = own + part[..., BONES.index("thumb-metacarpal")] * 0.8
    own = smooth(0.35, 0.65, own)
    for k, segment in enumerate(segments):
        origin, frame = frames[f"{finger}-{segment}"]
        local = (P - origin) @ frame
        x, y, z = local[..., 0], local[..., 1], local[..., 2]
        facing = N @ frame[:, 1]
        close = own * (np.abs(z) < 0.014)
        up, down = smooth(0.0, 0.6, facing), smooth(0.0, -0.5, facing)
        wobble = 0.0011 * noise(0.006, 20 + k) + 0.0004 * noise(0.002, 30 + k)
        first = k == 0
        if not first:
            # Wrinkles over the knuckle, in an oval of loose, redder skin.
            oval = np.exp(-((z / 0.0062) ** 2) - (x / 0.0075) ** 2) * close * up
            lines = np.maximum(np.sin((z + wobble * 1.6 + 5 * x * x * np.sign(z) * 4) / 0.00095), -0.35)
            last = 0.55 if k == 2 else 1.0
            height -= oval * last * 0.00016 * lines
            height += oval * last * 0.0003
            stain(oval * last, [0.93, 0.79, 0.76])
            stain(oval * last * smooth(0.2, 0.9, lines), [0.86, 0.8, 0.78])
        # The creases a finger folds along, inside.
        for at, strong in ([(0.004 if thumb else -0.018, 0.8)] if first else [(-0.0012, 1.0), (0.0016, 0.6)][: 2 if k == 1 else 1]):
            line = bump(z - at + wobble + 12 * x * x, 0.00055) * own * down * strong
            height -= 0.0004 * line
            stain(line, [0.83, 0.68, 0.64])
            stain(bump(z - at, 0.004) * own * down * strong * 0.4, [0.98, 0.88, 0.86])
    # The last joint: a pad with prints, and the nail.
    origin, frame = frames[f"{finger}-phalanx-distal"]
    tip = (frames[f"{finger}-tip"][0] - origin) @ frame
    local = (P - origin) @ frame
    length = -tip[2]
    x, y, z = local[..., 0], local[..., 1], -local[..., 2]
    facing = N @ frame[:, 1]
    on_last = smooth(0.4, 0.6, part[..., BONES.index(f"{finger}-phalanx-distal")])
    ends = on_last * smooth(length * 0.1, length * 1.0, z)
    stain(ends * smooth(0.5, -0.4, facing), [1.02, 0.86, 0.85])
    ring = np.sqrt((x * 1.15) ** 2 + (z - length * 0.75) ** 2 * 0.8) + 0.0006 * noise(0.005, 41)
    height += on_last * smooth(-0.1, -0.6, facing) * 0.000022 * np.sin(ring / 0.00009)
    reach = local[(on_last > 0.9)]
    far = np.percentile(-reach[:, 2], 99.7)
    x = x - np.median(reach[:, 0])
    half = np.percentile(np.abs(reach[:, 0] - np.median(reach[:, 0])), 90) * (0.86 if thumb else 0.84)
    start, stop = far - half * (2.35 if thumb else 2.4), far - 0.0012
    middle, tall = (start + stop) / 2, (stop - start) / 2
    # A rounded box, squarer at the free edge than at the root.
    nx, nz = np.abs(x) / half, (z - middle) / tall
    power = np.where(nz > 0, 4.0, 2.7)
    shape = (nx**3.4 + np.abs(nz) ** power) ** (1 / 3.2)
    dorsal = on_last * smooth(0.02, 0.2, facing)
    nail = smooth(1.02, 0.97, shape) * dorsal
    fold = np.exp(-(((shape - 1.05) / 0.05) ** 2)) * dorsal * smooth(1.0, 0.55, nz)
    height = height * (1 - nail) + nail * (0.00022 * (1 - nx**2 * 0.6) + 0.000006 * np.sin(x / 0.00035))
    height -= fold * 0.0003
    height += np.exp(-(((shape - 1.2) / 0.1) ** 2)) * dorsal * smooth(1.0, 0.3, nz) * 0.0002
    tint = tint * (1 - nail[..., None]) + nail[..., None] * np.array([1.16, 0.98, 0.97])
    moon = nail * smooth(0.55, 0.42, np.sqrt((nx * 0.75) ** 2 + (nz + 1.0) ** 2))
    stain(moon, [1.03, 1.12, 1.12])
    free = nail * smooth(0.86, 0.92, nz + 0.10 * nx**2)
    stain(free, [1.06, 1.24, 1.22])
    stain(fold, [0.84, 0.66, 0.62])

# Knuckles, tendons and veins on the back of the hand.
for i, finger in enumerate(FINGERS):
    knuckle = frames[f"{finger}-phalanx-proximal"][0]
    d2 = ((P - knuckle)[..., (0, 2)] ** 2).sum(2)
    over = np.exp(-d2 / 0.0095**2) * back
    stain(over, [0.97, 0.86, 0.84])
    lines = np.sin((P[..., 2] - knuckle[2] + 0.0022 * noise(0.008, 50 + i)) / 0.0011)
    height -= over * 0.00007 * np.maximum(lines, -0.3)
    height += over * 0.0007
    start = np.array([-0.006 + 0.004 * i, -0.012])
    run = near_curve([start, (start * 0.45 + knuckle[[0, 2]] * 0.55), knuckle[[0, 2]]], 0.0026) * back
    height += run * 0.00055
for points in (
    [(0.017, -0.004), (0.02, -0.03), (0.013, -0.052), (0.016, -0.078)],
    [(0.013, -0.05), (0.004, -0.062), (0.001, -0.082)],
    [(-0.012, -0.012), (-0.013, -0.035), (-0.019, -0.055), (-0.017, -0.076)],
    [(0.02, -0.03), (0.029, -0.045), (0.031, -0.065)],
    [(-0.004, 0.022), (-0.012, 0.004), (-0.012, -0.014)],
):
    vein = near_curve(points, 0.0017) * back * part[..., 0]
    height += vein * 0.00042
    stain(near_curve(points, 0.0024) * back * part[..., 0], [0.9, 0.95, 0.985])

# The palm's lines: life, head and heart, and two across the wrist.
index_x = frames["index-finger-phalanx-proximal"][0][0]
for points, strong in (
    ([(index_x - 0.004, -0.066), (-0.006, -0.056), (0.001, -0.034), (-0.004, -0.008)], 1.0),
    ([(index_x - 0.004, -0.067), (0.0, -0.062), (0.017, -0.052), (0.03, -0.04)], 0.85),
    ([(0.041, -0.063), (0.022, -0.071), (0.004, -0.078), (-0.009, -0.09)], 0.95),
    ([(0.008, -0.03), (0.007, -0.05), (0.004, -0.072)], 0.35),
    ([(-0.024, 0.004), (0.0, 0.0065), (0.024, 0.003)], 0.8),
    ([(-0.024, 0.011), (0.0, 0.013), (0.024, 0.01)], 0.5),
):
    points = [(a + 0.0007 * rng.uniform(-1, 1), b) for a, b in points]
    line = near_curve(points, 0.00065) * palm * strong
    height -= 0.00055 * line
    stain(line, [0.82, 0.66, 0.62])
    stain(near_curve(points, 0.0035) * palm * strong * 0.35, [0.96, 0.86, 0.84])
# --- Out ---------------------------------------------------------------------------


def spread(image, mask, steps=14):
    """Carry colours past the edges of each piece, so none of the background bleeds in."""
    image, mask = image.copy(), mask.copy()
    for _ in range(steps):
        total, count = np.zeros_like(image), np.zeros(mask.shape)
        for axis, by in ((0, 1), (0, -1), (1, 1), (1, -1)):
            m = np.roll(mask, by, axis)
            total += np.roll(image, by, axis) * m[..., None]
            count += m
        grow = ~mask & (count > 0)
        image[grow] = total[grow] / count[grow][:, None]
        mask |= grow
    return image, mask


wide, mask = spread(np.dstack([P, height]), inside)
du = (np.roll(wide, -1, 1) - np.roll(wide, 1, 1)) / 2
dv = (np.roll(wide, -1, 0) - np.roll(wide, 1, 0)) / 2
per_u = np.maximum(np.linalg.norm(du[..., :3], axis=2), 5e-5)
per_v = np.maximum(np.linalg.norm(dv[..., :3], axis=2), 5e-5)
# Images run down where v runs up in the tangent frame three.js makes for unflipped textures' rows, so both signs are as they lie.
slope_u = np.clip(-du[..., 3] / per_u, -1.2, 1.2) * inside
slope_v = np.clip(-dv[..., 3] / per_v, -1.2, 1.2) * inside
bumps = np.dstack([slope_u, slope_v, np.ones_like(slope_u)])
bumps /= np.linalg.norm(bumps, axis=2, keepdims=True)
bumps, _ = spread(bumps, inside)
bumps[~mask] = [0, 0, 1]
Image.fromarray(np.round((bumps * 0.5 + 0.5) * 255).astype(np.uint8)).save(ROOT / "public/textures/hand-normal.png")

# The tone is multiplied in linear light; the brightest nail edge is 1.3 times the skin (SKIN_GAIN in hand.scene-asset.ts).
colour, mask = spread(np.clip(tint / 1.3, 0, 1), inside)
colour[~mask] = 1 / 1.3
srgb = np.where(colour <= 0.0031308, colour * 12.92, 1.055 * colour ** (1 / 2.4) - 0.055)
image = Image.fromarray(np.round(srgb * 255).astype(np.uint8))
image.save(ROOT / "public/textures/hand-skin.jpg", quality=90, subsampling=0)
