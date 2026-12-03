"""Print pipeline calibration points from the de-embedded single-via runs."""

import argparse
import json
from pathlib import Path


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("model", type=Path, help="coupon.tsx output")
    parser.add_argument("summary", type=Path, help="the de-embedded summary.json")
    args = parser.parse_args()
    model = json.loads(args.model.read_text())
    field = json.loads(args.summary.read_text())["excess"]
    pad_ff = model["pipeline"]["pad_ff"]
    print(json.dumps({
        "seriesNh": round(field["series_nh"][0][0], 3),
        "barrelFf": round(field["shunt_ff"][0][0] - pad_ff, 1),
    }))


if __name__ == "__main__":
    main()
