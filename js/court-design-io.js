(function(global){
  'use strict';

  const FORMAT='handball-court-design';
  const VERSION=1;
  const MAX_FILE_BYTES=32*1024;
  const SECTOR_KEYS=Object.freeze(['outer','half','centerRight','centerLeft']);
  const COURT_KEYS=Object.freeze([
    'floor','area','area2','line','sixLine','nineLine','sevenLine','fourLine',
    'centerLine','goal','goalFill','center','centerFill','grid'
  ]);
  const HEX=/^#[0-9a-f]{6}$/i;

  function isPlainObject(value) {
    return value !== null && typeof value === 'object' && !Array.isArray(value) &&
      Object.getPrototypeOf(value) === Object.prototype;
  }

  function sanitizeName(input){
    if(typeof input!=='string')return 'Mein Design';
    const value=input.replace(/[\u0000-\u001f\u007f]/g,'').trim();
    return value.slice(0,60)||'Mein Design';
  }

  function nameToFilename(name){
    const safe=sanitizeName(name).normalize('NFKD').replace(/[\u0300-\u036f]/g,'')
      .replace(/[^a-zA-Z0-9_-]+/g,'-').slice(0,48).toLowerCase();
    return 'handball-design-'+(safe||'custom')+'.json';
  }

  function validatedColors(value,keys,label){
    if(!isPlainObject(value))throw new Error(label+': Farbtabelle fehlt.');
    const colors={};
    for(const key of keys){
      const color=value[key];
      if(typeof color!=='string'||!HEX.test(color))
        throw new Error(label+': ungültiger HEX-Farbwert für "'+key+'".');
      colors[key]=color.toLowerCase();
    }
    return colors;
  }

  function validate(input){
    if(!isPlainObject(input)||input.format!==FORMAT)
      throw new Error('Das ist keine Handball-Custom-Design-Datei.');
    if(input.version!==VERSION)
      throw new Error('Nicht unterstützte Design-Version: '+String(input.version).slice(0,20)+'.');
    if(input.name!==undefined && (typeof input.name!=='string'||input.name.length>60))
      throw new Error('Ungültiger Designname.');
    if(typeof input.sectorOpacityPercent!=='number'||!Number.isFinite(input.sectorOpacityPercent)||
       input.sectorOpacityPercent<0||input.sectorOpacityPercent>100)
      throw new Error('Ungültige Sektor-Deckkraft (0–100).');
    if(typeof input.gridVisible!=='boolean')
      throw new Error('Ungültige Raster-Einstellung.');
    return {
      format:FORMAT,
      version:VERSION,
      name:sanitizeName(input.name),
      customSectorColors:validatedColors(input.customSectorColors,SECTOR_KEYS,'Sektoren'),
      customCourtColors:validatedColors(input.customCourtColors,COURT_KEYS,'Spielfeld'),
      sectorOpacityPercent:input.sectorOpacityPercent,
      gridVisible:input.gridVisible
    };
  }

  function exportFromSettings(settings){
    return validate({
      format:FORMAT,version:VERSION,
      name:settings.customDesignName,
      customSectorColors:settings.customSectorColors,
      customCourtColors:settings.customCourtColors,
      sectorOpacityPercent:settings.sectorOpacityPercent,
      gridVisible:settings.gridVisible
    });
  }

  function parseText(raw){
    if(typeof raw!=='string'||raw.length>MAX_FILE_BYTES)
      throw new Error('Die Design-Datei ist zu groß (maximal 32 KB).');
    let document;
    try{document=JSON.parse(raw);}
    catch(_){throw new Error('Die Datei enthält kein gültiges JSON.');}
    return validate(document);
  }

  global.HandballCourtDesignIO={
    FORMAT,VERSION,MAX_FILE_BYTES,SECTOR_KEYS,COURT_KEYS,
    sanitizeName,nameToFilename,validate,exportFromSettings,parseText
  };
})(window);
