// Ink outlines and cut-paper silhouettes, drawn in the same palette as the miniatures.
const RootArt=(()=>{
  const ink='#312735', paper='#fff1c5';
  const fur={marquise:'#ec823c',eyrie:'#4586c6',alliance:'#cd9864',vagabond:'#8a749b'};
  const paths={
    marquise:'<path d="M9 41 6 10 23 18Q32 15 41 18L57 9 55 39Q53 56 32 56T9 41Z" fill="#ed873f"/><path d="M14 25 12 16 21 22M43 22 52 16 50 25" fill="#943d34"/><path d="m27 20 5 7 5-7M7 32l9 3M57 32l-9 3M14 51 7 53m43-2 7 2"/>',
    eyrie:'<path d="M13 44 5 46 10 33 5 21 15 22 12 12 25 15Q35 5 47 15L55 11 53 23 60 21 53 35 59 46 48 45 45 54 33 51 22 56Z" fill="#639bd6"/><path d="m10 22 18 5 4 5 4-5 18-5-3 16-19 16-19-16" fill="#f9e7bf"/>',
    alliance:'<circle cx="15" cy="24" r="11" fill="#d8955b"/><circle cx="49" cy="24" r="11" fill="#d8955b"/><circle cx="32" cy="36" r="21" fill="#d59965"/><path d="M8 26Q24 5 49 6L47 18 56 26Q35 21 8 26Z" fill="#539646"/><path d="M29 17Q33 1 43 5Q41 17 29 17Z" fill="#b3d661"/>',
    vagabond:'<path d="M4 45Q6 8 35 6L53 10 48 15Q59 28 60 48L32 57Z" fill="#8f65af"/><path d="M10 41Q11 20 34 20T54 42Q35 60 10 41Z" fill="#b8a69b"/><path d="m11 29 20 5 19-7 3 10-20 10-22-9Z" fill="#493c50"/>'
  };
  function face(k) {
    const eagle=k==='eyrie', rogue=k==='vagabond';
    return `<svg viewBox="0 0 64 64" aria-hidden="true" class="wt-face">
      <circle cx="32" cy="32" r="30" fill="${fur[k]}" opacity=".25"/>
      <g stroke="${ink}" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" fill="none">
      <path d="M9 59Q31 33 55 59" fill="${fur[k]}"/>${paths[k]}
      ${[22,42].map(x=>`<ellipse cx="${x}" cy="34" rx="3" ry="4.5" stroke="none" fill="${rogue?paper:ink}"/><circle cx="${x-1}" cy="32" r="1" fill="white" stroke="none"/>`).join('')}
      ${eagle?'<path fill="#ffc14f" d="M24 38Q30 31 40 37L33 49Z"/>':'<ellipse cx="32" cy="44" rx="10" ry="6.5" fill="#ffe4b8" stroke="none"/><path d="M29 40H35L32 43Z" fill="#302330"/><path d="M28 46Q32 49 36 46" stroke-width="1.6"/>'}
      </g></svg>`;
  }

  // Each plate is a miniature stage. Props have a local origin so they can be
  // held, laid on a table, or shown in the foreground of a landscape.
  const gold='#ffc558', rust='#b54f34', leather='#995337', steel='#abc6ca', teal='#327777';
  const path=(d,fill='none',w=2.5,stroke=ink)=>`<path d="${d}" fill="${fill}" stroke="${stroke}" stroke-width="${w}"/>`;
  const oval=(x,y,rx,ry,fill,w=2.5)=>`<ellipse cx="${x}" cy="${y}" rx="${rx}" ry="${ry}" fill="${fill}" stroke="${ink}" stroke-width="${w}"/>`;
  const dot=(x,y,r,f,w=0)=>oval(x,y,r,r,f,w);
  const place=(x,y,body,s=1,r=0,flip=false)=>`<g transform="translate(${x} ${y}) rotate(${r}) scale(${flip?-s:s} ${s})">${body}</g>`;
  const series=(n,fn)=>Array.from({length:n},(_,i)=>fn(i)).join('');
  const spark=path('M0-9Q1 0 6 0Q1 1 0 9Q-1 1-6 0Q-1-1 0-9',paper,0);
  const coin=dot(0,0,14,'#d38437',2.6)+dot(-1,-2,11,gold,1.6)+path('M-1-9 4-2-1 6-6-2Z','#d38437',1.5)+path('M-11-6Q-8-13 1-12','none',2,paper);
  const purse=path('M-12-22-21-39-6-35 2-42 8-35 21-39 12-21Q52 29 17 36Q-43 43-30 8Z',leather)+
    path('M-13-20Q-38 23-15 27Q17 33 21 13L10-21','#db8744',0)+path('M-16-23H15V-17H-16Z',gold)+coin;
  const blade=path('M-4 19V51H4V19Z',leather)+dot(0,51,6,gold,2.5)+path('M-9 27V-36L0-57 9-36V27Z',steel)+
    path('M0-51V23H-7V-35Z',paper,0)+path('M0-36V18','none',1.6)+path('M-24 17Q0 26 24 17V29L0 27-24 29Z',gold)+dot(0,24,6,teal,2.4);
  const hammer=path('M-4-12H4V41H-4Z',leather)+path('M-25-26H8Q24-25 31-7L9-12V-4H-25Z',steel)+path('M-25-21H12M-18-26V-5','none',3,paper);
  const boot=path('M-29-32H6L9 1Q9 10 27 9Q43 12 39 28H-29L-25 2Z','#ad5434')+
    path('M-29 23Q16 28 39 21V32H-5L-12 28-15 32H-29Z',ink)+path('M-33-36H10V-22L-1-18-32-22Z','#e89d56')+
    path('M-18-21-15 7Q-5 10-4 23M-29 4Q-11 1-11 23M16 10Q10 16 13 24')+path('M-3-13 7-15M-2-6 7-8M0 1 9-1M21 14Q30 11 34 17','none',3,paper);
  const bag=path('M-16-29Q0-57 14-29M-25-19Q-56 2-27 27','none',7)+path('M-31-26Q0-34 31-25L35 29Q32 42-34 34Z',leather)+
    path('M-35-25Q-34-37 32-29L36-8Q14 4-35-5Z','#dd8946')+path('M-22 9H20V32H-22ZM-6-20H6V6H-6Z','#e29a55')+
    path('M-25 15H22M-15 22H-9M-3 22H5M11 22H14')+dot(0,-3,5,gold,2)+place(19,-19,path('M-6-7H7V6H-6Z',teal,1.5),1,18);
  const letter=path('M-30-23H30V23H-30Z',paper)+path('M-30-23 0 4 30-23M-30 23-8-4M30 23 8-4')+dot(0,3,8,rust,2);
  const crown=path('M-32 20-40-22-17-6 0-32 17-6 40-22 32 20Z',gold)+path('M-35 9H35V21H-35Z','#e3853c')+
    path('M0-14 10 2 0 16-10 2Z',teal)+dot(-40,-22,5,paper,2)+dot(40,-22,5,paper,2)+dot(0,-32,5,paper,2);
  const pennant=path('M-3 74V-58H3V74Z',leather)+path('M3-52Q27-69 64-48L47-36 62-15Q30-32 3-16Z',rust)+
    path('M23-42 32-51 41-39 32-31Z',gold,0)+dot(0,-59,5,gold,2);
  const arrow=path('M-55 0H47','none',5)+path('M-53 0H46','none',2,gold)+path('M42-8 60 0 42 8ZM-39 0-49-9H-65L-55 0-65 9H-49Z',paper);
  const anvil=path('M-61-18H49V-4L22 4Q14 21 39 25V36H-36V25Q-12 22-19 5Q-49 6-61-18Z','#536076')+
    path('M-61-18H49V-9H-53ZM-36 24H39V31H-36Z',steel)+path('M-7 0H5M-9 5H-5','none',3,steel);
  const steam=series(3,i=>place(-15+i*16,-21-i%2*6,path('M0 0C-22-23 19-27 3-51Q31-30 0-20 0 0',paper,0)));
  const tea=path('M24-13Q58-22 47 3Q40 14 24 13','none',10)+path('M24-13Q58-22 47 3Q40 14 24 13','none',5,gold)+
    oval(0,28,47,8,gold)+path('M-37-14H37Q36 33 0 29Q-34 28-37-14Z',teal)+path('M-31-1Q-22 21 0 23Q-18 19-20 0Z','#74b7a2',0)+
    oval(0,-14,37,9,paper)+oval(0,-12,31,5,'#a44027',1.2)+path('M0-2Q18 7 0 21Q-18 8 0-2',gold,1.3)+steam;
  const telescope=path('M-47-6 40-14V14L-47 6Z',leather)+path('M-47-9H-37V9H-47ZM-25-10H-18V10H-25ZM9-14H18V14H9ZM32-18H44V18H32Z',gold)+oval(44,0,6,17,'#86ddd9');
  const shield=path('M0-40 38-25Q39 23 0 43Q-39 23-38-25Z',gold)+path('M0-32 30-20Q30 20 0 33Q-30 20-30-20Z','#365576')+
    path('M0-25 21-11 9-10 17 0 6-1 11 8 3 6 0 21-3 6-11 8-6-1-17 0-9-10-21-11Z',paper,0);
  const cottage=path('M-46-4H46V47H-46Z','#df9f5a')+path('M22-28V-50H34V-27',leather)+
    path('M-62 1-7-50Q18-43 60 2L0-8Z',rust)+path('M-43-9-5-40 31-21','none',3,gold)+
    path('M-14 47V22A14 14 0 0 1 14 22V47Z',leather)+dot(6,32,2,gold)+[-31,31].map(x=>dot(x,19,9,gold,2)+place(x,19,path('M0-8V8M-8 0H8'))).join('');


  // Portraits face right. The ear and muzzle shapes keep the suits readable
  // even in small monochrome reproductions.
  function traveller(species,coat,mask=false) {
    const bird=species==='bird', fox=species==='fox';
    const f={fox:'#ec7637',mouse:'#ac8072',bunny:'#f3d6a6',bird:'#527eaa'}[species];
    const ears={
      fox:path('M-30-5-34-44-6-24 19-45 22-8Z',f)+path('M-25-19-29-34-13-22',rust,0),
      mouse:dot(8,-24,16,f,2.5)+dot(-23,-20,22,f,2.5)+dot(-23,-20,14,'#da8e7e',1.6),
      bunny:path('M-21-14C-60-69-33-82-8-27C-15-92 17-85 10-17Z',f)+path('M-29-51-15-24M0-56 3-22','none',5,'#c78068'),
      bird:path('M-25-3-42-24-21-21-30-38-1-26 16-31 21-4',f)
    };
    return path('M-18 18Q-44 39-55 85H41Q40 39 14 19Z',coat)+path('M-40 72-19 38-22 70-6 57-16 79Z',ink,0)+
      path('M-24 21Q-52 9-79 27L-59 31-65 45Q-43 27-18 34Z',gold)+ears[species]+
      path('M-29-12Q-4-36 18-17L29-4 43 3Q36 26 1 27L-34 12-26 8-37 1Z',f)+
      path('M-28 5Q-7 11 9-2L38 5Q29 33-8 22Z',paper,0)+
      (mask?path('M-32-14 23-13 30-2 1 8-30-3Z',ink):'')+
      (bird?path('M21-3Q48-7 45 14L24 7Z',gold):oval(40,2,6,4,ink,1))+
      oval(10,-5,4,6,mask?gold:ink,0)+dot(11,-7,1.5,'white')+
      (bird?path('M0-13 16-10','none',4,paper):path('M15 13Q20 19 27 12M19 6 1 3M18 9-3 12','none',1.6))+
      path('M-28 12Q-6 30 25 20L29 32Q-5 41-34 23Z',gold)+dot(15,33,5,rust,2);
  }
  const hero=(species,x,y,coat,s=1,flip=false,mask=false)=>place(x,y,traveller(species,coat,mask),s,0,flip);
  const table=path('M-10 139 310 130V173H-10Z','#ab6138')+path('M6 145 301 136M49 163 121 160M201 153 270 150','none',3,'#df9954');
  const sale=series(10,i=>place(i*32,0,path('M0-5H32V22Q16 42 0 22Z',i%2?paper:rust)));
  const coins=series(3,i=>place(177+i*22,133-i%2*13,coin,.9));
  const forge=path('M0 172V0H88L66 72 108 172M300 172V0H256L234 80 203 172',ink,0)+
    series(16,i=>place(90+i*9,144,path('M-20 0 0-54 13 0Z',i%2?gold:'#ed6738',0),.3+i*7%9/10,i%2?14:-14));
  const pack=path('M-29-27Q-59 0-34 31H27Q55 1 24-27Z','#df6845')+path('M-40-5Q0 11 40-5M-4-19-4 29','none',5,paper);
  const crossbow=path('M-9 61V-49H9V38L22 54V65Z',leather)+path('M-75-30 0 31 75-30','none',3,paper)+
      path('M-77-28Q0-74 77-28L60-30Q0-56-60-30Z',gold)+place(0,-14,arrow,.96,-90)+path('M-12 33H12V43H-12Z',gold);
  const torch=path('M-10-9H10L5 46Q0 53-5 46Z',leather)+path('M-8 7 8 13M-7 17 7 23M-6 27 6 33','none',3,gold)+
    path('M-14-9Q-30-19-16-43L-10-30Q2-40-4-62Q17-50 13-28L22-39Q31-17 13-9Z','#e45426')+
    path('M-11-7Q-19-19-9-26L-6-18 4-42Q18-18 9-7Z',gold,0)+path('M-4-5Q-8-14 2-24L6-6Z',paper,0)+
    path('M-19-13H19L13 5H-13Z',steel)+path('M-15-6H15M-10 1H11','none',3)+dot(0,-6,5,gold,2);
  // Individual enamel tokens use the same props as the illustrated cards.
  // The silhouette and its surround stay legible in a small action button.
  const tokens={
    boot:['#9ccfc1',place(-5,3,boot,1.22,-11)],
    bag:['#b2d592',place(3,2,bag,1.18,6)],
    tea:['#e39768',place(-1,16,tea,.99)],
    coins:['#eeb855',place(-4,0,purse,1.18,-9)+place(27,26,coin,1.12,13)],
    sword:['#89b6d2',place(0,0,blade,1.05,37)+place(12,-35,spark,1.1)],
    crossbow:['#b6a0cd',place(-3,6,crossbow,.68,37)],
    hammer:['#de9870',place(0,-3,hammer,1.32,36)+place(27,-29,spark,.98)],
    torch:['#597c98',place(0,6,torch,.97,19)+place(-18,-35,spark,.86)+dot(30,-32,3,gold)]
  };
  const itemCache=new Map();
  function item(kind){
    if(!Object.hasOwn(tokens,kind))return '';
    if(!itemCache.has(kind)){
      const [tone,prop]=tokens[kind];
      const svg=`<svg xmlns="http://www.w3.org/2000/svg" viewBox="-64 -64 128 128" width="160" height="160" stroke-linecap="round" stroke-linejoin="round">
        <defs><linearGradient id="wash" x2=".25" y2="1"><stop stop-color="#fff3cd"/><stop offset=".65" stop-color="${tone}"/><stop offset="1" stop-color="#613a39"/></linearGradient></defs>
        <circle r="60" fill="#965332" stroke="${ink}" stroke-width="4"/>
        <circle cy="-3" r="56" fill="url(#wash)" stroke="#ffda87" stroke-width="4"/>
        <circle cy="-3" r="51" fill="none" stroke="#643d36" stroke-dasharray="4 7" opacity=".65" stroke-width="2"/>
        <ellipse cx="0" cy="37" rx="32" ry="8" fill="#402030" opacity=".32"/>
        ${prop}
      </svg>`;
      itemCache.set(kind,`<img class="wt-item-art" data-item="${kind}" alt="" draggable="false" src="data:image/svg+xml;base64,${btoa(svg)}">`);
    }
    return itemCache.get(kind);
  }
  const scenes={
    'Root Tea':()=>hero('mouse',87,88,teal,.93)+table+place(177,105,tea,1.23),
    'Travel Gear':()=>place(92,68,letter,1.6,-29)+table+place(118,96,boot,1.15,9)+place(177,96,boot,1.38,-8),
    'A Visit to Friends':()=>place(211,82,cottage,1.07)+hero('bunny',86,92,teal,.88)+place(129,123,letter,.8,15),
    'Woodland Runners':()=>series(4,i=>path('M'+(12+i*6)+' '+(73+i*11)+'h96','none',3,paper))+
      place(160,87,boot,1.45,-27)+path('M135 89Q88 88 65 34L137 52 92 55 137 65 102 67 135 78Z',paper),
    'Gently Used Knapsack':()=>table+place(147,86,bag,1.64,-9)+place(222,126,coin),
    "Smuggler's Trail":()=>path('M0 140Q131 88 300 144M0 153Q131 101 300 157','none',8,leather)+
      hero('bunny',160,73,'#514068',.82,false,true)+place(120,101,bag,.94,-18),
    'Mouse-in-a-Sack':()=>hero('mouse',146,70,teal,1.14)+place(151,125,pack,1.57)+oval(116,94,12,8,paper)+oval(184,94,12,8,paper),
    'Birdy Bindle':()=>hero('bird',176,88,teal,1.1)+path('M90 40 221 146','none',7,leather)+place(91,95,pack,1.02,24),
    Anvil:()=>forge+place(158,106,anvil,1.27)+place(140,44,hammer,1.09,65)+place(179,70,spark,2),
    'Foxfolk Steel':()=>forge+hero('fox',108,82,rust,1.07)+place(191,82,blade,1.32,25)+place(211,46,spark,1.5),
    Sword:()=>place(152,88,blade,1.44,32)+place(188,43,spark,1.6)+path('M58 172 79 134 130 125 163 154 228 146 244 172','#5b7076'),
    'Arms Trader':()=>hero('bird',113,82,'#5c476a')+place(187,86,blade,1.04,25)+place(208,87,blade,1,-27)+table+coins+sale,
    Crossbow:()=>place(150,89,crossbow,1.13,43),
    'Protection Racket':()=>hero('fox',113,79,'#56354d',1.09,false,true)+place(215,88,blade,.92,12)+table+place(161,110,purse,.94),
    'Bake Sale':()=>hero('bunny',90,98,teal,.9)+table+place(175,111,path('M-54 0H54L40 28H-40Z',teal)+oval(0,0,57,18,gold)+oval(0,-3,48,13,rust)+
      path('M-37 3-17-13M-14 8 10-13M11 8 32-11M-33-11-11 8M-9-13 13 8M14-13 37 2','none',5,gold)+steam)+sale,
    Investments:()=>path('M151 142Q159 93 116 74M152 112 197 69M151 105 157 47','none',8,teal)+
      path('M153 99Q102 94 98 118Q123 128 153 99M157 117Q203 90 219 109Q194 131 157 117','#89b951')+
      place(105,68,coin,1.42)+place(156,44,coin,1.56)+place(202,65,coin,1.42)+table+coins,
    'Brutal Tactics':()=>hero('bird',149,80,rust,1.44)+place(105,88,blade,1.28,-30)+place(201,94,blade,1.25,29),
    'Tax Collector':()=>hero('fox',119,80,teal,1.2)+oval(139,77,14,13,'none',3)+path('M153 78V133','none',2,gold)+table+place(197,99,purse,1.17,12)+place(152,139,coin),
    Cobbler:()=>hero('bunny',97,88,teal,.98)+table+place(188,111,boot,1.04)+place(151,80,hammer,.74,35),
    'Command Warren':()=>place(80,73,pennant,.83)+hero('bunny',155,96,rust,1.18)+place(212,96,blade,1.02,18),
    'Better Burrow Bank':()=>place(145,75,cottage,1.2)+place(134,118,purse,.89,-14)+coins,
    'Stand and Deliver!':()=>hero('fox',174,76,'#493c59',1.18,true,true)+place(105,86,blade,.99,-49)+place(221,121,purse,.86),
    Codebreakers:()=>hero('mouse',110,76,teal,1.06)+table+place(183,110,letter,1.25,12)+
      path('M201 89 225 122','none',9,leather)+dot(190,70,25,'#a1d8db',4)+path('M178 68Q181 57 194 57','none',4,paper),
    'Scouting Party':()=>hero('mouse',104,87,teal,1.2)+place(170,67,telescope,1.12,-15)+oval(160,84,11,9,paper),
    Armorers:()=>forge+hero('bird',102,85,teal,1.05)+place(192,97,shield,1.33,13)+place(215,71,spark,1.6),
    Sappers:()=>hero('bird',122,85,rust,1.2)+place(180,86,path('M-4-52H4V35H-4Z',leather)+path('M-19 16H19Q23 47 0 58Q-23 47-19 16Z',steel),1.25,29),
    'Royal Claim':()=>place(146,104,letter,1.68,-8)+place(143,64,crown,1.12,10),
    Ambush:s=>hero(s,122,92,teal,1.15,false,true)+path('M192 36 154 89 202 136M192 36Q249 73 202 136','none',5,leather)+place(200,85,arrow,1.06,-5),
    Dominance:s=>place(76,92,pennant,.92)+hero(s,152,99,rust,1.17)+place(152,47,crown,.83,7)
  };
  function rally(s){
    return hero(s,78,105,rust,.68)+hero(s,227,102,teal,.77,true)+place(188,81,pennant,1.12)+hero(s,136,88,teal,1.08);
  }
  for(const family of ['Foxes','Rabbits','Mice']) scenes['Favor of the '+family]=rally;


  const palettes={
    fox:['#ed7744','#ffda85','#b55134','#773436','#402033'],
    bunny:['#edb94f','#fff1b4','#b69547','#63713f','#253e36'],
    mouse:['#937297','#ffd695','#996781','#574469','#242a48'],
    bird:['#5aa4b3','#ffefc1','#6aa3a1','#335a70','#182e49'],
    night:['#243362','#d78175','#785886','#394369','#19233e']
  };
  const tree=path('M0-56-12-28-6-31-19-12-9-16-25 0H25L9-16 19-12 6-31 12-28Z','currentColor',0);
  const sprig=path('M0 0Q-7-31-34-55M-3-9Q-38-8-36-31Q-12-30-3-9M-12-31Q-15-56 0-65Q8-43-12-31M-21-41Q-47-39-51-58Q-35-59-21-41','currentColor',1.6);
  const cache=new Map();
  function art(c){
    const key=c.name+'/'+c.suit;
    if(cache.has(key))return cache.get(key);
    const [sky,glow,hill,forest,shade]=palettes[["Smuggler's Trail",'Ambush','Codebreakers'].includes(c.name)?'night':c.suit];
    const sun=c.id%2?208:90;
    const scene=scenes[c.name]||rally;
    const svg=`<svg xmlns="http://www.w3.org/2000/svg" width="600" height="344" viewBox="0 0 300 172" stroke-linecap="round" stroke-linejoin="round">
      <defs><linearGradient id="sky" x2="0" y2="1"><stop stop-color="${sky}"/><stop offset=".62" stop-color="${glow}"/></linearGradient>
      <pattern id="grain" patternUnits="userSpaceOnUse" width="7" height="7"><path d="M0 7 7 0" stroke="#3c1722" opacity=".09" stroke-width="1.1"/></pattern></defs>
      <rect width="300" height="172" fill="url(#sky)"/>
      ${dot(sun,51,44,paper)}${dot(sun,51,51,'none',.65)}
      ${path('M-5 60Q57 43 92 58L49 59 117 66H-5M190 32Q232 16 301 26V32Z',glow,0)}
      ${path('M0 70 48 44 91 86 134 62 187 78 256 43 310 78V180H0Z',hill,0)}
      <g color="${forest}">${series(16,i=>place(i*20,121,tree,.58+(i*7+c.id)%13/15))}</g>
      ${path('M0 98Q93 119 132 111T300 97V180H0Z',forest,0)}
      ${path('M0 116Q156 154 300 118V172H0Z',shade,0)}
      ${scene(c.suit)}
      ${[false,true].map(flip=>place(flip?300:0,0,
        path('M0 172V0H68L43 9 21 37 17 83 34 146 86 172Z',shade,0)+
        path('M3 105 10 26 31 5M15 120 7 97M5 66 5 34','none',2,forest)+
        `<g color="${forest}">${place(45,177,sprig,1.3)}${place(4,166,sprig,1,54,true)}</g>
        <g color="${sky}">${place(96,184,sprig,.98,-22)}${place(36,175,sprig,.93,36,true)}</g>`,1,0,flip)).join('')}
      ${series(13,i=>place(28+(i*71)%248,12+(i*47)%123,i%3?dot(0,0,1.7,gold):spark,.46+(i%4)*.16))}
      <rect width="300" height="172" fill="url(#grain)"/>
      <path stroke="${gold}" fill="none" d="M6 24Q22 21 24 6H276Q279 21 294 24V148Q279 149 276 166H24Q22 149 6 148Z"/>
      </svg>`;
    // A standalone image scopes paint servers across repeated cards and zoom views.
    const img=`<img class="wt-art" alt="" draggable="false" src="data:image/svg+xml;base64,${btoa(svg)}">`;
    cache.set(key,img);
    return img;
  }
  return {face,art,item};
})();
