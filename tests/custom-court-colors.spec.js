const {test,expect} = require('@playwright/test');
const {installRenderCapture} = require('./render-helpers.cjs');
const {measureCourt} = require('./court-helpers.cjs');

const colors = {outer:'#115577',half:'#eebb22',centerRight:'#cc55aa',centerLeft:'#4488cc'};
const suffix = {outer:'Outer',half:'Half',centerRight:'CenterRight',centerLeft:'CenterLeft'};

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
  // On narrow screens the desktop button is hidden, but its save handler is shared.
  await page.locator('#jsonSaveBtn').evaluate(button=>button.click());
  await expect.poll(()=>page.evaluate(()=>window.__customSaved.length)).toBe(1);
  return page.evaluate(()=>window.__customSaved[0]);
}

test('Custom Design offers paired outer and half colors with independent central sectors in canvas and SVG', async({page})=>{
  await page.addInitScript(installRenderCapture);
  await page.goto('/');
  await expect(page.locator('#customCourtSectorColors')).toBeHidden();
  await page.locator('#courtTheme').selectOption('custom');
  await expect(page.locator('#customCourtSectorColors')).toBeVisible();
  await expect(page.locator('#customCourtSectorColors input[id^="customSector"][type=color]')).toHaveCount(4);
  await expect(page.locator('#customCourtSectorColors input[type=color]')).toHaveCount(18);
  await expect(page.locator('#customCourtSectorColors input[data-format=hex]')).toHaveCount(18);
  await expect(page.locator('#customCourtSectorColors input[data-format=rgb]')).toHaveCount(18);
  await setColors(page);
  const stored=await saveProject(page);
  expect(stored.cellCourts[0].customSectorColors).toEqual(colors);
  const rendered=await page.evaluate(measureCourt);
  const fills=rendered.filter(x=>x[0]==='set'&&x[1]==='fillStyle').map(x=>x[2]);
  for(const value of Object.values(colors))expect(fills).toContain(value);
  const palette=await page.evaluate(()=>window.__renderers.court.resolveCourtTheme({
    theme:'custom',customSectorColors:{outer:'#115577',half:'#eebb22',centerRight:'#cc55aa',centerLeft:'#4488cc'}
  }).sector);
  expect(palette).toEqual([colors.outer,colors.half,colors.centerRight,colors.centerLeft,colors.half,colors.outer]);
  const svg=await page.evaluate(()=>window.__renderers.svg.svgCourt());
  for(const [key,value] of Object.entries(colors))
    expect((svg.match(new RegExp('fill="'+value+'"','g'))||[]).length).toBe(key.startsWith('center')?1:2);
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
    outer:'#d9e1ec',half:'#b9c6d9',centerRight:'#112233',centerLeft:'#112233'
  });
});

test('all court colors accept synced HEX and RGB and apply to both Canvas and SVG',async({page})=>{
  await page.addInitScript(installRenderCapture);
  await page.goto('/');
  await page.locator('#courtTheme').selectOption('custom');
  await page.locator('#customCourtSectorColors').evaluate(el=>el.open=true);

  await page.locator('#customAreaHex').fill('#A1B2C3');
  await page.locator('#customAreaHex').press('Tab');
  await expect(page.locator('#customArea')).toHaveValue('#a1b2c3');
  await expect(page.locator('#customAreaRgb')).toHaveValue('161, 178, 195');

  await page.locator('#customSixLineRgb').fill('12, 34, 56');
  await page.locator('#customSixLineRgb').press('Tab');
  await expect(page.locator('#customSixLineHex')).toHaveValue('#0C2238');
  await expect(page.locator('#mCustomSixLineRgb')).toHaveValue('12, 34, 56');

  await page.locator('#customNineLineHex').fill('336699');
  await page.locator('#customNineLineHex').press('Tab');
  await page.locator('#customSevenLineHex').fill('#CC3322');
  await page.locator('#customSevenLineHex').press('Tab');
  await page.locator('#customFourLineHex').fill('#EECC00');
  await page.locator('#customFourLineHex').press('Tab');
  await page.locator('#customLineHex').fill('#151515');
  await page.locator('#customLineHex').press('Tab');
  await page.locator('#customGoalHex').fill('#660099');
  await page.locator('#customGoalHex').press('Tab');
  await page.locator('#customGoalFillHex').fill('#AABBCC');
  await page.locator('#customGoalFillHex').press('Tab');
  await page.locator('#customArea2Hex').fill('#551144');
  await page.locator('#customArea2Hex').press('Tab');
  await page.locator('#customFloorHex').fill('#DDDDDD');
  await page.locator('#customFloorHex').press('Tab');
  await page.locator('#customGridHex').fill('#ABABAB');
  await page.locator('#customGridHex').press('Tab');
  await page.locator('#customCenterFillHex').fill('#44AA55');
  await page.locator('#customCenterFillHex').press('Tab');
  await page.locator('#customCenterLineHex').fill('#0055AA');
  await page.locator('#customCenterLineHex').press('Tab');
  await page.locator('#customCenterMidlineHex').fill('#AA5500');
  await page.locator('#customCenterMidlineHex').press('Tab');

  const saved=await saveProject(page);
  const fields=saved.court.customCourtColors;
  expect(fields).toMatchObject({
    floor:'#dddddd',area:'#a1b2c3',area2:'#551144',line:'#151515',
    sixLine:'#0c2238',nineLine:'#336699',sevenLine:'#cc3322',fourLine:'#eecc00',
    centerLine:'#aa5500',goal:'#660099',goalFill:'#aabbcc',
    center:'#0055aa',centerFill:'#44aa55',grid:'#ababab'
  });
  const commands=await page.evaluate(measureCourt);
  const fillStyles=commands.filter(x=>x[0]==='set'&&x[1]==='fillStyle').map(x=>x[2]);
  const strokeStyles=commands.filter(x=>x[0]==='set'&&x[1]==='strokeStyle').map(x=>x[2]);
  for(const name of ['floor','area','area2','goalFill'])
    expect(fillStyles, name).toContain(fields[name]);
  for(const name of ['line','sixLine','nineLine','sevenLine','fourLine','goal'])
    expect(strokeStyles, name).toContain(fields[name]);
  await page.locator('#courtMode').selectOption('full');
  await page.locator('#gridVisible').check();
  const full=await page.evaluate(measureCourt);
  const fullFills=full.filter(x=>x[0]==='set'&&x[1]==='fillStyle').map(x=>x[2]);
  const fullStrokes=full.filter(x=>x[0]==='set'&&x[1]==='strokeStyle').map(x=>x[2]);
  expect(fullFills).toContain(fields.centerFill);
  expect(fullStrokes).toEqual(expect.arrayContaining([fields.center,fields.centerLine,fields.grid]));

  const svg=await page.evaluate(()=>window.__renderers.svg.svgCourt());
  expect(svg).toContain('fill="'+fields.goalFill+'"');
  expect(svg).toContain('fill="'+fields.area+'"');
  expect(svg).toContain('fill="'+fields.centerFill+'"');
  expect(svg).toContain('stroke="'+fields.sixLine+'"');
  expect(svg).toContain('stroke="'+fields.nineLine+'"');
  expect(svg).toContain('stroke="'+fields.sevenLine+'"');
  expect(svg).toContain('stroke="'+fields.fourLine+'"');
  expect(svg).toContain('stroke="'+fields.centerLine+'"');
  expect(svg).toContain('stroke="'+fields.grid+'"');
});

test('rejects invalid RGB and HEX input without corrupting saved colors',async({page})=>{
  await page.goto('/');
  await page.locator('#courtTheme').selectOption('custom');
  await page.locator('#customCourtSectorColors').evaluate(el=>el.open=true);
  await page.locator('#customAreaRgb').fill('300, 20, 10');
  await expect(page.locator('#customAreaRgb')).toHaveAttribute('aria-invalid','true');
  await page.locator('#customAreaRgb').press('Tab');
  await expect(page.locator('#customAreaRgb')).toHaveValue('154, 154, 154');
  await page.locator('#customLineHex').fill('#notHEX');
  await expect(page.locator('#customLineHex')).toHaveAttribute('aria-invalid','true');
  await page.locator('#customLineHex').press('Tab');
  await expect(page.locator('#customLineHex')).toHaveValue('#4F4F4F');
  const stored=await saveProject(page);
  expect(stored.court.customCourtColors.area).toBe('#9a9a9a');
  expect(stored.court.customCourtColors.line).toBe('#4f4f4f');
});

test('non-sector colors stay independent between storyboard cells, and survive import and undo',async({page})=>{
  await page.goto('/');
  await page.locator('#layoutGrid').selectOption('2x1');
  await page.locator('#courtTheme').selectOption('custom');
  await page.locator('#customCourtSectorColors').evaluate(el=>el.open=true);
  await page.locator('#customAreaHex').fill('#336699');
  await page.locator('#customAreaHex').press('Tab');
  await page.locator('#duplicateCellBtn').click();
  await expect(page.locator('#activeCellSelect')).toHaveValue('1');
  await page.locator('#customCourtSectorColors').evaluate(el=>el.open=true);
  await page.locator('#customAreaHex').fill('#CC3300');
  await page.locator('#customAreaHex').press('Tab');
  const changed=await saveProject(page);
  expect(changed.cellCourts[0].customCourtColors.area).toBe('#336699');
  expect(changed.cellCourts[1].customCourtColors.area).toBe('#cc3300');
  await page.locator('#undoBtn').click();
  await expect(page.locator('#customAreaHex')).toHaveValue('#336699');
  await page.locator('#redoBtn').click();
  await expect(page.locator('#customAreaHex')).toHaveValue('#CC3300');
  await page.locator('#jsonFile').setInputFiles({
    name:'custom-all-colors.json',mimeType:'application/json',
    buffer:Buffer.from(JSON.stringify(changed))
  });
  await expect(page.locator('#customAreaHex')).toHaveValue('#CC3300');
  await page.locator('#activeCellSelect').selectOption('0');
  await expect(page.locator('#customAreaHex')).toHaveValue('#336699');
});

test('middle sectors accept independent RGB/HEX and survive undo, redo, duplicate, import',async({page})=>{
  await page.goto('/');
  await page.locator('#layoutGrid').selectOption('2x1');
  await page.locator('#courtTheme').selectOption('custom');
  await page.locator('#customCourtSectorColors').evaluate(el=>el.open=true);
  await page.locator('#customSectorCenterRightHex').fill('#AABBCC');
  await page.locator('#customSectorCenterRightHex').press('Tab');
  await page.locator('#customSectorCenterLeftRgb').fill('12, 34, 56');
  await page.locator('#customSectorCenterLeftRgb').press('Tab');
  await expect(page.locator('#customSectorCenterRightRgb')).toHaveValue('170, 187, 204');
  await expect(page.locator('#customSectorCenterLeftHex')).toHaveValue('#0C2238');
  const first=await saveProject(page);
  expect(first.court.customSectorColors).toMatchObject({
    centerRight:'#aabbcc',centerLeft:'#0c2238'
  });
  await page.locator('#duplicateCellBtn').click();
  const copied=await saveProject(page);
  expect(copied.cellCourts[1].customSectorColors).toEqual(copied.cellCourts[0].customSectorColors);
  await page.locator('#customSectorCenterLeftHex').fill('#445566');
  await page.locator('#customSectorCenterLeftHex').press('Tab');
  await expect(page.locator('#customSectorCenterRightHex')).toHaveValue('#AABBCC');
  await page.locator('#undoBtn').click();
  await expect(page.locator('#customSectorCenterLeftHex')).toHaveValue('#0C2238');
  await page.locator('#redoBtn').click();
  await expect(page.locator('#customSectorCenterLeftHex')).toHaveValue('#445566');
  const changed=await saveProject(page);
  expect(changed.cellCourts[0].customSectorColors.centerLeft).toBe('#0c2238');
  expect(changed.cellCourts[1].customSectorColors.centerLeft).toBe('#445566');
  await page.locator('#jsonFile').setInputFiles({
    name:'different-middle-sectors.json',mimeType:'application/json',
    buffer:Buffer.from(JSON.stringify(changed))
  });
  await expect(page.locator('#customSectorCenterLeftHex')).toHaveValue('#445566');
  await page.locator('#activeCellSelect').selectOption('0');
  await expect(page.locator('#customSectorCenterLeftHex')).toHaveValue('#0C2238');
});
