import React from 'react';
import { formatTime, toFileUrl, isStillMedia } from '../store.js';

function Thumbnail({path}){
  const ref=React.useRef(null),[src,setSrc]=React.useState(null);
  React.useEffect(()=>{
    let alive=true;
    const observer=new IntersectionObserver(entries=>{
      if(entries.some(e=>e.isIntersecting)){
        observer.disconnect();window.api.previewImage(path).then(url=>{if(alive)setSrc(url);}).catch(()=>{if(alive)setSrc(toFileUrl(path));});
      }
    });
    if(ref.current)observer.observe(ref.current);
    return ()=>{alive=false;observer.disconnect();};
  },[path]);
  return <img ref={ref} src={src || undefined} alt="" loading="lazy" style={{width:'100%',height:'100%',objectFit:'cover'}} />;
}

function MediaLibrary({ media, onImport, onAdd, onAddText, onRemove }) {
  return (
    <aside className="panel library">
      <div className="panel-title">
        Media
        <button className="primary small" onClick={onImport}>+ Import</button>
      </div>
      {!media.length && (
        <div className="empty" onClick={onImport}>
          Import images, videos, or narration to begin.
        </div>
      )}
      <div className="media-grid">
        {media.map((m) => (
          <div key={m.id} className="media-item" onDoubleClick={() => onAdd(m.id)} title={m.path}>
            <div className="thumb">
              {isStillMedia(m) ? <Thumbnail path={m.path} /> : m.type === 'video'
                ? <div className="audio-thumb">▶</div>
                : <div className="audio-thumb">♪</div>}
              <span className="dur">{formatTime(m.duration).slice(0, 5)}</span>
              <button className="add" onClick={() => onAdd(m.id)} title="Add to timeline">+</button>
              <button className="remove" onClick={() => onRemove(m.id)} title="Remove from library">×</button>
            </div>
            <div className="media-name">{m.name}</div>
          </div>
        ))}
      </div>
      <div className="panel-title sub">Text</div>
      <button className="text-preset" onClick={onAddText}>Aa  Add text</button>
    </aside>
  );
}

export default React.memo(MediaLibrary);
