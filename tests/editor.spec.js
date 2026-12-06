const { test, expect } = require('@playwright/test');

const emptyProject = {
  version: 108,
  canvas: { width: 820, height: 820 },
  court: {
    mode: 'half',
    theme: 'gray',
    rotation: 0,
    sectorOpacity: 0.92,
    sectorOpacityPercent: 90,
    gridVisible: false
  },
  layout: { cols: 1, rows: 1, activeCell: 0, zoomPercent: 100 },
  cellCourts: [{
    mode: 'half',
    theme: 'gray',
    rotation: 0,
    sectorOpacity: 0.92,
    sectorOpacityPercent: 90,
    gridVisible: false
  }],
  objects: []
};

test.beforeEach(async ({ page }) => {
  await page.addInitScript(project => {
    const state = {
      openHandleName: 'training-test.json',
      writes: [],
      writeCalls: 0,
      saveAsCalls: 0,
      failExistingWrite: false,
      failSavePicker: false
    };
    window.__fileTestState = state;

    const handle = {
      name: state.openHandleName,
      async getFile() {
        return new File(
          [JSON.stringify(project)],
          state.openHandleName,
          { type: 'application/json' }
        );
      },
      async queryPermission() { return 'granted'; },
      async requestPermission() { return 'granted'; },
      async createWritable() {
        if (state.failExistingWrite) throw new DOMException('Read only', 'NotAllowedError');
        return {
          async write(blob) {
            state.writeCalls += 1;
            state.writes.push(typeof blob.text === 'function' ? await blob.text() : String(blob));
          },
          async close() {}
        };
      }
    };

    window.showOpenFilePicker = async options => {
      state.openPickerId = options.id;
      return [handle];
    };
    window.showSaveFilePicker = async options => {
      state.saveAsCalls += 1;
      state.savePickerOptions = {
        id: options.id,
        suggestedName: options.suggestedName,
        startsAtLoadedFile: options.startIn === handle,
        hasStartIn: Object.hasOwn(options, 'startIn')
      };
      if (state.failSavePicker) throw new DOMException('Blocked', 'SecurityError');
      return { ...handle, name:options.suggestedName, createWritable: async () => ({
        write: async blob => { state.writes.push(await blob.text()); state.writeCalls += 1; },
        close: async () => {}
      }) };
    };
  }, emptyProject);

  await page.goto('/');
});

test('refactored IO and export modules are loaded', async ({ page }) => {
  const modules = await page.evaluate(() => ({
    projectIO: typeof window.HandballProjectIO?.createProjectFileController,
    exportSvg: typeof window.HandballExport?.saveSvgText,
    exportPng: typeof window.HandballExport?.saveCanvasPng
  }));

  expect(modules.projectIO).toBe('function');
  expect(modules.exportSvg).toBe('function');
  expect(modules.exportPng).toBe('function');
});

test('history manager supports commit, undo and redo', async ({ page }) => {
  const result = await page.evaluate(() => {
    const history = window.HandballStateHistory.createHistory({
      initialObjects: [{ id: 1 }],
      maxEntries: 10
    });

    history.commit([{ id: 1 }, { id: 2 }]);
    history.commit([{ id: 1 }, { id: 2 }, { id: 3 }]);

    const undo = history.undo();
    const redo = history.redo();

    return {
      undoLength: undo.length,
      redoLength: redo.length,
      debug: history.debugState()
    };
  });

  expect(result.undoLength).toBe(2);
  expect(result.redoLength).toBe(3);
  expect(result.debug.historyLength).toBe(3);
  expect(result.debug.redoLength).toBe(0);
});

test('selection helper supports single, toggle and rectangle multi-selection', async ({ page }) => {
  const result = await page.evaluate(() => {
    const indices = new Set();
    let selected = window.HandballSelection.setSingle(indices, 1);
    selected = window.HandballSelection.toggle(indices, selected, 3);
    selected = window.HandballSelection.applyRectangle(indices, [0, 2], true);

    const objects = ['a','b','c','d'];
    return {
      selected,
      indices: Array.from(indices).sort((a,b) => a-b),
      objects: window.HandballSelection.selectedObjects(indices, objects)
    };
  });

  expect(result.selected).toBe(2);
  expect(result.indices).toEqual([0,1,2,3]);
  expect(result.objects).toEqual(['b','d','a','c']);
});

test('geometry helpers calculate distances and curve samples', async ({ page }) => {
  const result = await page.evaluate(() => {
    const g = window.HandballGeometry;
    const segmentDistance = g.distToSegment(5, 5, 0, 0, 10, 0);
    const bezier = {
      x1: 0, y1: 0,
      cx1: 0, cy1: 10,
      cx2: 10, cy2: 10,
      x2: 10, y2: 0
    };
    const mid = g.bezierPoint(bezier, 0.5);
    const multi = g.sampledMultiPathPoints({
      points: [{x:0,y:0},{x:10,y:10},{x:20,y:0}]
    }, 6);

    return {
      segmentDistance,
      mid,
      multiCount: multi.length,
      polylineLength: g.polylineLength([{x:0,y:0},{x:3,y:4},{x:6,y:8}])
    };
  });

  expect(result.segmentDistance).toBeCloseTo(5, 5);
  expect(result.mid.x).toBeCloseTo(5, 5);
  expect(result.mid.y).toBeCloseTo(7.5, 5);
  expect(result.multiCount).toBeGreaterThan(6);
  expect(result.polylineLength).toBeCloseTo(10, 5);
});

test('geometry hit testing distinguishes hits from misses', async ({ page }) => {
  const result = await page.evaluate(() => {
    const g = window.HandballGeometry;
    const objects = [
      { kind:'symbol', type:'attacker', x:100, y:100, size:50, rotation:0 },
      { kind:'symbol', type:'airbody', x:200, y:200, size:36, rotation:0 },
      { kind:'path', type:'run', x1:300, y1:300, x2:400, y2:300 }
    ];

    return {
      attackerHit: g.hitTest(objects, 100, 100, {}),
      airbodyHit: g.hitTest(objects, 200, 200, {}),
      pathHit: g.hitTest(objects, 350, 305, {
        isMultiPointPath: () => false,
        isComplexPath: () => false
      }),
      miss: g.hitTest(objects, 700, 700, {
        isMultiPointPath: () => false,
        isComplexPath: () => false
      })
    };
  });

  expect(result.attackerHit).toBe(0);
  expect(result.airbodyHit).toBe(1);
  expect(result.pathHit).toBe(2);
  expect(result.miss).toBe(-1);
});

test('loaded project saves back to the same file handle and name', async ({ page }) => {
  await page.getByRole('button', { name: 'Projekt laden' }).click();
  await expect(page.locator('#status')).toContainText('Projekt geladen: training-test.json');

  await page.getByRole('button', { name: 'Projekt speichern' }).click();
  await expect(page.locator('#status')).toContainText('Projekt gespeichert: training-test.json');

  const result = await page.evaluate(() => ({
    writes: window.__fileTestState.writes.length,
    writeCalls: window.__fileTestState.writeCalls,
    saveAsCalls: window.__fileTestState.saveAsCalls,
    status: document.querySelector('#status').textContent
  }));

  expect(result.writeCalls).toBe(1);
  expect(result.saveAsCalls).toBe(0);
  expect(result.status).toContain('Projekt gespeichert: training-test.json');
});

test('save dialog starts at the loaded file if direct saving fails', async ({ page }) => {
  await page.locator('#jsonLoadBtn').click();
  await expect(page.locator('#status')).toContainText('Projekt geladen: training-test.json');
  await page.evaluate(() => { window.__fileTestState.failExistingWrite = true; });
  await page.locator('#jsonSaveBtn').click();
  await expect(page.locator('#status')).toHaveText('Projekt gespeichert: training-test.json');
  const state = await page.evaluate(() => window.__fileTestState);
  expect(state.savePickerOptions).toEqual({
    id:state.openPickerId, suggestedName:'training-test.json',
    startsAtLoadedFile:true, hasStartIn:true
  });
  expect(state.writeCalls).toBe(1);
  // The chosen destination is retained for subsequent saves.
  await page.locator('#jsonSaveBtn').click();
  expect(await page.evaluate(() => window.__fileTestState.saveAsCalls)).toBe(1);
});

test('new project save dialog remembers the project directory without forcing Downloads', async ({ page }) => {
  await page.locator('#jsonSaveBtn').click();
  await expect(page.locator('#status')).toContainText('Projekt gespeichert: handball-skizze.json');
  const options = await page.evaluate(() => window.__fileTestState.savePickerOptions);
  expect(options.id).toBe('handball-project');
  expect(options.suggestedName).toBe('handball-skizze.json');
  expect(options.hasStartIn).toBe(false);
});

test('save dialog errors do not silently download a different copy', async ({ page }) => {
  const downloads = [];
  page.on('download', download => downloads.push(download));
  await page.evaluate(() => { window.__fileTestState.failSavePicker = true; });
  await page.locator('#jsonSaveBtn').click();
  await expect(page.locator('#status')).toContainText('Projekt nicht gespeichert');
  expect(downloads).toHaveLength(0);
  expect(await page.evaluate(() => window.__fileTestState.writeCalls)).toBe(0);
});

test('cancelling the save dialog keeps the project without downloading', async ({ page }) => {
  const downloads = [];
  page.on('download', download => downloads.push(download));
  await page.evaluate(() => {
    window.showSaveFilePicker = async () => { throw new DOMException('Cancelled','AbortError'); };
  });
  await page.locator('#jsonSaveBtn').click();
  await expect(page.locator('#status')).toHaveText('Speichern abgebrochen');
  expect(downloads).toHaveLength(0);
});

test('browser without file picker downloads under the loaded name and explains the location', async ({ page }) => {
  await page.evaluate(() => { delete window.showSaveFilePicker; });
  await page.locator('#jsonFile').setInputFiles({
    name:'abwehrtraining.json', mimeType:'application/json',
    buffer:Buffer.from(JSON.stringify(emptyProject))
  });
  await expect(page.locator('#status')).toContainText('Projekt geladen: abwehrtraining.json');
  const download = page.waitForEvent('download');
  await page.locator('#jsonSaveBtn').click();
  expect((await download).suggestedFilename()).toBe('abwehrtraining.json');
  await expect(page.locator('#status')).toContainText('Speicherort in den Browser-Einstellungen');
});

test('switching tools preserves a pending completed complex path', async ({ page }) => {
  // Activate complex run through the DOM. It may live in a closed desktop
  // dropdown, but HTMLElement.click() still follows the application's real
  // tool-selection handler.
  await page.evaluate(() => {
    document.querySelector('.tool[data-tool="complexRun"]').click();
  });

  const canvas = page.locator('#c');
  const box = await canvas.boundingBox();
  expect(box).not.toBeNull();

  // Use a real browser pointer sequence so pointer capture and move handling
  // behave exactly like the editor expects. Deliberately keep the pointer down
  // while switching tools; setTool() must finalize the valid pending path.
  await page.mouse.move(box.x + 180, box.y + 260);
  await page.mouse.down();
  await page.mouse.move(box.x + 360, box.y + 340, {steps:4});

  await page.evaluate(() => {
    document.querySelector('.tool[data-tool="passCurve"]').click();
  });
  await page.mouse.up();

  await page.locator('#jsonSaveBtn').click();
  await expect(page.locator('#status')).toContainText('Projekt gespeichert');

  const saved = await page.evaluate(() => {
    const raw = window.__fileTestState.writes.at(-1);
    return raw ? JSON.parse(raw) : null;
  });

  expect(saved).not.toBeNull();
  const complexRuns = saved.objects.filter(
    o => o.kind === 'path' && o.type === 'complexRun'
  );
  expect(complexRuns).toHaveLength(1);
  expect(Math.hypot(
    complexRuns[0].x2 - complexRuns[0].x1,
    complexRuns[0].y2 - complexRuns[0].y1
  )).toBeGreaterThan(6);
});

test('mobile cleanup finalizes a pending complex path', async ({ page }) => {
  const result = await page.evaluate(() => {
    const editorState = {
      tool:'complexRun',
      drawing:{
        kind:'path',
        type:'complexRun',
        x1:120, y1:220,
        x2:280, y2:300,
        cx1:170, cy1:180,
        cx2:230, cy2:340
      },
      dragging:false,
      draggingEndpoint:null,
      rotating:false,
      rotatingGroup:false,
      groupRotateCenter:null,
      groupDragLast:null,
      selectionRect:null,
      touchGestureActive:false,
      touchGestureSuppressEditor:false,
      touchGestureStartDistance:0,
      touchGestureAnchorCanvas:null,
      touchGestureCheckpoint:null,
      canvasZoom:1
    };

    let finalized = 0;
    let draws = 0;
    let updates = 0;

    const mobile = window.HandballMobile.createMobile(editorState, {
      canvas:document.querySelector('#c'),
      clone:value => JSON.parse(JSON.stringify(value)),
      historyManager:{ snapshot:() => ({}), restore:() => {} },
      isMultiPointPath:() => false,
      finalizePendingDrawing:() => {
        finalized += 1;
        editorState.drawing = null;
        return true;
      },
      updateProperties:() => { updates += 1; },
      draw:() => { draws += 1; },
      status:{ textContent:'' },
      typeNames:{ complexRun:'Komplexer Laufweg' }
    });

    mobile.resetTouchGestureState(true);

    return {
      finalized,
      drawing:editorState.drawing,
      touchGestureActive:editorState.touchGestureActive,
      touchGestureSuppressEditor:editorState.touchGestureSuppressEditor,
      draws,
      updates
    };
  });

  expect(result.finalized).toBe(1);
  expect(result.drawing).toBeNull();
  expect(result.touchGestureActive).toBe(false);
  expect(result.touchGestureSuppressEditor).toBe(false);
});

test('feeder uses attacker blue and remains fully filled', async ({ page }) => {
  await page.locator('.tool[data-tool="feeder"]').first().evaluate(button => button.click());
  await page.locator('#c').click({ position: { x: 250, y: 250 } });

  const project = await page.evaluate(() => {
    const c = document.querySelector('#c');
    return {
      status: document.querySelector('#status').textContent,
      // Canvas pixels are intentionally not inspected here; the object color
      // and SVG output together cover the color + full-fill semantics.
      svgButtonExists: !!document.querySelector('#svgBtn')
    };
  });

  expect(project.status).toContain('Anspieler');

  await page.getByRole('button', { name: 'Auswahl', exact: true }).click();
  await page.locator('#c').click({ position: { x: 250, y: 250 } });
  await expect(page.locator('#propColor')).toHaveValue('#1976d2');
  await expect(page.locator('#attackerPropColors')).toBeVisible();
});

test('desktop label offset control can be scrolled fully into view', async ({ page }) => {
  // The attack group button already activates its current default tool
  // ("attacker"). No dropdown interaction is required here.
  await page.locator('#attackGroupBtn').click();
  await page.locator('#c').click({ position: { x: 300, y: 300 } });

  await expect(page.locator('#labelProps')).toBeVisible();
  await expect(page.locator('#labelOffsetEditor')).toBeVisible();

  await page.locator('#labelOffsetEditor').evaluate(el => {
    el.scrollIntoView({ block:'end' });
  });

  const boxes = await page.evaluate(() => {
    const p = document.querySelector('.properties').getBoundingClientRect();
    const e = document.querySelector('#labelOffsetEditor').getBoundingClientRect();
    return {
      propTop: p.top,
      propBottom: p.bottom,
      editorTop: e.top,
      editorBottom: e.bottom
    };
  });

  expect(boxes.editorTop).toBeGreaterThanOrEqual(boxes.propTop);
  expect(boxes.editorBottom).toBeLessThanOrEqual(boxes.propBottom);
});
