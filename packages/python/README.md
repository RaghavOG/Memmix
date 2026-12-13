# memmix (Python Package)

Python CLI with full feature & schema parity with the Node.js `memmix` package.

## Install

```bash
pip install -e packages/python
# or once published to PyPI:
pip install memmix
```

## Run

```bash
memmix-py --help
# or via module:
python -m memmix --help
```

Uses the exact same `~/.memmix/config.json`, `~/.memmix/state.json`, OS credential store, GitHub backup layout, and MongoDB/PostgreSQL schemas as the Node CLI and Next.js dashboard.
