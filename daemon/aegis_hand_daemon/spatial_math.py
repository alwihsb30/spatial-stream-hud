"""Pure deterministic RH Y-up spatial extraction, One-Euro filtering, and gesture hysteresis."""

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

MIN_PALM_SCALE = 0.04
MAX_PALM_SCALE = 0.90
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


class OneEuroFilter:
    """Velocity-adaptive 1D One-Euro filter (Casiez et al., 2012)."""

    def __init__(
        self,
        min_cutoff: float = 1.8,
        beta: float = 0.05,
        d_cutoff: float = 1.0,
    ) -> None:
        self.min_cutoff = max(1e-4, float(min_cutoff))
        self.beta = max(0.0, float(beta))
        self.d_cutoff = max(1e-4, float(d_cutoff))
        self._initialized = False
        self._x_hat = 0.0
        self._dx_hat = 0.0

    @staticmethod
    def _alpha(cutoff_hz: float, dt_sec: float) -> float:
        tau = 1.0 / (2.0 * math.pi * cutoff_hz)
        return 1.0 / (1.0 + tau / dt_sec)

    def reset(self) -> None:
        self._initialized = False
        self._x_hat = 0.0
        self._dx_hat = 0.0

    def filter(self, value: float, dt_sec: float) -> float:
        if not math.isfinite(value):
            return self._x_hat
        if not self._initialized:
            self._initialized = True
            self._x_hat = value
            self._dx_hat = 0.0
            return value
        safe_dt = _clamp(dt_sec if math.isfinite(dt_sec) else (1.0 / 30.0), 1.0 / 240.0, 0.25)
        dx = (value - self._x_hat) / safe_dt
        a_d = self._alpha(self.d_cutoff, safe_dt)
        edx = self._dx_hat + a_d * (dx - self._dx_hat)
        cutoff = self.min_cutoff + self.beta * abs(edx)
        a = self._alpha(cutoff, safe_dt)
        self._x_hat = self._x_hat + a * (value - self._x_hat)
        self._dx_hat = edx
        return self._x_hat


class OneEuroFilter3D:
    """Independent 3-axis One-Euro filter."""

    def __init__(
        self,
        min_cutoff: float = 1.8,
        beta: float = 0.05,
        d_cutoff: float = 1.0,
    ) -> None:
        self._fx = OneEuroFilter(min_cutoff, beta, d_cutoff)
        self._fy = OneEuroFilter(min_cutoff, beta, d_cutoff)
        self._fz = OneEuroFilter(min_cutoff, beta, d_cutoff)

    def reset(self) -> None:
        self._fx.reset()
        self._fy.reset()
        self._fz.reset()

    def filter(
        self,
        vec: tuple[float, float, float],
        dt_sec: float,
    ) -> tuple[float, float, float]:
        return (
            self._fx.filter(vec[0], dt_sec),
            self._fy.filter(vec[1], dt_sec),
            self._fz.filter(vec[2], dt_sec),
        )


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
    """Per-hand temporal smoother and pose hysteresis state."""

    palm_filter: OneEuroFilter3D = field(default_factory=OneEuroFilter3D)
    scale_filter: OneEuroFilter = field(default_factory=OneEuroFilter)
    pose: HandPose = "OPEN"
    fist_pending_since_ms: float | None = None
    last_seen_ms: float | None = None
    last_anchor_xy: tuple[float, float] | None = None

    def reset(self) -> None:
        self.palm_filter.reset()
        self.scale_filter.reset()
        self.pose = "OPEN"
        self.fist_pending_since_ms = None
        self.last_seen_ms = None
        self.last_anchor_xy = None

    def update(
        self,
        landmarks: Sequence[Landmark3D],
        hand_id: HandId,
        conf: float,
        now_ms: float,
        mirror_x: bool = False,
    ) -> dict[str, Any]:
        if self.last_seen_ms is None:
            dt_sec = 1.0 / 30.0
        else:
            raw_dt = (now_ms - self.last_seen_ms) / 1000.0
            dt_sec = _clamp(raw_dt, 1.0 / 240.0, 0.25)

        anchor_x, anchor_y = compute_rigid_palm_anchor(landmarks, mirror_x=mirror_x)
        raw_scale = compute_palm_scale(landmarks)
        raw_palm = to_rh_norm_yup(anchor_x, anchor_y, raw_scale)

        palm = self.palm_filter.filter(raw_palm, dt_sec)
        scale = self.scale_filter.filter(raw_scale, dt_sec)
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
    """Tracks up to 2 deduplicated L/R hand slots with temporal smoothing and hysteresis."""

    def __init__(self, max_hands: int = 2) -> None:
        self.max_hands: int = 1 if max_hands == 1 else 2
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

    def process_frame(
        self,
        landmarks_list: Sequence[Sequence[Any]],
        handedness_list: Sequence[tuple[str, float] | None] | None,
        now_ms: float,
        mirror_x: bool = False,
    ) -> list[dict[str, Any]]:
        candidates: list[_Candidate] = []
        for idx, raw_lm in enumerate(landmarks_list):
            lm = _normalize_landmark_list(raw_lm)
            if lm is None:
                continue
            palm_scale = compute_palm_scale(lm)
            if not (MIN_PALM_SCALE <= palm_scale <= MAX_PALM_SCALE):
                continue
            anchor_x, anchor_y = compute_rigid_palm_anchor(lm, mirror_x=mirror_x)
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
                    palm_scale=palm_scale,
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

        # Update active slots and expire absent slots after SLOT_RESET_ABSENCE_MS.
        output: list[dict[str, Any]] = []
        for slot_id in ("L", "R"):
            slot = self._slots[slot_id]
            cand = assigned.get(slot_id)
            if cand is not None:
                output.append(
                    slot.update(
                        cand.landmarks,
                        hand_id=slot_id,
                        conf=cand.conf,
                        now_ms=now_ms,
                        mirror_x=mirror_x,
                    )
                )
            elif slot.last_seen_ms is not None and (now_ms - slot.last_seen_ms) >= SLOT_RESET_ABSENCE_MS:
                slot.reset()

        return output
