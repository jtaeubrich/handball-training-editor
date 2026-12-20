const {test,expect}=require('@playwright/test');

const design={
  format:'handball-court-design',version:1,name:'HVNB Mobil',
  customSectorColors:{outer:'#a8a89e',half:'#e3b8b2',centerRight:'#c40d3d',centerLeft:'#3c4544'},
  customCourtColors:{
    floor:'#ffffff',area:'#e3b8b2',area2:'#a8a89e',
    line:'#3c4544',sixLine:'#3c4544',nineLine:'#c40d3d',
    sevenLine:'#3c4544',fourLine:'#3c4544',centerLine:'#3c4544',
    goal:'#3c4544',goalFill:'#ffffff',center:'#3c4544',
    centerFill:'#e3b8b2',grid:'#a8a89e'
  },
  sectorOpacityPercent:100,gridVisible:false
};

async function storedObjects(page) {
  // Obtain the public project snapshot instead of reading private editor internals.
  await page.evaluate(()=>{
    window.__mobilePanExports=[];
    window.showSaveFilePicker=async options=>({
      name:options.suggestedName,
      createWritable:async()=>({
        write:async blob=>window.__mobilePanExports.push(JSON.parse(await blob.text())),
        close:async()=>{}
      })
    });
  });
  await page.locator('#jsonSaveBtn').evaluate(button=>button.click());
  await expect.poll(()=>page.evaluate(()=>window.__mobilePanExports.length)).toBe(1);
  return page.evaluate(()=>JSON.stringify(window.__mobilePanExports[0].objects));
}

test.describe('mobile Custom Design return and view movement',()=>{
  test.use({viewport:{width:390,height:844}});

  test('restores fixed toolbar and canvas after importing design in the mobile settings sheet',async({page})=>{
    await page.goto('/');
    await page.locator('#mobileSettingsBtn').click();
    await expect(page.locator('#mobileSettingsSheet')).toHaveClass(/open/);
    await page.locator('#mCourtTheme').selectOption('custom');
    await page.locator('#mCustomCourtSectorColors').evaluate(el=>el.open=true);
    await page.locator('#mCustomDesignName').focus();
    await page.locator('#customDesignFile').setInputFiles({
      name:'hvnb-custom-design.json',
      mimeType:'application/json',
      buffer:Buffer.from(JSON.stringify(design))
    });

    await expect(page.locator('#mobileSettingsSheet')).not.toHaveClass(/open/);
    await expect(page.locator('#mobileSettingsSheet')).not.toBeVisible();
    await expect(page.locator('.mobile-topbar')).toBeVisible();
    await expect(page.locator('#mobilePanBtn')).toBeVisible();
    await expect(page.locator('#courtTheme')).toHaveValue('custom');
    await expect(page.locator('#customDesignName')).toHaveValue('HVNB Mobil');
    const bounds=await page.evaluate(()=>{
      const topbar=document.querySelector('.mobile-topbar').getBoundingClientRect();
      const main=document.querySelector('main').getBoundingClientRect();
      const bottomNav=document.querySelector('aside').getBoundingClientRect();
      const v=window.visualViewport;
      return {
        topbarOnScreen:topbar.top>=0&&topbar.bottom<=window.innerHeight,
        mainBelowTopbar:main.top>=topbar.bottom-2,
        mainAboveBottomNav:main.bottom<=bottomNav.top+2,
        viewportNotHorizontallyOffset:Math.abs(v?.offsetLeft||0)<3,
        windowAtTop:window.scrollY===0,
        canvasScrollAtTop:document.querySelector('main').scrollTop===0
      };
    });
    expect(bounds).toEqual({
      topbarOnScreen:true,mainBelowTopbar:true,mainAboveBottomNav:true,
      viewportNotHorizontallyOffset:true,windowAtTop:true,canvasScrollAtTop:true
    });
  });

  test('the View button pans the image upward with one finger without changing drawing objects',async({page})=>{
    await page.goto('/');
    await page.locator('#zoomRange').evaluate(el=>{
      el.value='160';el.dispatchEvent(new Event('input',{bubbles:true}));
    });
    await expect(page.locator('#mobilePanBtn')).toBeVisible();
    await page.locator('#mobilePanBtn').click();
    await expect(page.locator('#mobilePanBtn')).toHaveAttribute('aria-pressed','true');

    const before=await page.evaluate(()=>{
      const main=document.querySelector('main');
      main.scrollTop=0;main.scrollLeft=0;
      return {height:main.scrollHeight,viewport:main.clientHeight};
    });
    expect(before.height).toBeGreaterThan(before.viewport+50);
    const beforeObjects=await storedObjects(page);

    const r=await page.locator('#c').boundingBox();
    expect(r).not.toBeNull();
    const x=Math.min(Math.max(r.x+80,30),340);
    const y=450;
    // Touch starts directly on the drawing canvas, not just its margins.
    for(const [type,clientY] of [['pointerdown',y],['pointermove',y-115],['pointerup',y-115]]){
      await page.locator('#c').dispatchEvent(type,{
        bubbles:true,cancelable:true,isPrimary:true,pointerType:'touch',
        pointerId:41,clientX:x,clientY
      });
    }
    const afterScroll=await page.locator('main').evaluate(el=>el.scrollTop);
    expect(afterScroll).toBeGreaterThan(50);
    expect(await storedObjects(page)).toBe(beforeObjects);
    await page.locator('#mobileSelectBtn').click();
    await expect(page.locator('#mobilePanBtn')).toHaveAttribute('aria-pressed','false');
    await expect(page.locator('#mobileSelectBtn')).toHaveClass(/active/);
  });

  test('Custom Design form fields cannot trigger small-text focus zoom on iPhone',async({page})=>{
    await page.goto('/');
    await page.locator('#mobileSettingsBtn').click();
    await page.locator('#mCourtTheme').selectOption('custom');
    await page.locator('#mCustomCourtSectorColors').evaluate(el=>el.open=true);
    for(const selector of [
      '#mCustomDesignName','#mCustomSectorOuterHex','#mCustomSectorCenterLeftRgb',
      '#mCustomGoalFillHex'
    ]){
      const size=await page.locator(selector).evaluate(el=>parseFloat(getComputedStyle(el).fontSize));
      expect(size,selector).toBeGreaterThanOrEqual(16);
    }
    await page.locator('#mobileSettingsClose').click();
    await expect(page.locator('.mobile-topbar')).toBeVisible();
  });
});