const {test,expect}=require('@playwright/test');

async function png(page,color='#e50000'){
  const url=await page.evaluate(color=>{
    const canvas=document.createElement('canvas');
    canvas.width=80;canvas.height=40;
    const context=canvas.getContext('2d');
    context.fillStyle=color;
    context.fillRect(0,0,canvas.width,canvas.height);
    return canvas.toDataURL('image/png');
  },color);
  return Buffer.from(url.split(',')[1],'base64');
}
async function setLogoFile(page,buffer,name='team-logo.png',mimeType='image/png'){
  await page.locator('#logoFile').setInputFiles({name,mimeType,buffer});
  await expect(page.locator('#logoStatus')).toContainText('Logo vorhanden');
}
async function project(page){
  await page.evaluate(()=>{
    window.__logoWrites=[];
    window.showSaveFilePicker=async options=>({
      name:options.suggestedName,
      createWritable:async()=>({
        write:async blob=>{window.__logoWrites.push(JSON.parse(await blob.text()));},
        close:async()=>{}
      })
    });
  });
  await page.locator('#jsonSaveBtn').evaluate(button=>button.click());
  await expect.poll(()=>page.evaluate(()=>window.__logoWrites.length)).toBe(1);
  return page.evaluate(()=>window.__logoWrites[0]);
}
async function changeLogo(page,id,value){
  await page.locator(id).evaluate((input,value)=>{
    input.value=String(value);
    input.dispatchEvent(new Event('input',{bubbles:true}));
    input.dispatchEvent(new Event('change',{bubbles:true}));
  },value);
}

test('logo uploads into half court, is movable and resizable on canvas and exported to PNG and SVG',async({page})=>{
  await page.goto('/');
  const red=await png(page);
  await setLogoFile(page,red);
  await expect.poll(()=>page.locator('#c').evaluate(canvas=>{
    const p=canvas.getContext('2d').getImageData(canvas.width>>1,canvas.height>>1,1,1).data;
    return p[0]>190&&p[1]<80&&p[2]<80;
  })).toBe(true);

  let saved=await project(page);
  expect(saved.cellCourts[0].logo).toMatchObject({
    x:0.5,y:0.5,size:0.25,opacity:1,rotation:0,aspect:2
  });
  expect(saved.cellCourts[0].logo.src).toMatch(/^data:image\/png;base64,/);

  const center=await page.locator('#c').evaluate(canvas=>{
    const rect=canvas.getBoundingClientRect();
    return {x:rect.x+rect.width/2,y:rect.y+rect.height/2};
  });
  await page.mouse.move(center.x,center.y);
  await page.mouse.down();
  await page.mouse.move(center.x+40,center.y+22,{steps:8});
  await page.mouse.up();
  saved=await project(page);
  expect(saved.cellCourts[0].logo.x).toBeGreaterThan(0.5);
  expect(saved.cellCourts[0].logo.y).toBeGreaterThan(0.5);

  const beforeSize=saved.cellCourts[0].logo.size;
  const handle=await page.locator('#c').evaluate((canvas,logo)=>{
    const rect=canvas.getBoundingClientRect();
    const scaleX=rect.width/canvas.width,scaleY=rect.height/canvas.height;
    const fieldW=680,fieldH=680;
    const w=Math.min(fieldW*logo.size,Math.min(fieldW*.85,fieldH*.85*logo.aspect));
    const h=w/logo.aspect;
    const cx=canvas.width/2+(logo.x-0.5)*fieldW;
    const cy=canvas.height/2+(logo.y-0.5)*fieldH;
    return {x:rect.x+(cx+w/2)*scaleX,y:rect.y+(cy+h/2)*scaleY};
  },saved.cellCourts[0].logo);
  await page.mouse.move(handle.x,handle.y);
  await page.mouse.down();
  await page.mouse.move(handle.x+45,handle.y+20,{steps:8});
  await page.mouse.up();
  saved=await project(page);
  expect(saved.cellCourts[0].logo.size).toBeGreaterThan(beforeSize);

  await changeLogo(page,'#logoOpacity',60);
  await changeLogo(page,'#logoRotation',30);
  saved=await project(page);
  expect(saved.cellCourts[0].logo.opacity).toBeCloseTo(.6);
  expect(saved.cellCourts[0].logo.rotation).toBe(30);

  await page.evaluate(()=>{
    window.HandballExport.saveSvgText=(svg)=>{
      window.__logoSvg=svg;
      return Promise.resolve({method:'download'});
    };
    window.HandballExport.saveCanvasPng=(canvas)=>{
      window.__logoPng=canvas.toDataURL('image/png');
      return Promise.resolve({method:'download'});
    };
  });
  await page.locator('#svgBtn').click();
  const svg=await page.evaluate(()=>window.__logoSvg);
  expect(svg).toContain('<image href="data:image/png;base64,');
  expect(svg).toContain('opacity="0.6"');
  expect(svg).toContain('rotate(30)');
  await page.locator('#pngBtn').click();
  await expect.poll(()=>page.evaluate(()=>window.__logoPng?.startsWith('data:image/png;base64,')||false)).toBe(true);

  await page.locator('#courtMode').selectOption('full');
  const full=await project(page);
  expect(full.cellCourts[0].logo.src).toBe(saved.cellCourts[0].logo.src);
  expect(full.cellCourts[0].mode).toBe('full');
  await page.locator('#svgBtn').click();
  const fullSvg=await page.evaluate(()=>window.__logoSvg);
  expect(fullSvg).toContain('<image href="data:image/png;base64,');
});

test('one logo per storyboard cell, duplicate, replace, delete, undo/redo and project reload',async({page})=>{
  await page.goto('/');
  await page.locator('#layoutGrid').selectOption('2x1');
  const red=await png(page,'#e50000');
  const green=await png(page,'#00cb11');

  await setLogoFile(page,red);
  const first=await project(page);
  expect(first.cellCourts[0].logo).not.toBeNull();
  expect(first.cellCourts[1].logo).toBeNull();

  await page.locator('#duplicateCellBtn').click();
  await expect(page.locator('#activeCellSelect')).toHaveValue('1');
  const duplicated=await project(page);
  expect(duplicated.cellCourts[0].logo).toEqual(duplicated.cellCourts[1].logo);

  await setLogoFile(page,green);
  const replaced=await project(page);
  expect(replaced.cellCourts[0].logo.src).toBe(first.cellCourts[0].logo.src);
  expect(replaced.cellCourts[1].logo.src).not.toBe(first.cellCourts[0].logo.src);
  expect(replaced.cellCourts.filter(x=>x.logo)).toHaveLength(2);

  await page.locator('#courtLogoPanel summary').click();
  await page.locator('#logoRemoveBtn').click();
  const removed=await project(page);
  expect(removed.cellCourts[1].logo).toBeNull();
  expect(removed.cellCourts[0].logo.src).toBe(first.cellCourts[0].logo.src);
  await page.locator('#undoBtn').click();
  await expect(page.locator('#logoStatus')).toContainText('Logo vorhanden');
  await page.locator('#redoBtn').click();
  await expect(page.locator('#logoStatus')).toContainText('Kein Logo');

  await page.locator('#jsonFile').setInputFiles({
    name:'logos-per-cell.json',mimeType:'application/json',
    buffer:Buffer.from(JSON.stringify(replaced))
  });
  await expect(page.locator('#activeCellSelect')).toHaveValue('1');
  expect((await project(page)).cellCourts.filter(x=>x.logo)).toHaveLength(2);
  await page.locator('#activeCellSelect').selectOption('0');
  await expect(page.locator('#logoStatus')).toContainText('Logo vorhanden');
});

test('mobile upload and controls work, clean SVG is rasterized, invalid input is rejected',async({page})=>{
  await page.setViewportSize({width:390,height:844});
  await page.goto('/');
  await page.locator('#mobileSettingsBtn').click();
  await expect(page.locator('#mLogoUploadBtn')).toBeVisible();

  const svg='<svg xmlns="http://www.w3.org/2000/svg" width="100" height="50">'+
    '<script>alert("unsafe")</script><rect width="100" height="50" fill="#2773dd"/></svg>';
  await setLogoFile(page,Buffer.from(svg),'team-logo.svg','image/svg+xml');
  const imported=await project(page);
  expect(imported.cellCourts[0].logo.src).toMatch(/^data:image\/png;base64,/);
  expect(imported.cellCourts[0].logo.aspect).toBeCloseTo(2);
  await changeLogo(page,'#mLogoOpacity',70);
  await changeLogo(page,'#mLogoSize',35);
  await changeLogo(page,'#mLogoRotation',45);
  const modified=await project(page);
  expect(modified.cellCourts[0].logo).toMatchObject({opacity:0.7,size:0.35,rotation:45});
  await page.locator('#mLogoRemoveBtn').click();
  await expect(page.locator('#mLogoStatus')).toContainText('Kein Logo');

  await page.locator('#logoFile').setInputFiles({
    name:'not-an-image.svg',mimeType:'image/svg+xml',
    buffer:Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><foreignObject/></svg>')
  });
  // Sanitizing an SVG that consists only of unsupported elements yields a
  // blank, safe image. Regardless, no executable markup may enter the project.
  const after=await project(page);
  expect(JSON.stringify(after)).not.toContain('foreignObject');

  await page.locator('#jsonFile').setInputFiles({
    name:'unsafe-logo.json',mimeType:'application/json',
    buffer:Buffer.from(JSON.stringify({version:109,objects:[],court:{
      mode:'half',theme:'gray',logo:{src:'javascript:alert(1)',aspect:1,x:.5,y:.5,size:.3}
    }}))
  });
  await expect(page.locator('#mLogoStatus')).toContainText('Kein Logo');
});

test('legacy projects without logos load and default to no logo',async({page})=>{
  await page.goto('/');
  await page.locator('#jsonFile').setInputFiles({
    name:'legacy.json',mimeType:'application/json',
    buffer:Buffer.from(JSON.stringify({version:89,objects:[],court:{mode:'half',theme:'gray'}}))
  });
  const result=await project(page);
  expect(result.cellCourts[0].logo).toBeNull();
});
