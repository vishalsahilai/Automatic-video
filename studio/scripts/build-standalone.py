"""Compatibility entry point for the supported gflow-only standalone builder."""
from pathlib import Path
import runpy

runpy.run_path(str(Path(__file__).resolve().parents[2]/'scripts/build_gflow_standalone.py'),run_name='__main__')
