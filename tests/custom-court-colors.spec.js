const {test,expect} = require('@playwright/test');
const {installRenderCapture} = require('./render-helpers.cjs');
const {measureCourt} = require('./court-helpers.cjs');

const colors = {outer:'#115577',half:'#eebb22',center:'#cc55aa'};
const suffix = {outer:'Outer',half:'Half',center:'Center'};

async function setColors(page,prefix='custom') {
  for(const [key,value] of Object.entries(colors)){
    await page.locator('#'+prefix+'Sector'+suffix[key]).evaluate((input,color)=>{
      input.value=color;
      input.dispatchEvent(new Event('input',{bubbles:true}));
      input.dispatchEvent(new Event('change',{bubbles:true}));
    },value);
  }
}
async function saveProject(page) {
  await page.evaluate(()=>{
    window.__customSaved=[];
    window.showSaveFilePicker=async options=>({
      name:options.suggestedName,
      createWritable:async()=>({
        write:async blob=>window.__customSaved.push(JSON.parse(await blob.text())),
        close:async()=>{}
      })
    });
  });
  await page.locator('#jsonSaveBtn').click();
  await expect.poll(()=>page.evaluate(()=>window.__customSaved.length)).toBe(1);
  return page.evaluate(()=>window.__customSaved[0]);
}

test('Custom Design offers three mirrored sector colors in canvas and SVG', async({page})=>{
  await page.addInitScript(installRenderCapture);
  await page.goto('/');
  await expect(page.locator('#customCourtSectorColors')).toBeHidden();
  await page.locator('#courtTheme').selectOption('custom');
  await expect(page.locator('#customCourtSectorColors')).toBeVisible();
  await expect(page.locator('#customCourtSectorColors input[type=color]')).toHaveCount(3);
  await setColors(page);
  const stored=await saveProject(page);
  expect(stored.cellCourts[0].customSectorColors).toEqual(colors);
  const rendered=await page.evaluate(measureCourt);
  const fills=rendered.filter(x=>x[0]==='set'&&x[1]==='fillStyle').map(x=>x[2]);
  for(const value of Object.values(colors))expect(fills).toContain(value);
  const palette=await page.evaluate(()=>window.__renderers.court.resolveCourtTheme({
    theme:'custom',customSectorColors:{outer:'#115577',half:'#eebb22',center:'#cc55aa'}
  }).sector);
  expect(palette).toEqual([colors.outer,colors.half,colors.center,colors.center,colors.half,colors.outer]);
  const svg=await page.evaluate(()=>window.__renderers.svg.svgCourt());
  for(const value of Object.values(colors))
    expect((svg.match(new RegExp('fill="'+value+'"','g'))||[]).length).toBe(2);
});

test('Custom colors are independent per storyboard cell and survive undo, redo and project import',async({page})=>{
  await page.goto('/');
  await page.locator('#layoutGrid').selectOption('2x1');
  await page.locator('#courtTheme').selectOption('custom');
  await setColors(page);
  await page.locator('#duplicateCellBtn').click();
  await expect(page.locator('#activeCellSelect')).toHaveValue('1');
  const copied=await saveProject(page);
  expect(copied.cellCourts).toHaveLength(2);
  expect(copied.cellCourts[0].customSectorColors).toEqual(colors);
  expect(copied.cellCourts[1].customSectorColors).toEqual(colors);
  await page.locator('#customSectorOuter').evaluate(input=>{
    input.value='#123abc';
    input.dispatchEvent(new Event('change',{bubbles:true}));
  });
  await expect(page.locator('#customSectorOuter')).toHaveValue('#123abc');
  await page.locator('#undoBtn').click();
  await expect(page.locator('#customSectorOuter')).toHaveValue(colors.outer);
  await page.locator('#redoBtn').click();
  await expect(page.locator('#customSectorOuter')).toHaveValue('#123abc');
  const latest=await saveProject(page);
  expect(latest.cellCourts[0].customSectorColors.outer).toBe(colors.outer);
  expect(latest.cellCourts[1].customSectorColors.outer).toBe('#123abc');
  await page.locator('#courtTheme').selectOption('orange');
  await page.locator('#jsonFile').setInputFiles({
    name:'custom-court.json',mimeType:'application/json',
    buffer:Buffer.from(JSON.stringify(latest))
  });
  await expect(page.locator('#courtTheme')).toHaveValue('custom');
  await expect(page.locator('#customSectorOuter')).toHaveValue('#123abc');
  await page.locator('#activeCellSelect').selectOption('0');
  await expect(page.locator('#customSectorOuter')).toHaveValue(colors.outer);
});

test('Mobile Custom Design uses same colors as desktop and keeps them after switching preset',async({page})=>{
  await page.setViewportSize({width:390,height:844});
  await page.goto('/');
  await page.locator('#mobileSettingsBtn').click();
  await expect(page.locator('#mCourtTheme')).toBeVisible();
  await page.locator('#mCourtTheme').selectOption('custom');
  await expect(page.locator('#mCustomCourtSectorColors')).toBeVisible();
  await setColors(page,'mCustom');
  const saved=await saveProject(page);
  expect(saved.cellCourts[0].customSectorColors).toEqual(colors);
  await expect(page.locator('#customSectorHalf')).toHaveValue(colors.half);
  await page.locator('#mCourtTheme').selectOption('gray');
  await expect(page.locator('#mCustomCourtSectorColors')).toBeHidden();
  await page.locator('#mCourtTheme').selectOption('custom');
  await expect(page.locator('#mCustomSectorOuter')).toHaveValue(colors.outer);
});

test('Original presets are unchanged and invalid custom values are rejected when loading',async({page})=>{
  await page.addInitScript(installRenderCapture);
  await page.goto('/');
  for(const preset of ['gray','orange','blue']){
    await page.locator('#courtTheme').selectOption(preset);
    const result=await page.evaluate(theme=>{
      const renderer=window.__renderers.court;
      return [renderer.resolveCourtTheme({theme}).sector,renderer.courtThemes[theme].sector];
    },preset);
    expect(result[0]).toEqual(result[1]);
  }
  await page.locator('#jsonFile').setInputFiles({
    name:'invalid-court.json',mimeType:'application/json',
    buffer:Buffer.from(JSON.stringify({
      version:109,objects:[],
      court:{mode:'half',theme:'custom',
        customSectorColors:{outer:'red',half:'"><script>',center:'#112233'}}
    }))
  });
  await expect(page.locator('#courtTheme')).toHaveValue('custom');
  const saved=await saveProject(page);
  expect(saved.court.customSectorColors).toEqual({
    outer:'#d9e1ec',half:'#b9c6d9',center:'#112233'
  });
});
