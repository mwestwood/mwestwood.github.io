/* MK Grades 3–4 only. File mode never writes the browser's progress keys. */
window.prepareWorkbook = async function (html, passphrase, frame) {
  const $ = id => document.getElementById('mk-' + id);
  const status = (text, bad=false) => {
    $('status').textContent = text;
    $('status').style.color = bad ? '#d94736' : 'inherit';
  };
  const keys = new Set(['mk-player','mk-quest-active','mk-wquest-active','mk-wb-4','mk-wb-5','mk-wb-N','mk-builder','mk-wquest-builder','mk-nquest-builder','mk-theme','mk-zoom','mk-mode']);
  for (let i=1990;i<=2100;i++) keys.add('mk-g34-'+i);
  const browser = new Map();
  let file=null, db=null, secret=null, records=browser, expected=null;
  let dirty=false, writing=false, revision=0, busy=false, timer;
  const enc = new TextEncoder();
  const random = n => crypto.getRandomValues(new Uint8Array(n));
  const digest = async bytes => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))).join('.');
  const derive = async salt => {
    const material = await crypto.subtle.importKey('raw',enc.encode(passphrase),'PBKDF2',false,['deriveKey']);
    return crypto.subtle.deriveKey({name:'PBKDF2',salt,iterations:600000,hash:'SHA-256'},material,
      {name:'AES-GCM',length:256},false,['encrypt','decrypt']);
  };
  function readBrowser(k) {
    if (browser.has(k)) return browser.get(k);
    try { return localStorage.getItem(k); }
    catch { status('Browser storage unavailable. Create a new file to save this session.',true); return null; }
  }
  function changed() {
    dirty=true; revision++;
    status('Saving to '+file.name+'…');
    clearTimeout(timer);
    timer=setTimeout(flush,300);
  }
  window.mkWorkbookStore = {
    getItem(k) { return keys.has(k) ? (file ? records.get(k) : readBrowser(k)) : null; },
    setItem(k,v) {
      if (!keys.has(k)) { status('Unrecognized workbook record. Save incomplete.',true); return; }
      records.set(k,v);
      if (file) changed();
      else try { localStorage.setItem(k,v); }
      catch { status('Browser save failed. Create a file before leaving this tab.',true); }
    },
    reset() {
      for(const k of keys) if(k!=='mk-theme' && k!=='mk-zoom') {
        records.delete(k);
        if(!file) try { localStorage.removeItem(k); } catch { status('Browser reset incomplete.',true); }
      }
      if(file) changed();
    }
  };
  // Adapt only the decrypted workbook's storage layer, before its first read.
  let source = await html.text();
  const reset = /Object\.keys\(localStorage\)\.filter\(k=>k\.indexOf\('mk-'\).*?localStorage\.removeItem\(k\)\)/;
  if (!reset.test(source) || !source.includes('localStorage.getItem(k)') ||
      !source.includes('localStorage.setItem(k,JSON.stringify(v))')) {
    throw Error('Workbook storage format changed. File mode unavailable.');
  }
  source=source.replace(reset,'parent.mkWorkbookStore.reset()')
    .replace('localStorage.getItem(k)','parent.mkWorkbookStore.getItem(k)')
    .replace('localStorage.setItem(k,JSON.stringify(v))','parent.mkWorkbookStore.setItem(k,JSON.stringify(v))');
  const url=URL.createObjectURL(new Blob([source],{type:'text/html;charset=utf-8'}));
  source=null;
  function summary(map) {
    const p=JSON.parse(map.get('mk-player')||'{}');
    return Object.keys(p.badges||{}).length+' badges · '+Number(p.xp||0)+' XP';
  }
  const rows=(database,query)=>database.exec(query)[0]?.values||[];
  async function read(handle) {
    const f=await handle.getFile();
    if(f.size>64*1024*1024) throw Error('File too large to open safely.');
    return new Uint8Array(await f.arrayBuffer());
  }
  async function decode(database,key,id) {
    const [iv,payload]=rows(database,'SELECT iv,payload FROM saves WHERE id='+Number(id))[0];
    const clear=await crypto.subtle.decrypt({name:'AES-GCM',iv},key,payload);
    const parsed=JSON.parse(new TextDecoder().decode(clear));
    if(parsed.format!=='mk-g34-v1'||!Array.isArray(parsed.entries)) throw Error('Wrong workbook format.');
    const map=new Map(parsed.entries);
    for(const [k,v] of map) {
      if(!keys.has(k)||typeof v!=='string') throw Error('Unexpected workbook record.');
      JSON.parse(v);
    }
    return map;
  }
  function historyMenu() {
    $('history').replaceChildren(new Option('Earlier saves…',''));
    for(const [id,time] of rows(db,'SELECT id,saved FROM saves ORDER BY id DESC LIMIT 5 OFFSET 1'))
      $('history').add(new Option(new Date(time).toLocaleString(),id));
  }
  async function flush() {
    if(!file || writing || busy || !dirty) return;
    writing=true;
    const version=revision;
    let inserted=false;
    try {
      const iv=random(12);
      const payload=new Uint8Array(await crypto.subtle.encrypt({name:'AES-GCM',iv},secret,
        enc.encode(JSON.stringify({format:'mk-g34-v1',entries:[...records]}))));
      db.run('INSERT INTO saves(saved,iv,payload) VALUES(?,?,?)',[new Date().toISOString(),iv,payload]);
      inserted=true;
      db.run('DELETE FROM saves WHERE id NOT IN (SELECT id FROM saves ORDER BY id DESC LIMIT 6)');
      const bytes=db.export();
      if(bytes.length>64*1024*1024) throw Error('File too large. Create a new copy.');
      const hash=await digest(bytes);
      const out=await file.createWritable({mode:'exclusive'});
      try {
        if(await digest(await read(file))!==expected) throw Error('File changed elsewhere. Create a separate copy.');
        await out.write(bytes); await out.close();
      }
      catch(e){ try{await out.abort();}catch{} throw e; }
      expected=hash;
      inserted=false;
      if(await digest(await read(file))!==hash) throw Error('File verification failed.');
      dirty=version!==revision;
      historyMenu();
      if(!dirty) status('Saved · '+file.name+' · '+new Date().toLocaleTimeString());
    } catch(e) {
      if(inserted) db.run('DELETE FROM saves WHERE id=(SELECT MAX(id) FROM saves)');
      status('NOT SAVED · '+e.message+' Keep this tab open. Retry or create a separate file.',true);
    } finally {
      writing=false;
      if(version!==revision) setTimeout(flush,0);
    }
  }
  function snapshot() {
    if(file) return new Map(records);
    const map=new Map();
    for(const k of keys) { const v=readBrowser(k); if(v!=null) map.set(k,v); }
    return map;
  }
  async function select(create) {
    if(busy||writing||(!create&&dirty)) { status('Finish saving before switching files.',true);return; }
    busy=true;
    frame.inert=true;
    let next;
    try {
      const opts={types:[{description:'Workbook SQLite database',accept:{'application/octet-stream':['.sqlite']}}]};
      if(create && !confirm('Choose a NEW filename. Replacing an existing file in the Save dialog can erase its contents.')) return;
      const handle=create ? await showSaveFilePicker({...opts,suggestedName:'MK-Progress-'+Date.now()+'.sqlite'}) :
        (await showOpenFilePicker(opts))[0];
      if(!create && await handle.requestPermission({mode:'readwrite'})!=='granted') throw Error('Write permission required.');
      status('Checking '+handle.name+'…');
      const SQL=await initSqlJs();
      const bytes=await read(handle);
      const hash=await digest(bytes);
      let key,map;
      if(create) {
        if(bytes.length) throw Error('Choose a new filename to keep your existing file safe.');
        map=snapshot();
        next=new SQL.Database();
        next.run('CREATE TABLE workbook(salt BLOB NOT NULL); CREATE TABLE saves(id INTEGER PRIMARY KEY,saved TEXT,iv BLOB,payload BLOB)');
        const salt=random(16);
        next.run('INSERT INTO workbook VALUES(?)',[salt]);
        key=await derive(salt);
      } else {
        if(!bytes.length) throw Error('This file is empty.');
        next=new SQL.Database(bytes);
        next.run('PRAGMA trusted_schema=OFF');
        const salt=rows(next,'SELECT salt FROM workbook')[0]?.[0];
        if(!(salt instanceof Uint8Array)||salt.length!==16) throw Error('Not a workbook file.');
        key=await derive(salt);
        const id=rows(next,'SELECT MAX(id) FROM saves')[0][0];
        map=await decode(next,key,id);
        if(!confirm('Load '+handle.name+' ('+summary(map)+')? The workbook will restart. Browser records stay separate.')) {
          status(file?'Connected · '+file.name:'Browser only');return;
        }
      }
      db?.close();db=next;next=null;file=handle;secret=key;expected=hash;records=map;
      $('save').hidden=false;$('history').hidden=false;
      historyMenu();
      if(create) changed();
      else { frame.src=url;status('Loaded · '+file.name+' · '+summary(map)); }
    } catch(e) {
      if(e.name!=='AbortError')status('File setup failed · '+(e.message||'Check file and passphrase')+' · '+(file?file.name:'Browser mode'),true);
    } finally { next?.close();busy=false;frame.inert=false;if(dirty)flush(); }
  }
  $('history').onchange=async()=>{
    const id=$('history').value;$('history').value='';
    if(!id||busy||writing||dirty)return;
    busy=true;frame.inert=true;
    try{
      const previous=await decode(db,secret,id);
      if(confirm('Restore '+summary(previous)+' as a new save?')){records=previous;frame.src=url;changed();}
    }catch(e){status('Cannot read that save. '+e.message,true);}
    finally{busy=false;frame.inert=false;if(dirty)flush();}
  };
  $('create').onclick=()=>select(true);
  $('open').onclick=()=>select(false);
  $('save').onclick=()=>{if(!busy&&!writing){changed();flush();}};
  window.addEventListener('beforeunload',event=>{if(dirty||writing){event.preventDefault();event.returnValue='';}});
  if(!window.showSaveFilePicker||typeof initSqlJs!=='function'){
    $('create').disabled=$('open').disabled=true;
    status('File saving unavailable. Use desktop Chrome and reload. Browser only.',true);
  }
  return url;
};
