from pathlib import Path
p=Path('/mnt/data/roundworks-v05/roundflow-game/game.js')
s=p.read_text()
s=s.replace("  const mats = {",'''  function proceduralTexture(base, speckle, count=1800) {
    const c=document.createElement('canvas'); c.width=512; c.height=512;
    const g=c.getContext('2d'); g.fillStyle=base; g.fillRect(0,0,512,512);
    for(let i=0;i<count;i++){const v=Math.random();g.globalAlpha=.035+Math.random()*.12;g.fillStyle=v>.5?'#ffffff':'#000000';const size=1+Math.random()*3;g.fillRect(Math.random()*512,Math.random()*512,size,size);}
    g.globalAlpha=1;
    for(let y=0;y<512;y+=64){g.strokeStyle='rgba(90,90,85,.10)';g.lineWidth=1;g.beginPath();g.moveTo(0,y);g.lineTo(512,y);g.stroke();}
    const t=new THREE.CanvasTexture(c);t.colorSpace=THREE.SRGBColorSpace;t.wrapS=t.wrapT=THREE.RepeatWrapping;t.anisotropy=8;return t;
  }
  const concreteTexture=proceduralTexture('#e9e9e3'); concreteTexture.repeat.set(5,5);
  const asphaltTexture=proceduralTexture('#343431',null,3200); asphaltTexture.repeat.set(3,2);
  const mats = {''')
s=s.replace("floor: new THREE.MeshStandardMaterial({ color: 0xf4f4f0, roughness: 0.94 }),","floor: new THREE.MeshStandardMaterial({ color: 0xffffff, map: concreteTexture, roughness: 0.96 }),")
s=s.replace("const roadMat = new THREE.MeshStandardMaterial({ color: 0x30302e, roughness: 0.96 });","const roadMat = new THREE.MeshStandardMaterial({ color: 0xffffff, map: asphaltTexture, roughness: 0.98 });")
s=s.replace("renderer.shadowMap.type = THREE.PCFSoftShadowMap;","renderer.shadowMap.type = THREE.PCFSoftShadowMap;\n  renderer.shadowMap.autoUpdate = true;\n  renderer.setClearColor(0xf5f5f2, 1);")
s=s.replace("sun.shadow.mapSize.set(1536, 1536);","sun.shadow.mapSize.set(2048, 2048);\n  sun.shadow.radius = 5;")
s=s.replace("const glassMat = new THREE.MeshStandardMaterial({ color: 0x777772, roughness: 0.24, metalness: 0.25 });","const glassMat = new THREE.MeshPhysicalMaterial({ color: 0x777772, roughness: 0.18, metalness: 0.28, clearcoat: 0.7, clearcoatRoughness: 0.2 });")
s=s.replace("  makeBus(7.15,-12); makeBus(7.15,5);","  makeBus(7.15,-12); makeBus(7.15,5);")
# stats ui additions
s=s.replace("    $('admitted-value').textContent = formatNumber(state.admitted);","    $('admitted-value').textContent = formatNumber(state.admitted);\n    if ($('stats-admitted')) $('stats-admitted').textContent = formatNumber(state.admitted);\n    if ($('stats-queue')) $('stats-queue').textContent = formatNumber(state.waiting);\n    if ($('stats-income')) $('stats-income').textContent = `+$${getIncomeRate().toFixed(2)}`;\n    if ($('stats-money')) $('stats-money').textContent = `$${money(state.money)}`;\n    if ($('stats-rate')) $('stats-rate').textContent = `${visitorRate().toFixed(1)} / сек`;\n    if ($('bus-count')) $('bus-count').textContent = String(buses.length);")
# bind events add tab logic at beginning
needle="  function bindEvents() {\n"
insert='''  function bindEvents() {
    const upgradeSection=document.querySelector('.upgrade-section');
    const upgradeMount=$('upgrade-mount');
    if(upgradeSection && upgradeMount) upgradeMount.appendChild(upgradeSection);
    document.querySelectorAll('[data-tab]').forEach(button=>button.addEventListener('click',()=>{
      const tab=button.dataset.tab;
      document.querySelectorAll('.tab-button').forEach(b=>b.classList.toggle('active',b===button));
      document.querySelectorAll('.tab-page').forEach(page=>page.classList.toggle('active',page.id===`page-${tab}`));
      if(tab==='overview') setTimeout(resizeWorld,30);
      if(tab==='stats') updateUI();
      window.scrollTo({top:0,behavior:'smooth'});
    }));
    $('add-bus-button')?.addEventListener('click',()=>{
      if(state.money<250){showToast('НУЖНО $250 ДЛЯ ПОКУПКИ АВТОБУСА');return;}
      state.money-=250; makeBus(7.15,-14+Math.random()*26); updateUI(); saveGame(); showToast('НОВЫЙ АВТОБУС ВЫШЕЛ НА МАРШРУТ');
    });
'''
s=s.replace(needle,insert)
# wheel zoom and pointer controls: add wheel listener
s=s.replace("    renderer.domElement.addEventListener('pointerdown', onPointerDown);","    renderer.domElement.addEventListener('wheel', event=>{ if($('page-overview').classList.contains('active')){event.preventDefault(); const factor=event.deltaY>0?1.08:.92; const current=camera.top-camera.bottom; const next=THREE.MathUtils.clamp(current*factor,10,25); const aspect=worldWidth/Math.max(1,worldHeight); camera.left=-next*aspect/2;camera.right=next*aspect/2;camera.top=next/2;camera.bottom=-next/2;camera.updateProjectionMatrix();} },{passive:false});\n    renderer.domElement.addEventListener('pointerdown', onPointerDown);")
# resize pixel ratio responsive
s=s.replace("    renderer.setSize(worldWidth, worldHeight, false);","    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, window.innerWidth<700 ? 1.25 : 1.8));\n    renderer.setSize(worldWidth, worldHeight, false);")
p.write_text(s)
