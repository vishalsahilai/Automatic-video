"""Version-specific conversion to the installed CapRocket 2.0 native model."""
import copy
import hashlib
import json
import math
import time
from pathlib import Path


def convert_project(source, *, project_id, source_file="", source_hash=""):
    p=copy.deepcopy(source)
    fps=int(p["fps"]); width=int(p["width"]); height=int(p["height"])
    if min(fps,width,height)<=0: raise ValueError("Invalid project dimensions/FPS")
    media={m["id"]:m for m in p["media"]}
    notes=[]; key_count=0; image_glows={}
    for clip in p["videoClips"]:
        if clip.get("gap"): continue
        m=media[clip["mediaId"]]
        if not Path(m["path"]).is_file(): raise FileNotFoundError(m["path"])
        ratio=(float(m.get("width") or width)/float(m.get("height") or height))/(width/height)
        cover=max(ratio,1/ratio) if clip.get("fit", "cover" if m["type"]=="image" else "contain")=="cover" else 1.
        z=clip.pop("zoom",{})
        start=float(z.get("start",1)); end=float(z.get("end",1))
        if z.get("enabled",True) is False: start=end=1.
        duration=(clip["out"]-clip["in"])/(clip.get("speed") or 1)
        frames=max(1,round(duration*fps)); animation=max(1,round(float(z.get("duration") or duration)*fps)-1)
        cx=float(z.get("centerX",.5));cy=float(z.get("centerY",.5))
        def value(i):
            progress=min(1,i/animation)
            eased=progress if z.get("easing")=="linear" else .5-.5*math.cos(math.pi*progress)
            return start+(end-start)*eased
        clip["transform"]={"scale":cover*start,"scaleX":1,"scaleY":1,"uniform":True,
                           "x":(.5-cx)*(start-1),"y":(.5-cy)*(start-1),"rot":0}
        if start!=end:
            keys={"scale":[]}
            if cx!=.5:keys["x"]=[]
            if cy!=.5:keys["y"]=[]
            for i in range(frames):
                v=value(i); t=clip["in"]+(i/fps)*(clip.get("speed") or 1)
                values={"scale":cover*v,"x":(.5-cx)*(v-1),"y":(.5-cy)*(v-1)}
                for prop, points in keys.items():
                    # Collapse the constant tail, retaining the last animation value.
                    if len(points)>1 and points[-1]["v"]==values[prop] and points[-2]["v"]==values[prop]:continue
                    points.append({"t":t,"v":values[prop],"e":"linear"})
            clip["keyframes"]=keys; key_count+=len(keys["scale"])
        clip["moneyAtlasMotion"]={"originalZoom":z,"containToCoverScale":cover,"representation":"frame-sampled native keyframes"}
        g=clip.pop("glow",{})
        if g.get("enabled"):
            image_glows[clip["id"]]=(g,copy.deepcopy(clip.get("mask")))
            clip["mask"]={"type":"rectangle","x":0,"y":0,"rot":0,"w":1,"h":1,"feather":0,"invert":False,"round":0,
                          "stroke":0,"glow":float(g.get("blur",16))*720/min(width,height),
                          "glowColor":g.get("color","#ffffff"),"glowStrength":100*float(g.get("strength",.5))*float(g.get("opacity",1))}
            notes.append("Image glow maps to CapRocket's editable mask-border glow; it moves with the image rather than staying on the canvas edge.")
    fonts={"Arial":"arial","Calibri":"calibri","Verdana":"verdana","Georgia":"georgia","Times New Roman":"times"}
    for t in p["textClips"]:
        g=t.pop("glow",{})
        t.update(font=fonts.get(t.get("fontFamily","Arial"),"arial"),bold=bool(t.get("bold",False)),italic=bool(t.get("italic",False)),
                 stroke={"width":float(t.get("outline",2)),"color":"#000000"},
                 shadow={"on":bool(g.get("enabled")),"color":g.get("color","#ffffff"),"blur":float(g.get("blur",16)),"x":0,"y":0,
                         "opacity":float(g.get("strength",.5))*float(g.get("opacity",1))},
                 effect="none",animIn={"id":"fade" if t.get("fadeIn",0)>0 else "none","dur":float(t.get("fadeIn",0))},
                 animOut={"id":"fade" if t.get("fadeOut",0)>0 else "none","dur":float(t.get("fadeOut",0))},
                 animLoop={"id":"none","speed":1},layer=t.get("layer",0))
        if t.get("fontFamily","Arial") not in fonts:notes.append("An unrecognized legacy font was mapped to Arial; select its installed native font in CapRocket.")
    for name in ("overlayClips","stickerClips","effectClips"):p.setdefault(name,[])
    p["name"]=f"Money Atlas — {project_id}"
    report={"target":"CapRocket 2.0.0","projectId":project_id,"sourceFile":str(source_file),"sourceHash":source_hash,
            "images":len(p["videoClips"]),"captions":len(p["textClips"]),"audioClips":len(p["audioClips"]),"scaleKeyframes":key_count,
            "notes":["Cosine motion is preserved at project FPS using editable linear-sampled keyframes. CapRocket 2.0 has no cosine easing preset; individual keys/easing remain editable.",*sorted(set(notes))]}
    p["moneyAtlasModern"]={"version":1,**report}
    # Native camera effects live on CapRocket's existing Effects track.
    at=0.; native_count=0
    for c in p['videoClips']:
        duration=(c['out']-c['in'])/(c.get('speed') or 1)
        z=c.get('moneyAtlasMotion',{}).get('originalZoom',{})
        start=float(z.get('start',1)); end=float(z.get('end',1))
        if z.get('enabled',True) and start!=end:
            fx='camera_zoom_in' if start<end else 'camera_zoom_out'
            effect_id='camera-'+c['id']
            p['effectClips'].append({'id':effect_id,'fx':fx,'targetClipId':c['id'],'start':at,'duration':duration,
                'params':{'startScale':start,'endScale':end,'easing':'linear' if z.get('easing')=='linear' else 'sine',
                          'focalX':float(z.get('centerX',.5)),'focalY':float(z.get('centerY',.5)),
                          'originalDuration':duration,'animationDuration':max(1,round(float(z.get('duration') or duration)*fps)-1)/fps},'migrated':True})
            c['transform'].update(scale=c['moneyAtlasMotion']['containToCoverScale'],x=0,y=0)
            c.pop('keyframes',None)
            c['moneyAtlasMotion']['migratedToEffect']=effect_id
            native_count+=1
        if c.get('id') in image_glows:
            g,original_mask=image_glows[c['id']]
            if original_mask is None:c.pop('mask',None)
            else:c['mask']=original_mask
            p['effectClips'].append({'id':'glow-'+c['id'],'fx':'camera_glow','targetClipId':c['id'],'start':at,'duration':duration,
                'params':{'intensity':float(g.get('strength',.5))*float(g.get('opacity',1)),'radius':float(g.get('blur',16))*720/min(width,height),'color':g.get('color','#ffffff')}})
        at+=duration
    p['cameraEffectsVersion']=1
    report['nativeCameraEffects']=native_count
    report['scaleKeyframes']=0
    report['notes']=[n for n in report['notes'] if not n.startswith(('Cosine motion','Image glow maps'))]
    if image_glows:report['notes'].append('Glow is an adjustable Effects-track frame-edge glow; original masks are retained.')
    report['notes'].insert(0,'Zoom animations are editable native Effects-track items with Ease In Out Sine timing; original frame timing is retained.')
    p['moneyAtlasModern']={'version':2,**report}
    return p,report


def migrate_native_project(source):
    """Retain native user edits while moving recognized imported zooms to Effects."""
    p=copy.deepcopy(source)
    if p.get('cameraEffectsVersion')==1:return p
    p.setdefault('effectClips',[]);at=0.;fps=p.get('fps',30)
    for index,c in enumerate(p['videoClips']):
        duration=(c['out']-c['in'])/(c.get('speed') or 1)
        transition=c.get('transition')
        if index and transition and transition.get('type')!='none':
            prev=p['videoClips'][index-1];prev_len=(prev['out']-prev['in'])/(prev.get('speed') or 1)
            at=max(0,at-max(0,min(transition.get('duration',0),duration/2,prev_len/2)))
        z=c.get('zoom') or c.get('moneyAtlasMotion',{}).get('originalZoom')
        if not z or z.get('enabled',True) is False or any(e.get('targetClipId')==c['id'] and e.get('fx','').startswith('camera_') for e in p['effectClips']):at+=duration;continue
        base=c.get('moneyAtlasMotion',{}).get('containToCoverScale',1)
        keys=c.get('keyframes',{}).get('scale',[])
        samples=[{'t':(k['t']-c['in'])/(c.get('speed') or 1),'v':k['v']/base,'e':k.get('e','linear')} for k in keys]
        a=samples[0]['v'] if samples else z.get('start',1);b=samples[-1]['v'] if samples else z.get('end',1)
        if abs(a-b)<1e-9:at+=duration;continue
        span=max(1,round((z.get('duration') or duration)*fps)-1)/fps
        params={'startScale':a,'endScale':b,'easing':'linear' if z.get('easing')=='linear' else 'sine','focalX':z.get('centerX',.5),'focalY':z.get('centerY',.5),'originalDuration':duration,'animationDuration':span}
        def expected(t):
            u=max(0,min(1,t/span));return a+(b-a)*(u if params['easing']=='linear' else .5-.5*math.cos(math.pi*u))
        if samples and not (len(samples)>=min(round(duration*fps),round(span*fps)+1)-1 and all(k.get('e','linear')=='linear' and abs(k['v']-expected(k['t']))<1e-8 for k in samples)):params['samples']=samples
        transform=c.setdefault('transform',{});transform['scale']=base
        for axis,center in [('x','centerX'),('y','centerY')]:
            points=c.get('keyframes',{}).get(axis)
            if z.get(center,.5)!=.5 and points:
                params.setdefault('positionSamples',{})[axis]=[{**k,'t':(k['t']-c['in'])/(c.get('speed') or 1)} for k in points]
                c['keyframes'].pop(axis);transform[axis]=0
            else:transform[axis]=transform.get(axis,0)-(.5-z.get(center,.5))*(a-1)
        c.get('keyframes',{}).pop('scale',None);c.pop('zoom',None)
        p['effectClips'].append({'id':'camera-'+c['id'],'fx':'camera_zoom_in' if a<b else 'camera_zoom_out','targetClipId':c['id'],'start':at,'duration':duration,'params':params,'migrated':True})
        at+=duration
    p['cameraEffectsVersion']=1
    p['moneyAtlasModern']={**p.get('moneyAtlasModern',{}),'version':2,'nativeCameraEffects':sum(e.get('fx','').startswith('camera_zoom') for e in p['effectClips']),'scaleKeyframes':0,'notes':['Imported zoom animations are editable Effects-track items; original motion timing and user edits are retained.']}
    return p


def export_modern(project_root, project_id=None, *, settings=None):
    root=Path(project_root).resolve();project_id=project_id or root.name
    source=root/"render"/f"{project_id}_CapRocket_Editable.fve.json"
    if not source.exists():
        from .caprocket_export import export_caprocket
        export_caprocket(root,project_id,width=settings.width if settings else 1920,height=settings.height if settings else 1080,modes=("images",),settings=settings)
    raw=source.read_bytes(); digest=hashlib.sha256(raw).hexdigest()
    output=root/"render"/f"{project_id}_CapRocket_Effects.caprocket.json"
    previous=root/"render"/f"{project_id}_CapRocket_Modern.caprocket.json"
    if not output.exists() and previous.exists():
        prior=json.loads(previous.read_text(encoding="utf-8-sig"))
        if prior.get('moneyAtlasModern',{}).get('sourceHash')==digest:
            backup=root/'render/project-backups'/f'{previous.stem}-before-effects-{time.time_ns()}.json'
            backup.parent.mkdir(exist_ok=True);backup.write_bytes(previous.read_bytes())
            migrated=migrate_native_project(prior)
            temp=output.with_suffix('.json.tmp');temp.write_text(json.dumps(migrated,ensure_ascii=False,indent=2),encoding='utf-8');temp.replace(output)
            return output,migrated['moneyAtlasModern']
    if output.exists():
        existing=json.loads(output.read_text(encoding="utf-8-sig"))
        if existing.get("moneyAtlasModern",{}).get("sourceHash")==digest:
            return output,existing["moneyAtlasModern"]
        backup=root/"render/project-backups"/f"{output.stem}-{time.time_ns()}.json"
        backup.parent.mkdir(exist_ok=True);backup.write_bytes(output.read_bytes())
    converted,report=convert_project(json.loads(raw.decode("utf-8-sig")),project_id=project_id,source_file=source,source_hash=digest)
    temp=output.with_suffix(".json.tmp");temp.write_text(json.dumps(converted,ensure_ascii=False,indent=2),encoding="utf-8");temp.replace(output)
    output.with_suffix(".conversion.json").write_text(json.dumps(report,indent=2),encoding="utf-8")
    return output,report
