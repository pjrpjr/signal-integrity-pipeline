"""Extract a low-frequency pi model from local via coupons with openEMS."""

import argparse
import json
import os
from pathlib import Path

import numpy as np
import shapely
from CSXCAD import ContinuousStructure
from openEMS import openEMS
from shapely.geometry import Polygon, box

PORT_OHMS = 50
FREQUENCIES = np.linspace(0.0, 5e9, 101)
FIT_BAND = (0.5e9, 3e9)


def add_polygon(metal, polygon, z0, z1, priority=10):
    """Extrude one copper section with any voids left in the laminate."""
    if polygon.is_empty:
        return
    if polygon.geom_type in ("MultiPolygon", "GeometryCollection"):
        for part in polygon.geoms:
            add_polygon(metal, part, z0, z1, priority)
        return
    if polygon.geom_type != "Polygon":
        return
    if polygon.interiors:
        for triangle in shapely.constrained_delaunay_triangles(polygon).geoms:
            add_polygon(metal, triangle, z0, z1, priority)
        return
    xy = np.asarray(polygon.exterior.coords[:-1]).T
    metal.AddLinPoly(xy, 2, z0, z1 - z0, priority=priority)


def setup(model, step_mm, excited, boundary_pad_mm, duration_ns=0.7):
    """Build a local planar crop with explicit barrels, ports and return stitches."""
    csx = ContinuousStructure()
    fdtd = openEMS(EndCriteria=1e-7)
    fdtd.SetCSX(csx)
    fdtd.SetGaussExcite(0, 20e9)
    fdtd.SetMaxTime(duration_ns * 1e-9)
    fdtd.SetBoundaryCond(["PML_8"] * 6)
    grid = csx.GetGrid()
    grid.SetDeltaUnit(1e-3)

    stackup = model["stackup"]
    copper = {}
    dielectrics = []
    height = 0
    for layer in stackup["layers"]:
        lower, height = height, round(height + layer["thickness"], 8)
        if layer["layer_type"] == "copper":
            copper[layer["layer"]] = (lower, height)
        else:
            dielectrics.append((lower, height, layer["relative_permittivity"]))
    mid = {layer: (lo + hi) / 2 for layer, (lo, hi) in copper.items()}
    dielectric_heights = [0] + list(mid.values())[1:-1] + [height]
    bounds = np.asarray(model["bounds"])
    lower = bounds[:2] - boundary_pad_mm
    upper = bounds[2:] + boundary_pad_mm
    crop = box(*lower, *upper)
    grid.AddLine("z", [-0.7, *[z for lim in copper.values() for z in lim], height + 0.7])

    for i, (_, _, epsilon) in enumerate(dielectrics):
        mat = csx.AddMaterial(f"laminate_{i}", epsilon=epsilon)
        lo, hi = dielectric_heights[i : i + 2]
        mat.AddBox([*lower, lo], [*upper, hi])

    metal = csx.AddMetal("copper")
    for piece in model["copper"]:
        outer, *holes = piece["polygon"]
        polygon = shapely.make_valid(Polygon(outer, holes)).intersection(crop)
        lo, hi = copper[piece["layer"]]
        add_polygon(metal, polygon, lo, hi)

    by_axis = [[], []]
    fixed = [[lower[0], upper[0]], [lower[1], upper[1]]]
    drill = csx.AddMaterial("drill_air", epsilon=1)
    plating = stackup["plated_hole_copper_thickness"]
    for via in model["vias"]:
        x, y = via["xy"]
        z0 = copper[via["layers"][0]][0]
        z1 = copper[via["layers"][-1]][1]
        radius = via["drill_mm"] / 2
        barrel_radius = radius + plating
        metal.AddCylinder([x, y, z0], [x, y, z1], barrel_radius, priority=10)
        for layer in via["pads"]:
            a, b = copper[layer]
            metal.AddCylinder([x, y, a], [x, y, b], via["pad_mm"] / 2, priority=10)
        drill.AddCylinder([x, y, z0], [x, y, z1], radius, priority=11)
        for axis, value in enumerate((x, y)):
            # Shift the grid relative to cylindrical metal edges to avoid sampling only one side.
            by_axis[axis].extend(value + np.arange(-10, 11) * step_mm)

    ports = []
    for i, port in enumerate(model["ports"]):
        x, y = port["xy"]
        for axis, value in enumerate((x, y)):
            fixed[axis].append(value)
            if "landing_xy" in port:
                landing = port["landing_xy"][axis]
                lo, hi = sorted((value, landing))
                by_axis[axis].extend(np.arange(lo - 2*step_mm, hi + 2.1*step_mm, step_mm))
        # Put the voltage/current probe at the ends of the adjacent copper surfaces.
        signal, reference = port["signal"], port["reference"]
        if mid[signal] > mid[reference]:
            signal_z, reference_z = copper[signal][0], copper[reference][1]
        else:
            signal_z, reference_z = copper[signal][1], copper[reference][0]
        ports.append(
            fdtd.AddLumpedPort(
                i + 1, PORT_OHMS, [x, y, reference_z], [x, y, signal_z], "z",
                excite=(i == excited), priority=5,
            )
        )

    for axis, lines, pinned in zip("xy", by_axis, fixed, strict=True):
        # Keep close via/port anchors from imposing tiny cells on the whole model.
        anchors = list(set(pinned))
        for value in sorted(set(np.round(lines, 7))):
            if min(abs(value - other) for other in anchors) >= 0.7 * step_mm:
                anchors.append(value)
        grid.AddLine(axis, anchors)
        grid.SmoothMeshLines(axis, 0.12, ratio=1.3)
    grid.SmoothMeshLines("z", 0.07, ratio=1.3)
    return fdtd, csx, ports


def run(model, step_mm, workdir, threads, boundary_pad_mm, duration_ns, reuse_first):
    """Excite every port and reconstruct the scattering matrix at 50 ohms."""
    count = len(model["ports"])
    incident = np.empty((len(FREQUENCIES), count, count), dtype=complex)
    reflected = np.empty_like(incident)
    original_dir = Path.cwd()
    measured = count // 2 if model.get("mirror_ends") else count
    for excited in range(measured):
        fdtd, csx, ports = setup(model, step_mm, excited, boundary_pad_mm, duration_ns)
        path = workdir / f"port-{excited + 1}"
        path.mkdir(parents=True, exist_ok=True)
        if not (reuse_first and excited == 0):
            csx.Write2XML(str(path / "geometry.xml"))
            try:
                status = fdtd.Run(str(path), cleanup=True, numThreads=threads, verbose=1)
            finally:
                os.chdir(original_dir)
            if status:
                raise RuntimeError(f"openEMS setup failed with status {status}")
        for i, port in enumerate(ports):
            # CalcPort doubles positive-frequency Fourier amplitudes and rejects
            # zero in some releases. That scaling cancels in the S matrix.
            port.CalcPort(str(path), FREQUENCIES, ref_impedance=PORT_OHMS)
            incident[:, i, excited] = port.uf_inc
            reflected[:, i, excited] = port.uf_ref
    if measured < count:
        # Reflection through the board center and across the coupon's y axis
        # swaps the port blocks without changing this synthetic geometry.
        incident[:, :, measured:] = np.roll(incident[:, :, :measured], measured, axis=1)
        reflected[:, :, measured:] = np.roll(reflected[:, :, :measured], measured, axis=1)
    return np.swapaxes(
        np.linalg.solve(np.swapaxes(incident, 1, 2), np.swapaxes(reflected, 1, 2)),
        1, 2,
    )


def extract(scattering):
    """Use the first-order series/shunt terms of a matched multiconductor pi network."""
    n = scattering.shape[1] // 2
    reflection = (scattering[:, :n, :n] + scattering[:, n:, n:]) / 2
    transmission = (scattering[:, n:, :n] + scattering[:, :n, n:]) / 2
    fit = (FREQUENCIES >= FIT_BAND[0]) & (FREQUENCIES <= FIT_BAND[1])
    omega = 2 * np.pi * FREQUENCIES[fit]
    difference = (reflection - transmission).imag[fit]
    total = -(reflection + transmission).imag[fit]
    series_h = PORT_OHMS * np.einsum("f,fij->ij", omega, difference) / (omega @ omega)
    shunt_f = np.einsum("f,fij->ij", omega, total) / (PORT_OHMS * (omega @ omega))
    reciprocity_error = np.abs(scattering - np.swapaxes(scattering, 1, 2)).max()
    return {
        "series_nh": (series_h * 1e9).tolist(),
        "shunt_ff": (shunt_f * 1e15).tolist(),
        "reciprocity_error": float(reciprocity_error),
        "dc_scattering": scattering[0].real.tolist(),
    }


def reference_model(model, lead_length_mm):
    """Build equal-length parallel launches over the outer-layer reference plane."""
    plane = [[-9, -9], [9, -9], [9, 9], [-9, 9]]
    half_width = model.get("trace_width_mm", 0.1) / 2
    half_length = lead_length_mm / 2
    count = len(model["ports"]) // 2
    positions = [port["xy"][0] for port in model["ports"][:count]]
    if count == 1:
        positions = [0]
    copper = [{"layer": "inner1", "polygon": [plane]}]
    for x in positions:
        left, right = x - half_width, x + half_width
        lo, hi = -half_length - half_width, half_length + half_width
        trace = [[left, lo], [right, lo], [right, hi], [left, hi]]
        copper.append({"layer": "top", "polygon": [trace]})
    ports = [
        {"xy": [x, y], "landing_xy": [x, 0], "signal": "top", "reference": "inner1"}
        for y in [-half_length, half_length]
        for x in positions
    ]
    return {
        **model,
        "copper": copper,
        "vias": [],
        "ports": ports,
        "mirror_ends": True,
    }


def step_response(scattering, reference):
    """Band-limit the excess reflected step and the transmitted step deficit."""
    omega = 2 * np.pi * FREQUENCIES
    count = scattering.shape[1] // 2
    delta = scattering - reference
    reflected = np.zeros(len(omega), dtype=complex)
    deficit = np.zeros_like(reflected)
    reflected[1:] = delta[1:, 0, 0] / (1j * omega[1:])
    deficit[1:] = -delta[1:, count, 0] / (1j * omega[1:])
    band = (FREQUENCIES >= FIT_BAND[0]) & (FREQUENCIES <= FIT_BAND[1])
    for response in (reflected, deficit):
        response[0] = np.mean(response[band].real)
    taper = 0.5 * (1 + np.cos(np.pi * FREQUENCIES / FREQUENCIES[-1]))
    length = 16 * (len(omega) - 1)
    dt = 1 / (length * (FREQUENCIES[1] - FREQUENCIES[0]))
    return {
        "time_s": (np.arange(length) - length // 2) * dt,
        "reflected": np.fft.fftshift(np.fft.irfft(taper * reflected, n=length)) / dt,
        "transmitted_deficit": np.fft.fftshift(np.fft.irfft(taper * deficit, n=length)) / dt,
        "area_ps": [float(reflected[0].real * 1e12), float(deficit[0].real * 1e12)],
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("model", type=Path)
    parser.add_argument("workdir", type=Path)
    parser.add_argument("--mesh-mm", type=float, default=0.02)
    parser.add_argument("--boundary-pad-mm", type=float, default=0.9)
    parser.add_argument("--threads", type=int, default=4)
    parser.add_argument("--duration-ns", type=float, default=0.7)
    parser.add_argument("--reuse-first", action="store_true", help="read an existing first excitation with the same geometry and mesh")
    reference_group = parser.add_mutually_exclusive_group()
    reference_group.add_argument("--make-reference-mm", type=float)
    reference_group.add_argument("--reference", type=Path, help="straight-trace scattering.npz")
    parser.add_argument("--read", action="store_true", help="analyze scattering.npz already in workdir")
    args = parser.parse_args()
    model = json.loads(args.model.read_text())
    workdir = args.workdir.resolve()
    workdir.mkdir(parents=True, exist_ok=True)
    if args.make_reference_mm is not None:
        model = reference_model(model, args.make_reference_mm)
    if args.read:
        with np.load(workdir / "scattering.npz") as data:
            np.testing.assert_array_equal(data["frequency_hz"], FREQUENCIES)
            scattering = data["scattering"]
    else:
        scattering = run(model, args.mesh_mm, workdir, args.threads, args.boundary_pad_mm, args.duration_ns, args.reuse_first)
        np.savez(workdir / "scattering.npz", frequency_hz=FREQUENCIES, scattering=scattering)
    summary = {**extract(scattering), "mesh_mm": args.mesh_mm, "duration_ns": args.duration_ns}
    if args.reference:
        with np.load(args.reference) as trace:
            np.testing.assert_array_equal(trace["frequency_hz"], FREQUENCIES)
            baseline = trace["scattering"]
        np.testing.assert_equal(baseline.shape, scattering.shape)
        summary["excess"] = extract(scattering - baseline)
        tdr = step_response(scattering, baseline)
        summary["tdr_area_ps"] = tdr.pop("area_ps")
        np.savez(workdir / "tdr.npz", **tdr)
    (workdir / "summary.json").write_text(json.dumps(summary, indent=2) + "\n")
    print(json.dumps(summary))


if __name__ == "__main__":
    main()
