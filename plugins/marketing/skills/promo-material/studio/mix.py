"""Mix one film's soundtrack: python3 mix.py <film> runs films/<film>/score.py and writes its mix.wav."""
import os
import pathlib
import runpy
import sys

import voice

if len(sys.argv) != 2:
    sys.exit(__doc__)
studio = pathlib.Path(__file__).resolve().parent
sys.path.insert(0, str(studio))
os.chdir(studio / "films" / sys.argv[1])
voice.require_cut(sys.argv[1])
runpy.run_path("score.py", run_name="__main__")
