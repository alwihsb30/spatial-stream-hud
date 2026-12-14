"""Unit tests for unsmoothed RH Y-up extraction, anatomical rejection, 3-frame entry, dedup, and hysteresis."""

from __future__ import annotations

import math

from aegis_hand_daemon.spatial_math import (
    ENTRY_CONFIRM_FRAMES,
    Landmark3D,
    SLOT_RESET_ABSENCE_MS,
    SpatialHandProcessor,
    compute_palm_quaternion,
    compute_palm_scale,
    compute_rigid_palm_anchor,
    to_rh_norm_yup,
    validate_hand_anatomy,
)


def _make_open_hand(
    cx: float = 0.5,
    cy: float = 0.5,
    scale: float = 0.2,
    hand_id: str = "R",
) -> list[Landmark3D]:
    """Synthetic 21-point upright palm facing camera (palm_scale ~= scale)."""
    side = 1.0 if hand_id == "R" else -1.0
    lm = [Landmark3D(cx, cy, 0.0) for _ in range(21)]

    # Wrist & thumb
    lm[0] = Landmark3D(cx, cy + 0.55 * scale, 0.0)
    lm[1] = Landmark3D(cx - 0.28 * side * scale, cy + 0.40 * scale, 0.0)
    lm[2] = Landmark3D(cx - 0.46 * side * scale, cy + 0.18 * scale, 0.0)
    lm[3] = Landmark3D(cx - 0.64 * side * scale, cy - 0.02 * scale, 0.0)
    lm[4] = Landmark3D(cx - 0.80 * side * scale, cy - 0.22 * scale, 0.0)

    # Index (#5-#8)
    lm[5] = Landmark3D(cx - 0.30 * side * scale, cy - 0.40 * scale, 0.0)
    lm[6] = Landmark3D(cx - 0.31 * side * scale, cy - 0.78 * scale, 0.0)
    lm[7] = Landmark3D(cx - 0.32 * side * scale, cy - 1.06 * scale, 0.0)
    lm[8] = Landmark3D(cx - 0.32 * side * scale, cy - 1.32 * scale, 0.0)

    # Middle (#9-#12)
    lm[9] = Landmark3D(cx, cy - 0.45 * scale, 0.0)
    lm[10] = Landmark3D(cx, cy - 0.88 * scale, 0.0)
    lm[11] = Landmark3D(cx, cy - 1.20 * scale, 0.0)
    lm[12] = Landmark3D(cx, cy - 1.50 * scale, 0.0)

    # Ring (#13-#16)
    lm[13] = Landmark3D(cx + 0.26 * side * scale, cy - 0.42 * scale, 0.0)
    lm[14] = Landmark3D(cx + 0.28 * side * scale, cy - 0.80 * scale, 0.0)
    lm[15] = Landmark3D(cx + 0.29 * side * scale, cy - 1.08 * scale, 0.0)
    lm[16] = Landmark3D(cx + 0.30 * side * scale, cy - 1.34 * scale, 0.0)

    # Pinky (#17-#20)
    lm[17] = Landmark3D(cx + 0.46 * side * scale, cy - 0.40 * scale, 0.0)
    lm[18] = Landmark3D(cx + 0.49 * side * scale, cy - 0.70 * scale, 0.0)
    lm[19] = Landmark3D(cx + 0.51 * side * scale, cy - 0.94 * scale, 0.0)
    lm[20] = Landmark3D(cx + 0.52 * side * scale, cy - 1.15 * scale, 0.0)
    return lm


def _make_world_landmarks(palm_width_m: float = 0.085) -> list[Landmark3D]:
    lm = [Landmark3D(0.0, 0.0, 0.0) for _ in range(21)]
    lm[0] = Landmark3D(0.0, 0.09, 0.0)
    lm[5] = Landmark3D(-0.5 * palm_width_m, 0.0, 0.0)
    lm[9] = Landmark3D(0.0, -0.01, 0.0)
    lm[17] = Landmark3D(0.5 * palm_width_m, 0.0, 0.0)
    return lm


def _curl_non_index_fingers(
    lm: list[Landmark3D],
    cx: float,
    cy: float,
    scale: float,
    hand_id: str = "R",
) -> None:
    side = 1.0 if hand_id == "R" else -1.0
    lm[10] = Landmark3D(cx, cy - 0.28 * scale, 0.0)
    lm[11] = Landmark3D(cx, cy - 0.05 * scale, 0.0)
    lm[12] = Landmark3D(cx, cy + 0.14 * scale, 0.0)
    lm[14] = Landmark3D(cx + 0.24 * side * scale, cy - 0.24 * scale, 0.0)
    lm[15] = Landmark3D(cx + 0.22 * side * scale, cy - 0.02 * scale, 0.0)
    lm[16] = Landmark3D(cx + 0.20 * side * scale, cy + 0.16 * scale, 0.0)
    lm[18] = Landmark3D(cx + 0.42 * side * scale, cy - 0.20 * scale, 0.0)
    lm[19] = Landmark3D(cx + 0.38 * side * scale, cy + 0.00 * scale, 0.0)
    lm[20] = Landmark3D(cx + 0.34 * side * scale, cy + 0.18 * scale, 0.0)


def _set_pinch_gap(
    lm: list[Landmark3D],
    pinch_ratio: float,
    cx: float,
    cy: float,
    scale: float,
    hand_id: str = "R",
) -> None:
    side = 1.0 if hand_id == "R" else -1.0
    palm_scale = compute_palm_scale(lm)
    half_gap = 0.5 * pinch_ratio * palm_scale
    meet_x = cx - 0.34 * side * scale
    meet_y = cy - 0.58 * scale
    lm[4] = Landmark3D(meet_x - half_gap * side, meet_y, 0.0)
    lm[8] = Landmark3D(meet_x + half_gap * side, meet_y, 0.0)
    lm[6] = Landmark3D(cx - 0.32 * side * scale, cy - 0.72 * scale, 0.0)
    lm[7] = Landmark3D(cx - 0.30 * side * scale, cy - 0.66 * scale, 0.0)


def _make_tight_fist(
    cx: float = 0.5,
    cy: float = 0.5,
    scale: float = 0.2,
    hand_id: str = "R",
) -> list[Landmark3D]:
    side = 1.0 if hand_id == "R" else -1.0
    lm = _make_open_hand(cx, cy, scale, hand_id=hand_id)
    _curl_non_index_fingers(lm, cx, cy, scale, hand_id=hand_id)
    lm[6] = Landmark3D(cx - 0.26 * side * scale, cy - 0.32 * scale, 0.0)
    lm[7] = Landmark3D(cx - 0.22 * side * scale, cy - 0.04 * scale, 0.0)
    lm[8] = Landmark3D(cx - 0.18 * side * scale, cy + 0.18 * scale, 0.0)
    lm[4] = Landmark3D(cx - 0.10 * side * scale, cy - 0.05 * scale, 0.0)
    return lm


def _make_point_hand(
    cx: float = 0.5,
    cy: float = 0.5,
    scale: float = 0.2,
    hand_id: str = "R",
) -> list[Landmark3D]:
    lm = _make_open_hand(cx, cy, scale, hand_id=hand_id)
    _curl_non_index_fingers(lm, cx, cy, scale, hand_id=hand_id)
    return lm


def _rotate_hand_xy(
    lm: list[Landmark3D],
    angle_rad: float,
    pivot_x: float = 0.5,
    pivot_y: float = 0.5,
) -> list[Landmark3D]:
    c = math.cos(angle_rad)
    s = math.sin(angle_rad)
    out: list[Landmark3D] = []
    for p in lm:
        dx = p.x - pivot_x
        dy = -(p.y - pivot_y)
        rx = dx * c - dy * s
        ry = dx * s + dy * c
        out.append(Landmark3D(pivot_x + rx, pivot_y - ry, p.z))
    return out


def _confirm_hand(
    proc: SpatialHandProcessor,
    landmarks_list: list[list[Landmark3D]],
    handedness_list: list[tuple[str, float] | None] | None,
    start_ms: float = 0.0,
    step_ms: float = 33.0,
    mirror_x: bool = False,
    world_landmarks_list: list[list[Landmark3D] | None] | None = None,
    frames: int = ENTRY_CONFIRM_FRAMES,
) -> list[dict[str, object]]:
    result: list[dict[str, object]] = []
    for i in range(frames):
        result = proc.process_frame(
            landmarks_list,
            handedness_list,
            now_ms=start_ms + i * step_ms,
            mirror_x=mirror_x,
            world_landmarks_list=world_landmarks_list,
        )
    return result


def test_rh_yup_rigid_palm_anchor_and_mirror() -> None:
    center = _make_open_hand(0.5, 0.5, 0.2)
    ax, ay = compute_rigid_palm_anchor(center, mirror_x=False)
    px, py, pz = to_rh_norm_yup(ax, ay, 0.20)
    assert abs(px) < 0.05
    assert abs(py) < 0.25
    assert abs(pz) < 1e-6

    left_hand = _make_open_hand(0.2, 0.25, 0.2)
    lx, ly = compute_rigid_palm_anchor(left_hand, mirror_x=False)
    lpx, lpy, _ = to_rh_norm_yup(lx, ly, 0.20)
    assert lpx < -0.5
    assert lpy > 0.3

    mx, my = compute_rigid_palm_anchor(left_hand, mirror_x=True)
    assert math.isclose(mx, 1.0 - lx, abs_tol=1e-6)
    assert math.isclose(my, ly, abs_tol=1e-6)

    # Mirror X also swaps handedness label L <-> R.
    proc = SpatialHandProcessor()
    hands = _confirm_hand(proc, [left_hand], [("Left", 0.95)], start_ms=100.0, mirror_x=True)
    assert len(hands) == 1
    assert hands[0]["id"] == "R"


def test_depth_proxy_pz_is_strictly_monotonic() -> None:
    _, _, pz_far = to_rh_norm_yup(0.5, 0.5, 0.08)
    _, _, pz_ref = to_rh_norm_yup(0.5, 0.5, 0.20)
    _, _, pz_near = to_rh_norm_yup(0.5, 0.5, 0.50)
    assert -1.0 <= pz_far < pz_ref < pz_near <= 1.0
    assert math.isclose(pz_far, -1.0, abs_tol=1e-3)
    assert math.isclose(pz_ref, 0.0, abs_tol=1e-6)
    assert math.isclose(pz_near, 1.0, abs_tol=1e-3)


def test_palm_quaternion_invariants_and_z_roll() -> None:
    upright_r = _make_open_hand(0.5, 0.5, 0.2, hand_id="R")
    qr = compute_palm_quaternion(upright_r, hand_id="R")
    assert qr[3] >= 0.0
    assert math.isclose(math.sqrt(sum(c * c for c in qr)), 1.0, abs_tol=1e-6)
    assert qr[3] > 0.99
    assert abs(qr[2]) < 0.05

    for angle_deg in (45.0, 90.0):
        ang = math.radians(angle_deg)
        rotated = _rotate_hand_xy(upright_r, ang)
        q_rot = compute_palm_quaternion(rotated, hand_id="R")
        assert q_rot[3] >= 0.0
        assert math.isclose(math.sqrt(sum(c * c for c in q_rot)), 1.0, abs_tol=1e-6)
        assert math.isclose(q_rot[2], math.sin(ang * 0.5), abs_tol=0.04)
        assert math.isclose(q_rot[3], math.cos(ang * 0.5), abs_tol=0.04)

    degen = [Landmark3D(0.5, 0.5, 0.0) for _ in range(21)]
    qd = compute_palm_quaternion(degen, hand_id="R")
    assert qd == (0.0, 0.0, 0.0, 1.0)


def test_relaxed_pinch_never_misclassified_as_fist() -> None:
    proc = SpatialHandProcessor()
    relaxed = _make_open_hand(0.5, 0.5, 0.2, hand_id="R")
    _curl_non_index_fingers(relaxed, 0.5, 0.5, 0.2, hand_id="R")
    _set_pinch_gap(relaxed, 0.20, 0.5, 0.5, 0.2, hand_id="R")

    initial = _confirm_hand(proc, [relaxed], [("Right", 0.96)], start_ms=0.0, step_ms=33.0)
    assert len(initial) == 1
    assert initial[0]["pose"] == "PINCH"
    assert initial[0]["pinch"] > 0.85

    for ts in (100.0, 200.0, 500.0):
        hands = proc.process_frame([relaxed], [("Right", 0.96)], now_ms=ts)
        assert len(hands) == 1
        assert hands[0]["pose"] == "PINCH", f"misclassified at {ts}ms: {hands[0]}"
        assert hands[0]["pinch"] > 0.85


def test_ok_pinch_tight_fist_point_open_and_hysteresis() -> None:
    proc = SpatialHandProcessor()

    open_h = _make_open_hand(0.5, 0.5, 0.2, hand_id="R")
    res = _confirm_hand(proc, [open_h], [("Right", 0.95)], start_ms=0.0, step_ms=33.0)
    assert res[0]["pose"] == "OPEN"

    ok_pinch = _make_open_hand(0.5, 0.5, 0.2, hand_id="R")
    _set_pinch_gap(ok_pinch, 0.24, 0.5, 0.5, 0.2, hand_id="R")
    res = proc.process_frame([ok_pinch], [("Right", 0.95)], now_ms=99.0)
    assert res[0]["pose"] == "PINCH"

    # Pinch hysteresis holds at 0.48 and releases at 0.56
    hold_pinch = _make_open_hand(0.5, 0.5, 0.2, hand_id="R")
    _set_pinch_gap(hold_pinch, 0.48, 0.5, 0.5, 0.2, hand_id="R")
    res = proc.process_frame([hold_pinch], [("Right", 0.95)], now_ms=132.0)
    assert res[0]["pose"] == "PINCH"

    release_pinch = _make_open_hand(0.5, 0.5, 0.2, hand_id="R")
    _set_pinch_gap(release_pinch, 0.56, 0.5, 0.5, 0.2, hand_id="R")
    res = proc.process_frame([release_pinch], [("Right", 0.95)], now_ms=165.0)
    assert res[0]["pose"] == "OPEN"

    point_h = _make_point_hand(0.5, 0.5, 0.2, hand_id="R")
    res = proc.process_frame([point_h], [("Right", 0.95)], now_ms=198.0)
    assert res[0]["pose"] == "POINT"

    # Tight fist requires >= 45ms debounce
    fist_h = _make_tight_fist(0.5, 0.5, 0.2, hand_id="R")
    res_first = proc.process_frame([fist_h], [("Right", 0.95)], now_ms=240.0)
    assert res_first[0]["pose"] != "FIST"
    res_debounced = proc.process_frame([fist_h], [("Right", 0.95)], now_ms=290.0)
    assert res_debounced[0]["pose"] == "FIST"
    assert res_debounced[0]["pinch"] == 0.0


def test_daemon_emits_unsmoothed_coordinates_with_zero_lag() -> None:
    proc = SpatialHandProcessor()
    start_hand = _make_open_hand(0.28, 0.48, 0.20, hand_id="R")
    confirmed = _confirm_hand(proc, [start_hand], [("Right", 0.97)], start_ms=0.0, step_ms=33.0)
    assert len(confirmed) == 1

    # Jump to a far coordinate: without 30 Hz daemon One-Euro, output matches exact RH norm on the very next frame.
    jumped_hand = _make_open_hand(0.76, 0.30, 0.26, hand_id="R")
    ax, ay = compute_rigid_palm_anchor(jumped_hand, mirror_x=False)
    scale = compute_palm_scale(jumped_hand)
    expected = to_rh_norm_yup(ax, ay, scale)

    emitted = proc.process_frame([jumped_hand], [("Right", 0.97)], now_ms=99.0)
    assert len(emitted) == 1
    assert math.isclose(emitted[0]["palm"][0], expected[0], abs_tol=1e-4)
    assert math.isclose(emitted[0]["palm"][1], expected[1], abs_tol=1e-4)
    assert math.isclose(emitted[0]["palm"][2], expected[2], abs_tol=1e-4)
    assert math.isclose(emitted[0]["scale"], scale, abs_tol=1e-4)


def test_anatomical_rejection_palm_triangle_and_world_width() -> None:
    # Degenerate collinear sliver triangle (0, 5, 17)
    sliver = _make_open_hand(0.5, 0.5, 0.2, hand_id="R")
    sliver[5] = Landmark3D(0.502, 0.42, 0.0)
    sliver[17] = Landmark3D(0.506, 0.42, 0.0)
    res_sliver = validate_hand_anatomy(sliver)
    assert res_sliver.valid is False
    assert res_sliver.reason == "DEGENERATE_PALM_TRIANGLE"

    # Extreme wrist leg asymmetry
    asym = _make_open_hand(0.5, 0.5, 0.2, hand_id="R")
    asym[5] = Landmark3D(0.495, 0.58, 0.0)
    asym[17] = Landmark3D(0.68, 0.34, 0.0)
    res_asym = validate_hand_anatomy(asym)
    assert res_asym.valid is False
    assert res_asym.reason == "DEGENERATE_PALM_TRIANGLE"

    # Valid 2D hand with out-of-bounds world palm width (< 0.042m and > 0.145m)
    valid_hand = _make_open_hand(0.5, 0.5, 0.2, hand_id="R")
    too_narrow = _make_world_landmarks(0.025)
    too_wide = _make_world_landmarks(0.22)
    just_right = _make_world_landmarks(0.085)

    assert validate_hand_anatomy(valid_hand, world_landmarks=too_narrow).reason == "WORLD_PALM_WIDTH_OUT_OF_BOUNDS"
    assert validate_hand_anatomy(valid_hand, world_landmarks=too_wide).reason == "WORLD_PALM_WIDTH_OUT_OF_BOUNDS"
    assert validate_hand_anatomy(valid_hand, world_landmarks=just_right).valid is True
    assert validate_hand_anatomy(valid_hand, world_landmarks=None).valid is True

    # Processor must never emit invalid candidates even across 5 consecutive frames.
    proc = SpatialHandProcessor()
    assert _confirm_hand(proc, [sliver], [("Right", 0.99)], start_ms=0.0, frames=5) == []
    assert _confirm_hand(
        proc,
        [valid_hand],
        [("Right", 0.99)],
        start_ms=200.0,
        world_landmarks_list=[too_narrow],
        frames=5,
    ) == []
    assert _confirm_hand(
        proc,
        [valid_hand],
        [("Right", 0.99)],
        start_ms=400.0,
        world_landmarks_list=[too_wide],
        frames=5,
    ) == []

    accepted = _confirm_hand(
        proc,
        [valid_hand],
        [("Right", 0.99)],
        start_ms=600.0,
        world_landmarks_list=[just_right],
        frames=3,
    )
    assert len(accepted) == 1
    assert accepted[0]["id"] == "R"


def test_three_frame_consecutive_entry_confirmation() -> None:
    proc = SpatialHandProcessor()
    hand_r = _make_open_hand(0.65, 0.5, 0.2, hand_id="R")

    # Frames 1 & 2 stay suppressed; frame 3 emits the hand.
    assert proc.process_frame([hand_r], [("Right", 0.96)], now_ms=0.0) == []
    assert proc.process_frame([hand_r], [("Right", 0.96)], now_ms=33.0) == []
    third = proc.process_frame([hand_r], [("Right", 0.96)], now_ms=66.0)
    assert len(third) == 1
    assert third[0]["id"] == "R"

    # A 1-frame or 2-frame glitch on slot L must not emit or hijack active slot R.
    glitch_l = _make_open_hand(0.22, 0.5, 0.2, hand_id="L")
    assert [h["id"] for h in proc.process_frame([hand_r, glitch_l], [("Right", 0.96), ("Left", 0.92)], now_ms=99.0)] == ["R"]
    assert [h["id"] for h in proc.process_frame([hand_r, glitch_l], [("Right", 0.96), ("Left", 0.92)], now_ms=132.0)] == ["R"]
    # Empty frame for L breaks consecutive streak back to 0.
    assert [h["id"] for h in proc.process_frame([hand_r], [("Right", 0.96)], now_ms=165.0)] == ["R"]
    assert [h["id"] for h in proc.process_frame([hand_r, glitch_l], [("Right", 0.96), ("Left", 0.92)], now_ms=198.0)] == ["R"]
    assert [h["id"] for h in proc.process_frame([hand_r, glitch_l], [("Right", 0.96), ("Left", 0.92)], now_ms=231.0)] == ["R"]
    both = proc.process_frame([hand_r, glitch_l], [("Right", 0.96), ("Left", 0.92)], now_ms=264.0)
    assert [h["id"] for h in both] == ["L", "R"]

    # Teleporting outside ENTRY_MAX_MOVE_RADIUS (0.10) resets entry streak cleanly.
    proc2 = SpatialHandProcessor()
    assert proc2.process_frame([_make_open_hand(0.20, 0.5, 0.2, hand_id="R")], [("Right", 0.95)], now_ms=0.0) == []
    assert proc2.process_frame([_make_open_hand(0.22, 0.5, 0.2, hand_id="R")], [("Right", 0.95)], now_ms=33.0) == []
    assert proc2.process_frame([_make_open_hand(0.45, 0.5, 0.2, hand_id="R")], [("Right", 0.95)], now_ms=66.0) == []
    assert proc2.process_frame([_make_open_hand(0.46, 0.5, 0.2, hand_id="R")], [("Right", 0.95)], now_ms=99.0) == []
    confirmed_tele = proc2.process_frame([_make_open_hand(0.47, 0.5, 0.2, hand_id="R")], [("Right", 0.95)], now_ms=132.0)
    assert len(confirmed_tele) == 1

    # Brief dropout (< SLOT_RESET_ABSENCE_MS) resumes immediately; longer absence requires 3 frames again.
    proc2.process_frame([], [], now_ms=165.0)
    resumed = proc2.process_frame([_make_open_hand(0.47, 0.5, 0.2, hand_id="R")], [("Right", 0.95)], now_ms=210.0)
    assert len(resumed) == 1

    proc2.process_frame([], [], now_ms=210.0 + SLOT_RESET_ABSENCE_MS + 10.0)
    assert proc2.process_frame([_make_open_hand(0.47, 0.5, 0.2, hand_id="R")], [("Right", 0.95)], now_ms=440.0) == []
    assert proc2.process_frame([_make_open_hand(0.47, 0.5, 0.2, hand_id="R")], [("Right", 0.95)], now_ms=473.0) == []
    reconfirmed = proc2.process_frame([_make_open_hand(0.47, 0.5, 0.2, hand_id="R")], [("Right", 0.95)], now_ms=506.0)
    assert len(reconfirmed) == 1


def test_two_hand_dedup_sorting_and_dropout_reset() -> None:
    proc = SpatialHandProcessor(max_hands=2)
    hand_l = _make_open_hand(0.28, 0.5, 0.2, hand_id="L")
    hand_r = _make_open_hand(0.72, 0.5, 0.2, hand_id="R")
    ghost_r = _make_open_hand(0.73, 0.51, 0.2, hand_id="R")

    # Provide R before L plus overlapping ghost R; output must dedupe ghost and sort ["L", "R"].
    hands = _confirm_hand(
        proc,
        [hand_r, ghost_r, hand_l],
        [("Right", 0.96), ("Right", 0.61), ("Left", 0.94)],
        start_ms=0.0,
        step_ms=33.0,
    )
    assert [h["id"] for h in hands] == ["L", "R"]
    assert hands[1]["conf"] == 0.96

    # Absence past SLOT_RESET_ABSENCE_MS resets pose and requires re-confirmation cleanly.
    relaxed = _make_open_hand(0.72, 0.5, 0.2, hand_id="R")
    _curl_non_index_fingers(relaxed, 0.72, 0.5, 0.2, hand_id="R")
    _set_pinch_gap(relaxed, 0.20, 0.72, 0.5, 0.2, hand_id="R")
    res_pinch = proc.process_frame([relaxed], [("Right", 0.95)], now_ms=99.0)
    assert res_pinch[0]["pose"] == "PINCH"

    proc.process_frame([], [], now_ms=99.0 + SLOT_RESET_ABSENCE_MS + 10.0)
    fresh_open = _make_open_hand(0.15, 0.2, 0.2, hand_id="R")
    res_fresh = _confirm_hand(
        proc,
        [fresh_open],
        [("Right", 0.95)],
        start_ms=99.0 + SLOT_RESET_ABSENCE_MS + 40.0,
        step_ms=33.0,
    )
    assert res_fresh[0]["pose"] == "OPEN"
    assert res_fresh[0]["palm"][0] < -0.5
