import numpy as np
import subprocess
from pathlib import Path
root=Path(__file__).resolve().parents[1]/'workspace/Video_027'
files=[root/'transcription/canonical.wav',root/'render/Video_027_Studio_Export_Test.mp4']
for t in [76.562,382.81,689.058]:
    a,b=[np.frombuffer(subprocess.check_output(['ffmpeg','-v','error','-ss',str(t),'-i',str(f),'-t','1.5','-vn','-ac','1','-ar','8000','-f','s16le','pipe:1']),dtype='<i2').astype(float) for f in files]
    n=min(len(a),len(b));a=a[:n];b=b[:n]
    cross=np.correlate(b,a,'full')
    lag=int(np.argmax(cross[n-1-960:n+960])-960)
    x=a[max(0,-lag):min(n,n-lag)];y=b[max(0,lag):min(n,n+lag)]
    print(t,'lag_ms',lag/8,'correlation',float(np.dot(x,y)/np.sqrt(np.dot(x,x)*np.dot(y,y))))
