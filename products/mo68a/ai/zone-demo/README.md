# Zone occupancy demo

Turns a pre-compiled Mo 68A detector into a small business application: it
detects the COCO `person` class over an offline clip, tests each detection
against a configured image zone, and writes debounced occupancy events with
evidence frames.

Nothing here downloads, compiles or rewrites a model. The detector is
`/opt/model_zoo/ONR-OD-8220-yolox-s-lite-mmdet-coco-640x640`, which ships with
the firmware, so its TIDL artifacts already match the device's runtime. Pass
`--model` to use another `/opt/model_zoo` bundle.

## Run

```bash
sudo python3 run_video.py --video inputs/evaluation.mp4 --output results
python3 -m json.tool results/summary.json
```

`sudo` is required: the TIDL runtime maps the SoC global timer through
`/dev/mem` and opens the DMA heap and remoteproc character devices, which are
root-only. Without it the session fails with
`Create state function failed. Return value:-1`, the same message a mismatched
TIDL release produces.

The image already provides ONNX Runtime, OpenCV and NumPy. Use a new `--output`
directory for every run; the program refuses to overwrite one.

## Files

| File | Role |
|---|---|
| `run_video.py` | The application: decode, detect, apply the zone rules, write evidence |
| `model.py` | Bundle contract: preprocessing, output parsing, session setup, provenance |
| `logic.py` | Point-in-polygon test and the occupied/cleared debounce |
| `zone.json` | The zone and the thresholds |
| `test_logic.py` | Unit tests for the zone rules; needs no board and no model |
| `inputs/evaluation.mp4` | The licensed input clip; see `SOURCE.txt` |

## Outputs

`events.jsonl` and `events.csv` hold the occupied/cleared transitions,
`frames.jsonl` every processed frame, `summary.json` the run record including
model provenance and timings, `annotated.avi` the annotated video, and
`event-NNNN.jpg` the frame each event was emitted on.

In `summary.json`, `inference_ms` times the synchronous `session.run` call
alone, while `elapsed_seconds` and `processed_fps` cover the whole loop
including decode, preprocessing, the zone rules, drawing and file output. Do not
convert one into the other.

## Limits

An illustrative stock clip with an illustrative zone: not a safety system, not
a live camera measurement, and no person identification or tracking. There is no
labelled accuracy evaluation here; `occupancy_duration_s` is the last confirmed
occupancy interval before the clear debounce, not a person's real dwell time.
End of file is not a zone-clear event. Keep the burned-in attribution with any
redistributed output.
