import copy,json,math,tempfile,unittest
from pathlib import Path
from money_atlas.modern_caprocket import convert_project,export_modern,migrate_native_project
class ModernConversion(unittest.TestCase):
 def test_native_motion_and_effects(self):
  with tempfile.TemporaryDirectory() as d:
   image=Path(d)/'image.png';image.touch()
   p={'fps':30,'width':1920,'height':1080,'media':[{'id':'i','path':str(image),'type':'image','width':1080,'height':1920}], 'videoClips':[{'id':'v','mediaId':'i','in':2,'out':5,'zoom':{'start':1.2,'end':1,'duration':3,'easing':'cosine'},'glow':{'enabled':True,'blur':18,'strength':.7}}], 'textClips':[{'text':'Editable','start':0,'duration':3,'fontFamily':'Arial','size':50,'glow':{'enabled':True,'blur':12,'strength':.4}}],'audioClips':[]}
   original=copy.deepcopy(p);native,report=convert_project(p,project_id='test')
   self.assertEqual(original,p);v=native['videoClips'][0];factor=(1920/1080)/(1080/1920)
   effect=native['effectClips'][0]
   self.assertEqual(effect['fx'],'camera_zoom_out');self.assertEqual(effect['targetClipId'],'v')
   self.assertEqual(effect['start'],0);self.assertEqual(effect['duration'],3)
   self.assertAlmostEqual(effect['params']['animationDuration'],89/30)
   self.assertEqual(effect['params']['easing'],'sine');self.assertNotIn('scale',v.get('keyframes',{}))
   self.assertAlmostEqual(v['transform']['scale'],factor)
   glow=native['effectClips'][1];self.assertEqual(glow['fx'],'camera_glow');self.assertEqual(glow['params']['intensity'],.7)
   self.assertTrue(native['textClips'][0]['shadow']['on']);self.assertEqual(native['textClips'][0]['font'],'arial')
   self.assertEqual(native['cameraEffectsVersion'],1)
 def test_sparse_native_edits_are_not_replaced_by_cosine(self):
  p={'fps':30,'videoClips':[{'id':'v','in':0,'out':3,'transform':{'scale':1,'x':.1},'keyframes':{'scale':[{'t':0,'v':1},{'t':3,'v':1.2,'e':'spring'}]},'moneyAtlasMotion':{'containToCoverScale':1,'originalZoom':{'start':1,'end':1.2,'duration':3,'easing':'cosine'}}}],'effectClips':[]}
  result=migrate_native_project(p)
  self.assertEqual(result['effectClips'][0]['params']['samples'][-1]['e'],'spring')
  self.assertEqual(result['videoClips'][0]['transform']['x'],.1)
  self.assertEqual(migrate_native_project(result),result)
 def test_reexport_retains_native_user_edits(self):
  with tempfile.TemporaryDirectory() as d:
   root=Path(d);(root/'render').mkdir();image=root/'image.png';image.touch()
   p={'fps':30,'width':1920,'height':1080,'media':[{'id':'i','path':str(image),'type':'image'}],'videoClips':[{'mediaId':'i','in':0,'out':3}],'textClips':[],'audioClips':[]}
   (root/'render'/'test_CapRocket_Editable.fve.json').write_text(json.dumps(p))
   output,_=export_modern(root,'test');saved=json.loads(output.read_text());saved['name']='User edit';output.write_text(json.dumps(saved));output2,_=export_modern(root,'test');self.assertEqual(json.loads(output2.read_text())['name'],'User edit')
if __name__=='__main__':unittest.main()
