"""Validate the full native editor export against the source motion segments."""
import json, subprocess
from pathlib import Path
import numpy as np
from money_atlas.audio_validation import compare_narration

repo=Path(__file__).resolve().parents[1]
root=repo/'workspace/Video_027'
output=root/'render/Video_027_Studio_Export_Test.mp4'
timeline=json.loads((root/'timing/timeline.json').read_text())
info=json.loads(subprocess.check_output(['ffprobe','-v','error','-show_streams','-show_format','-of','json',str(output)]))
video=next(s for s in info['streams'] if s['codec_type']=='video')
project=json.loads((root/'render/Video_027_CapRocket_Editable.fve.json').read_text())
assert video['width']==project['width'] and video['height']==project['height']
assert video['r_frame_rate']=='30/1'
assert int(video['nb_frames'])==timeline['total_frames']
assert abs(float(info['format']['duration'])-timeline['total_frames']/30)<.15
audio=compare_narration(root/'transcription/canonical.wav',output,timeline['audio_duration'])
def frame(file,t):
    data=subprocess.check_output(['ffmpeg','-v','error','-ss',f'{t:.10f}','-i',str(file),'-frames:v','1','-vf','crop=iw:ih*0.75:0:0,scale=320:180','-an','-f','rawvideo','-pix_fmt','rgb24','pipe:1'])
    assert len(data)==320*180*3
    return np.frombuffer(data,dtype=np.uint8).astype(float)
samples=[]
for index in [0,25,50,100,150,200,261]:
    entry=timeline['entries'][index]
    local=(entry['end_frame']-entry['start_frame'])/60
    actual=frame(output,entry['start_frame']/30+local)
    expected=frame(root/f'render/segments/{index+1:06d}.mp4',local)
    error=float(np.mean(np.abs(actual-expected)))
    samples.append({'entry':index+1,'meanAbsolutePixelError':error,'mean':float(actual.mean()),'stddev':float(actual.std())})
    assert error<12, f'Visual mismatch at entry {index+1}: {error}'
    assert actual.std()>1 and actual.mean()>1,'Unexpected blank frame'
report={'output':str(output),'probe':info,'audioValidation':audio,'visualSamples':samples,'passed':True}
(repo/'test-results/full-export-validation.json').write_text(json.dumps(report,indent=2))
print(json.dumps({'frames':video['nb_frames'],'fps':video['r_frame_rate'],'duration':info['format']['duration'],'audioPassed':audio['passed'],'visualSamples':samples,'passed':True},indent=2))
