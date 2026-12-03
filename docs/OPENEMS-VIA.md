# Compare via models with openEMS

The TypeScript coupon renders through tscircuit core. It has a through signal via, a through ground stitch, and circular openings in the inner1 and inner4 reference planes. The model exported from the coupon includes the measured plane contours and the stackup. The similar physical dimensions make it practical to examine the contribution of the opening without changing the rest of the coupon.

The scripts run independently of the signal-integrity pipeline. Use the Python environment from the [official headless openEMS source install](https://docs.openems.de/en/latest/install/clone-build-install.html) with CSXCAD and install Shapely 2.1+ into that environment.

```bash
output=$(mktemp -d)
bun scripts/openems-via/coupon.tsx 0.3 "$output/coupon-300.json"
bun scripts/openems-via/coupon.tsx 0.6 "$output/coupon-600.json"

python scripts/openems-via/solve.py "$output/coupon-300.json" "$output/reference" \
  --make-reference-mm 0.64 --mesh-mm 0.023 --duration-ns 0.35
python scripts/openems-via/solve.py "$output/coupon-300.json" "$output/run-300" \
  --reference "$output/reference/scattering.npz" --mesh-mm 0.023 --duration-ns 0.50
python scripts/openems-via/solve.py "$output/coupon-600.json" "$output/run-600" \
  --reference "$output/reference/scattering.npz" --mesh-mm 0.023 --duration-ns 0.50
```

The reference is a straight outer-layer trace, whose length equals the total of the two launches measured from the via-pad edge. In the coupon both outer layers have the same cross-section. The reference subtraction removes the first-order series inductance and shunt capacitance of the launches and their ports. The result still includes the landing pads and the ground current path. The model uses perfect conductors, lossless laminate, a hollow plated barrel, and absorbing boundaries.

The solver excites each 50 Ω port in turn, calculates incident and reflected waves from the probe voltages and currents, then solves for the scattering matrix. It reports the samples from DC to 5 GHz. For angular frequency ω and impedance Z₀, the first-order series term uses `Z₀ Im(S₁₁ − S₂₁) / ω` and the shunt term uses `−Im(S₁₁ + S₂₁) / (ω Z₀)`. The fit uses 0.5–3 GHz and averages both directions. The same expressions apply elementwise to the reflection and through blocks of a multiport run. A negative off-diagonal shunt value denotes a positive physical capacitance between conductors.

The time-domain file is a 5 GHz band-limited view at the port reference planes. The integral of the excess reflected step is `(L / Z₀ − Z₀ C) / 2`. The integral of the transmitted step deficit is `(L / Z₀ + Z₀ C) / 2`. Both are moments of the same scattering data and the bandwidth limits spatial resolution.

Repeat the coupon and straight reference with a smaller `--mesh-mm` and compare the excess terms in `summary.json`. Use the same reference and DUT mesh settings. Changing `--duration-ns` or `--boundary-pad-mm` separately checks whether truncation or the absorbing boundary affects the fitted values.

## Coupon results

These results use a 0.023 mm via mesh, a 0.50 ns coupon capture, and a 0.35 ns straight-trace capture. The total model capacitance includes the two landing pads.

| Opening | openEMS excess L / C | Main L / C | #191 L / C |
| --- | ---: | ---: | ---: |
| 0.30 mm | 0.662 nH / 193.9 fF | 1.257 nH / 228.3 fF | 1.257 nH / 309.4 fF |
| 0.60 mm | 0.726 nH / 123.0 fF | 1.199 nH / 225.1 fF | 1.199 nH / 166.1 fF |

```text
Excess capacitance                  one block ≈ 20 fF
0.30 mm  openEMS  ██████████        193.9 fF
         main     ███████████       228.3 fF
         #191     ███████████████   309.4 fF
0.60 mm  openEMS  ██████            123.0 fF
         main     ███████████       225.1 fF
         #191     ████████          166.1 fF
```

The reflected and transmitted step integrals are 1.94 ps and 11.66 ps at 0.30 mm, and 4.38 ps and 10.54 ps at 0.60 mm. They can be regenerated with the commands above.

To reproduce shared-return coupling, export the separate synthetic pair coupon and run the four-port extraction. The pair is symmetric between its two sides, so the two independent excitations determine the remaining columns by symmetry.

```bash
bun scripts/openems-via/coupon.tsx 0.54 "$output/pair.json" pair
python scripts/openems-via/solve.py "$output/pair.json" "$output/run-pair" \
  --mesh-mm 0.023 --duration-ns 0.36
```

## Pipeline calibration

The fine mesh used for the calibration was 0.016 mm with a 0.34 ns coupon capture and a 0.23 ns reference capture.

| Opening | Excess L at 0.016 mm | Excess C at 0.016 mm | L change vs. 0.023 mm | C change vs. 0.023 mm |
| --- | ---: | ---: | ---: | ---: |
| 0.30 mm | 0.572 nH | 188.7 fF | −13.6% | −2.7% |
| 0.60 mm | 0.640 nH | 122.1 fF | −11.8% | −0.7% |

To regenerate the checked-in series and barrel values, run each coupon with the fine settings above and pass its exported model and de-embedded summary to `python scripts/openems-via/calibration.py`.

At this resolution the capacitance is more stable than inductance. The L change sets the uncertainty of this correction and supports keeping the geometry gate narrow. The coupon reflected and transmitted step integrals at 0.016 mm are 1.12 ps and 10.58 ps for the smaller aperture, and 3.50 ps and 9.61 ps for the larger aperture.

For the validated through-via geometry, the pipeline interpolates the two coupon excess values by aperture. It uses the field result for series L, with a logarithmic return-distance adjustment around the coupon's 0.65 mm stitch. For C it subtracts the coupon's calculated pad capacitance and adds the routed via's own pad term. This keeps the result consistent with the existing end pads in the SPICE model. Cases outside the calibration range use the analytic model.

Two supported vias 0.7–0.9 mm apart can share a return stitch. The synthetic pair measured 0.269 nH and 2.76 fF of mutual coupling with the 0.023 mm mesh, and 0.270 nH and 2.79 fF at 0.016 mm. This includes the parallel launches. The series coupling remains after subtracting their contribution. The pipeline stamps one mutual-inductance element when each via has one eligible neighbor, using 70% of the smaller signal-referred return term. That coefficient matches the two tested shared-return geometries to within about 12%. The capacitive term is small compared with the inductive coupling over the measured band. The openEMS runner is an offline tool.
