"""Offline render/CapRocket smoke using a completed three-image Flow replay batch."""
import json
import subprocess
import sys
from pathlib import Path

from money_atlas.caprocket_export import export_caprocket, export_caprocket_modern
from money_atlas.config import Settings
from money_atlas.flow.batch import FlowBatch, digest
from money_atlas.media import FFmpeg
from money_atlas.models import ProjectPaths, Timeline, TimelineEntry
from money_atlas.rendering import Renderer
from money_atlas.validation import validate_output

project = Path(sys.argv[1]).resolve()
state = FlowBatch(project).status()
assert state['completed'] == 3
hashes = {row['target']: digest(Path(row['target'])) for row in state['items']}
paths = ProjectPaths(project.name, project)
paths.ensure()
audio = paths.input / 'offline-tone.wav'
if not audio.exists():
    subprocess.run(['ffmpeg','-nostdin','-n','-v','error','-f','lavfi','-i','sine=frequency=330:duration=3:sample_rate=48000',str(audio)],check=True)
canonical = FFmpeg().prepare_canonical_audio(audio, paths.transcription/'canonical.wav')
entries = [TimelineEntry('L'+row['scene_id'],Path(row['target']).relative_to(paths.input).as_posix(),
                        caption,i,i+1,i*30,(i+1)*30,1.0)
           for i,(row,caption) in enumerate(zip(state['items'],['Review expenses','Compare groceries','Plan a budget']))]
timeline = Timeline(1, project.name, 30, 3.0, 90, entries)
(paths.timing/'timeline.json').write_text(json.dumps(timeline.to_dict(),indent=2))
settings = Settings(workspace=project.parent,width=640,height=360,fps=30,preset='ultrafast',crf=26,
                    image_mode='cover',caption_font_size=22,slack_notifications_enabled=False,slack_progress_enabled=False)
final = Renderer(settings).render(paths,timeline,canonical,captions=True)
validation = validate_output(final,timeline,settings)
export_caprocket(project,width=640,height=360,modes=('images',),settings=settings)
native,notes = export_caprocket_modern(project,project.name,settings=settings)
data=json.loads(native.read_text())
assert len(data['videoClips'])==len(data['textClips'])==3
assert len(data['audioClips'])==1
assert all(Path(media['path']).is_file() for media in data['media'])
assert all(digest(Path(file))==sha for file,sha in hashes.items())
result={'render':str(final),'native_project':str(native),'validation':validation,'images':3,'editable_captions':3,
        'audio_clips':1,'source_dimensions_preserved':True,'native_effects':len(data.get('effectClips',[])),
        'audio':'Offline sine tone, no narration API call','notes':notes}
(project/'flow-render-validation.json').write_text(json.dumps(result,indent=2))
print(json.dumps(result,indent=2))
