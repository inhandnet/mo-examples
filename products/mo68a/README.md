# Mo68A

Mo68A application examples and their dependencies. Each example states the image
version and the models it needs; see `examples.json` for the catalog and each
example's own README for how to run it. Mo62A files are not reused for this
board.

Examples that use AI models consume the pre-compiled bundles shipped in the
image under `/opt/model_zoo`. No model binary is published here; the bundles'
provenance and measured latency live in
[mo-models](https://github.com/inhandnet/mo-models).
