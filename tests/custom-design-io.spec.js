const {test,expect}=require('@playwright/test');
const {readFile}=require('node:fs/promises');

async function fullProject(page){
  await page.evaluate(()=>{
    window.__designProjectSaves=[];
    window.showSaveFilePicker=async options=>({
      name:options.suggestedName,
      createWritable:async()=>({
        write:async blob=>window.__designProjectSaves.push(JSON.parse(await blob.text())),
        close:async()=>{}
      })
    });
  });
  await page.locator('#jsonSaveBtn').evaluate(button=>button.click());
  await expect.poll(()=>page.evaluate(()=>window.__designProjectSaves.length)).toBeGreaterThan(0);
  return page.evaluate(()=>window.__designProjectSaves.at(-1));
}
async function setColor(page,id,color){
  await page.locator(id).evaluate((input,value)=>{
    input.value=value;
    input.dispatchEvent(new Event('input',{bubbles:true}));
    input.dispatchEvent(new Event('change',{bubbles:true}));
  },color);
}
async function exportedDesign(page,button='#customDesignSaveBtn'){
  const awaited=page.waitForEvent('download');
  await page.locator(button).click();
  const file=await awaited;
  const data=JSON.parse(await readFile(await file.path(),'utf8'));
  return {data,name:file.suggestedFilename()};
}
async function importDesign(page,data,name='court-design.json'){
  await page.locator('#customDesignFile').setInputFiles({
    name,mimeType:'application/json',buffer:Buffer.from(typeof data==='string'?data:JSON.stringify(data))
  });
}
async function imageData(page){
  return page.evaluate(()=>{
    const canvas=document.createElement('canvas');canvas.width=20;canvas.height=10;
    const c=canvas.getContext('2d');c.fillStyle='#ff0000';c.fillRect(0,0,20,10);
    return canvas.toDataURL('image/png');
  });
}

test('standalone Custom Design JSON round trip exports every color, opacity, grid and name without modifying other settings',async({page})=>{
  await page.goto('/');
  await page.locator('#layoutGrid').selectOption('2x1');
  await page.locator('#courtTheme').selectOption('custom');
  await page.locator('#customCourtSectorColors').evaluate(el=>el.open=true);

  await page.locator('#customDesignName').fill('Meine Halle 2026');
  await page.locator('#customDesignName').press('Tab');
  await setColor(page,'#customSectorCenterRight','#11aacc');
  await setColor(page,'#customSectorCenterLeft','#dd2200');
  await setColor(page,'#customGoalFill','#77aa11');
  await setColor(page,'#customNineLine','#125588');
  await page.locator('#sectorOpacity').fill('65');
  await page.locator('#gridVisible').check();
  await page.locator('#courtRotation').selectOption('90');

  const {data,name}=await exportedDesign(page);
  expect(name).toBe('handball-design-meine-halle-2026.json');
  expect(data).toMatchObject({
    format:'handball-court-design',version:1,name:'Meine Halle 2026',
    sectorOpacityPercent:65,gridVisible:true,
    customSectorColors:{centerRight:'#11aacc',centerLeft:'#dd2200'},
    customCourtColors:{goalFill:'#77aa11',nineLine:'#125588'}
  });
  expect(Object.keys(data.customSectorColors)).toHaveLength(4);
  expect(Object.keys(data.customCourtColors)).toHaveLength(14);
  expect(data).not.toHaveProperty('objects');
  expect(data).not.toHaveProperty('layout');
  expect(data).not.toHaveProperty('logo');
  expect(data).not.toHaveProperty('rotation');

  const before=await fullProject(page);
  expect(before.layout.cols).toBe(2);

  await page.locator('#courtTheme').selectOption('blue');
  await page.locator('#gridVisible').uncheck();
  await page.locator('#sectorOpacity').fill('40');
  await importDesign(page,data);
  await expect(page.locator('#courtTheme')).toHaveValue('custom');
  await expect(page.locator('#customDesignName')).toHaveValue('Meine Halle 2026');
  await expect(page.locator('#customSectorCenterRight')).toHaveValue('#11aacc');
  await expect(page.locator('#customSectorCenterLeft')).toHaveValue('#dd2200');
  await expect(page.locator('#customGoalFill')).toHaveValue('#77aa11');
  await expect(page.locator('#customNineLine')).toHaveValue('#125588');
  await expect(page.locator('#sectorOpacity')).toHaveValue('65');
  await expect(page.locator('#gridVisible')).toBeChecked();
  const after=await fullProject(page);
  expect(after.layout).toEqual(before.layout);
  expect(after.cellCourts[0].rotation).toBe(90);
  expect(after.cellCourts[0].customDesignName).toBe('Meine Halle 2026');
  expect(after.objects).toEqual(before.objects);
  expect(after.cellCourts[1]).toEqual(before.cellCourts[1]);
  await page.locator('#undoBtn').click();
  await expect(page.locator('#courtTheme')).toHaveValue('blue');
  await page.locator('#redoBtn').click();
  await expect(page.locator('#courtTheme')).toHaveValue('custom');
});

test('importing Custom Design changes only active cell, never existing logo, objects or unrelated cell',async({page})=>{
  await page.goto('/');
  await page.locator('#layoutGrid').selectOption('2x1');
  const redPng=await imageData(page);
  await page.locator('#jsonFile').setInputFiles({
    name:'existing-project.json',mimeType:'application/json',
    buffer:Buffer.from(JSON.stringify({
      version:109,objects:[{kind:'symbol',type:'attacker',x:200,y:200,size:40,color:'#111111',width:2}],
      layout:{cols:2,rows:1,activeCell:1},
      cellCourts:[
        {mode:'half',theme:'orange'},
        {mode:'half',theme:'gray',rotation:180,logo:{
          src:redPng,aspect:2,x:.4,y:.6,size:.3,opacity:1,rotation:0
        }}
      ]
    }))
  });
  await expect(page.locator('#activeCellSelect')).toHaveValue('1');
  const before=await fullProject(page);
  expect(before.cellCourts[1].logo).not.toBeNull();

  const data={
    format:'handball-court-design',version:1,name:'Gegnerdesign',
    customSectorColors:{outer:'#111111',half:'#222222',centerRight:'#333333',centerLeft:'#444444'},
    customCourtColors:{
      floor:'#100000',area:'#200000',area2:'#300000',line:'#400000',sixLine:'#500000',
      nineLine:'#600000',sevenLine:'#700000',fourLine:'#800000',centerLine:'#900000',
      goal:'#a00000',goalFill:'#b00000',center:'#c00000',centerFill:'#d00000',grid:'#e00000'
    },sectorOpacityPercent:55,gridVisible:true
  };
  await importDesign(page,data);
  await expect(page.locator('#customDesignName')).toHaveValue('Gegnerdesign');
  const after=await fullProject(page);
  expect(after.cellCourts[0]).toEqual(before.cellCourts[0]);
  expect(after.cellCourts[1].logo).toEqual(before.cellCourts[1].logo);
  expect(after.cellCourts[1].rotation).toBe(180);
  expect(after.cellCourts[1].theme).toBe('custom');
  expect(after.objects).toEqual(before.objects);
  await page.locator('#activeCellSelect').selectOption('0');
  await expect(page.locator('#courtTheme')).toHaveValue('orange');
  await page.locator('#activeCellSelect').selectOption('1');
  // Programmatic select-option updates can skip a change event after the selector
  // has been reconstructed; explicitly exercise the normal change handler.
  await page.locator('#activeCellSelect').dispatchEvent('change');
  const checkpoint=await fullProject(page);
  expect({
    activeCell:checkpoint.layout.activeCell,
    firstName:checkpoint.cellCourts[0].customDesignName,
    secondName:checkpoint.cellCourts[1].customDesignName,
    uiName:await page.locator('#customDesignName').inputValue(),
    theme:await page.locator('#courtTheme').inputValue()
  }).toEqual({activeCell:1,firstName:'Mein Design',secondName:'Gegnerdesign',uiName:'Gegnerdesign',theme:'custom'});

  // Standalone design documents must not be interpreted as whole projects.
  const snapshot=await fullProject(page);
  await importDesign(page,{...data,customSectorColors:{...data.customSectorColors,half:'not-color'}});
  await expect(page.locator('#customDesignStatus')).toContainText('konnte nicht geladen');
  expect(await fullProject(page)).toEqual(snapshot);
});

test('rejects invalid format, unsupported version, malformed JSON and oversize without changing current design',async({page})=>{
  await page.goto('/');
  await page.locator('#courtTheme').selectOption('custom');
  await setColor(page,'#customSectorCenterLeft','#123abc');
  const before=await fullProject(page);
  const samples=[
    '{not-json',
    JSON.stringify({format:'handball-court-design',version:2}),
    JSON.stringify({version:109,objects:[],court:before.court}),
    ' '.repeat(33000)
  ];
  for(const sample of samples){
    await importDesign(page,sample);
    await expect(page.locator('#customDesignStatus')).toContainText('konnte nicht geladen');
    expect((await fullProject(page)).cellCourts).toEqual(before.cellCourts);
  }
  await expect(page.locator('#customSectorCenterLeft')).toHaveValue('#123abc');
});

test('mobile Custom Design save and import synchronize native settings and preserve separate project',async({page})=>{
  await page.setViewportSize({width:390,height:844});
  await page.goto('/');
  await page.locator('#mobileSettingsBtn').click();
  await page.locator('#mCourtTheme').selectOption('custom');
  await expect(page.locator('#mCustomCourtSectorColors')).toBeVisible();
  await page.locator('#mCustomCourtSectorColors').evaluate(el=>el.open=true);
  await page.locator('#mCustomDesignName').fill('Mobil Test');
  await page.locator('#mCustomDesignName').press('Tab');
  await setColor(page,'#mCustomSectorCenterLeft','#55aa77');
  await setColor(page,'#mCustomGoalFill','#bb22aa');
  const {data,name}=await exportedDesign(page,'#mCustomDesignSaveBtn');
  expect(name).toBe('handball-design-mobil-test.json');
  expect(data.customSectorColors.centerLeft).toBe('#55aa77');
  await page.locator('#mCourtTheme').selectOption('gray');
  await importDesign(page,data);
  await expect(page.locator('#mCourtTheme')).toHaveValue('custom');
  await expect(page.locator('#mCustomSectorCenterLeft')).toHaveValue('#55aa77');
  await expect(page.locator('#mCustomGoalFill')).toHaveValue('#bb22aa');
  await expect(page.locator('#mCustomDesignName')).toHaveValue('Mobil Test');
  await expect(page.locator('#mCustomDesignStatus')).toContainText('geladen');
  await expect(page.locator('#customDesignStatus')).toContainText('geladen');
});
