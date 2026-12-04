import * as THREE from 'https://cdn.jsdelivr.net/npm/three@0.170.0/build/three.module.js';

(() => {
  'use strict';

  const GOAL = 8_200_000_000;
  const tg = window.Telegram?.WebApp || null;
  if (tg) {
    tg.ready();
    tg.expand();
    try {
      tg.setHeaderColor?.('#f3f3f0');
      tg.setBackgroundColor?.('#f3f3f0');
    } catch (_) {}
  }

  const tgUser = tg?.initDataUnsafe?.user || null;
  const SAVE_KEY = tgUser ? `roundworks-save-tg-v2-${tgUser.id}` : 'roundworks-save-v2';
  const CLOUD_ID_KEY = 'roundworks-cloud-player-v1';
  const CLOUD_TOKEN_KEY = 'roundworks-cloud-token-v1';
  const API_BASE = (window.ROUNDWORKS_API_URL || '').replace(/\/$/, '');
  const cloudPlayerId = (() => {
    if (tgUser?.id) return `tg_${tgUser.id}`;
    let v = localStorage.getItem(CLOUD_ID_KEY);
    if (!v) { v = crypto.randomUUID(); localStorage.setItem(CLOUD_ID_KEY, v); }
    return v;
  })();
  const cloudToken = (() => {
    let v = localStorage.getItem(CLOUD_TOKEN_KEY);
    if (!v) { v = crypto.randomUUID() + crypto.randomUUID(); localStorage.setItem(CLOUD_TOKEN_KEY, v); }
    return v;
  })();
  let cloudSaveBusy = false;

  function authHeaders(extra = {}) {
    const headers = { ...extra, 'X-Save-Token': cloudToken };
    if (tg?.initData) headers['X-Telegram-Init-Data'] = tg.initData;
    return headers;
  }

  const QUEUE_SPACING = 0.74;
  const DOOR_RADIUS = 2.08;
  const BASE_DOOR_PEOPLE = 12;
  const $ = (id) => document.getElementById(id);
  const wrap = $('canvas-wrap');
  const oldCanvas = $('world');

  const upgradeInfo = {
    promotion: { title: 'Реклама', base: 20, growth: 1.58, max: 30 },
    gear: { title: 'Шестерни', base: 45, growth: 1.72, max: 30 },
    autodrive: { title: 'Автопривод', base: 80, growth: 1, max: 1 },
    door: { title: 'Расширение двери', base: 70, growth: 1.68, max: 30 },
    blades: { title: 'Новые лопасти', base: 90, growth: 1.88, max: 20 },
    group: { title: 'Групповой вход', base: 130, growth: 2.05, max: 12 },
    ticket: { title: 'Цена входа', base: 120, growth: 1.62, max: 30 }
  };

  const freshState = () => ({
    money: 0,
    admitted: 0,
    waiting: 24,
    totalArrived: 24,
    doorAngle: 0,
    manualVelocity: 0,
    promotion: 0,
    gear: 0,
    autodrive: 0,
    door: 0,
    blades: 4,
    bladeLevel: 0,
    group: 1,
    ticket: 1,
    ticketLevel: 0,
    spawnAccumulator: 0,
    visitorsFraction: 0,
    queueAdvance: 0,
    passengers: [],
    popups: [],
    totalEarned: 0,
    lastSavedAt: Date.now(),
    showHint: true,
    lowPerformance:false, buildings:{extraGate:0,security:0,rest:0,parking:0}, staff:{guards:0,operators:0,engineers:0}, staffMeta:{guards:{morale:100,fatigue:0,training:0,active:true},operators:{morale:100,fatigue:0,training:0,active:true},engineers:{morale:100,fatigue:0,training:0,active:true}}, tech:{fastScan:0,automation:0,analytics:0}, prestige:0,lifetimeAdmitted:0,expenses:0,salaryPaid:0,maintenancePaid:0,lostVisitors:0,reputation:100,buildingCondition:100,event:{type:'',remaining:0,cooldown:55},contract:{id:0,progress:0,completed:0,lastAdmitted:0},achievements:{},operationsClock:0
  });

  let state = freshState();
  let lastFrame = performance.now();
  let lastUiUpdate = 0;
  let toastTimer = 0;
  let isPointerDown = false;
  let lastPointerAngle = null;
  let lastPointerTime = 0;
  let visualQueue = [];
  let queuePath = [];
  let queuePathLengths = [];
  let worldWidth = 0;
  let worldHeight = 0;
  let leaderboardBusy=false, leaderboardLoadedAt=0, economyTick=0;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0xf3f8f4);
  scene.fog = new THREE.Fog(0xf3f8f4, 22, 42);
  const camera = new THREE.OrthographicCamera(-8, 8, 7, -7, 0.1, 80);
  camera.position.set(0, 18, 19);
  camera.lookAt(0, 0.2, 2.05);
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, window.innerWidth < 700 ? 1.05 : 1.4));
  renderer.setSize(wrap.clientWidth, wrap.clientHeight, false);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.shadowMap.autoUpdate = true;
  renderer.setClearColor(0xf3f8f4, 1);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.12;
  renderer.domElement.id = 'world';
  renderer.domElement.setAttribute('aria-label', 'Трёхмерное игровое поле: посетители подходят к вращающейся двери и выходят с другой стороны');
  renderer.domElement.style.display = 'block';
  renderer.domElement.style.width = '100%';
  renderer.domElement.style.height = '100%';
  renderer.domElement.style.touchAction = 'none';
  oldCanvas.replaceWith(renderer.domElement);

  const hemi = new THREE.HemisphereLight(0xffffff, 0x9a9a95, 2.1);
  scene.add(hemi);
  const sun = new THREE.DirectionalLight(0xffffff, 2.15);
  sun.position.set(-7, 14, 8);
  sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024);
  sun.shadow.radius = 5;
  sun.shadow.camera.left = -13;
  sun.shadow.camera.right = 13;
  sun.shadow.camera.top = 15;
  sun.shadow.camera.bottom = -12;
  sun.shadow.normalBias = 0.035;
  sun.shadow.bias = -0.00012;
  scene.add(sun);

  function proceduralTexture(base, speckle, count=1800) {
    const c=document.createElement('canvas'); c.width=512; c.height=512;
    const g=c.getContext('2d'); g.fillStyle=base; g.fillRect(0,0,512,512);
    for(let i=0;i<count;i++){const v=Math.random();g.globalAlpha=.035+Math.random()*.12;g.fillStyle=v>.5?'#ffffff':'#000000';const size=1+Math.random()*3;g.fillRect(Math.random()*512,Math.random()*512,size,size);}
    g.globalAlpha=1;
    for(let y=0;y<512;y+=64){g.strokeStyle='rgba(90,90,85,.10)';g.lineWidth=1;g.beginPath();g.moveTo(0,y);g.lineTo(512,y);g.stroke();}
    const t=new THREE.CanvasTexture(c);t.colorSpace=THREE.SRGBColorSpace;t.wrapS=t.wrapT=THREE.RepeatWrapping;t.anisotropy=8;return t;
  }
  const concreteTexture=proceduralTexture('#e9e9e3'); concreteTexture.repeat.set(5,5);
  const asphaltTexture=proceduralTexture('#343431',null,3200); asphaltTexture.repeat.set(3,2);
  const mats = {
    floor: new THREE.MeshStandardMaterial({ color: 0xffffff, map: concreteTexture, roughness: 0.96 }),
    tile: new THREE.LineBasicMaterial({ color: 0xd8d8d2, transparent: true, opacity: 0.48 }),
    platform: new THREE.MeshStandardMaterial({ color: 0xe0f0e5, roughness: 0.58, metalness: 0.08 }),
    dark: new THREE.MeshStandardMaterial({ color: 0x121b16, roughness: 0.38, metalness: 0.2 }),
    metal: new THREE.MeshStandardMaterial({ color: 0x41845e, roughness: 0.3, metalness: 0.62 }),
    paleMetal: new THREE.MeshStandardMaterial({ color: 0xa8d7b7, roughness: 0.34, metalness: 0.48 }),
    line: new THREE.MeshStandardMaterial({ color: 0x76aa88, roughness: 0.78 }),
    white: new THREE.MeshStandardMaterial({ color: 0xfafaf7, roughness: 0.65 })
  };

  const clothMaterials = [0x151515, 0x282828, 0x3c3c3c, 0x555550, 0x73736e, 0x202020, 0x999994]
    .map(color => new THREE.MeshStandardMaterial({ color, roughness: 0.88 }));
  const skinMaterials = [0x8b8b87, 0xa5a5a0, 0xb9b9b2, 0x777772, 0xc7c7c0]
    .map(color => new THREE.MeshStandardMaterial({ color, roughness: 0.92 }));
  const hairMaterials = [0x101010, 0x292929, 0x454545, 0x666660]
    .map(color => new THREE.MeshStandardMaterial({ color, roughness: 0.9 }));
  const shoeMaterial = new THREE.MeshStandardMaterial({ color: 0x101010, roughness: 0.82 });
  const getDoorScale = () => 1 + Math.min(state.door * 0.018, 0.54);

  const sharedGeo = {
    head: new THREE.SphereGeometry(0.17, 12, 10),
    hair: new THREE.SphereGeometry(0.18, 10, 8),
    arm: new THREE.CylinderGeometry(0.065, 0.082, 0.37, 8),
    hand: new THREE.SphereGeometry(0.065, 8, 6),
    thigh: new THREE.CylinderGeometry(0.085, 0.095, 0.34, 8),
    shin: new THREE.CylinderGeometry(0.065, 0.075, 0.31, 8),
    foot: new THREE.BoxGeometry(0.14, 0.095, 0.25),
    bag: new THREE.BoxGeometry(0.24, 0.32, 0.13),
    coat: new THREE.CylinderGeometry(0.20, 0.29, 0.68, 9),
    jacket: new THREE.CylinderGeometry(0.25, 0.23, 0.61, 9),
    slim: new THREE.CylinderGeometry(0.17, 0.2, 0.64, 8),
    round: new THREE.SphereGeometry(0.25, 10, 9),
    hood: new THREE.SphereGeometry(0.23, 10, 9),
    cap: new THREE.CylinderGeometry(0.18, 0.19, 0.09, 12),
    belt: new THREE.CylinderGeometry(0.24, 0.24, 0.08, 9)
  };

  const floor = new THREE.Mesh(new THREE.PlaneGeometry(46, 38), mats.floor);
  floor.rotation.x = -Math.PI / 2;
  floor.position.set(0, -0.09, 3.0);
  floor.receiveShadow = true;
  scene.add(floor);

  const grid = new THREE.GridHelper(32, 32, 0xcfcfc8, 0xe3e3dd);
  grid.position.set(0, -0.075, 3.0);
  grid.material.transparent = true;
  grid.material.opacity = 0.35;
  scene.add(grid);

  // Miniature city block: streets, sidewalks, buildings and satellite entrances.
  const city = new THREE.Group(); scene.add(city);
  const roadMat = new THREE.MeshStandardMaterial({ color: 0xffffff, map: asphaltTexture, roughness: 0.98 });
  const sidewalkMat = new THREE.MeshStandardMaterial({ color: 0xd8d8d2, roughness: 1 });
  const glassMat = new THREE.MeshPhysicalMaterial({ color: 0x777772, roughness: 0.18, metalness: 0.28, clearcoat: 0.7, clearcoatRoughness: 0.2 });
  function cityBox(w,h,d,mat,x,y,z,parent=city){ const m=new THREE.Mesh(new THREE.BoxGeometry(w,h,d),mat); m.position.set(x,y,z); m.castShadow=true; m.receiveShadow=true; parent.add(m); return m; }
  cityBox(42,0.08,3.2,roadMat,0,-0.02,7.15);
  cityBox(42,0.08,2.0,roadMat,0,-0.02,-7.0);
  cityBox(42,0.035,0.62,sidewalkMat,0,0.015,5.05);
  cityBox(42,0.035,0.62,sidewalkMat,0,0.015,-5.45);
  // Road engineering: lane separators, edge lines, crosswalks, curbs and manholes.
  const roadPaint = new THREE.MeshStandardMaterial({color:0xe9e9e3, roughness:.82});
  const curbMat = new THREE.MeshStandardMaterial({color:0xbdbdb6, roughness:.94});
  for(const z of [5.52,8.78,-8.02,-5.98]) cityBox(42,.10,.16,curbMat,0,.035,z);
  for(let x=-19;x<=19;x+=3.0){
    cityBox(1.45,.014,.055,roadPaint,x,.028,7.15);
    cityBox(1.45,.014,.055,roadPaint,x,.028,-7.0);
  }
  for(const cx of [-13,0,13]) for(let k=0;k<7;k++){
    cityBox(.24,.016,1.72,roadPaint,cx-1.05+k*.35,.03,7.15);
    cityBox(.24,.016,1.25,roadPaint,cx-1.05+k*.35,.03,-7.0);
  }
  const manholeMat=new THREE.MeshStandardMaterial({color:0x777771,metalness:.55,roughness:.72});
  for(const [x,z] of [[-17,6.2],[4,8.0],[15,-7.7]]){
    const cover=new THREE.Mesh(new THREE.CylinderGeometry(.27,.27,.025,24),manholeMat);cover.position.set(x,.035,z);city.add(cover);
    const ring=new THREE.Mesh(new THREE.TorusGeometry(.21,.012,5,24),mats.paleMetal);ring.rotation.x=Math.PI/2;ring.position.set(x,.052,z);city.add(ring);
  }
  // Raised bus bays and stop markings.
  for(const z of [5.05,-5.45]) cityBox(4.2,.055,.72,sidewalkMat,-13,.05,z);
  function makeBuilding(x,z,w,d,h,shade){
    const group=new THREE.Group(); group.position.set(x,0,z); city.add(group);
    const shell=new THREE.Mesh(new THREE.BoxGeometry(w,h,d),new THREE.MeshStandardMaterial({color:shade,roughness:.88})); shell.position.y=h/2; shell.castShadow=true; shell.receiveShadow=true; group.add(shell);
    const roof=new THREE.Mesh(new THREE.BoxGeometry(w+.12,.13,d+.12),mats.dark); roof.position.y=h+.06; roof.castShadow=true; group.add(roof);
    const floors=Math.max(2,Math.floor(h/1.05));
    for(let f=0;f<floors;f++) for(let col=0;col<Math.max(2,Math.floor(w/1.05));col++){
      const win=new THREE.Mesh(new THREE.BoxGeometry(.48,.38,.035),glassMat); win.position.set(-w/2+.62+col*1.02,.68+f*1.02,d/2+.02); group.add(win);
    }
    const door=new THREE.Mesh(new THREE.BoxGeometry(.72,1.35,.06),mats.dark); door.position.set(0,.68,d/2+.04); group.add(door);
  }
  makeBuilding(-8.5,-1.0,4.3,5.0,5.8,0xe0e0da);
  makeBuilding(8.5,-1.0,4.3,5.0,7.4,0xd0d0ca);
  makeBuilding(-8.0,4.0,3.5,2.5,3.0,0xe8e8e2);
  makeBuilding(8.0,4.0,3.5,2.5,4.0,0xdadad4);

  const facilityModels={};
  const facilityAnchors={extraGate:[-12,-1],security:[12,-1],rest:[-12,3.8],parking:[12,3.8]};
  function updateFacilityModels(){
    Object.values(facilityModels).forEach(group=>city.remove(group));
    Object.keys(facilityModels).forEach(k=>delete facilityModels[k]);
    Object.entries(facilityAnchors).forEach(([key,pos])=>{
      const count=Math.min(4,state.buildings?.[key]||0);if(!count)return;
      const group=new THREE.Group();group.position.set(pos[0],0,pos[1]);city.add(group);facilityModels[key]=group;
      for(let n=0;n<count;n++){
        const unit=new THREE.Group();unit.position.x=(n-(count-1)/2)*1.05;group.add(unit);
        cityBox(key==='parking'?1.55:1.35,key==='extraGate'?1.35:1.8,key==='parking'?1.05:1.25,mats.white,0,.68,0,unit);
        cityBox(1.48,.12,1.18,mats.dark,0,1.42,0,unit);
        cityBox(1.2,.06,.07,mats.paleMetal,0,1.02,.64,unit);
        cityBox(.34,.52,.035,glassMat,0,.68,.64,unit);
        if(key==='extraGate'){
          cityBox(.12,.95,.12,mats.metal,-.38,.5,0,unit);cityBox(.12,.95,.12,mats.metal,.38,.5,0,unit);
        }else if(key==='parking'){
          for(let p=0;p<3;p++)cityBox(.24,.025,.55,mats.line,-.48+p*.48,.08,0,unit);
        }else if(key==='security'){
          cityBox(.62,.06,.08,mats.metal,0,1.52,.02,unit);
        }else{
          cityBox(.62,.06,.08,mats.paleMetal,0,1.52,.02,unit);
        }
      }
    });
  }
  // Smaller side entrances make the complex feel like a multi-entrance facility.
  const sideEntrances=[];
  for(const x of [-6.0,6.0]){
    const entry=new THREE.Group(); entry.position.set(x,0,-1.0); city.add(entry);
    const pad=new THREE.Mesh(new THREE.CylinderGeometry(1.05,1.12,.12,32),mats.platform); pad.position.y=.03; entry.add(pad);
    const ring=new THREE.Mesh(new THREE.TorusGeometry(.94,.055,8,40),mats.dark); ring.rotation.x=Math.PI/2; ring.position.y=.13; entry.add(ring);
    const hub=new THREE.Mesh(new THREE.CylinderGeometry(.2,.24,.5,16),mats.dark); hub.position.y=.35; entry.add(hub);
    const vane=new THREE.Group(); vane.position.y=.38; entry.add(vane);
    for(let a=0;a<4;a++){const blade=new THREE.Mesh(new THREE.BoxGeometry(.09,.13,1.72),mats.dark);blade.position.z=.42;blade.rotation.y=a*Math.PI/2;vane.add(blade);}
    sideEntrances.push(vane);
  }
  // Detailed low-poly city buses with glazing, doors, lights, mirrors, axles and hubs.
  const buses=[];
  const busBodyMat=new THREE.MeshStandardMaterial({color:0x202020,roughness:.48,metalness:.22});
  const busLowerMat=new THREE.MeshStandardMaterial({color:0x090909,roughness:.72});
  const busGlassMat=new THREE.MeshPhysicalMaterial({color:0x8b8b86,roughness:.16,metalness:.28,transparent:true,opacity:.88,clearcoat:1,clearcoatRoughness:.12});
  const busTrimMat=new THREE.MeshStandardMaterial({color:0xbcbcb5,metalness:.72,roughness:.28});
  const lampMat=new THREE.MeshStandardMaterial({color:0xf5f1d9,emissive:0x77715b,emissiveIntensity:.45,roughness:.22});
  function makeBus(z,offset){
    const bus=new THREE.Group(); city.add(bus);
    const part=(w,h,d,mat,x,y,zz)=>cityBox(w,h,d,mat,x,y,zz,bus);
    // Main monocoque, sculpted lower skirt and roof.
    part(3.55,1.22,1.30,busBodyMat,0,.88,0);
    part(3.42,.28,1.34,busLowerMat,0,.34,0);
    part(3.32,.10,1.28,busTrimMat,0,1.50,0);
    part(2.72,.10,1.08,busLowerMat,-.12,1.57,0);
    // Side windows in separate frames, with pillars between panes.
    for(const side of [-1,1]){
      for(let i=0;i<5;i++){
        const x=-1.27+i*.53;
        part(.46,.48,.026,busGlassMat,x,1.13,side*.657);
        part(.035,.55,.035,busTrimMat,x+.25,1.13,side*.665);
      }
      // Passenger doors with glass panels and center seam.
      part(.54,.86,.035,busLowerMat,.92,.91,side*.665);
      part(.20,.57,.018,busGlassMat,.78,1.08,side*.688);
      part(.20,.57,.018,busGlassMat,1.04,1.08,side*.688);
      part(.025,.68,.025,busTrimMat,.91,1.08,side*.70);
      // Mirrors and side marker lights.
      part(.12,.10,.28,busBodyMat,1.46,1.28,side*.78);
      part(.10,.08,.12,busGlassMat,1.48,1.29,side*.91);
      part(.10,.08,.035,lampMat,-1.65,.62,side*.67);
    }
    // Front windshield, destination display and bumper (bus faces +X).
    part(.035,.70,1.08,busGlassMat,1.79,1.12,0);
    part(.05,.18,.78,busLowerMat,1.82,1.56,0);
    part(.035,.12,.52,lampMat,1.85,1.55,0);
    part(.14,.18,1.22,busLowerMat,1.80,.37,0);
    for(const side of [-1,1]){
      part(.045,.16,.22,lampMat,1.84,.62,side*.48);
      part(.045,.12,.20,busBodyMat,-1.82,.60,side*.48);
    }
    // Rear panel and route display.
    part(.04,.62,.92,busGlassMat,-1.79,1.12,0);
    part(.06,.15,.72,busLowerMat,-1.83,.42,0);
    // Wheels, rubber tyres, metal rims and central hubs.
    const tireGeo=new THREE.CylinderGeometry(.31,.31,.18,20);
    const rimGeo=new THREE.CylinderGeometry(.19,.19,.195,16);
    const hubGeo=new THREE.CylinderGeometry(.075,.075,.205,12);
    for(const x of [-1.15,1.12]) for(const side of [-1,1]){
      const wheel=new THREE.Mesh(tireGeo,busLowerMat);wheel.rotation.x=Math.PI/2;wheel.position.set(x,.34,side*.65);wheel.castShadow=true;bus.add(wheel);
      const rim=new THREE.Mesh(rimGeo,busTrimMat);rim.rotation.x=Math.PI/2;rim.position.set(x,.34,side*.66);bus.add(rim);
      const hub=new THREE.Mesh(hubGeo,mats.dark);hub.rotation.x=Math.PI/2;hub.position.set(x,.34,side*.675);bus.add(hub);
      for(let n=0;n<6;n++){const bolt=new THREE.Mesh(new THREE.SphereGeometry(.018,6,5),mats.white);const a=n*Math.PI/3;bolt.position.set(x+Math.cos(a)*.12,.34+Math.sin(a)*.12,side*.68);bus.add(bolt);}
    }
    // Roof air-conditioning pods and subtle roof ribs.
    part(.72,.16,.55,busLowerMat,-.35,1.67,0);
    for(let i=0;i<4;i++) part(.045,.025,1.02,busTrimMat,-1.25+i*.25,1.57,0);
    bus.position.set(offset,.02,z); buses.push({bus,z,offset,speed:1.35+Math.random()*.45});
  }
  makeBus(7.15,-12); makeBus(7.15,5);
  // 1,200 lightweight instanced pedestrians create the distant moving city crowd.
  const crowdCount=2400;
  const crowdBodyGeo=new THREE.CapsuleGeometry(.075,.23,3,5);
  const crowdHeadGeo=new THREE.SphereGeometry(.075,6,5);
  const crowdMat=new THREE.MeshStandardMaterial({color:0x242424,roughness:.9});
  const crowdBody=new THREE.InstancedMesh(crowdBodyGeo,crowdMat,crowdCount);
  const crowdHeads=new THREE.InstancedMesh(crowdHeadGeo,new THREE.MeshStandardMaterial({color:0x777772,roughness:.95}),crowdCount);
  crowdBody.castShadow=false; crowdHeads.castShadow=false; city.add(crowdBody,crowdHeads);
  const crowdData=[]; const dummy=new THREE.Object3D();
  let crowdUpdateAccumulator = 0;
  const CROWD_UPDATE_INTERVAL = window.innerWidth < 700 ? 0.075 : 0.05;
  for(let i=0;i<crowdCount;i++){
    const side=i%4, lane=Math.floor(i/4), xBase=side<2?-7.2:7.2;
    const batch=Math.floor(lane/90);
    const spread=(side%2===0?-1:1)*batch*.24;
    crowdData.push({x:xBase+spread+(Math.random()-.5)*1.8,z:-5.0+(lane%90)*.115,phase:Math.random()*Math.PI*2,speed:.35+Math.random()*.75,side});
  }
  function updateCity(dt,time){
    buses.forEach(({bus,z,speed})=>{bus.position.x=((bus.position.x+speed*dt+15)%30)-15; bus.position.z=z;});
    sideEntrances.forEach((v,i)=>v.rotation.y=time*(i?-.55:.55));
    crowdUpdateAccumulator += dt;
    if (crowdUpdateAccumulator < CROWD_UPDATE_INTERVAL) return;
    const crowdDt = crowdUpdateAccumulator;
    crowdUpdateAccumulator = 0;
    const activeCrowdCount = getCityPopulation();
    crowdBody.count = activeCrowdCount;
    crowdHeads.count = activeCrowdCount;
    for(let i=0;i<activeCrowdCount;i++){
      const c=crowdData[i]; c.phase+=crowdDt*c.speed; const z=-5+( ((c.z+5+c.speed*crowdDt)%10) );
      const x=c.x+Math.sin(c.phase*.32)*.28; const y=.29+Math.abs(Math.sin(c.phase*2))*.025;
      dummy.position.set(x,y,z); dummy.rotation.set(0,c.side<2?Math.PI:0,Math.sin(c.phase)*.08); dummy.scale.setScalar(1); dummy.updateMatrix(); crowdBody.setMatrixAt(i,dummy.matrix);
      dummy.position.set(x,y+.22,z); dummy.rotation.set(0,0,0); dummy.updateMatrix(); crowdHeads.setMatrixAt(i,dummy.matrix);
    }
    crowdBody.instanceMatrix.needsUpdate=true; crowdHeads.instanceMatrix.needsUpdate=true;
  }

  function addBox(parent, geometry, material, position, castShadow = true) {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.set(position[0], position[1], position[2]);
    mesh.castShadow = castShadow;
    mesh.receiveShadow = true;
    parent.add(mesh);
    return mesh;
  }

  function createTextBoard(text, width, height) {
    const c = document.createElement('canvas');
    c.width = 512; c.height = 160;
    const g = c.getContext('2d');
    g.fillStyle = '#171717'; g.fillRect(0, 0, c.width, c.height);
    g.fillStyle = '#f5f5f2';
    g.font = 'bold 48px Arial';
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText(text, c.width / 2, c.height / 2 + 2);
    const texture = new THREE.CanvasTexture(c);
    texture.colorSpace = THREE.SRGBColorSpace;
    const material = new THREE.MeshStandardMaterial({ map: texture, roughness: 0.8, metalness: 0.05 });
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(width, height), material);
    mesh.castShadow = true;
    return mesh;
  }

  // Entrance and exit lanes.
  function addFloorMark(x, z, length, rotation = 0) {
    const mark = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.014, length), mats.paleMetal);
    mark.position.set(x, -0.045, z);
    mark.rotation.y = rotation;
    scene.add(mark);
  }
  for (let i = 0; i < 3; i++) {
    const zIn = 2.55 + i * 0.45;
    const zOut = -2.55 - i * 0.45;
    addFloorMark(-0.24, zIn, 0.22, 0);
    addFloorMark(0.24, zIn, 0.22, 0);
    addFloorMark(-0.24, zOut, 0.22, 0);
    addFloorMark(0.24, zOut, 0.22, 0);
  }

  const entrySign = createTextBoard('ВХОД', 1.65, 0.42);
  entrySign.position.set(0, 1.45, 2.62);
  entrySign.rotation.x = -0.22;
  scene.add(entrySign);
  const exitSign = createTextBoard('ВЫХОД', 1.75, 0.42);
  exitSign.position.set(0, 1.45, -2.72);
  exitSign.rotation.x = -0.22;
  scene.add(exitSign);

  // Queue rails mark a serpentine pedestrian line.
  function makePost(x, z) {
    const post = new THREE.Group();
    const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.055, 0.6, 8), mats.metal);
    stem.position.y = 0.29; stem.castShadow = true; post.add(stem);
    const cap = new THREE.Mesh(new THREE.SphereGeometry(0.075, 10, 8), mats.dark);
    cap.position.y = 0.61; post.add(cap);
    post.position.set(x, 0, z); scene.add(post);
  }
  for (let row = 0; row < 6; row++) {
    const z = 3.4 + row * 0.82;
    makePost(-5.0, z);
    makePost(5.0, z);
  }

  // Three-dimensional revolving entrance.
  const doorBase = new THREE.Group();
  scene.add(doorBase);
  const plinth = new THREE.Mesh(new THREE.CylinderGeometry(DOOR_RADIUS + 0.16, DOOR_RADIUS + 0.22, 0.18, 64), mats.platform);
  plinth.position.y = 0.02; plinth.receiveShadow = true; plinth.castShadow = true; doorBase.add(plinth);
  const outerRing = new THREE.Mesh(new THREE.TorusGeometry(DOOR_RADIUS, 0.085, 14, 72), mats.dark);
  outerRing.rotation.x = Math.PI / 2; outerRing.position.y = 0.17; outerRing.castShadow = true; doorBase.add(outerRing);
  const innerRing = new THREE.Mesh(new THREE.TorusGeometry(DOOR_RADIUS - 0.2, 0.026, 8, 72), mats.paleMetal);
  innerRing.rotation.x = Math.PI / 2; innerRing.position.y = 0.18; doorBase.add(innerRing);
  const innerDisc = new THREE.Mesh(new THREE.CylinderGeometry(DOOR_RADIUS - 0.14, DOOR_RADIUS - 0.14, 0.045, 64), new THREE.MeshStandardMaterial({ color: 0xecece7, roughness: 0.92 }));
  innerDisc.position.y = 0.13; innerDisc.receiveShadow = true; doorBase.add(innerDisc);

  const rotor = new THREE.Group();
  rotor.position.y = 0.28;
  doorBase.add(rotor);
  const bladeGroup = new THREE.Group();
  rotor.add(bladeGroup);
  function rebuildBlades() {
    while (bladeGroup.children.length) bladeGroup.remove(bladeGroup.children[0]);
    for (let i = 0; i < state.blades; i++) {
      // Each blade is parented to the central hub so its rotation is truly radial.
      const radial = new THREE.Group();
      radial.rotation.y = i * Math.PI * 2 / state.blades;
      bladeGroup.add(radial);
      const arm = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.72, DOOR_RADIUS * 0.94), mats.dark);
      arm.position.set(0, 0.12, DOOR_RADIUS * 0.47);
      arm.castShadow = true; arm.receiveShadow = true;
      radial.add(arm);
      const silver = new THREE.Mesh(new THREE.BoxGeometry(0.025, 0.018, DOOR_RADIUS * 0.82), mats.paleMetal);
      silver.position.set(0.079, 0.26, DOOR_RADIUS * 0.47);
      radial.add(silver);
    }
  }
  const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.34, 0.4, 0.92, 24), mats.dark);
  shaft.position.y = 0.1; shaft.castShadow = true; rotor.add(shaft);
  const shaftTop = new THREE.Mesh(new THREE.CylinderGeometry(0.37, 0.37, 0.12, 24), mats.metal);
  shaftTop.position.y = 0.59; shaftTop.castShadow = true; rotor.add(shaftTop);
  const hubDot = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.12, 0.025, 20), mats.white);
  hubDot.position.y = 0.66; rotor.add(hubDot);

  // Soft direction arrows and a subtle exit corridor.
  function addArrow(z, direction) {
    const group = new THREE.Group();
    const shaftMesh = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.02, 0.52), mats.line);
    shaftMesh.position.z = direction * 0.12;
    group.add(shaftMesh);
    const head = new THREE.Mesh(new THREE.ConeGeometry(0.13, 0.26, 3), mats.line);
    head.rotation.x = Math.PI / 2;
    head.rotation.z = direction > 0 ? Math.PI : 0;
    head.position.z = -direction * 0.2;
    group.add(head);
    group.position.set(0, -0.035, z);
    scene.add(group);
  }
  addArrow(2.9, -1);
  addArrow(-3.3, -1);

  function buildQueuePath() {
    queuePath = [new THREE.Vector3(0, 0, 2.55), new THREE.Vector3(0, 0, 3.15), new THREE.Vector3(4.45, 0, 3.15)];
    let currentX = 4.45;
    let z = 3.95;
    for (let row = 0; row < 35; row++) {
      if (currentX > 0) {
        queuePath.push(new THREE.Vector3(4.45, 0, z));
        queuePath.push(new THREE.Vector3(-4.45, 0, z));
        currentX = -4.45;
      } else {
        queuePath.push(new THREE.Vector3(-4.45, 0, z));
        queuePath.push(new THREE.Vector3(4.45, 0, z));
        currentX = 4.45;
      }
      z += 0.82;
    }
    queuePathLengths = [0];
    for (let i = 1; i < queuePath.length; i++) {
      queuePathLengths[i] = queuePathLengths[i - 1] + queuePath[i].distanceTo(queuePath[i - 1]);
    }
    const points = queuePath.map(p => new THREE.Vector3(p.x, 0.012, p.z));
    const lineGeo = new THREE.BufferGeometry().setFromPoints(points);
    const line = new THREE.Line(lineGeo, new THREE.LineDashedMaterial({ color: 0xb7b7b0, dashSize: 0.16, gapSize: 0.15, transparent: true, opacity: 0.55 }));
    line.computeLineDistances();
    scene.add(line);
  }
  buildQueuePath();

  function pointOnQueue(distance) {
    const d = Math.max(0, distance);
    let segment = 1;
    while (segment < queuePathLengths.length - 1 && queuePathLengths[segment] < d) segment++;
    const a = queuePath[segment - 1];
    const b = queuePath[segment];
    const start = queuePathLengths[segment - 1];
    const length = Math.max(0.0001, queuePathLengths[segment] - start);
    const t = Math.min(1, Math.max(0, (d - start) / length));
    const x = THREE.MathUtils.lerp(a.x, b.x, t);
    const z = THREE.MathUtils.lerp(a.z, b.z, t);
    const tangentX = (b.x - a.x) / length;
    const tangentZ = (b.z - a.z) / length;
    return { x, z, yaw: Math.atan2(-tangentX, -tangentZ) };
  }

  function createHuman(seed = Math.random()) {
    const root = new THREE.Group();
    const type = Math.floor(seed * 6) % 6;
    const cloth = clothMaterials[Math.floor(seed * 17) % clothMaterials.length];
    const skin = skinMaterials[Math.floor(seed * 31) % skinMaterials.length];
    const hair = hairMaterials[Math.floor(seed * 47) % hairMaterials.length];
    const height = 0.86 + ((seed * 13.73) % 0.29);
    const widthScale = 0.88 + ((seed * 7.19) % 0.28);
    root.scale.set(widthScale, height, widthScale);
    root.position.y = 0.03;

    const torsoPivot = new THREE.Group();
    torsoPivot.position.y = 0.71;
    root.add(torsoPivot);
    let bodyGeo = sharedGeo.jacket;
    if (type === 1) bodyGeo = sharedGeo.slim;
    if (type === 2) bodyGeo = sharedGeo.coat;
    if (type === 3) bodyGeo = sharedGeo.round;
    if (type === 4) bodyGeo = sharedGeo.jacket;
    if (type === 5) bodyGeo = sharedGeo.coat;
    const body = new THREE.Mesh(bodyGeo, cloth);
    body.position.y = 0.29;
    if (type === 3) body.scale.set(1.02, 1.16, 0.9);
    if (type === 2 || type === 5) body.scale.y = 1.12;
    body.castShadow = true; body.receiveShadow = true;
    torsoPivot.add(body);

    if (type === 4 || type === 5) {
      const hood = new THREE.Mesh(sharedGeo.hood, hair);
      hood.position.set(0, 0.58, -0.06); hood.scale.set(0.9, 0.82, 0.8); hood.castShadow = true;
      torsoPivot.add(hood);
    }
    if (type === 2) {
      const belt = new THREE.Mesh(sharedGeo.belt, mats.dark);
      belt.position.y = 0.02; torsoPivot.add(belt);
    }

    const head = new THREE.Mesh(sharedGeo.head, skin);
    head.position.y = 1.26; head.castShadow = true; root.add(head);
    if (type !== 3) {
      const hairCap = new THREE.Mesh(sharedGeo.hair, hair);
      hairCap.position.set(0, 1.36, -0.015);
      hairCap.scale.set(type === 1 ? 0.95 : 1.08, type === 2 ? 0.42 : 0.55, 1.05);
      hairCap.castShadow = true; root.add(hairCap);
    }
    if (type === 5) {
      const cap = new THREE.Mesh(sharedGeo.cap, clothMaterials[(Math.floor(seed * 5) + 2) % clothMaterials.length]);
      cap.position.set(0, 1.43, 0.01); cap.castShadow = true; root.add(cap);
    }

    const leftLeg = new THREE.Group();
    const rightLeg = new THREE.Group();
    leftLeg.position.set(-0.12, 0.56, 0);
    rightLeg.position.set(0.12, 0.56, 0);
    root.add(leftLeg, rightLeg);
    for (const leg of [leftLeg, rightLeg]) {
      const thigh = new THREE.Mesh(sharedGeo.thigh, cloth);
      thigh.position.y = -0.16; thigh.castShadow = true; leg.add(thigh);
      const shinPivot = new THREE.Group();
      shinPivot.position.y = -0.32; leg.add(shinPivot);
      const shin = new THREE.Mesh(sharedGeo.shin, cloth);
      shin.position.y = -0.14; shin.castShadow = true; shinPivot.add(shin);
      const foot = new THREE.Mesh(sharedGeo.foot, shoeMaterial);
      foot.position.set(0, -0.31, 0.075); foot.castShadow = true; shinPivot.add(foot);
      leg.userData.shinPivot = shinPivot;
    }

    const leftArm = new THREE.Group();
    const rightArm = new THREE.Group();
    leftArm.position.set(-0.255, 1.06, 0);
    rightArm.position.set(0.255, 1.06, 0);
    root.add(leftArm, rightArm);
    for (const arm of [leftArm, rightArm]) {
      const upper = new THREE.Mesh(sharedGeo.arm, cloth);
      upper.position.y = -0.17; upper.castShadow = true; arm.add(upper);
      const hand = new THREE.Mesh(sharedGeo.hand, skin);
      hand.position.y = -0.37; arm.add(hand);
    }

    if (seed > 0.45) {
      const bag = new THREE.Mesh(sharedGeo.bag, hairMaterials[Math.floor(seed * 8) % hairMaterials.length]);
      bag.position.set(0, 0.84, -0.22); bag.castShadow = true; root.add(bag);
    }
    root.userData = { leftLeg, rightLeg, leftArm, rightArm, torsoPivot, walkPhase: seed * Math.PI * 2, height, type, baseY: 0.03 };
    scene.add(root);
    return root;
  }

  function animateHuman(person, dt, movement = 1) {
    const u = person.userData;
    u.walkPhase += dt * (5.8 + movement * 5.2);
    const swing = Math.sin(u.walkPhase) * 0.52 * movement;
    u.leftLeg.rotation.x = swing;
    u.rightLeg.rotation.x = -swing;
    u.leftLeg.userData.shinPivot.rotation.x = Math.max(0, -swing) * 0.7;
    u.rightLeg.userData.shinPivot.rotation.x = Math.max(0, swing) * 0.7;
    u.leftArm.rotation.x = -swing * 0.72;
    u.rightArm.rotation.x = swing * 0.72;
    u.torsoPivot.rotation.z = Math.sin(u.walkPhase * 0.5) * 0.025 * movement;
    person.position.y = u.baseY + Math.abs(Math.sin(u.walkPhase * 2)) * 0.025 * movement;
  }

  function removeHuman(person) {
    if (!person) return;
    scene.remove(person);
  }

  function getVisibleQueueLimit() {
    if (state.lowPerformance) return 42;
    const demandGrowth = Math.floor(Math.log10(Math.max(1, state.waiting)) * 18);
    return Math.min(140, 72 + demandGrowth + state.promotion * 2 + state.door);
  }

  function ensureQueueActors() {
    const cap = getVisibleQueueLimit();
    const target = Math.min(cap, Math.floor(state.waiting));
    while (visualQueue.length < target) visualQueue.push(createHuman(Math.random()));
    while (visualQueue.length > target) removeHuman(visualQueue.pop());
  }

  function updateQueueVisuals(dt) {
    ensureQueueActors();
    state.queueAdvance = Math.max(0, state.queueAdvance - dt * 1.55);
    visualQueue.forEach((person, i) => {
      const slot = pointOnQueue(i * QUEUE_SPACING + state.queueAdvance);
      person.position.x = slot.x + Math.sin(performance.now()*0.0008+i*1.73)*0.035;
      person.position.z = slot.z + Math.cos(performance.now()*0.00065+i*1.31)*0.025;
      person.rotation.y = slot.yaw;
      animateHuman(person, dt, 0.08 + (i === 0 ? 0.12 : 0));
    });
  }

  function normalizeAngle(a) {
    while (a > Math.PI) a -= Math.PI * 2;
    while (a < -Math.PI) a += Math.PI * 2;
    return a;
  }
  function clamp(value, min, max) { return Math.min(max, Math.max(min, value)); }
  function formatNumber(value) {
    if (!Number.isFinite(value)) return '0';
    if (value < 1000) return Math.floor(value).toLocaleString('ru-RU');
    if (value < 1e6) return (value / 1e3).toFixed(value < 1e4 ? 1 : 0).replace('.', ',') + ' тыс.';
    if (value < 1e9) return (value / 1e6).toFixed(value < 1e7 ? 2 : 1).replace('.', ',') + ' млн';
    return (value / 1e9).toFixed(value < 1e10 ? 2 : 1).replace('.', ',') + ' млрд';
  }
  function money(value) {
    if (value >= 1e9) return '$' + (value / 1e9).toFixed(2) + 'B';
    if (value >= 1e6) return '$' + (value / 1e6).toFixed(2) + 'M';
    if (value >= 1e4) return '$' + (value / 1e3).toFixed(1) + 'K';
    return '$' + Math.floor(value).toLocaleString('ru-RU');
  }
  function priceFor(key) {
    const info = upgradeInfo[key];
    const level = key === 'blades' ? state.bladeLevel : key === 'ticket' ? state.ticketLevel : state[key];
    return Math.ceil(info.base * Math.pow(info.growth, level));
  }
  function levelFor(key) {
    if (key === 'blades') return state.bladeLevel;
    if (key === 'ticket') return state.ticketLevel;
    return state[key];
  }
  function isMaxed(key) { return levelFor(key) >= upgradeInfo[key].max; }

  function loadGame() {
    try {
      let saved = localStorage.getItem(SAVE_KEY);
      if (!saved) saved = localStorage.getItem(SAVE_KEY + '-backup');
      if (!saved) return;
      let parsed = JSON.parse(saved);

      // v0.7 stores a versioned envelope { app, version, savedAt, state }.
      // Older builds stored the state object directly. Support both formats.
      if (parsed && parsed.app === 'ROUNDWORKS' && parsed.state && typeof parsed.state === 'object') {
        parsed = { ...parsed.state, lastSavedAt: parsed.state.lastSavedAt || parsed.savedAt };
      }
      if (!parsed || typeof parsed !== 'object') throw new Error('Повреждённый формат сохранения');

      const base = freshState();
      const safeKeys = Object.keys(base).filter(k => !['passengers', 'popups', 'queueAdvance'].includes(k));
      safeKeys.forEach(k => { if (parsed[k] !== undefined) base[k] = parsed[k]; });
      state = { ...base, passengers: [], popups: [], queueAdvance: 0 };
      state.money = Math.max(0, Number(state.money) || 0);
      state.admitted = clamp(Number(state.admitted) || 0, 0, GOAL);
      state.waiting = Math.max(0, Number(state.waiting) || 0); state.totalArrived = Math.max(Number(state.totalArrived) || 0, state.admitted + state.waiting); state.promotion = clamp(Number(state.promotion) || 0, 0, 30); state.gear = clamp(Number(state.gear) || 0, 0, 30); state.door = clamp(Number(state.door) || 0, 0, 30); state.autodrive = state.autodrive ? 1 : 0;
      state.blades = clamp(Number(state.blades) || 4, 4, 24);
      state.group = clamp(Number(state.group) || 1, 1, 64);
      state.ticket = Math.max(1, Number(state.ticket) || 1);
      applyOfflineProgress(parsed.lastSavedAt);
    } catch (error) {
      console.warn('Основное сохранение не загрузилось, проверяю резервную копию:', error);
      try {
        const backup = localStorage.getItem(SAVE_KEY + '-backup');
        if (!backup) throw error;
        const recovered = JSON.parse(backup);
        const restored = recovered?.app === 'ROUNDWORKS' ? recovered.state : recovered;
        if (!restored || typeof restored !== 'object') throw error;
        const base = freshState();
        Object.keys(base).filter(k => !['passengers', 'popups', 'queueAdvance'].includes(k))
          .forEach(k => { if (restored[k] !== undefined) base[k] = restored[k]; });
        state = { ...base, passengers: [], popups: [], queueAdvance: 0 };
        state.money = Math.max(0, Number(state.money) || 0);
        state.admitted = clamp(Number(state.admitted) || 0, 0, GOAL);
        state.waiting = Math.max(0, Number(state.waiting) || 0); state.totalArrived = Math.max(Number(state.totalArrived) || 0, state.admitted + state.waiting); state.promotion = clamp(Number(state.promotion) || 0, 0, 30); state.gear = clamp(Number(state.gear) || 0, 0, 30); state.door = clamp(Number(state.door) || 0, 0, 30); state.autodrive = state.autodrive ? 1 : 0;
        state.blades = clamp(Number(state.blades) || 4, 4, 24);
        state.group = clamp(Number(state.group) || 1, 1, 64);
        state.ticket = Math.max(1, Number(state.ticket) || 1);
        applyOfflineProgress(restored.lastSavedAt || recovered.savedAt);
        console.info('Сохранение восстановлено из резервной копии.');
      } catch (backupError) {
        console.warn('Не удалось восстановить резервную копию:', backupError);
        state = freshState();
      }
    }
  }

  function applyOfflineProgress(lastSavedAt) {
    if (!state.autodrive || !lastSavedAt) return;
    const seconds = clamp((Date.now() - Number(lastSavedAt)) / 1000, 0, 60 * 60 * 4);
    if (seconds < 15) return;

    const fractionalArrivals = (Number(state.visitorsFraction) || 0) + visitorRate() * seconds;
    const previousArrived = Math.min(GOAL, Math.max(Number(state.totalArrived) || 0, state.admitted + state.waiting));
    const arrivals = Math.min(Math.floor(fractionalArrivals), Math.max(0, GOAL - previousArrived));
    state.visitorsFraction = previousArrived + arrivals >= GOAL ? 0 : fractionalArrivals - arrivals;
    state.waiting += arrivals;
    state.totalArrived = previousArrived + arrivals;

    const people = Math.min(state.waiting, Math.floor(getAutoEstimatedAdmissionRate() * seconds), Math.max(0, GOAL - state.admitted));
    state.waiting -= people;
    if (people > 0) {
      state.admitted += people;
      state.lifetimeAdmitted = (state.lifetimeAdmitted || 0) + people;
      const earned = people * state.ticket * (1+(state.tech?.analytics||0)*.04) * (1+(state.prestige||0)*.05);
      state.money += earned;
      state.totalEarned += earned;
    }
    if (arrivals > 0 || people > 0) {
      showToast(`ПОКА ВАС НЕ БЫЛО: +${formatNumber(arrivals)} ПОСЕТИТЕЛЕЙ · ${formatNumber(people)} ПРОПУЩЕНО`);
    }
  }

  function saveGame(showMessage = false) {
    const inTransit = state.passengers.length;
    const data = { ...state, waiting: state.waiting + inTransit, totalArrived: Math.max(state.totalArrived || 0, state.admitted + state.waiting + inTransit), passengers: undefined, popups: undefined, queueAdvance: undefined, lastSavedAt: Date.now() };
    try {
      const serialized = JSON.stringify({ app: 'ROUNDWORKS', version: 2, savedAt: Date.now(), state: data });
      const previous = localStorage.getItem(SAVE_KEY);
      if (previous) localStorage.setItem(SAVE_KEY + '-backup', previous);
      localStorage.setItem(SAVE_KEY, serialized);
      if ($('save-status')) $('save-status').textContent = 'СОХРАНЕНО';
      if ($('save-detail')) $('save-detail').textContent = 'Последнее сохранение: ' + new Date().toLocaleTimeString('ru-RU');
      if ($('save-indicator')) { $('save-indicator').textContent = '● СОХРАНЕНО'; $('save-indicator').classList.add('saved'); }
      if (showMessage) showToast('ЛОКАЛЬНОЕ СОХРАНЕНИЕ ВЫПОЛНЕНО');
      syncCloudSave(serialized, showMessage);
      return true;
    } catch (error) {
      if ($('save-status')) $('save-status').textContent = 'ОШИБКА СОХРАНЕНИЯ';
      if ($('save-indicator')) { $('save-indicator').textContent = '● ОШИБКА'; $('save-indicator').classList.remove('saved'); }
      console.warn('Не удалось сохранить прогресс:', error);
      if (showMessage) showToast('НЕ УДАЛОСЬ СОХРАНИТЬ. ПРОВЕРЬТЕ ПАМЯТЬ БРАУЗЕРА.');
      return false;
    }
  }

  async function syncCloudSave(serialized = localStorage.getItem(SAVE_KEY), showMessage = false) {
    if (!serialized || cloudSaveBusy) return;
    cloudSaveBusy = true;
    try {
      const response = await fetch(`${API_BASE}/api/save`, {
        method: 'PUT',
        headers: authHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ playerId: cloudPlayerId, save: JSON.parse(serialized) })
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      if ($('save-status')) $('save-status').textContent = tgUser ? `TG · @${tgUser.username || tgUser.id}` : 'ОБЛАКО СИНХРОНИЗИРОВАНО';
      if ($('save-indicator')) { $('save-indicator').textContent = tgUser ? '● TELEGRAM CLOUD' : '● ОБЛАКО'; $('save-indicator').classList.add('saved'); }
      if ($('save-detail')) $('save-detail').textContent = 'PostgreSQL · ' + new Date().toLocaleTimeString('ru-RU');
      if (showMessage) showToast('ПРОГРЕСС СОХРАНЁН В ОБЛАКО');
    } catch (e) {
      console.info('Render API недоступен; локальное сохранение оставлено.', e);
      if ($('save-status')) $('save-status').textContent = 'ЛОКАЛЬНО СОХРАНЕНО';
      if ($('save-indicator')) { $('save-indicator').textContent = '● ТОЛЬКО ЛОКАЛЬНО'; $('save-indicator').classList.remove('saved'); }
      if ($('save-detail')) $('save-detail').textContent = 'Облако не подключено — локальная копия в безопасности';
    } finally {
      cloudSaveBusy = false;
    }
  }

  async function loadCloudSave() {
    try {
      const response = await fetch(`${API_BASE}/api/save/${encodeURIComponent(cloudPlayerId)}`, {
        headers: authHeaders()
      });
      if (response.status === 404) {
        const local = localStorage.getItem(SAVE_KEY);
        if (local) await syncCloudSave(local);
        return;
      }
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const payload = await response.json();
      if (!payload.save || payload.save.app !== 'ROUNDWORKS') return;
      const local = localStorage.getItem(SAVE_KEY);
      let lt = 0;
      try { lt = Number(JSON.parse(local || '{}').savedAt || 0); } catch {}
      if (Number(payload.save.savedAt || 0) > lt) {
        const incoming = payload.save.state;
        if (!incoming) return;
        const base = freshState();
        Object.keys(base).filter(k => !['passengers', 'popups', 'queueAdvance'].includes(k)).forEach(k => { if (incoming[k] !== undefined) base[k] = incoming[k]; });
        state = { ...base, passengers: [], popups: [], queueAdvance: 0 };
        state.money = Math.max(0, Number(state.money) || 0);
        state.admitted = clamp(Number(state.admitted) || 0, 0, GOAL);
        state.waiting = Math.max(0, Number(state.waiting) || 0); state.totalArrived = Math.max(Number(state.totalArrived) || 0, state.admitted + state.waiting); state.promotion = clamp(Number(state.promotion) || 0, 0, 30); state.gear = clamp(Number(state.gear) || 0, 0, 30); state.door = clamp(Number(state.door) || 0, 0, 30); state.autodrive = state.autodrive ? 1 : 0;
        state.blades = clamp(Number(state.blades) || 4, 4, 24);
        state.group = clamp(Number(state.group) || 1, 1, 64);
        state.ticket = Math.max(1, Number(state.ticket) || 1);
        localStorage.setItem(SAVE_KEY, JSON.stringify(payload.save));
        rebuildBlades();
        doorBase.scale.setScalar(getDoorScale());
        updateQueueVisuals(0);
        updateUI();
        setSettings();
        showToast('ОБЛАЧНОЕ СОХРАНЕНИЕ ЗАГРУЖЕНО');
      } else if (local) {
        await syncCloudSave(local);
      }
      if ($('save-status')) $('save-status').textContent = tgUser ? `TG · @${tgUser.username || tgUser.id}` : 'ОБЛАКО СИНХРОНИЗИРОВАНО';
      if ($('save-indicator')) { $('save-indicator').textContent = tgUser ? '● TELEGRAM CLOUD' : '● ОБЛАКО'; $('save-indicator').classList.add('saved'); }
    } catch (e) {
      console.info('Render недоступен — работаем с локальным сохранением.', e);
    }
  }

  function exportSave() {
    saveGame(false);
    const raw = localStorage.getItem(SAVE_KEY);
    if (!raw) { showToast('НЕТ СОХРАНЕНИЯ ДЛЯ ЭКСПОРТА'); return; }
    const blob = new Blob([raw], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a'); link.href = url;
    link.download = `roundworks-save-${new Date().toISOString().slice(0,10)}.json`;
    document.body.appendChild(link); link.click(); link.remove(); URL.revokeObjectURL(url);
    showToast('ФАЙЛ СОХРАНЕНИЯ СКАЧАН');
  }
  function importSaveFile(file) {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result || ''));
        const imported = parsed?.app === 'ROUNDWORKS' ? parsed.state : parsed;
        if (!imported || typeof imported !== 'object' || !Number.isFinite(Number(imported.money)) || !Number.isFinite(Number(imported.admitted))) throw new Error('Invalid save');
        if (!window.confirm('Загрузить это сохранение? Текущий прогресс будет заменён.')) return;
        const base = freshState();
        Object.keys(base).filter(k => !['passengers','popups','queueAdvance'].includes(k)).forEach(k => { if (imported[k] !== undefined) base[k] = imported[k]; });
        state = { ...base, passengers: [], popups: [], queueAdvance: 0 };
        state.money = Math.max(0, Number(state.money) || 0); state.admitted = clamp(Number(state.admitted) || 0, 0, GOAL);
        state.waiting = Math.max(0, Number(state.waiting) || 0); state.totalArrived = Math.max(Number(state.totalArrived) || 0, state.admitted + state.waiting); state.promotion = clamp(Number(state.promotion) || 0, 0, 30); state.gear = clamp(Number(state.gear) || 0, 0, 30); state.door = clamp(Number(state.door) || 0, 0, 30); state.autodrive = state.autodrive ? 1 : 0; state.blades = clamp(Number(state.blades) || 4, 4, 24);
        state.group = clamp(Number(state.group) || 1, 1, 64); state.ticket = Math.max(1, Number(state.ticket) || 1);
        visualQueue.forEach(removeHuman); visualQueue = []; rebuildBlades(); doorBase.scale.setScalar(getDoorScale());
        updateQueueVisuals(0); updateUI(); setSettings(); saveGame(false); $('settings-modal').hidden = true;
        showToast('СОХРАНЕНИЕ УСПЕШНО ЗАГРУЖЕНО');
      } catch (error) { console.warn('Ошибка импорта сохранения:', error); showToast('НЕВЕРНЫЙ ФАЙЛ СОХРАНЕНИЯ'); }
      finally { $('import-save-file').value = ''; }
    };
    reader.onerror = () => showToast('НЕ УДАЛОСЬ ПРОЧИТАТЬ ФАЙЛ'); reader.readAsText(file);
  }

  function visitorRate() { return 0.65 * Math.pow(1.22, clamp(Number(state.promotion) || 0, 0, 30)) * (.75 + clamp(Number(state.reputation??100),0,100)*.0025); }
  function getPassengerCapacity(){return Math.min(120,BASE_DOOR_PEOPLE+Math.max(0,state.door||0)*2+(state.buildings?.extraGate||0)*8);}
  const buildingInfo={extraGate:{name:'Дополнительный вход',cost:650,growth:1.85},security:{name:'Пункт контроля',cost:900,growth:1.9},rest:{name:'Комната персонала',cost:520,growth:1.8},parking:{name:'Транспортный узел',cost:780,growth:1.86}};
  const staffInfo={guards:{name:'Охранник',salary:.16,cost:85,icon:'◈',effect:'Снижает потери в очереди и повышает безопасность'},operators:{name:'Оператор',salary:.24,cost:125,icon:'⌘',effect:'Ускоряет обработку посетителей'},engineers:{name:'Инженер',salary:.32,cost:175,icon:'⚙',effect:'Снижает износ и ускоряет устранение аварий'}};
  const techInfo={fastScan:{name:'Быстрое сканирование',cost:420,growth:2.05},automation:{name:'Умная автоматика',cost:680,growth:2.1},analytics:{name:'Предиктивная аналитика',cost:950,growth:2.15}};
  const staffCount=()=>Object.values(staffInfo).reduce((n,_,k)=>n+(Number(state.staff?.[k])||0),0);
  const staffMeta=(key)=>state.staffMeta?.[key]||{morale:100,fatigue:0,training:0,active:true};
  const staffCap=()=>4+(state.buildings?.rest||0)*4+(state.tech?.analytics||0)*2;
  const salaryRate=()=>Object.entries(staffInfo).reduce((n,[k,v])=>n+(Number(state.staff?.[k])||0)*v.salary,0)*(1-Math.min(.35,(state.buildings?.rest||0)*.07));
  const upkeepRate=()=>Object.entries(state.buildings||{}).reduce((n,[k,v])=>n+(Number(v)||0)*({extraGate:.08,security:.12,rest:.06,parking:.10}[k]||.05),0);
  const staffEfficiency=()=>{const active=(k)=>{const m=staffMeta(k);return m.active?Math.max(.25,(m.morale/100)*(1-m.fatigue/150))*(1+(m.training||0)*.055):0;};return 1+(state.staff?.operators||0)*.035*active('operators')+(state.staff?.guards||0)*.012*active('guards')+(state.tech?.fastScan||0)*.12;};
  const netIncomeRate=()=>getIncomeRate()-salaryRate()-upkeepRate();
  const eventMultiplier=()=>state.event?.type==='outage'?.48:state.event?.type==='surge'?1.35:state.event?.type==='breakdown'?.62:1;
  const buildingCost=k=>Math.ceil(buildingInfo[k].cost*Math.pow(buildingInfo[k].growth,state.buildings?.[k]||0));
  const techCost=k=>Math.ceil(techInfo[k].cost*Math.pow(techInfo[k].growth,state.tech?.[k]||0));
  const staffCost=k=>Math.ceil(staffInfo[k].cost*Math.pow(1.22,state.staff?.[k]||0));
  const contracts=[{goal:100,reward:180,label:'Пропустить 100 посетителей'},{goal:500,reward:650,label:'Обработать поток из 500 человек'},{goal:2000,reward:2200,label:'Обслужить 2 000 посетителей'},{goal:10000,reward:9500,label:'Достичь 10 000 пропусков'},{goal:25000,reward:18000,label:'Открыть крупный транспортный узел'},{goal:50000,reward:42000,label:'Обслужить городской поток'},{goal:100000,reward:90000,label:'Стать главным оператором города'},{goal:250000,reward:250000,label:'Построить мегакомплекс'}];
  const currentContract=()=>contracts[state.contract.id%contracts.length];
  function checkAchievements(){const tests=[['first100',state.lifetimeAdmitted>=100,'Первые 100'],['first1000',state.lifetimeAdmitted>=1000,'Тысяча'],['rich',state.totalEarned>=10000,'Касса растёт'],['staff',staffCount()>=5,'Команда'],['builder',Object.values(state.buildings||{}).some(v=>v>0),'Строитель'],['research',Object.values(state.tech||{}).some(v=>v>0),'Исследователь'],['prestige',state.prestige>0,'Новая эпоха'],['million',state.lifetimeAdmitted>=1000000,'Миллионный поток'],['trained',Object.values(state.staffMeta||{}).some(v=>(v.training||0)>=3),'Профессионалы'],['perfect',state.reputation>=99&&staffCount()>=3,'Идеальный сервис'],['contracts',(state.contract?.completed||0)>=5,'Надёжный партнёр'],['survivor',(state.lostVisitors||0)>=1000,'Час пик']];tests.forEach(([id,ok,title])=>{if(ok&&!state.achievements[id]){state.achievements[id]=Date.now();showToast('ДОСТИЖЕНИЕ: '+title);}});}
  function refreshLeaderboard(force=false){if(leaderboardBusy||(!force&&Date.now()-leaderboardLoadedAt<60000))return;leaderboardBusy=true;fetch(`${API_BASE}/api/leaderboard`).then(r=>r.ok?r.json():Promise.reject()).then(d=>{leaderboardLoadedAt=Date.now();const el=$('leaderboard-list');if(el)el.innerHTML=(d.players||[]).map((p,i)=>`<div class="leader-row"><b>${i+1}</b><span>${p.name}</span><strong>${formatNumber(p.admitted)}</strong></div>`).join('')||'<p class="muted-note">Пока нет участников рейтинга</p>';}).catch(()=>{const el=$('leaderboard-list');if(el)el.textContent='Рейтинг появится после подключения сервера';}).finally(()=>leaderboardBusy=false);}
  function buyManagement(kind,key){const info=kind==='building'?buildingInfo[key]:kind==='staff'?staffInfo[key]:techInfo[key];if(!info)return;const cost=kind==='building'?buildingCost(key):kind==='staff'?staffCost(key):techCost(key);if(kind==='staff'&&staffCount()>=staffCap())return showToast('НЕТ СВОБОДНЫХ РАБОЧИХ МЕСТ · РАСШИРЬ КОМНАТУ ПЕРСОНАЛА');if(state.money<cost)return showToast('НЕ ХВАТАЕТ '+money(cost-state.money));state.money-=cost;state[kind==='building'?'buildings':kind==='staff'?'staff':'tech'][key]=(state[kind==='building'?'buildings':kind==='staff'?'staff':'tech'][key]||0)+1;if(kind==='staff'){state.staffMeta=state.staffMeta||{};state.staffMeta[key]=state.staffMeta[key]||{morale:100,fatigue:0,training:0,active:true};state.staffMeta[key].morale=clamp(state.staffMeta[key].morale+3,0,100);}if(kind==='building')updateFacilityModels();if(kind==='building'&&key==='security')state.reputation=clamp(state.reputation+4,0,100);showToast((kind==='staff'?'НАНЯТ: ':kind==='tech'?'ИССЛЕДОВАНО: ':'ПОСТРОЕНО: ')+info.name.toUpperCase());checkAchievements();updateUI();saveGame();}
  function fireStaff(key){if(!staffInfo[key]||!(state.staff?.[key]>0))return;state.staff[key]--;if(!state.staff[key])state.staffMeta[key]={morale:100,fatigue:0,training:0,active:true};state.reputation=clamp((state.reputation||100)-1,0,100);showToast('СОТРУДНИК УВОЛЕН · ФОНД ЗАРПЛАТ УМЕНЬШЕН');updateUI();saveGame();}
  function toggleShift(key){if(!staffInfo[key]||!(state.staff?.[key]>0))return;const m=staffMeta(key);m.active=!m.active;state.staffMeta[key]=m;showToast(staffInfo[key].name.toUpperCase()+': '+(m.active?'СМЕНА НАЧАЛАСЬ':'ОТДЫХ'));updateUI();saveGame();}
  function trainStaff(key){if(!staffInfo[key]||!(state.staff?.[key]>0))return;const m=staffMeta(key),cost=Math.ceil(staffInfo[key].cost*(1.5+(m.training||0)*.85));if((m.training||0)>=10)return showToast('МАКСИМАЛЬНЫЙ УРОВЕНЬ КВАЛИФИКАЦИИ');if(state.money<cost)return showToast('НЕ ХВАТАЕТ '+money(cost-state.money));state.money-=cost;m.training=(m.training||0)+1;m.morale=clamp(m.morale+4,0,100);m.fatigue=Math.max(0,(m.fatigue||0)-8);state.staffMeta[key]=m;showToast('ОБУЧЕНИЕ: '+staffInfo[key].name.toUpperCase()+' · УРОВЕНЬ '+m.training);updateUI();saveGame();}
  function repairFacility(){const cost=Math.ceil(180+(100-(state.buildingCondition||100))*8);if((state.buildingCondition||100)>=99)return showToast('ОБЪЕКТ НЕ НУЖДАЕТСЯ В РЕМОНТЕ');if(state.money<cost)return showToast('НУЖНО '+money(cost));state.money-=cost;state.expenses=(state.expenses||0)+cost;state.maintenancePaid=(state.maintenancePaid||0)+cost;state.buildingCondition=100;if(state.event?.type==='breakdown'){state.event.remaining=0;state.event.type='';}state.reputation=clamp(state.reputation+5,0,100);showToast('РЕМОНТ ЗАВЕРШЁН · ОБЪЕКТ 100%');updateUI();saveGame();}
  function triggerRandomEvent(dt){if(state.event.remaining>0){const engineer=staffMeta('engineers');state.event.remaining=Math.max(0,state.event.remaining-dt*(1+(state.staff?.engineers||0)*(engineer.active ? .18 : .04)));if(state.event.remaining===0){state.event.type='';showToast('СОБЫТИЕ ЗАВЕРШЕНО');}return;}state.event.cooldown-=dt;if(state.event.cooldown>0)return;const choices=[{type:'surge',name:'ЧАС ПИК',desc:'Поток вырос на 35%',duration:24},{type:'outage',name:'СБОЙ ЭЛЕКТРИЧЕСТВА',desc:'Скорость снижена',duration:18},{type:'breakdown',name:'ПОЛОМКА ТУРНИКЕТА',desc:'Проверь состояние оборудования',duration:22}];const e=choices[Math.floor(Math.random()*choices.length)];if(e.type==='outage'&&(state.buildings.security||0)>=2){state.event.cooldown=45;return;}state.event={type:e.type,remaining:e.duration,cooldown:55+(state.tech?.analytics||0)*12+Math.random()*35};state.reputation=clamp(state.reputation+(e.type==='surge'?1:-2),0,100);if(e.type==='breakdown')state.buildingCondition=clamp((state.buildingCondition||100)-18,0,100);showToast(e.name+': '+e.desc);}

  function seatsPerRotation() {
    // Every physical blade increases people-per-rotation; each group level
    // multiplies the batch, while each door level improves flow efficiency.
    const bladeSeats = Math.max(2, Math.min(22, Number(state.blades) || 4) - 2);
    const groupMultiplier = Math.max(1, Number(state.group) || 1);
    const doorEfficiency = 1 + Math.min(30, Math.max(0, Number(state.door) || 0)) * 0.05;
    return bladeSeats * groupMultiplier * doorEfficiency;
  }
  function getCityPopulation() {
    const arrived = Math.max(24, Number(state.totalArrived) || 24);
    const growth = Math.floor(Math.log10(1 + Math.max(0, arrived - 24) / 24) * 140);
    return Math.min(2400, 1200 + growth);
  }
  function getAutoVelocity() { return state.autodrive ? 0.62 + state.gear * 0.38 : 0; }
  function getEffectiveVelocity() { return state.manualVelocity + getAutoVelocity(); }
  function getThroughputForVelocity(velocity) {
    const rotationsPerSecond = Math.abs(velocity) / (Math.PI * 2);
    const mechanicalRate = rotationsPerSecond * seatsPerRotation();
    const doorRate = getPassengerCapacity() / 1.45;
    const conditionFactor=.55+clamp(Number(state.buildingCondition??100),0,100)/220;return Math.min(visitorRate()*(1+(state.buildings?.parking||0)*.08),mechanicalRate*staffEfficiency()*(1+(state.buildings?.extraGate||0)*.08)*(1+(state.tech?.automation||0)*.10)*(1+(state.prestige||0)*.05)*eventMultiplier()*conditionFactor,doorRate*staffEfficiency()*(1+(state.prestige||0)*.05)*eventMultiplier()*conditionFactor);
  }
  function getAutoEstimatedAdmissionRate() {
    return state.autodrive ? getThroughputForVelocity(getAutoVelocity()) : 0;
  }
  function getEstimatedAdmissionRate() { return getThroughputForVelocity(getEffectiveVelocity()); }
  function getIncomeRate() { return getEstimatedAdmissionRate() * state.ticket * (1+(state.tech?.analytics||0)*.04); }

  function resizeWorld() {
    const rect = wrap.getBoundingClientRect();
    worldWidth = Math.max(1, rect.width);
    worldHeight = Math.max(1, rect.height);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, window.innerWidth < 700 ? 1.05 : 1.4));
    renderer.setSize(worldWidth, worldHeight, false);
    const aspect = worldWidth / worldHeight;
    const viewHeight = 17.2;
    camera.left = -viewHeight * aspect / 2;
    camera.right = viewHeight * aspect / 2;
    camera.top = viewHeight / 2;
    camera.bottom = -viewHeight / 2;
    camera.updateProjectionMatrix();
  }

  function pointerWorldPoint(event) {
    const rect = renderer.domElement.getBoundingClientRect();
    const mouse = new THREE.Vector2(
      ((event.clientX - rect.left) / rect.width) * 2 - 1,
      -((event.clientY - rect.top) / rect.height) * 2 + 1
    );
    const raycaster = new THREE.Raycaster();
    raycaster.setFromCamera(mouse, camera);
    const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
    const point = new THREE.Vector3();
    return raycaster.ray.intersectPlane(plane, point) ? point : null;
  }

  function showToast(message) {
    const toast = $('toast');
    toast.textContent = message;
    toast.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toast.classList.remove('show'), 2100);
  }

  function createPopup(text, x = 0, z = -1.5) {
    if (state.lowPerformance && Math.random() > 0.18) return;
    const c = document.createElement('canvas');
    c.width = 256; c.height = 96;
    const g = c.getContext('2d');
    g.clearRect(0, 0, 256, 96);
    g.fillStyle = '#111';
    g.font = 'bold 42px monospace';
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText(text, 128, 48);
    const texture = new THREE.CanvasTexture(c);
    texture.colorSpace = THREE.SRGBColorSpace;
    const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture, transparent: true, depthWrite: false }));
    sprite.position.set(x, 1.75, z);
    sprite.scale.set(1.15, 0.43, 1);
    scene.add(sprite);
    state.popups.push({ sprite, texture, life: 0.9 });
    if (state.popups.length > 16) {
      const old = state.popups.shift();
      scene.remove(old.sprite); old.texture.dispose(); old.sprite.material.dispose();
    }
  }

  function admitPerson() {
    if (state.admitted >= GOAL) return;
    state.admitted = Math.min(GOAL, state.admitted + 1);
    state.lifetimeAdmitted = (state.lifetimeAdmitted || 0) + 1;
    const earned = state.ticket * (1+(state.tech?.analytics||0)*.04) * (1+(state.prestige||0)*.05);
    state.money += earned;
    state.totalEarned += earned;
    createPopup(`+$${earned.toFixed(2)}`, (Math.random() - 0.5) * 1.8, -1.55 + Math.random() * 0.4);
    if (state.admitted >= GOAL) showToast('ЦЕЛЬ ДОСТИГНУТА. ВСЁ ЧЕЛОВЕЧЕСТВО ВНУТРИ.');
  }

  function startPassenger(dir) {
    if (state.waiting < 1 || state.admitted >= GOAL || state.passengers.length >= getPassengerCapacity()) return false;
    const actor = visualQueue.shift() || createHuman(Math.random());
    state.waiting -= 1;
    state.queueAdvance += QUEUE_SPACING;
    const slot = pointOnQueue(state.queueAdvance - QUEUE_SPACING);
    actor.position.set(slot.x, 0, slot.z);
    actor.rotation.y = Math.PI;
    state.passengers.push({
      actor,
      phase: 'approach',
      dir: dir || 1,
      approach: 0,
      progress: 0,
      exitProgress: 0,
      walkPhase: Math.random() * Math.PI * 2,
      approachStartX: slot.x,
      approachStartZ: slot.z,
      exitStartZ: -1.45
    });
    return true;
  }

  function updatePassengers(dt, omega) {
    for (let i = state.passengers.length - 1; i >= 0; i--) {
      const p = state.passengers[i];
      const actor = p.actor;
      if (p.phase === 'approach') {
        p.approach = Math.min(1, p.approach + dt * 1.9);
        const t = p.approach * p.approach * (3 - 2 * p.approach);
        actor.position.x = THREE.MathUtils.lerp(p.approachStartX, 0, t);
        actor.position.z = THREE.MathUtils.lerp(p.approachStartZ, 1.67 * getDoorScale(), t);
        actor.userData.baseY = THREE.MathUtils.lerp(0.03, 0.27 * getDoorScale(), t);
        actor.rotation.y = Math.PI;
        animateHuman(actor, dt, 0.95);
        if (p.approach >= 1) p.phase = 'inside';
      } else if (p.phase === 'inside') {
        const speed = Math.abs(omega);
        if (speed > 0.015) {
          p.progress = Math.min(1, p.progress + speed * dt / Math.PI);
        }
        const theta = Math.PI / 2 + p.dir * p.progress * Math.PI;
        const pathRadius = DOOR_RADIUS * 0.69 * getDoorScale();
        actor.position.set(Math.cos(theta) * pathRadius, actor.userData.baseY, Math.sin(theta) * pathRadius);
        actor.userData.baseY = 0.27 * getDoorScale();
        const tangentX = -Math.sin(theta) * p.dir;
        const tangentZ = Math.cos(theta) * p.dir;
        actor.rotation.y = Math.atan2(tangentX, tangentZ);
        animateHuman(actor, dt, speed > 0.02 ? 1 : 0.06);
        if (p.progress >= 1) { p.phase = 'exit'; p.exitStartZ = actor.position.z; }
      } else if (p.phase === 'exit') {
        p.exitProgress = Math.min(1, p.exitProgress + dt * 1.25);
        const t = p.exitProgress * p.exitProgress * (3 - 2 * p.exitProgress);
        actor.position.x = THREE.MathUtils.lerp(actor.position.x, 0, Math.min(1, dt * 5));
        actor.position.z = THREE.MathUtils.lerp(p.exitStartZ, -6.2, t);
        actor.userData.baseY = THREE.MathUtils.lerp(0.27 * getDoorScale(), 0.03, t);
        actor.rotation.y = Math.PI;
        animateHuman(actor, dt, 1.1);
        if (p.exitProgress >= 1) {
          removeHuman(actor);
          state.passengers.splice(i, 1);
          admitPerson();
        }
      }
    }
  }

  function update(dt) {
    updateCity(dt, performance.now()/1000);
    const visitors = state.totalArrived < GOAL ? visitorRate() * dt : 0;
    state.visitorsFraction += visitors;
    if (state.visitorsFraction >= 1) {
      const arrivedBefore = Math.min(GOAL, Math.max(Number(state.totalArrived) || 0, state.admitted + state.waiting));
      const count = Math.min(Math.floor(state.visitorsFraction), Math.max(0, GOAL - arrivedBefore));
      state.waiting += count;
      state.totalArrived = arrivedBefore + count;
      state.visitorsFraction = state.totalArrived >= GOAL ? 0 : state.visitorsFraction - count;
    }

    // Higher gear levels increase the impulse and reduce mechanical friction.
    triggerRandomEvent(dt); economyTick+=dt; if(economyTick>=1){const sec=Math.floor(economyTick);economyTick-=sec;const wages=salaryRate()*sec,upkeep=upkeepRate()*sec,totalBill=wages+upkeep;if(state.money>=totalBill){state.money-=totalBill;state.expenses=(state.expenses||0)+totalBill;state.salaryPaid=(state.salaryPaid||0)+wages;state.maintenancePaid=(state.maintenancePaid||0)+upkeep;}else{Object.keys(staffInfo).forEach(k=>{const m=staffMeta(k);m.morale=clamp(m.morale-1.6*sec,0,100);state.staffMeta[k]=m;});state.reputation=clamp(state.reputation-.18*sec,0,100);}Object.keys(staffInfo).forEach(k=>{if(!(state.staff?.[k]>0))return;const m=staffMeta(k);if(m.active){m.fatigue=clamp(m.fatigue+(.20+(state.staff[k]*.018))*sec-(state.buildings?.rest||0)*.045*sec,0,100);if(m.fatigue>75)m.morale=clamp(m.morale-.08*sec,0,100);}else{m.fatigue=clamp(m.fatigue-.65*sec,0,100);m.morale=clamp(m.morale+.12*sec,0,100);}state.staffMeta[k]=m;});state.buildingCondition=clamp((state.buildingCondition??100)-Math.max(0,getEstimatedAdmissionRate())*.0015*sec+(state.staff?.engineers||0)*(staffMeta('engineers').active?.002:.0003)*sec,0,100);}
    const decay = Math.pow(0.035, dt / (1 + Math.min(30, state.gear) * 0.12));
    state.manualVelocity *= decay;
    if (Math.abs(state.manualVelocity) < 0.015) state.manualVelocity = 0;
    const omega = getEffectiveVelocity();
    state.doorAngle += omega * dt;
    rotor.rotation.y = state.doorAngle;

    const seats = seatsPerRotation();
    state.spawnAccumulator += Math.abs(omega) * dt / (Math.PI * 2) * seats;
    let attempts = 0;
    while (state.spawnAccumulator >= 1 && attempts < 20) {
      if (state.waiting < 1 || state.passengers.length >= getPassengerCapacity()) break;
      state.spawnAccumulator -= 1;
      if (!startPassenger(omega >= 0 ? 1 : -1)) break;
      attempts++;
    }
    if (state.waiting < 1) state.spawnAccumulator = Math.min(state.spawnAccumulator, 1);

    updateQueueVisuals(dt);
    updatePassengers(dt, omega);
    state.operationsClock=(state.operationsClock||0)+dt;if(state.operationsClock>=5){const sec=state.operationsClock;state.operationsClock=0;const guard=staffMeta('guards');const pressure=Math.max(0,state.waiting-180);const loss=Math.min(state.waiting,Math.floor(pressure*.0009*sec/(1+(state.staff?.guards||0)*(guard.active?.32:.08))));if(loss>0){state.waiting-=loss;state.lostVisitors=(state.lostVisitors||0)+loss;state.reputation=clamp(state.reputation-loss*.012,0,100);}}
    const c=currentContract();const gained=Math.max(0,state.admitted-(state.contract.lastAdmitted||0));state.contract.progress=Math.min(c.goal,state.contract.progress+gained);state.contract.lastAdmitted=state.admitted;if(state.contract.progress>=c.goal){state.money+=c.reward;state.contract.completed++;state.contract.id++;state.contract.progress=0;showToast('КОНТРАКТ ВЫПОЛНЕН: +'+money(c.reward));}checkAchievements();
    state.popups.forEach(p => {
      p.life -= dt;
      p.sprite.position.y += dt * 0.38;
      p.sprite.material.opacity = clamp(p.life / 0.9, 0, 1);
    });
    state.popups = state.popups.filter(p => {
      if (p.life > 0) return true;
      scene.remove(p.sprite); p.texture.dispose(); p.sprite.material.dispose(); return false;
    });
  }

  function renderStaffRoster(){const root=$('staff-roster');if(!root)return;const signature=Object.entries(staffInfo).map(([k])=>{const m=staffMeta(k);return `${k}:${state.staff?.[k]||0}:${m.active}:${Math.round(m.morale)}:${Math.round(m.fatigue)}:${m.training||0}`;}).join('|')+':'+Math.floor(state.money)+':'+staffCap();if(root.dataset.signature===signature)return;root.dataset.signature=signature;root.innerHTML=Object.entries(staffInfo).map(([key,info])=>{const count=Number(state.staff?.[key])||0,m=staffMeta(key),cost=Math.ceil(info.cost*(1.5+(m.training||0)*.85));const status=count?(m.active?'СМЕНА · РАБОТАЕТ':'ОТДЫХ'):'НЕТ В ШТАТЕ';return `<article class="staff-roster-card"><div class="staff-roster-top"><span class="staff-roster-icon">${info.icon}</span><div><strong>${info.name}</strong><small>${info.effect}</small></div><b>${count} шт.</b></div><div class="staff-bars"><label>Настроение <b>${Math.round(m.morale)}%</b></label><div><i style="width:${clamp(m.morale,0,100)}%"></i></div><label>Усталость <b>${Math.round(m.fatigue)}%</b></label><div><i class="fatigue" style="width:${clamp(m.fatigue,0,100)}%"></i></div></div><div class="staff-roster-meta"><span>${status}</span><span>Квалификация ${m.training||0}/10</span></div><div class="staff-roster-actions"><button data-staff-action="shift" data-role="${key}" ${count?'':'disabled'}>${m.active?'Отправить отдыхать':'Вернуть в смену'}</button><button data-staff-action="train" data-role="${key}" ${count&&m.training<10&&state.money>=cost?'':'disabled'}>Обучить · ${money(cost)}</button><button data-staff-action="fire" data-role="${key}" ${count?'':'disabled'}>Уволить</button></div></article>`;}).join('');root.querySelectorAll('[data-staff-action]').forEach(btn=>btn.addEventListener('click',()=>{const role=btn.dataset.role;({shift:toggleShift,train:trainStaff,fire:fireStaff})[btn.dataset.staffAction]?.(role);}));}

  function updateUI() {
    $('money-value').textContent = money(state.money);
    $('income-value').textContent = `${netIncomeRate()>=0?'+':'−'}${Math.abs(netIncomeRate()).toFixed(2)} / сек`;
    $('admitted-value').textContent = formatNumber(state.admitted);
    if ($('stats-admitted')) $('stats-admitted').textContent = formatNumber(state.admitted);
    if ($('stats-arrived')) $('stats-arrived').textContent = formatNumber(state.totalArrived);
    if ($('total-arrived-value')) $('total-arrived-value').textContent = formatNumber(state.totalArrived);
    if ($('stats-queue')) $('stats-queue').textContent = formatNumber(state.waiting);
    if ($('stats-income')) $('stats-income').textContent = `${netIncomeRate()>=0?'+':'−'}${Math.abs(netIncomeRate()).toFixed(2)}`;
    if ($('stats-money')) $('stats-money').textContent = `$${money(state.money)}`;
    if ($('stats-rate')) $('stats-rate').textContent = `${visitorRate().toFixed(1)} / сек`;
    if($('staff-count'))$('staff-count').textContent=staffCount()+' / '+staffCap();if($('salary-value'))$('salary-value').textContent=money(salaryRate())+'/сек';if($('salary-value-detail'))$('salary-value-detail').textContent=money(salaryRate())+'/сек';if($('maintenance-value-copy'))$('maintenance-value-copy').textContent=money(upkeepRate())+'/сек';if($('reputation-value'))$('reputation-value').textContent=Math.round(state.reputation||100)+'%';if($('expenses-value'))$('expenses-value').textContent=money(state.expenses||0);if($('maintenance-value'))$('maintenance-value').textContent=money(upkeepRate())+'/сек';if($('net-income-value'))$('net-income-value').textContent=(netIncomeRate()>=0?'+':'−')+money(Math.abs(netIncomeRate()))+'/сек';if($('condition-value'))$('condition-value').textContent=Math.round(state.buildingCondition??100)+'%';if($('lost-value'))$('lost-value').textContent=formatNumber(state.lostVisitors||0);if($('prestige-value'))$('prestige-value').textContent=state.prestige||0;if($('contract-title'))$('contract-title').textContent=currentContract().label;if($('contract-progress'))$('contract-progress').textContent=formatNumber(state.contract.progress)+' / '+formatNumber(currentContract().goal);if($('contract-reward'))$('contract-reward').textContent='Награда '+money(currentContract().reward);if($('event-value'))$('event-value').textContent=state.event.type?({surge:'ЧАС ПИК',outage:'ЭЛЕКТРОСБОЙ',breakdown:'ПОЛОМКА'}[state.event.type]+' · '+Math.ceil(state.event.remaining)+'с'):'Спокойная работа';if($('achievement-count'))$('achievement-count').textContent=Object.keys(state.achievements||{}).length+' / 12';if($('staff-roster'))renderStaffRoster();if($('repair-button'))$('repair-button').disabled=(state.buildingCondition??100)>=99||state.money<Math.ceil(180+(100-(state.buildingCondition??100))*8);
    document.querySelectorAll('[data-building],[data-staff],[data-tech]').forEach(btn=>{const k=btn.dataset.building||btn.dataset.staff||btn.dataset.tech;const kind=btn.dataset.building?'building':btn.dataset.staff?'staff':'tech';const cost=kind==='building'?buildingCost(k):kind==='staff'?staffCost(k):techCost(k);btn.querySelector('.management-cost').textContent=money(cost);btn.querySelector('.management-level').textContent=(kind==='staff'?'В ШТАТЕ ':'УРОВЕНЬ ')+(state[kind==='building'?'buildings':kind==='staff'?'staff':'tech']?.[k]||0);btn.disabled=state.money<cost;});if($('prestige-button'))$('prestige-button').disabled=state.admitted<10000;
    if ($('bus-count')) $('bus-count').textContent = String(buses.length);
    const cityPopulation = getCityPopulation().toLocaleString('ru-RU');
    if ($('city-population')) $('city-population').textContent = cityPopulation;
    if ($('transport-population')) $('transport-population').textContent = cityPopulation;
    $('queue-count').textContent = formatNumber(state.waiting);
    $('inside-count').textContent = `${state.passengers.length}/${getPassengerCapacity()}`;
    $('inside-count').title = `${state.passengers.length} из ${getPassengerCapacity()} мест занято`;
    $('visitor-rate').textContent = visitorRate().toFixed(1);
    $('rpm-value').innerHTML = `${(Math.abs(getEffectiveVelocity()) / (Math.PI * 2)).toFixed(2)} <small>об/с</small>`;
    // Точный прогресс: процент всегда вычисляется от реальной глобальной цели.
    // 12 знаков после запятой позволяют увидеть даже вклад одного человека.
    const exactAdmitted = Math.min(GOAL, Math.max(0, Math.floor(Number(state.lifetimeAdmitted ?? state.admitted) || 0)));
    const percent = exactAdmitted / GOAL * 100;
    const percentText = percent === 0
      ? '0%'
      : `${percent.toFixed(16).replace(/0+$/, '').replace(/\.$/, '')}%`;
    if ($('stats-percent')) $('stats-percent').textContent = percentText;
    const exactCount = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 0 }).format(exactAdmitted);
    const exactGoal = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 0 }).format(GOAL);
    $('goal-percent').textContent = percentText;
    $('goal-count').textContent = `${exactCount} / ${exactGoal} чел.`;
    $('goal-percent').title = `${exactAdmitted} из ${GOAL} человек — ${percent.toPrecision(14)}%`;
    $('goal-count').title = `Осталось ${new Intl.NumberFormat('ru-RU').format(GOAL - exactAdmitted)} человек`;
    // Глобальная шкала всегда показывает долю от общей цели 8,2 млрд.
    const progress = $('goal-progress');
    progress.style.width = `${Math.max(0, Math.min(100, percent))}%`;
    // При первых посетителях реальная доля слишком мала для отображения —
    // оставляем тонкий видимый маркер, не меняя числовой процент.
    progress.style.minWidth = exactAdmitted > 0 && percent < 0.04 ? '3px' : '0';
    const progressTrack = progress.parentElement;
    progressTrack.setAttribute('aria-valuenow', String(percent));
    progressTrack.setAttribute('aria-valuetext', `${percentText} — ${exactCount} из ${exactGoal} человек`);
    $('capacity-value').textContent = `≈${seatsPerRotation().toFixed(1)} чел. / оборот`;
    if ($('capacity-people')) $('capacity-people').textContent = `${getPassengerCapacity()} чел.`;
    $('ticket-value').textContent = `$${state.ticket.toFixed(2)}`;
    $('automation-value').textContent = state.autodrive ? 'ВКЛ.' : 'ВЫКЛ.';
    const stage = getStage();
    $('stage-number').textContent = String(stage.number).padStart(2, '0');
    $('location-label').textContent = stage.name;

    let owned = 0;
    Object.keys(upgradeInfo).forEach(key => { if (levelFor(key) > 0) owned++; });
    $('upgrade-count').textContent = `${owned} / 7`;
    document.querySelectorAll('.upgrade-card').forEach(card => {
      const key = card.dataset.upgrade;
      const level = levelFor(key);
      const maxed = isMaxed(key);
      const cost = priceFor(key);
      card.disabled = maxed || state.money < cost;
      card.classList.toggle('purchased', maxed);
      const buy = card.querySelector('.upgrade-buy');
      const info = card.querySelector('.upgrade-level');
      const description = card.querySelector('.upgrade-info > small');
      if (description) description.textContent = upgradeDescription(key);
      if (key === 'autodrive') {
        info.textContent = state.autodrive ? 'УСТАНОВЛЕН' : 'НЕ УСТАНОВЛЕН';
        buy.querySelector('b').textContent = state.autodrive ? '✓' : money(cost);
        buy.querySelector('small').textContent = state.autodrive ? 'ГОТОВО' : 'КУПИТЬ ↗';
      } else if (key === 'blades') {
        info.textContent = `${state.blades} ЛОПАСТЕЙ`;
        buy.querySelector('b').textContent = maxed ? 'MAX' : money(cost);
        buy.querySelector('small').textContent = maxed ? 'МАКСИМУМ' : 'КУПИТЬ ↗';
      } else if (key === 'ticket') {
        info.textContent = `$${state.ticket.toFixed(2)} / ЧЕЛ.`;
        buy.querySelector('b').textContent = maxed ? 'MAX' : money(cost);
        buy.querySelector('small').textContent = maxed ? 'МАКСИМУМ' : 'КУПИТЬ ↗';
      } else {
        info.innerHTML = `УРОВЕНЬ <b>${level}</b>`;
        buy.querySelector('b').textContent = maxed ? 'MAX' : money(cost);
        buy.querySelector('small').textContent = maxed ? 'МАКСИМУМ' : 'КУПИТЬ ↗';
      }
    });
  }

  function upgradeDescription(key) {
    if (key === 'promotion') return `Поток: ${visitorRate().toFixed(2)} чел. / сек`;
    if (key === 'gear') return `Ручной импульс +${Math.round(state.gear * 4.5)}% · инерция ×${(1 + state.gear * 0.12).toFixed(1)} · авто ${getAutoVelocity().toFixed(2)} рад/с`;
    if (key === 'autodrive') return state.autodrive
      ? `Автоматически: ${getAutoEstimatedAdmissionRate().toFixed(2)} чел. / сек`
      : 'Автоматическая работа и офлайн-прогресс';
    if (key === 'door') return `${getPassengerCapacity()} мест · поток +${Math.min(150, state.door * 5)}% · ширина +${Math.round((getDoorScale() - 1) * 100)}%`;
    if (key === 'blades') return `${state.blades} лопастей · каждая новая добавляет место за оборот`;
    if (key === 'group') return `Группа ×${state.group} · ${seatsPerRotation().toFixed(1)} чел. за оборот`;
    if (key === 'ticket') return `Выручка $ ${state.ticket.toFixed(2)} за человека`;
    return '';
  }

  function getStage() {
    const n = state.admitted;
    if (n >= 1_000_000_000) return { number: 5, name: 'ЦЕНТР МИРОВОГО ПОТОКА' };
    if (n >= 1_000_000) return { number: 4, name: 'ГЛАВНАЯ БАШНЯ' };
    if (n >= 10_000) return { number: 3, name: 'ТОРГОВЫЙ ЦЕНТР' };
    if (n >= 1_000) return { number: 2, name: 'УНИВЕРМАГ' };
    return { number: 1, name: 'УГЛОВОЙ МАГАЗИН' };
  }

  function buyUpgrade(key) {
    if (!upgradeInfo[key]) return;
    if (isMaxed(key)) return showToast('ЭТО УЛУЧШЕНИЕ УЖЕ МАКСИМАЛЬНОЕ');
    const cost = priceFor(key);
    if (state.money < cost) return showToast(`НЕ ХВАТАЕТ ${money(cost - state.money)}`);
    state.money -= cost;
    if (key === 'autodrive') {
      state.autodrive = 1;
      showToast('АВТОПРИВОД УСТАНОВЛЕН');
    } else if (key === 'blades') {
      state.bladeLevel += 1;
      state.blades = Math.min(24, state.blades + 1);
      rebuildBlades();
      showToast(`УСТАНОВЛЕНА ${state.blades}-Я ЛОПАСТЬ`);
    } else if (key === 'ticket') {
      state.ticketLevel += 1;
      state.ticket = Number((state.ticket + 0.5).toFixed(2));
      showToast(`ЦЕНА ВХОДА: $${state.ticket.toFixed(2)}`);
    } else if (key === 'group') {
      state.group += 1;
      showToast(`ГРУППОВОЙ ВХОД ×${state.group}`);
    } else {
      state[key] += 1;
      if (key === 'door') doorBase.scale.setScalar(getDoorScale());
      showToast(`${upgradeInfo[key].title.toUpperCase()}: УРОВЕНЬ ${state[key]}`);
    }
    updateUI();
    saveGame();
  }

  function onPointerDown(event) {
    const point = pointerWorldPoint(event);
    if (!point || Math.hypot(point.x, point.z) > DOOR_RADIUS * getDoorScale() + 0.72 || Math.hypot(point.x, point.z) < 0.12) return;
    isPointerDown = true;
    lastPointerAngle = Math.atan2(point.z, point.x);
    lastPointerTime = performance.now();
    renderer.domElement.setPointerCapture?.(event.pointerId);
    $('canvas-hint').classList.add('hidden');
    event.preventDefault();
  }
  function onPointerMove(event) {
    const point = pointerWorldPoint(event);
    if (!point) return;
    const distance = Math.hypot(point.x, point.z);
    renderer.domElement.style.cursor = distance <= DOOR_RADIUS * getDoorScale() + 0.72 ? (isPointerDown ? 'grabbing' : 'grab') : 'default';
    if (!isPointerDown || lastPointerAngle === null) return;
    const angle = Math.atan2(point.z, point.x);
    const delta = normalizeAngle(angle - lastPointerAngle);
    const now = performance.now();
    const elapsed = Math.max(0.008, (now - lastPointerTime) / 1000);
    if (Math.abs(delta) < 1.25) {
      const gearMultiplier = 1 + Math.min(30, Math.max(0, Number(state.gear) || 0)) * 0.045;
      const velocityLimit = 11 + Math.min(30, Math.max(0, Number(state.gear) || 0)) * 0.3;
      state.manualVelocity = clamp(state.manualVelocity + delta * 17 * gearMultiplier, -velocityLimit, velocityLimit);
    }
    lastPointerAngle = angle;
    lastPointerTime = now;
    event.preventDefault();
  }
  function onPointerUp() {
    isPointerDown = false;
    lastPointerAngle = null;
  }

  function impulse() {
    const gearLevel = Math.min(30, Math.max(0, Number(state.gear) || 0));
    const impulsePower = 13.5 * (1 + gearLevel * 0.045);
    const velocityLimit = 18 + gearLevel * 0.3;
    state.manualVelocity = clamp(state.manualVelocity + impulsePower, -velocityLimit, velocityLimit);
    $('canvas-hint').classList.add('hidden');
  }

  function setSettings() {
    $('hint-toggle').checked = state.showHint;
    $('performance-toggle').checked = state.lowPerformance;
    $('canvas-hint').classList.toggle('hidden', !state.showHint || state.admitted > 0 || state.autodrive > 0);
  }

  function resetGame() {
    visualQueue.forEach(removeHuman);
    visualQueue = [];
    state.passengers.forEach(p => removeHuman(p.actor));
    state.popups.forEach(p => { scene.remove(p.sprite); p.texture.dispose(); p.sprite.material.dispose(); });
    state = freshState();
    try { localStorage.removeItem(SAVE_KEY); } catch (_) {}
    rebuildBlades();
    doorBase.scale.setScalar(getDoorScale());
    updateQueueVisuals(0);
    updateUI();
    setSettings();
    $('settings-modal').hidden = true;
    showToast('НОВАЯ КОМПАНИЯ СОЗДАНА');
  }

  function bindEvents() {
    document.querySelectorAll('[data-tab]').forEach(button=>button.addEventListener('click',()=>{
      const tab=button.dataset.tab;
      document.querySelectorAll('.tab-button').forEach(b=>b.classList.toggle('active',b.dataset.tab===tab));
      document.querySelectorAll('.tab-page').forEach(page=>page.classList.toggle('active',page.id===`page-${tab}`));
      if(tab==='overview') setTimeout(resizeWorld,30);
      if(tab==='stats') updateUI();
      if(tab==='empire'){updateUI();refreshLeaderboard(true);}
      window.scrollTo({top:0,behavior:'smooth'});
    }));
    document.querySelectorAll('[data-building]').forEach(b=>b.addEventListener('click',()=>buyManagement('building',b.dataset.building)));document.querySelectorAll('[data-staff]').forEach(b=>b.addEventListener('click',()=>buyManagement('staff',b.dataset.staff)));document.querySelectorAll('[data-tech]').forEach(b=>b.addEventListener('click',()=>buyManagement('tech',b.dataset.tech)));
    $('repair-button')?.addEventListener('click',repairFacility);
    $('prestige-button')?.addEventListener('click',()=>{if(state.admitted<10000)return showToast('НУЖНО 10 000 ПРОПУСКОВ');const bonus=Math.max(1,Math.floor(Math.sqrt(state.admitted/10000)));if(!confirm('Начать новую эпоху? Деньги, здания, персонал и технологии будут сброшены. Престиж +'+bonus+'.'))return;state.prestige=(state.prestige||0)+bonus;state.admitted=0;state.waiting=24;state.totalArrived=24;state.money=0;state.totalEarned=0;state.expenses=0;state.salaryPaid=0;state.buildings={extraGate:0,security:0,rest:0,parking:0};state.staff={guards:0,operators:0,engineers:0};state.staffMeta={guards:{morale:100,fatigue:0,training:0,active:true},operators:{morale:100,fatigue:0,training:0,active:true},engineers:{morale:100,fatigue:0,training:0,active:true}};state.tech={fastScan:0,automation:0,analytics:0};state.buildingCondition=100;state.lostVisitors=0;state.maintenancePaid=0;state.promotion=0;state.gear=0;state.autodrive=0;state.door=0;state.blades=4;state.bladeLevel=0;state.group=1;state.ticket=1;state.ticketLevel=0;state.contract={id:0,progress:0,completed:0,lastAdmitted:0};state.event={type:'',remaining:0,cooldown:50};state.reputation=100;visualQueue.forEach(removeHuman);visualQueue=[];rebuildBlades();doorBase.scale.setScalar(getDoorScale());updateQueueVisuals(0);updateUI();saveGame();refreshLeaderboard(true);showToast('НОВАЯ ЭПОХА · ПРЕСТИЖ '+state.prestige);});
    $('add-bus-button')?.addEventListener('click',()=>{
      if(state.money<250){showToast('НУЖНО $250 ДЛЯ ПОКУПКИ АВТОБУСА');return;}
      state.money-=250; makeBus(7.15,-14+Math.random()*26); updateUI(); saveGame(); showToast('НОВЫЙ АВТОБУС ВЫШЕЛ НА МАРШРУТ');
    });
    document.querySelectorAll('.upgrade-card').forEach(card => card.addEventListener('click', () => buyUpgrade(card.dataset.upgrade)));
    $('spin-button').addEventListener('click', impulse);
    window.addEventListener('keydown', event => {
      if (event.code === 'Space' && !event.repeat && $('settings-modal').hidden) { event.preventDefault(); impulse(); }
      if (event.key === 'Escape') $('settings-modal').hidden = true;
    });
    renderer.domElement.addEventListener('wheel', event=>{ if($('page-overview').classList.contains('active')){event.preventDefault(); const factor=event.deltaY>0?1.08:.92; const current=camera.top-camera.bottom; const next=THREE.MathUtils.clamp(current*factor,10,25); const aspect=worldWidth/Math.max(1,worldHeight); camera.left=-next*aspect/2;camera.right=next*aspect/2;camera.top=next/2;camera.bottom=-next/2;camera.updateProjectionMatrix();} },{passive:false});
    renderer.domElement.addEventListener('pointerdown', onPointerDown);
    renderer.domElement.addEventListener('pointermove', onPointerMove);
    renderer.domElement.addEventListener('pointerup', onPointerUp);
    renderer.domElement.addEventListener('pointercancel', onPointerUp);
    renderer.domElement.addEventListener('lostpointercapture', onPointerUp);
    $('settings-open').addEventListener('click', () => { setSettings(); $('settings-modal').hidden = false; });
    $('settings-close').addEventListener('click', () => $('settings-modal').hidden = true);
    $('settings-done').addEventListener('click', () => $('settings-modal').hidden = true);
    $('settings-modal').addEventListener('click', event => { if (event.target === $('settings-modal')) $('settings-modal').hidden = true; });
    $('hint-toggle').addEventListener('change', event => { state.showHint = event.target.checked; setSettings(); saveGame(); });
    $('performance-toggle').addEventListener('change', event => {
      state.lowPerformance = event.target.checked;
      ensureQueueActors();
      saveGame();
    });
    window.addEventListener('resize', resizeWorld);
    document.addEventListener('visibilitychange', () => { if (document.hidden) saveGame(); else lastFrame = performance.now(); });
    window.addEventListener('beforeunload', saveGame);
    window.addEventListener('pagehide', () => saveGame(false));
    window.addEventListener('pageshow', () => {
      // If another tab changed this profile, reload its newest local snapshot.
      try {
        const raw = localStorage.getItem(SAVE_KEY);
        if (raw) {
          const envelope = JSON.parse(raw);
          const snapshot = envelope?.app === 'ROUNDWORKS' ? envelope.state : envelope;
          if (snapshot && Number(snapshot.lastSavedAt || 0) > Number(state.lastSavedAt || 0)) {
            loadGame();
            rebuildBlades();
            doorBase.scale.setScalar(getDoorScale());
            updateQueueVisuals(0);
            updateUI();
          }
        }
      } catch (e) { console.info('Не удалось проверить локальное сохранение другой вкладки.', e); }
    });
  }

  function frame(now) {
    if (document.hidden) {
      lastFrame = now;
      requestAnimationFrame(frame);
      return;
    }
    const dt = clamp((now - lastFrame) / 1000, 0, 0.05);
    lastFrame = now;
    update(dt);
    renderer.render(scene, camera);
    if (now - lastUiUpdate > 180) {
      updateUI();
      lastUiUpdate = now;
    }
    requestAnimationFrame(frame);
  }

  loadGame();
  updateFacilityModels();
  rebuildBlades();
  doorBase.scale.setScalar(getDoorScale());
  resizeWorld();
  bindEvents();
  updateQueueVisuals(0);
  setSettings();
  updateUI();
  loadCloudSave();
  refreshLeaderboard(true);
  requestAnimationFrame(frame);
  setInterval(saveGame, 5000);
})();