"""Read-only validation of the existing Video_027 and its editable conversion."""
import json
import subprocess
from pathlib import Path
import numpy as np

repo=Path(__file__).resolve().parents[1]
root=repo/'workspace/Video_027'
project=json.loads((root/'render/Video_027_CapRocket_Editable.fve.json').read_text())
timeline=json.loads((root/'timing/timeline.json').read_text())
final=root/'render/Video_027_final.mp4'
audio=next(m for m in project['media'] if m['type']=='audio')
assert len(project['videoClips'])==len(timeline['entries'])==262
assert all(Path(m['path']).is_file() for m in project['media'])
offset=0
for i,(clip,entry,text) in enumerate(zip(project['videoClips'],timeline['entries'],project['textClips']),1):
    assert abs(offset-entry['start_frame']/project['fps'])<1e-7
    assert abs(text['start']-offset)<1e-7
    manifest=json.loads((root/f'render/segments/{i:06d}.json').read_text())
    assert clip['zoom']['start']==manifest['zoom_start'] and clip['zoom']['end']==manifest['zoom_end']
    offset+=clip['out']-clip['in']
def pcm(file,start):
    data=subprocess.check_output(['ffmpeg','-v','error','-ss',str(start),'-i',str(file),'-t','3','-vn','-ac','1','-ar','8000','-f','s16le','pipe:1'])
    return np.frombuffer(data,dtype='<i2').astype(float)
samples=[]
for start in [0,300,700]:
    source=pcm(audio['path'],start); actual=pcm(final,start); n=min(len(source),len(actual))
    correlation=float(np.corrcoef(source[:n],actual[:n])[0,1])
    samples.append(dict(start=start,correlation=correlation,rms=float(np.sqrt(np.mean(actual**2)))))
info=json.loads(subprocess.check_output(['ffprobe','-v','error','-show_streams','-show_format','-of','json',str(final)]))
report=dict(images=262,captions=len(project['textClips']),duration=offset,allMediaLinked=True,
            allMotionManifestsMatch=True,narrationSource=audio['path'],audioSamples=samples,
            audioMatchesSource=all(s['correlation']>.90 and s['rms']>1 for s in samples),probe=info)
out=repo/'test-results';out.mkdir(exist_ok=True)
(out/'existing-project.json').write_text(json.dumps(report,indent=2))
print(json.dumps({k:v for k,v in report.items() if k!='probe'},indent=2))
assert report['audioMatchesSource'], 'Existing final MP4 audio does not match narration samples'
