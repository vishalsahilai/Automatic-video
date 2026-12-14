"""Create synthetic, untracked offline images; no paid/generated project assets."""
from pathlib import Path
from PIL import Image,ImageDraw
root=Path(__file__).resolve().parents[1]/'engine/tests/fixtures/flow';root.mkdir(parents=True,exist_ok=True)
for number,color in [('001','#283a64'),('002','#674c2b'),('003','#38634c'),('alex','#65516a')]:
    path=root/(number+'.png')
    if path.exists():continue
    image=Image.new('RGB',(1376,768),color);draw=ImageDraw.Draw(image)
    draw.rectangle((150,120,1000,650),outline='white',width=8);draw.text((200,200),'Offline fixture '+number,fill='white');image.save(path)
print('Offline fixture images available; excluded from Git.')
