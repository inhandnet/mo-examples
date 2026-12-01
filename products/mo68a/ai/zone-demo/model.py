"""Contract for a pre-compiled Mo 68A model bundle under /opt/model_zoo.

The bundle ships with the firmware, so its artifacts already match the device's
TIDL release and ONNX Runtime; nothing here downloads, compiles or rewrites a
model. Bundles built by edgeai-benchmark fold the input conversion into the
graph, so the session takes uint8 pixels rather than scaled floats.
"""
import hashlib
import json
from pathlib import Path
import re

MODEL_ZOO = Path('/opt/model_zoo')
DEFAULT_MODEL = MODEL_ZOO / 'ONR-OD-8220-yolox-s-lite-mmdet-coco-640x640'
PERSON_CLASS = 0


def sha256(path):
    digest = hashlib.sha256()
    with Path(path).open('rb') as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b''):
            digest.update(block)
    return digest.hexdigest()


def write_json(path, value):
    with Path(path).open('x') as stream:
        json.dump(value, stream, indent=2, allow_nan=False)
        stream.write('\n')


def provenance(model_dir):
    """Where this bundle came from, for the run record."""
    record = {'model_dir': str(model_dir)}
    source = model_dir / 'source.json'
    if source.is_file():
        record.update(json.loads(source.read_text()))
    release = Path('/etc/inhand-release')
    if release.is_file():
        for line in release.read_text().splitlines():
            key, _, value = line.partition('=')
            if key in ('FIRMWARE_VERSION', 'TIDL_TAG'):
                record[key.lower()] = value
    return record


def display_name(source):
    """A readable architecture name for the overlay, derived from the upstream file.

    TI publishes its models as <architecture>_<width>x<height>_<date>_model.onnx, so
    the architecture is everything before the input size. Deriving it means the name
    follows --model; a name written in by hand goes stale the moment the model changes.
    """
    filename = source.get('url', '').rsplit('/', 1)[-1]
    stem = re.split(r'_\d+x\d+', filename)[0]
    if not stem or stem == filename:
        return source.get('model_id', 'unknown model')
    parts = stem.split('_')
    return '-'.join([parts[0].upper(), *parts[1:]])


def preprocess(bgr, size):
    """Letterbox into the corner on a 114 grey canvas, BGR to RGB, NCHW uint8."""
    import cv2
    import numpy as np
    if bgr is None or bgr.dtype != np.uint8 or bgr.ndim != 3 or bgr.shape[2] != 3:
        raise ValueError('Expected an 8-bit BGR image')
    height, width = bgr.shape[:2]
    ratio = min(size / width, size / height)
    resized_width, resized_height = max(1, round(width * ratio)), max(1, round(height * ratio))
    resized = cv2.resize(bgr, (resized_width, resized_height), interpolation=cv2.INTER_LINEAR)
    canvas = np.full((size, size, 3), 114, dtype=np.uint8)
    canvas[:resized_height, :resized_width] = resized
    tensor = np.ascontiguousarray(canvas[:, :, ::-1].transpose(2, 0, 1)[None])
    return tensor, (resized_width / width, resized_height / height)


def detections(outputs, frame_shape, scales, threshold):
    import numpy as np
    if len(outputs) != 2:
        raise ValueError('Expected dets and labels outputs')
    boxes, labels = outputs
    if boxes.ndim != 2 or boxes.shape[1] != 5 or labels.ndim != 1 or len(boxes) != len(labels):
        raise ValueError('Unexpected detector output shapes')
    if not all(np.isfinite(v).all() for v in outputs):
        raise ValueError('Non-finite detector output')
    height, width = frame_shape[:2]
    results = []
    for row, label in zip(boxes, labels):
        score = float(row[4])
        if score < threshold:
            continue
        if not 0 <= score <= 1.001 or not float(label).is_integer() or not 0 <= label < 80:
            raise ValueError('Invalid score/class index')
        x1, y1, x2, y2 = [float(v) for v in row[:4]]
        x1, x2 = [max(0.0, min(width - 1.0, x / scales[0])) for x in (x1, x2)]
        y1, y2 = [max(0.0, min(height - 1.0, y / scales[1])) for y in (y1, y2)]
        if x2 <= x1 or y2 <= y1:
            continue
        results.append({'label': int(label), 'score': score, 'box': [x1, y1, x2, y2]})
    return results


def session(model_dir, backend):
    """Open the shipped bundle. Returns the session and its square input size."""
    import onnxruntime as ort
    graphs = sorted((model_dir / 'model').glob('*.onnx'))
    if len(graphs) != 1:
        raise ValueError(f'Expected exactly one ONNX graph in {model_dir / "model"}')
    provider = 'TIDLExecutionProvider' if backend == 'tidl' else 'CPUExecutionProvider'
    if provider not in ort.get_available_providers():
        raise RuntimeError('Missing provider: ' + provider)
    settings = ort.SessionOptions()
    settings.intra_op_num_threads = 1 if backend == 'tidl' else 2
    # The bundles are compiled with ORT optimisation disabled; inference must match,
    # or the graph no longer lines up with the artifacts.
    settings.graph_optimization_level = ort.GraphOptimizationLevel.ORT_DISABLE_ALL
    settings.add_session_config_entry('session.disable_input_validation', '1')
    settings.add_session_config_entry('session.disable_output_validation', '1')
    if backend == 'tidl':
        providers = [provider, 'CPUExecutionProvider']
        options = [{'artifacts_folder': str(model_dir / 'artifacts')}, {}]
    else:
        providers, options = [provider], [{}]
    instance = ort.InferenceSession(str(graphs[0]), sess_options=settings,
                                    providers=providers, provider_options=options)
    inputs = instance.get_inputs()
    if len(inputs) != 1 or len(inputs[0].shape) != 4 or inputs[0].shape[2] != inputs[0].shape[3]:
        raise ValueError('Expected one square NCHW input')
    if inputs[0].type != 'tensor(uint8)':
        raise ValueError('Expected a uint8 input; this is not a /opt/model_zoo bundle')
    return instance, int(inputs[0].shape[2])
