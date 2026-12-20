(function(global){
  'use strict';
  const MAX_FILE_BYTES=4*1024*1024;
  // Keep history snapshots usable on mobile devices even with eight storyboard cells.
  const MAX_DATA_LENGTH=360000;
  const DATA_PATTERN=/^data:image\/(png|jpeg|webp);base64,([a-z0-9+/]+={0,2})$/i;
  const SVG_NS='http://www.w3.org/2000/svg';
  const allowedSvgTags=new Set(['svg','g','defs','path','rect','circle','ellipse','polygon','polyline','line','lineargradient','radialgradient','stop','clippath','mask','text','tspan']);
  const allowedSvgAttributes=new Set(['xmlns','width','height','viewbox','preserveaspectratio','x','y','x1','y1','x2','y2','cx','cy','r','rx','ry','d','points','fill','fill-opacity','fill-rule','stroke','stroke-width','stroke-opacity','stroke-dasharray','stroke-dashoffset','stroke-linecap','stroke-linejoin','stroke-miterlimit','opacity','transform','id','offset','stop-color','stop-opacity','gradientunits','gradienttransform','clip-path','mask','font-family','font-size','font-weight','text-anchor']);

  function clamp(n,min,max){return Math.max(min,Math.min(max,n));}
  function normalizeLogo(raw){
    if(!raw||typeof raw!=='object'||Array.isArray(raw))return null;
    const src=raw.src;
    if(typeof src!=='string'||src.length>MAX_DATA_LENGTH||!DATA_PATTERN.test(src))return null;
    const aspect=Number(raw.aspect);
    if(!Number.isFinite(aspect)||aspect<0.08||aspect>15)return null;
    const num=(value,fallback,min,max)=>{
      const parsed=Number(value);
      return Number.isFinite(parsed)?clamp(parsed,min,max):fallback;
    };
    return {
      src,aspect,
      x:num(raw.x,0.5,0,1),y:num(raw.y,0.5,0,1),
      size:num(raw.size,0.25,0.04,0.85),
      rotation:num(raw.rotation,0,-360,360),
      opacity:num(raw.opacity,1,0.05,1),
      // Older drawings did not store these flags. Their logos are
      // visible and fixed by default; newly uploaded logos enter placement.
      visible:raw.visible!==false,
      locked:raw.locked!==false
    };
  }
  function sanitizeSvg(text){
    if(/<!doctype|<!entity/i.test(text))throw new Error('SVG mit DOCTYPE/Entities wird nicht unterstützt.');
    const doc=new DOMParser().parseFromString(text,'image/svg+xml');
    if(doc.querySelector('parsererror')||doc.documentElement?.localName.toLowerCase()!=='svg')
      throw new Error('Ungültige SVG-Datei.');
    const root=doc.documentElement;
    if(root.namespaceURI!==SVG_NS)throw new Error('Ungültiger SVG-Namensraum.');
    const nodes=[root,...root.querySelectorAll('*')];
    for(const node of nodes.reverse()){
      if(!node.parentElement&&node!==root)continue;
      if(!allowedSvgTags.has(node.localName.toLowerCase())){
        if(node===root)throw new Error('Kein SVG-Bild.');
        node.remove();continue;
      }
      for(const attr of [...node.attributes]){
        const key=attr.localName.toLowerCase(),value=attr.value;
        if(!allowedSvgAttributes.has(key) || (attr.namespaceURI&&attr.namespaceURI!==SVG_NS) ||
           /javascript:|data:|https?:|@import|expression\s*\(/i.test(value) ||
           (/url\s*\(/i.test(value) && !/^url\(\s*#[a-zA-Z0-9_-]+\s*\)$/.test(value.trim()))){
          node.removeAttributeNode(attr);
        }
      }
    }
    return new XMLSerializer().serializeToString(root);
  }
  function loadImage(url){
    return new Promise((resolve,reject)=>{
      const img=new Image();
      img.onload=()=>{
        if(img.naturalWidth<1||img.naturalHeight<1)reject(new Error('Bild hat keine gültigen Abmessungen.'));
        else resolve(img);
      };
      img.onerror=()=>reject(new Error('Bild konnte nicht geladen werden.'));
      img.src=url;
    });
  }
  async function importLogoFile(file){
    if(!file || file.size>MAX_FILE_BYTES)throw new Error('Logo darf höchstens 4 MB groß sein.');
    const isSvg=file.type==='image/svg+xml'||/\.svg$/i.test(file.name);
    const validRaster=['image/png','image/jpeg','image/webp'].includes(file.type);
    if(!isSvg&&!validRaster)throw new Error('Bitte PNG, JPG, WebP oder SVG wählen.');
    let url;
    if(isSvg){
      if(file.size>1500000)throw new Error('SVG darf höchstens 1,5 MB groß sein.');
      const safeSvg=sanitizeSvg(await file.text());
      url=URL.createObjectURL(new Blob([safeSvg],{type:'image/svg+xml'}));
    }else{
      url=URL.createObjectURL(file);
    }
    try{
      const image=await loadImage(url);
      const aspect=image.naturalWidth/image.naturalHeight;
      if(!Number.isFinite(aspect)||aspect<0.08||aspect>15)throw new Error('Seitenverhältnis des Logos wird nicht unterstützt.');
      let scale=Math.min(1,1200/Math.max(image.naturalWidth,image.naturalHeight));
      for(let attempt=0;attempt<6;attempt++){
        const canvas=document.createElement('canvas');
        canvas.width=Math.max(1,Math.round(image.naturalWidth*scale));
        canvas.height=Math.max(1,Math.round(image.naturalHeight*scale));
        canvas.getContext('2d').drawImage(image,0,0,canvas.width,canvas.height);
        const src=canvas.toDataURL('image/png');
        if(src.length<=MAX_DATA_LENGTH)return normalizeLogo({src,aspect,x:.5,y:.5,size:.25,opacity:1,rotation:0,visible:true,locked:false});
        scale*=.72;
      }
      throw new Error('Das Logo ist auch nach Verkleinerung zu groß.');
    }finally{
      URL.revokeObjectURL(url);
    }
  }

  function createCourtLogoController(editorState,deps){
    const cache=new Map();
    let selectedCell=-1;
    let drag=null;
    let suppressSelection=false;

    function imageFor(src){
      let entry=cache.get(src);
      if(!entry){
        entry={img:null,error:null,promise:null};
        cache.set(src,entry);
        entry.promise=loadImage(src).then(img=>{
          entry.img=img;
          deps.draw();
          return img;
        }).catch(err=>{entry.error=err;throw err;});
        // Prevent unhandled rejections when an imported image is invalid and
        // the user does not request PNG export.
        entry.promise.catch(()=>{});
      }
      return entry;
    }
    function rotationPoint(x,y,cx,cy,angle){
      const a=angle*Math.PI/180;
      return {x:cx+(x-cx)*Math.cos(a)-(y-cy)*Math.sin(a),
              y:cy+(x-cx)*Math.sin(a)+(y-cy)*Math.cos(a)};
    }
    function localPoint(p,geometry){
      return rotationPoint(p.x,p.y,geometry.fieldCx,geometry.fieldCy,-geometry.courtRotation);
    }
    function geometry(index){
      const cells=deps.storyboardCells();
      const cell=cells[index], settings=editorState.cellCourts[index];
      const logo=settings?.logo;
      if(!cell||!logo||logo.visible===false||settings.mode==='none')return null;
      const r=deps.cellCourtRect(settings.mode,settings.rotation,cell);
      const maxW=Math.max(5,Math.min(r.w*.85,r.h*.85*logo.aspect));
      const w=Math.min(r.w*logo.size,maxW), h=w/logo.aspect;
      const rotatedAngle=(logo.rotation||0)*Math.PI/180;
      const bx=(Math.abs(Math.cos(rotatedAngle))*w+Math.abs(Math.sin(rotatedAngle))*h)/(2*r.w);
      const by=(Math.abs(Math.sin(rotatedAngle))*w+Math.abs(Math.cos(rotatedAngle))*h)/(2*r.h);
      const x=clamp(logo.x,Math.min(.5,bx),Math.max(.5,1-bx));
      const y=clamp(logo.y,Math.min(.5,by),Math.max(.5,1-by));
      const fieldCx=r.x+r.w/2,fieldCy=r.y+r.h/2,courtRotation=Number(settings.rotation)||0;
      const p=rotationPoint(r.x+x*r.w,r.y+y*r.h,fieldCx,fieldCy,courtRotation);
      const angle=courtRotation+(logo.rotation||0);
      const corner=rotationPoint(p.x+w/2,p.y+h/2,p.x,p.y,angle);
      return {logo,index,rect:r,cx:p.x,cy:p.y,w,h,angle,fieldCx,fieldCy,courtRotation,handle:corner};
    }
    function drawImageInContext(ctx,g){
      const entry=imageFor(g.logo.src);
      if(!entry.img)return;
      ctx.save();
      ctx.translate(g.cx,g.cy);
      ctx.rotate(g.angle*Math.PI/180);
      ctx.globalAlpha=g.logo.opacity;
      ctx.drawImage(entry.img,-g.w/2,-g.h/2,g.w,g.h);
      ctx.restore();
    }
    function draw(ctx){
      editorState.cellCourts.forEach((settings,index)=>{
        const g=geometry(index);
        if(g)drawImageInContext(ctx,g);
      });
    }
    function drawSelection(ctx){
      if(suppressSelection||editorState.tool!=='select'||selectedCell<0)return;
      const g=geometry(selectedCell);
      if(!g||g.logo.locked)return;
      ctx.save();
      ctx.translate(g.cx,g.cy);
      ctx.rotate(g.angle*Math.PI/180);
      ctx.strokeStyle='#1976d2';ctx.lineWidth=2;ctx.setLineDash([6,4]);
      ctx.strokeRect(-g.w/2,-g.h/2,g.w,g.h);ctx.setLineDash([]);
      ctx.fillStyle='#ffffff';ctx.strokeStyle='#1976d2';ctx.lineWidth=2;
      ctx.fillRect(g.w/2-7,g.h/2-7,14,14);
      ctx.strokeRect(g.w/2-7,g.h/2-7,14,14);
      ctx.restore();
    }
    function pointFromEvent(e){
      const rect=deps.canvas.getBoundingClientRect();
      return {x:(e.clientX-rect.left)*deps.canvas.width/rect.width,
              y:(e.clientY-rect.top)*deps.canvas.height/rect.height};
    }
    function hitTestLogo(p){
      const cells=deps.storyboardCells();
      for(let index=cells.length-1;index>=0;index--){
        const g=geometry(index);
        if(!g||g.logo.locked)continue;
        if(selectedCell===index&&Math.hypot(p.x-g.handle.x,p.y-g.handle.y)<=16)
          return {index,type:'resize',g};
        const local=rotationPoint(p.x,p.y,g.cx,g.cy,-g.angle);
        if(Math.abs(local.x-g.cx)<=g.w/2&&Math.abs(local.y-g.cy)<=g.h/2)
          return {index,type:'move',g};
      }
      return null;
    }
    function install(){
      const canvas=deps.canvas;
      canvas.addEventListener('pointerdown',e=>{
        if(editorState.tool!=='select'||editorState.touchGestureSuppressEditor)return;
        const p=pointFromEvent(e),hit=hitTestLogo(p);
        if(!hit){
          if(selectedCell>=0){selectedCell=-1;deps.draw();}
          return;
        }
        deps.setActiveCell(hit.index,false);
        deps.clearSelection();
        selectedCell=hit.index;
        const local=localPoint(p,hit.g);
        const logo=editorState.cellCourts[hit.index].logo;
        drag={pointerId:e.pointerId,index:hit.index,type:hit.type,
          offsetX:(local.x-hit.g.rect.x)/hit.g.rect.w-logo.x,
          offsetY:(local.y-hit.g.rect.y)/hit.g.rect.h-logo.y,
          initialSize:logo.size,changed:false};
        try{canvas.setPointerCapture(e.pointerId);}catch(_){}
        e.preventDefault();e.stopImmediatePropagation();
        deps.syncControls();deps.draw();
      },{capture:true});
      canvas.addEventListener('pointermove',e=>{
        if(!drag||drag.pointerId!==e.pointerId)return;
        if(editorState.touchGestureActive){drag=null;return;}
        const g=geometry(drag.index);
        if(!g){drag=null;return;}
        const p=pointFromEvent(e),local=localPoint(p,g);
        const logo=editorState.cellCourts[drag.index].logo;
        if(!logo||logo.locked||logo.visible===false){drag=null;return;}
        if(drag.type==='move'){
          logo.x=(local.x-g.rect.x)/g.rect.w-drag.offsetX;
          logo.y=(local.y-g.rect.y)/g.rect.h-drag.offsetY;
        }else{
          const currentX=g.rect.x+logo.x*g.rect.w,currentY=g.rect.y+logo.y*g.rect.h;
          const relative=rotationPoint(local.x,local.y,currentX,currentY,-logo.rotation);
          const targetWidth=Math.max(Math.abs(relative.x-currentX)*2,Math.abs(relative.y-currentY)*2*logo.aspect);
          logo.size=clamp(targetWidth/g.rect.w,.04,.85);
        }
        const updated=geometry(drag.index);
        if(updated){
          const halfX=Math.min(.5,(Math.abs(Math.cos(logo.rotation*Math.PI/180))*updated.w+
            Math.abs(Math.sin(logo.rotation*Math.PI/180))*updated.h)/(2*updated.rect.w));
          const halfY=Math.min(.5,(Math.abs(Math.sin(logo.rotation*Math.PI/180))*updated.w+
            Math.abs(Math.cos(logo.rotation*Math.PI/180))*updated.h)/(2*updated.rect.h));
          logo.x=clamp(logo.x,halfX,1-halfX);
          logo.y=clamp(logo.y,halfY,1-halfY);
        }
        drag.changed=true;
        deps.syncControls();deps.draw();
        e.preventDefault();e.stopImmediatePropagation();
      },{capture:true});
      const finish=e=>{
        if(!drag||drag.pointerId!==e.pointerId)return;
        const changed=drag.changed;drag=null;
        if(changed)deps.commit();
        deps.syncControls();deps.draw();
        e.preventDefault();e.stopImmediatePropagation();
      };
      canvas.addEventListener('pointerup',finish,{capture:true});
      canvas.addEventListener('pointercancel',finish,{capture:true});
      window.addEventListener('blur',()=>{if(drag){drag=null;deps.syncControls();deps.draw();}});
    }
    function toSvg(){
      return editorState.cellCourts.map((_,index)=>{
        const g=geometry(index);
        if(!g)return '';
        const opacity=Number(g.logo.opacity.toFixed(3));
        return '<image href="'+g.logo.src+'" x="'+(-g.w/2)+'" y="'+(-g.h/2)+
          '" width="'+g.w+'" height="'+g.h+'" opacity="'+opacity+
          '" transform="translate('+g.cx+' '+g.cy+') rotate('+g.angle+')" />';
      }).filter(Boolean).join('\n');
    }
    async function waitForImages(){
      const tasks=editorState.cellCourts.filter(x=>x.logo&&x.logo.visible!==false).map(x=>imageFor(x.logo.src).promise);
      await Promise.all(tasks);
    }
    function select(index){
      selectedCell=index;
      if(index<0)drag=null;
      deps.draw();
    }
    function setSelectionHidden(hidden){suppressSelection=hidden;deps.draw();}
    return {install,draw,drawSelection,toSvg,waitForImages,select,setSelectionHidden,
      getSelected:()=>selectedCell,importFile:importLogoFile,geometry};
  }
  global.HandballCourtLogo={normalizeLogo,importLogoFile,createCourtLogoController};
})(window);
