"""Explicit local image adoption; never changes or retries remote Flow jobs."""
from pathlib import Path
import hashlib
import json
import os
import re
import uuid
import subprocess
from .checkpoints import atomic,read
from .flow.batch import digest,exclusive,parse_prompts


def cached_plan(root):
    root=Path(root);folder=root/'automation/planning'
    lines=read(folder/'segments.json',[]);prompts=read(folder/'prompts.json',[])
    if not lines or not prompts:raise ValueError('Complete script planning before importing numbered images. No API request was made.')
    with (root/'input/script.txt').open(encoding='utf-8',newline='') as f:script=f.read()
    if ''.join(x.get('source_text','') for x in lines)!=script:raise ValueError('Cached scene text does not cover the original script exactly; existing files retained.')
    ids=[x['scene_id'] for x in lines]
    if ids!=[f'{i:03d}' for i in range(1,len(lines)+1)] or [x['scene_id'] for x in parse_prompts(prompts)]!=ids or [x.get('scene_id') for x in prompts]!=ids:
        raise ValueError('Cached lines and prompts do not have matching ordered scene IDs.')
    return lines,prompts


class ManualImages:
    def __init__(self,root):
        self.root=Path(root).resolve();self.folder=self.root/'automation'
        self.file=self.folder/'manual-images.json'
        self.ffmpeg=os.environ.get('FFMPEG_PATH','ffmpeg');self.ffprobe=os.environ.get('FFPROBE_PATH','ffprobe')

    def specification(self):
        lines,prompts=cached_plan(self.root)
        state=read(self.folder/'job.json');sha=digest(self.root/'input/script.txt')
        if not state or state['script_sha256']!=sha:raise ValueError('Original script changed; project assets were preserved.')
        reference=state.get('preferences',{}).get('character_reference')
        if reference and digest(Path(reference))!=state.get('reference_sha256'):raise ValueError('Character reference changed; restore the saved reference.')
        spec={'script_sha256':sha,'reference_sha256':state.get('reference_sha256'),'prompts':prompts}
        return lines,hashlib.sha256(json.dumps(spec,sort_keys=True,ensure_ascii=True).encode()).hexdigest()

    def enable(self):
        with exclusive(self.folder/'worker.lock'),exclusive(self.root/'flow/worker.lock'):
            state=read(self.folder/'job.json')
            if not state:raise ValueError('Select a title-and-script project.')
            if state['status'] in {'awaiting_review','approved'}:raise ValueError('This video is complete. Edit it in CapRocket; completed assets were preserved.')
            if not (self.folder/'manual-mode-original-job.json').exists():atomic(self.folder/'manual-mode-original-job.json',state)
            state['manual_images_enabled']=True
            atomic(self.folder/'job.json',state)
        return self.status()

    def pixels(self,path):
        if path.stat().st_size>100_000_000:raise ValueError('Image exceeds the 100 MB import limit.')
        probe=subprocess.run([self.ffprobe,'-v','error','-count_frames','-show_streams','-of','json',str(path)],capture_output=True,check=True,timeout=60)
        streams=json.loads(probe.stdout)['streams']
        if len(streams)!=1:raise ValueError('Choose one still image per scene.')
        stream=streams[0];size=(stream.get('width',0),stream.get('height',0))
        if stream.get('codec_name') not in {'png','mjpeg','webp'} or min(size)<64 or size[0]*size[1]>100_000_000 or str(stream.get('nb_read_frames','1')) not in {'1','N/A'}:
            raise ValueError('Choose valid still PNG, JPG or WEBP images (at least 64 pixels per side).')
        raw=subprocess.run([self.ffmpeg,'-nostdin','-v','error','-xerror','-noautorotate','-i',str(path),'-frames:v','1','-f','rawvideo','-pix_fmt','rgba','pipe:1'],capture_output=True,check=True,timeout=60)
        if len(raw.stdout)!=size[0]*size[1]*4:raise ValueError('Image decoding did not match the declared dimensions.')
        return size,hashlib.sha256(raw.stdout).hexdigest()

    def _publish(self,manifest):
        for sid,item in manifest['items'].items():
            target=self.root/'input/images'/f'L{sid}.png';staged=Path(item['staged'])
            if not staged.resolve().is_relative_to((self.folder/'manual-imports').resolve()):raise ValueError('Invalid local import staging path.')
            if item.get('status')=='completed':
                if target.is_file():
                    if digest(target)!=item['sha256']:raise ValueError(f'L{sid}.png changed after import; existing data retained.')
                    continue
                if not staged.is_file() or digest(staged)!=item['sha256']:raise ValueError('A completed image is missing; restore its exact saved file.')
            if target.exists():
                if self.pixels(target)!=(tuple(item['size']),item['pixels']):raise ValueError(f'L{sid}.png already exists with different pixels; it was not overwritten.')
            else:
                if not staged.is_file() or digest(staged)!=item['staged_sha256']:raise ValueError('Staged image is missing or changed; restore it without regenerating.')
                target.parent.mkdir(parents=True,exist_ok=True);os.link(staged,target)
            item.update(path=str(target),sha256=digest(target),status='completed')
            atomic(self.file,manifest)

    def import_files(self,files):
        if not files:raise ValueError('Select numbered image files.')
        with exclusive(self.folder/'worker.lock'),exclusive(self.root/'flow/worker.lock'):
            state=read(self.folder/'job.json')
            if not state or state['status'] in {'awaiting_review','approved'}:raise ValueError('Select an unfinished title-and-script project.')
            lines,fingerprint=self.specification();ids={x['scene_id'] for x in lines};selected={}
            manifest=read(self.file,{'schema':1,'fingerprint':fingerprint,'items':{}})
            if manifest['fingerprint']!=fingerprint:raise ValueError('Script/prompts changed since import; previous files were preserved.')
            # Validate the ENTIRE selection before staging or publishing anything.
            for name in files:
                path=Path(name).resolve(strict=True);match=re.fullmatch(r'[Ll]?(\d+)',path.stem)
                if path.suffix.lower() not in {'.png','.jpg','.jpeg','.webp'} or not match:raise ValueError('Name images L001.png, 001.jpg, 002.webp, etc.; automatic ordering is not guessed.')
                sid=f'{int(match[1]):03d}'
                if sid not in ids or sid in selected:raise ValueError('Unknown or duplicate scene number in the image selection.')
                size,pixels=self.pixels(path);target=self.root/'input/images'/f'L{sid}.png'
                if target.exists() and self.pixels(target)!=(size,pixels):raise ValueError(f'L{sid}.png already exists with different pixels; no files imported.')
                if sid in manifest['items'] and manifest['items'][sid]['pixels']!=pixels:raise ValueError('Previously imported image differs; completed work was not replaced.')
                selected[sid]=(path,size,pixels)
            stage=self.folder/'manual-imports'/uuid.uuid4().hex;stage.mkdir(parents=True)
            for sid,(path,size,pixels) in selected.items():
                if sid in manifest['items']:continue
                dest=stage/f'L{sid}.png'
                subprocess.run([self.ffmpeg,'-nostdin','-v','error','-xerror','-n','-noautorotate','-i',str(path),'-frames:v','1','-c:v','png','-pix_fmt','rgba',str(dest)],capture_output=True,check=True,timeout=120)
                with dest.open('r+b') as handle:os.fsync(handle.fileno())
                if self.pixels(dest)!=(size,pixels):raise ValueError('Import conversion changed image pixels; no assets published.')
                manifest['items'][sid]={'staged':str(dest),'staged_sha256':digest(dest),'size':list(size),'pixels':pixels,'source_name':path.name,'status':'staged'}
            if not (self.folder/'manual-mode-original-job.json').exists():atomic(self.folder/'manual-mode-original-job.json',state)
            atomic(self.file,manifest)  # Durable local receipt before exclusive publication.
            state['manual_images_enabled']=True;atomic(self.folder/'job.json',state)
            self._publish(manifest)
        return self.status(verify=True)

    def recover(self):
        lines,fingerprint=self.specification();manifest=read(self.file)
        if manifest:
            if manifest['fingerprint']!=fingerprint:raise ValueError('Cached prompts changed after image import.')
            with exclusive(self.root/'flow/worker.lock'):self._publish(manifest)
        return self.status(verify=True)

    def status(self,verify=False):
        state=read(self.folder/'job.json',{});manifest=read(self.file,{})
        try:lines,fingerprint=self.specification()
        except (ValueError,FileNotFoundError):return {'enabled':bool(state.get('manual_images_enabled')),'ready':False,'completed':0,'total':0,'missing':[],'message':'Plan scenes first, then import numbered images.'}
        if manifest and manifest['fingerprint']!=fingerprint:raise ValueError('Manual image manifest no longer matches the saved script/prompts.')
        good=[]
        for sid,item in manifest.get('items',{}).items():
            target=self.root/'input/images'/f'L{sid}.png'
            if item.get('status')=='completed' and target.is_file():
                if verify and digest(target)!=item['sha256']:raise ValueError(f'L{sid}.png changed after import; it will not be overwritten or regenerated.')
                good.append(sid)
        missing=[x['scene_id'] for x in lines if x['scene_id'] not in good]
        return {'enabled':bool(state.get('manual_images_enabled') or manifest),'ready':not missing,'completed':len(good),'total':len(lines),'missing':missing,'message':'Local images ready; no Flow requests are needed.' if not missing else 'Import the missing numbered images.'}
