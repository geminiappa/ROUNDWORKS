from pathlib import Path
p=Path(__file__).with_name('game.js')
s=p.read_text()
s=s.replace("  for(let x=-18;x<=18;x+=3.5){ cityBox(0.12,0.012,0.12,mats.white,x,0.035,7.15); cityBox(0.12,0.012,0.12,mats.white,x,0.035,-7.0); }", """  // Road engineering: lane separators, edge lines, crosswalks, curbs and manholes.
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
  for(const z of [5.05,-5.45]) cityBox(4.2,.055,.72,sidewalkMat,-13,.05,z);""")
start=s.index('  // Moving buses on the perimeter road.')
end=s.index('\n  // 1,200 lightweight instanced pedestrians', start)
new="""  // Detailed low-poly city buses with glazing, doors, lights, mirrors, axles and hubs.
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
  makeBus(7.15,-12); makeBus(7.15,5);"""
s=s[:start]+new+s[end:]
p.write_text(s)
