"""Pure deterministic RH Y-up spatial extraction, anatomical/temporal hygiene, and gesture hysteresis."""

from __future__ import annotations

import math
from dataclasses import dataclass, field
from typing import Any, Literal, Sequence

HandId = Literal["L", "R"]
HandPose = Literal["OPEN", "PINCH", "FIST", "POINT"]

PALM_ANCHOR_WEIGHTS = (0.25, 0.30, 0.30, 0.15)  # wrist #0, index_mcp #5, middle_mcp #9, pinky_mcp #17
FINGER_TRIPLETS: tuple[tuple[int, int, int], ...] = (
    (8, 6, 5),    # index
    (12, 10, 9),  # middle
    (16, 14, 13), # ring
    (20, 18, 17), # pinky
)

MIN_PALM_SCALE = 0.042
MAX_PALM_SCALE = 0.85
LOCKED_MIN_PALM_SCALE = 0.028
LOCKED_MAX_PALM_SCALE = 0.94
MIN_PALM_TRIANGLE_AREA_NORM = 0.045
MIN_PALM_TRIANGLE_EDGE_RATIO = 0.22
MIN_KNUCKLE_SPAN_RATIO = 0.22
MAX_KNUCKLE_SPAN_RATIO = 1.65
MAX_WRIST_LEG_ASYMMETRY = 2.4
MIN_WORLD_PALM_WIDTH_M = 0.042
MAX_WORLD_PALM_WIDTH_M = 0.145
ENTRY_CONFIRM_FRAMES = 3
ENTRY_MAX_MOVE_RADIUS = 0.10
ENTRY_MAX_GAP_MS = 120.0
LOCKED_CONTINUITY_RADIUS = 0.25
DEFAULT_REF_PALM_SCALE = 0.20
DUPLICATE_CENTER_DIST_MIN = 0.06
DUPLICATE_CENTER_SCALE_FACTOR = 0.65
SLOT_RESET_ABSENCE_MS = 180.0

PINCH_ENTER_RATIO = 0.42
PINCH_EXIT_RATIO = 0.52
FIST_ENTER_DEBOUNCE_MS = 45.0
FIST_FROM_PINCH_DEBOUNCE_MS = 60.0

_IDENTITY_QUAT: tuple[float, float, float, float] = (0.0, 0.0, 0.0, 1.0)
_LOG_DEPTH_DENOM = math.log(2.5)


@dataclass(frozen=True, slots=True)
class Landmark3D:
    x: float
    y: float
    z: float = 0.0


def _clamp(value: float, low: float, high: float) -> float:
    if value < low:
        return low
    if value > high:
        return high
    return value


def _dist2d(ax: float, ay: float, bx: float, by: float) -> float:
    return math.hypot(ax - bx, ay - by)


def _dist3d(a: Landmark3D, b: Landmark3D) -> float:
    return math.sqrt((a.x - b.x) ** 2 + (a.y - b.y) ** 2 + (a.z - b.z) ** 2)


def _dot3(a: tuple[float, float, float], b: tuple[float, float, float]) -> float:
    return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]


def _cross3(
    a: tuple[float, float, float],
    b: tuple[float, float, float],
) -> tuple[float, float, float]:
    return (
        a[1] * b[2] - a[2] * b[1],
        a[2] * b[0] - a[0] * b[2],
        a[0] * b[1] - a[1] * b[0],
    )


def _normalize3(v: tuple[float, float, float]) -> tuple[float, float, float] | None:
    length = math.sqrt(_dot3(v, v))
    if not math.isfinite(length) or length < 1e-6:
        return None
    inv = 1.0 / length
    return (v[0] * inv, v[1] * inv, v[2] * inv)


def _normalize_landmark_list(raw: Sequence[Any]) -> list[Landmark3D] | None:
    if len(raw) < 21:
        return None
    out: list[Landmark3D] = []
    for i in range(21):
        pt = raw[i]
        if isinstance(pt, Landmark3D):
            x, y, z = pt.x, pt.y, pt.z
        else:
            x = getattr(pt, "x", None)
            y = getattr(pt, "y", None)
            z = getattr(pt, "z", 0.0)
        if x is None or y is None:
            return None
        fx = float(x)
        fy = float(y)
        fz = 0.0 if z is None else float(z)
        if not (math.isfinite(fx) and math.isfinite(fy) and math.isfinite(fz)):
            return None
        out.append(Landmark3D(fx, fy, fz))
    return out


@dataclass(frozen=True, slots=True)
class HandAnatomyResult:
    valid: bool
    palm_scale: float
    world_palm_width_m: float | None
    reason: str | None


def validate_hand_anatomy(
    landmarks: Sequence[Any],
    world_landmarks: Sequence[Any] | None = None,
    locked: bool = False,
) -> HandAnatomyResult:
    """Validate 2D palm triangle (0, 5, 17) bounds and optional 3D world palm width."""
    lm = _normalize_landmark_list(landmarks)
    if lm is None:
        return HandAnatomyResult(False, 0.0, None, "INCOMPLETE_LANDMARKS")

    p0, p5, p9, p17 = lm[0], lm[5], lm[9], lm[17]
    wrist_to_middle = _dist2d(p0.x, p0.y, p9.x, p9.y)
    knuckle_span = _dist2d(p5.x, p5.y, p17.x, p17.y)
    palm_scale = max(wrist_to_middle, knuckle_span * 1.15)

    min_palm = LOCKED_MIN_PALM_SCALE if locked else MIN_PALM_SCALE
    max_palm = LOCKED_MAX_PALM_SCALE if locked else MAX_PALM_SCALE
    if not math.isfinite(palm_scale) or palm_scale < min_palm:
        return HandAnatomyResult(False, palm_scale, None, "PALM_TOO_SMALL")
    if palm_scale > max_palm:
        return HandAnatomyResult(False, palm_scale, None, "PALM_TOO_LARGE")

    if not locked:
        leg_index = _dist2d(p0.x, p0.y, p5.x, p5.y)
        leg_pinky = _dist2d(p0.x, p0.y, p17.x, p17.y)
        min_edge = min(leg_index, leg_pinky, knuckle_span)
        max_edge = max(leg_index, leg_pinky, knuckle_span)
        tri_area = 0.5 * abs((p5.x - p0.x) * (p17.y - p0.y) - (p17.x - p0.x) * (p5.y - p0.y))
        area_norm = tri_area / (palm_scale * palm_scale)
        edge_ratio = (min_edge / max_edge) if max_edge > 1e-6 else 0.0
        knuckle_ratio = knuckle_span / palm_scale
        min_leg = min(leg_index, leg_pinky)
        max_leg = max(leg_index, leg_pinky)
        leg_asymmetry = (max_leg / min_leg) if min_leg > 1e-6 else float("inf")

        if (
            area_norm < MIN_PALM_TRIANGLE_AREA_NORM
            or edge_ratio < MIN_PALM_TRIANGLE_EDGE_RATIO
            or knuckle_ratio < MIN_KNUCKLE_SPAN_RATIO
            or knuckle_ratio > MAX_KNUCKLE_SPAN_RATIO
            or leg_asymmetry > MAX_WRIST_LEG_ASYMMETRY
        ):
            return HandAnatomyResult(False, palm_scale, None, "DEGENERATE_PALM_TRIANGLE")

    world_palm_width_m: float | None = None
    if world_landmarks is not None and len(world_landmarks) > 0:
        w = _normalize_landmark_list(world_landmarks)
        if w is None:
            return HandAnatomyResult(False, palm_scale, None, "INCOMPLETE_WORLD_LANDMARKS")
        world_palm_width_m = _dist3d(w[5], w[17])
        if not locked and (
            not math.isfinite(world_palm_width_m)
            or world_palm_width_m < MIN_WORLD_PALM_WIDTH_M
            or world_palm_width_m > MAX_WORLD_PALM_WIDTH_M
        ):
            return HandAnatomyResult(False, palm_scale, world_palm_width_m, "WORLD_PALM_WIDTH_OUT_OF_BOUNDS")

    return HandAnatomyResult(True, palm_scale, world_palm_width_m, None)


def compute_rigid_palm_anchor(
    landmarks: Sequence[Landmark3D],
    mirror_x: bool = False,
) -> tuple[float, float]:
    """Compute rigid metacarpal/wrist centroid unaffected by finger curls or pinches."""
    w0, w5, w9, w17 = PALM_ANCHOR_WEIGHTS
    p0, p5, p9, p17 = landmarks[0], landmarks[5], landmarks[9], landmarks[17]
    raw_x = w0 * p0.x + w5 * p5.x + w9 * p9.x + w17 * p17.x
    raw_y = w0 * p0.y + w5 * p5.y + w9 * p9.y + w17 * p17.y
    return ((1.0 - raw_x) if mirror_x else raw_x, raw_y)


def compute_palm_scale(landmarks: Sequence[Landmark3D]) -> float:
    """Scale metric based on rigid wrist->middle_mcp and knuckle span."""
    wrist_to_middle = _dist2d(landmarks[0].x, landmarks[0].y, landmarks[9].x, landmarks[9].y)
    knuckle_span = _dist2d(landmarks[5].x, landmarks[5].y, landmarks[17].x, landmarks[17].y)
    return max(wrist_to_middle, knuckle_span * 1.15)


def to_rh_norm_yup(
    anchor_x: float,
    anchor_y: float,
    palm_scale: float,
    ref_scale: float = DEFAULT_REF_PALM_SCALE,
) -> tuple[float, float, float]:
    """Map normalized image-space anchor & palm scale into canonical RH Y-up [-1, 1]^3."""
    px = _clamp(anchor_x * 2.0 - 1.0, -1.0, 1.0)
    py = _clamp(1.0 - anchor_y * 2.0, -1.0, 1.0)
    safe_scale = max(palm_scale, MIN_PALM_SCALE)
    safe_ref = max(ref_scale, MIN_PALM_SCALE)
    pz = _clamp(math.log(safe_scale / safe_ref) / _LOG_DEPTH_DENOM, -1.0, 1.0)
    return (px, py, pz)


def _rotation_matrix_to_quaternion(
    x_axis: tuple[float, float, float],
    y_axis: tuple[float, float, float],
    z_axis: tuple[float, float, float],
) -> tuple[float, float, float, float]:
    """Convert right-handed orthonormal basis [X | Y | Z] to unit quaternion (qx, qy, qz, qw) with qw >= 0."""
    m00, m01, m02 = x_axis[0], y_axis[0], z_axis[0]
    m10, m11, m12 = x_axis[1], y_axis[1], z_axis[1]
    m20, m21, m22 = x_axis[2], y_axis[2], z_axis[2]

    trace = m00 + m11 + m22
    if trace > 0.0:
        s = math.sqrt(trace + 1.0) * 2.0
        qw = 0.25 * s
        qx = (m21 - m12) / s
        qy = (m02 - m20) / s
        qz = (m10 - m01) / s
    elif m00 > m11 and m00 > m22:
        s = math.sqrt(max(0.0, 1.0 + m00 - m11 - m22)) * 2.0
        if s < 1e-8:
            return _IDENTITY_QUAT
        qw = (m21 - m12) / s
        qx = 0.25 * s
        qy = (m01 + m10) / s
        qz = (m02 + m20) / s
    elif m11 > m22:
        s = math.sqrt(max(0.0, 1.0 + m11 - m00 - m22)) * 2.0
        if s < 1e-8:
            return _IDENTITY_QUAT
        qw = (m02 - m20) / s
        qx = (m01 + m10) / s
        qy = 0.25 * s
        qz = (m12 + m21) / s
    else:
        s = math.sqrt(max(0.0, 1.0 + m22 - m00 - m11)) * 2.0
        if s < 1e-8:
            return _IDENTITY_QUAT
        qw = (m10 - m01) / s
        qx = (m02 + m20) / s
        qy = (m12 + m21) / s
        qz = 0.25 * s

    norm = math.sqrt(qx * qx + qy * qy + qz * qz + qw * qw)
    if not math.isfinite(norm) or norm < 1e-8:
        return _IDENTITY_QUAT
    inv = -1.0 / norm if qw < 0.0 else 1.0 / norm
    return (qx * inv, qy * inv, qz * inv, qw * inv)


def compute_palm_quaternion(
    landmarks: Sequence[Landmark3D],
    hand_id: str,
    mirror_x: bool = False,
) -> tuple[float, float, float, float]:
    """Compute canonical RH Y-up palm orientation quaternion with qw >= 0."""

    def _to_local(lm: Landmark3D) -> tuple[float, float, float]:
        x_adj = (1.0 - lm.x) if mirror_x else lm.x
        return (x_adj, -lm.y, -lm.z)

    p0 = _to_local(landmarks[0])
    p5 = _to_local(landmarks[5])
    p9 = _to_local(landmarks[9])
    p17 = _to_local(landmarks[17])

    y_vec = (p9[0] - p0[0], p9[1] - p0[1], p9[2] - p0[2])
    y_axis = _normalize3(y_vec)
    if y_axis is None:
        return _IDENTITY_QUAT

    if hand_id == "R":
        lat_raw = (p17[0] - p5[0], p17[1] - p5[1], p17[2] - p5[2])
    else:
        lat_raw = (p5[0] - p17[0], p5[1] - p17[1], p5[2] - p17[2])

    z_axis = _normalize3(_cross3(lat_raw, y_axis))
    if z_axis is None:
        return _IDENTITY_QUAT

    x_axis = _normalize3(_cross3(y_axis, z_axis))
    if x_axis is None:
        return _IDENTITY_QUAT

    return _rotation_matrix_to_quaternion(x_axis, y_axis, z_axis)


@dataclass(frozen=True, slots=True)
class HandFingerMetrics:
    palm_scale: float
    pinch_ratio: float
    curled_count: int
    extended_count: int
    non_index_curled: int
    index_extended: bool
    index_tip_to_palm: float
    index_tip_to_wrist: float
    index_pip_to_wrist: float
    mean_four_tip_to_palm: float
    is_tight_fist_enter: bool
    is_tight_fist_hold: bool


def compute_finger_metrics(landmarks: Sequence[Landmark3D], palm_scale: float) -> HandFingerMetrics:
    wrist = landmarks[0]
    p5, p9, p17 = landmarks[5], landmarks[9], landmarks[17]
    palm_pad_x = 0.4 * wrist.x + 0.2 * p5.x + 0.2 * p9.x + 0.2 * p17.x
    palm_pad_y = 0.4 * wrist.y + 0.2 * p5.y + 0.2 * p9.y + 0.2 * p17.y

    pinch_ratio = _dist2d(landmarks[4].x, landmarks[4].y, landmarks[8].x, landmarks[8].y) / palm_scale

    curled_count = 0
    extended_count = 0
    non_index_curled = 0
    index_extended = False
    index_tip_to_palm = 1.0
    index_tip_to_wrist = 1.0
    index_pip_to_wrist = 1.0
    four_tip_sum = 0.0

    for idx, (tip_i, pip_i, _mcp_i) in enumerate(FINGER_TRIPLETS):
        tip = landmarks[tip_i]
        pip = landmarks[pip_i]

        tip_to_palm = _dist2d(tip.x, tip.y, palm_pad_x, palm_pad_y) / palm_scale
        pip_to_palm = _dist2d(pip.x, pip.y, palm_pad_x, palm_pad_y) / palm_scale
        tip_to_wrist = _dist2d(tip.x, tip.y, wrist.x, wrist.y)
        pip_to_wrist = _dist2d(pip.x, pip.y, wrist.x, wrist.y)

        four_tip_sum += tip_to_palm

        curled = (tip_to_palm <= 0.68) and (tip_to_wrist < pip_to_wrist * 0.98)
        extended = (tip_to_wrist > pip_to_wrist * 1.06) and (tip_to_palm > pip_to_palm * 1.06)

        if curled:
            curled_count += 1
            if idx > 0:
                non_index_curled += 1
        if extended:
            extended_count += 1

        if idx == 0:
            index_extended = extended
            index_tip_to_palm = tip_to_palm
            index_tip_to_wrist = tip_to_wrist
            index_pip_to_wrist = pip_to_wrist

    mean_four_tip_to_palm = four_tip_sum * 0.25
    index_deeply_curled_into_palm = (
        index_tip_to_palm <= 0.56 and index_tip_to_wrist < index_pip_to_wrist * 0.90
    )
    is_tight_fist_enter = (
        curled_count == 4
        and extended_count == 0
        and index_deeply_curled_into_palm
        and mean_four_tip_to_palm <= 0.58
    )
    is_tight_fist_hold = (
        curled_count == 4
        and extended_count == 0
        and index_tip_to_palm <= 0.62
        and index_tip_to_wrist < index_pip_to_wrist * 0.94
        and mean_four_tip_to_palm <= 0.64
    )

    return HandFingerMetrics(
        palm_scale=palm_scale,
        pinch_ratio=pinch_ratio,
        curled_count=curled_count,
        extended_count=extended_count,
        non_index_curled=non_index_curled,
        index_extended=index_extended,
        index_tip_to_palm=index_tip_to_palm,
        index_tip_to_wrist=index_tip_to_wrist,
        index_pip_to_wrist=index_pip_to_wrist,
        mean_four_tip_to_palm=mean_four_tip_to_palm,
        is_tight_fist_enter=is_tight_fist_enter,
        is_tight_fist_hold=is_tight_fist_hold,
    )


def classify_hand_pose(
    metrics: HandFingerMetrics,
    prev_pose: HandPose,
    fist_pending_since_ms: float | None,
    now_ms: float,
) -> tuple[HandPose, float | None]:
    """Classify hand pose with relaxed-pinch priority over tight-fist hysteresis."""
    index_deeply_curled = (
        metrics.index_tip_to_palm <= 0.56
        and metrics.index_tip_to_wrist < metrics.index_pip_to_wrist * 0.90
    )
    is_point = (
        metrics.index_extended
        and metrics.non_index_curled >= 2
        and metrics.pinch_ratio > PINCH_EXIT_RATIO
    )

    if prev_pose == "FIST":
        if metrics.is_tight_fist_hold:
            return ("FIST", fist_pending_since_ms)
        if metrics.pinch_ratio < PINCH_ENTER_RATIO and not index_deeply_curled:
            return ("PINCH", None)
        if is_point:
            return ("POINT", None)
        return ("OPEN", None)

    if prev_pose == "PINCH":
        if metrics.pinch_ratio <= PINCH_EXIT_RATIO:
            if metrics.is_tight_fist_enter:
                pending_since = now_ms if fist_pending_since_ms is None else fist_pending_since_ms
                if now_ms - pending_since >= FIST_FROM_PINCH_DEBOUNCE_MS:
                    return ("FIST", pending_since)
                return ("PINCH", pending_since)
            return ("PINCH", None)
        if metrics.is_tight_fist_enter:
            pending_since = now_ms if fist_pending_since_ms is None else fist_pending_since_ms
            if now_ms - pending_since >= FIST_ENTER_DEBOUNCE_MS:
                return ("FIST", pending_since)
            return ("OPEN", pending_since)
        if is_point:
            return ("POINT", None)
        return ("OPEN", None)

    # From OPEN or POINT: relaxed pinch takes priority unless all 4 fingers form a tight fist.
    if metrics.pinch_ratio < PINCH_ENTER_RATIO and not metrics.is_tight_fist_enter:
        return ("PINCH", None)

    if metrics.is_tight_fist_enter:
        pending_since = now_ms if fist_pending_since_ms is None else fist_pending_since_ms
        if now_ms - pending_since >= FIST_ENTER_DEBOUNCE_MS:
            return ("FIST", pending_since)
        return (prev_pose, pending_since)

    if is_point:
        return ("POINT", None)
    return ("OPEN", None)


@dataclass
class HandSlotTracker:
    """Per-hand temporal entry confirmation and pose hysteresis state (zero position lag)."""

    pose: HandPose = "OPEN"
    fist_pending_since_ms: float | None = None
    last_seen_ms: float | None = None
    last_anchor_xy: tuple[float, float] | None = None
    confirmed: bool = False
    entry_frames: int = 0
    entry_anchor_xy: tuple[float, float] | None = None
    entry_last_ms: float | None = None

    def reset_entry(self) -> None:
        self.entry_frames = 0
        self.entry_anchor_xy = None
        self.entry_last_ms = None

    def reset(self) -> None:
        self.pose = "OPEN"
        self.fist_pending_since_ms = None
        self.last_seen_ms = None
        self.last_anchor_xy = None
        self.confirmed = False
        self.reset_entry()

    def update(
        self,
        landmarks: Sequence[Landmark3D],
        hand_id: HandId,
        conf: float,
        now_ms: float,
        mirror_x: bool = False,
    ) -> dict[str, Any]:
        anchor_x, anchor_y = compute_rigid_palm_anchor(landmarks, mirror_x=mirror_x)
        raw_scale = compute_palm_scale(landmarks)
        palm = to_rh_norm_yup(anchor_x, anchor_y, raw_scale)
        scale = raw_scale
        quat = compute_palm_quaternion(landmarks, hand_id=hand_id, mirror_x=mirror_x)

        metrics = compute_finger_metrics(landmarks, raw_scale)
        next_pose, next_pending = classify_hand_pose(
            metrics,
            prev_pose=self.pose,
            fist_pending_since_ms=self.fist_pending_since_ms,
            now_ms=now_ms,
        )
        self.pose = next_pose
        self.fist_pending_since_ms = next_pending
        self.last_seen_ms = now_ms
        self.last_anchor_xy = (anchor_x, anchor_y)

        pinch_val = (
            0.0
            if next_pose == "FIST"
            else _clamp((0.95 - metrics.pinch_ratio) / (0.95 - 0.28), 0.0, 1.0)
        )
        grab_val = _clamp((1.05 - metrics.mean_four_tip_to_palm) / (1.05 - 0.45), 0.0, 1.0)

        return {
            "id": hand_id,
            "conf": round(_clamp(conf, 0.0, 1.0), 4),
            "palm": [round(palm[0], 4), round(palm[1], 4), round(palm[2], 4)],
            "quat": [round(quat[0], 4), round(quat[1], 4), round(quat[2], 4), round(quat[3], 4)],
            "scale": round(scale, 4),
            "pinch": round(pinch_val, 4),
            "grab": round(grab_val, 4),
            "pose": next_pose,
        }


@dataclass(slots=True)
class _Candidate:
    landmarks: list[Landmark3D]
    anchor_x: float
    anchor_y: float
    palm_scale: float
    raw_label: str
    conf: float


def _resolve_handedness_label(raw_label: str, mirror_x: bool) -> HandId | None:
    lower = raw_label.strip().lower()
    if lower in ("left", "l"):
        return "R" if mirror_x else "L"
    if lower in ("right", "r"):
        return "L" if mirror_x else "R"
    return None


class SpatialHandProcessor:
    """Tracks up to 2 deduplicated L/R hand slots with anatomical bounds, entry confirmation, and hysteresis."""

    def __init__(
        self,
        max_hands: int = 2,
        entry_confirm_frames: int = ENTRY_CONFIRM_FRAMES,
        entry_max_move_radius: float = ENTRY_MAX_MOVE_RADIUS,
    ) -> None:
        self.max_hands: int = 1 if max_hands == 1 else 2
        self.entry_confirm_frames: int = max(1, int(entry_confirm_frames))
        self.entry_max_move_radius: float = max(0.001, float(entry_max_move_radius))
        self._slots: dict[HandId, HandSlotTracker] = {
            "L": HandSlotTracker(),
            "R": HandSlotTracker(),
        }

    def set_max_hands(self, max_hands: int) -> None:
        self.max_hands = 1 if max_hands == 1 else 2
        if self.max_hands == 1:
            # Keep whichever slot was seen most recently if both active.
            l_seen = self._slots["L"].last_seen_ms
            r_seen = self._slots["R"].last_seen_ms
            if l_seen is not None and r_seen is not None:
                if l_seen < r_seen:
                    self._slots["L"].reset()
                else:
                    self._slots["R"].reset()

    def reset(self) -> None:
        self._slots["L"].reset()
        self._slots["R"].reset()

    def _is_near_confirmed_slot(self, anchor_x: float, anchor_y: float, now_ms: float) -> bool:
        for slot in self._slots.values():
            if (
                slot.confirmed
                and slot.last_anchor_xy is not None
                and slot.last_seen_ms is not None
                and (now_ms - slot.last_seen_ms) < SLOT_RESET_ABSENCE_MS
                and _dist2d(anchor_x, anchor_y, slot.last_anchor_xy[0], slot.last_anchor_xy[1])
                <= LOCKED_CONTINUITY_RADIUS
            ):
                return True
        return False

    def process_frame(
        self,
        landmarks_list: Sequence[Sequence[Any]],
        handedness_list: Sequence[tuple[str, float] | None] | None,
        now_ms: float,
        mirror_x: bool = False,
        world_landmarks_list: Sequence[Sequence[Any] | None] | None = None,
    ) -> list[dict[str, Any]]:
        candidates: list[_Candidate] = []
        for idx, raw_lm in enumerate(landmarks_list):
            lm = _normalize_landmark_list(raw_lm)
            if lm is None:
                continue
            anchor_x, anchor_y = compute_rigid_palm_anchor(lm, mirror_x=mirror_x)
            raw_world = (
                world_landmarks_list[idx]
                if world_landmarks_list is not None and idx < len(world_landmarks_list)
                else None
            )
            near_confirmed = self._is_near_confirmed_slot(anchor_x, anchor_y, now_ms)
            anatomy = validate_hand_anatomy(lm, world_landmarks=raw_world, locked=near_confirmed)
            if not anatomy.valid:
                continue
            raw_label = ""
            conf = 1.0
            if handedness_list is not None and idx < len(handedness_list):
                info = handedness_list[idx]
                if info is not None:
                    raw_label = str(info[0]) if info[0] is not None else ""
                    raw_conf = float(info[1])
                    conf = raw_conf if math.isfinite(raw_conf) else 0.0
            candidates.append(
                _Candidate(
                    landmarks=lm,
                    anchor_x=anchor_x,
                    anchor_y=anchor_y,
                    palm_scale=anatomy.palm_scale,
                    raw_label=raw_label,
                    conf=conf,
                )
            )

        # Deduplicate overlapping ghost detections keeping higher confidence.
        candidates.sort(key=lambda c: c.conf, reverse=True)
        deduped: list[_Candidate] = []
        for cand in candidates:
            is_dup = False
            for kept in deduped:
                avg_scale = (cand.palm_scale + kept.palm_scale) * 0.5
                min_dist = max(DUPLICATE_CENTER_DIST_MIN, avg_scale * DUPLICATE_CENTER_SCALE_FACTOR)
                if _dist2d(cand.anchor_x, cand.anchor_y, kept.anchor_x, kept.anchor_y) < min_dist:
                    is_dup = True
                    break
            if not is_dup:
                deduped.append(cand)
            if len(deduped) >= self.max_hands:
                break

        # Assign unique L / R slots.
        assigned: dict[HandId, _Candidate] = {}
        unassigned: list[_Candidate] = []
        for cand in deduped:
            slot_id = _resolve_handedness_label(cand.raw_label, mirror_x=mirror_x)
            if slot_id is not None and slot_id not in assigned:
                assigned[slot_id] = cand
            else:
                unassigned.append(cand)

        if unassigned:
            remaining: list[HandId] = [sid for sid in ("L", "R") if sid not in assigned]
            # Sort unassigned left->right so X-position assigns deterministically.
            unassigned.sort(key=lambda c: c.anchor_x)
            for cand, slot_id in zip(unassigned, remaining):
                assigned[slot_id] = cand

        # Confirm new slots across consecutive frames and expire absent confirmed slots.
        output: list[dict[str, Any]] = []
        for slot_id in ("L", "R"):
            slot = self._slots[slot_id]
            cand = assigned.get(slot_id)
            if cand is None:
                if not slot.confirmed:
                    slot.reset_entry()
                elif slot.last_seen_ms is not None and (now_ms - slot.last_seen_ms) >= SLOT_RESET_ABSENCE_MS:
                    slot.reset()
                continue

            if not slot.confirmed:
                same_spot = (
                    slot.entry_anchor_xy is not None
                    and slot.entry_last_ms is not None
                    and 0.0 <= (now_ms - slot.entry_last_ms) <= ENTRY_MAX_GAP_MS
                    and _dist2d(cand.anchor_x, cand.anchor_y, slot.entry_anchor_xy[0], slot.entry_anchor_xy[1])
                    <= self.entry_max_move_radius
                )
                slot.entry_frames = (slot.entry_frames + 1) if same_spot else 1
                slot.entry_anchor_xy = (cand.anchor_x, cand.anchor_y)
                slot.entry_last_ms = now_ms
                if slot.entry_frames < self.entry_confirm_frames:
                    continue
                slot.confirmed = True

            output.append(
                slot.update(
                    cand.landmarks,
                    hand_id=slot_id,
                    conf=cand.conf,
                    now_ms=now_ms,
                    mirror_x=mirror_x,
                )
            )

        return output
